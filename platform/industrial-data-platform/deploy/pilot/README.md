# Commercial pilot deployment

This package deploys a single-corridor, single-commodity shadow pilot. It cannot book freight, admit observations, or deliver a customer decision. The append-only journal remains the only evidence authority.

## Build and lock images

```bash
cp deploy/pilot/.env.pilot.example deploy/pilot/.env.pilot
scripts/create-pilot-secrets.sh
set -a; source deploy/pilot/.env.pilot; set +a
npm run pilot:images
set -a; source deploy/pilot/.image-digests.env; set +a
```

`pilot:images` records the local content IDs in the ignored `image-lock.json` and generates an ignored Compose override that removes build instructions. Push images to an approved registry and replace local content IDs with registry manifest digests before a remote deployment.

On a builder behind an intercepting proxy, provide the proxy settings and CA file to BuildKit:

```bash
export HTTP_PROXY=http://proxy.example:8080
export HTTPS_PROXY=http://proxy.example:8080
export PILOT_BUILD_CA_FILE=/path/to/proxy-ca.pem
npm run pilot:images
```

The image script resolves a host-only proxy name to an IPv4 address before invoking BuildKit, because build sandboxes do not consistently inherit the host DNS entry. The proxy URL is kept in memory and is not written to the image lock or build output.

The build runs images sequentially to bound peak memory use and uses the BuildKit frontend bundled with Docker, avoiding an extra frontend image pull. Set `PILOT_PRUNE_BUILD_CACHE=true` on a bounded VFS builder to discard intermediate layers after each final image is tagged. Generated secret files are readable by their non-root Compose bind mounts; their parent `deploy/pilot/secrets` directory remains mode `0700`.

The default dependency source is `https://registry.npmjs.org/`. During a registry outage, set `PILOT_NPM_REGISTRY` to an approved npm-compatible mirror and `PILOT_NPM_REPLACE_REGISTRY_HOST=always`; `npm ci` continues to enforce the committed lockfile and package integrity hashes.

Each service build retries transient registry failures three times by default while retaining the BuildKit cache. Use `PILOT_BUILD_ATTEMPTS` (1–10) and `PILOT_BUILD_RETRY_SECONDS` (0–60) to tune the bounded retry policy.

Builders that resolve approved base images ahead of time can set `PILOT_NODE_BASE_IMAGE`, `PILOT_PYTHON_BASE_IMAGE`, `PILOT_RUST_BASE_IMAGE`, and `PILOT_JULIA_BASE_IMAGE` to immutable local image IDs or approved registry digests. The defaults remain the version-pinned public tags. Record the resolved base digests with the release evidence; never substitute an unverified mutable tag.

The Julia worker loads packages and compiled code from the immutable `/opt/julia-depot` before consulting its writable `/tmp` scratch depot. This keeps read-only execution independent of executable temporary storage.

Image scanning passes configured proxy variables into the pinned Trivy container. Set `PILOT_SCAN_CA_FILE` (or reuse `PILOT_BUILD_CA_FILE`) when the scanner must trust an enterprise proxy CA.

After a clean-commit build, exercise every runtime kernel inside its matching read-only, non-root image with networking disabled, then generate per-image CycloneDX SBOMs and HIGH/CRITICAL vulnerability reports:

```bash
npm run pilot:verify-images
npm run pilot:rehearse-images
npm run pilot:scan-images
```

`pilot:verify-images` adapts the forbidden-path and reverse-runtime-file checks from Notations State Ledger commit `4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec`. Worker images use explicit runtime allowlists and fail verification if development evidence, tests, documentation, local configuration, or a required executed/read file is misplaced.

The full 44-script review and adaptation record is in [`docs/pilot/NOTATIONS-STATE-LEDGER-REVIEW.md`](../../docs/pilot/NOTATIONS-STATE-LEDGER-REVIEW.md).

The scan reports stay under the ignored `deploy/pilot/reports/` directory; the committed evidence contains their SHA-256 digests. Registry signatures still require the selected registry and signing identity.

## Install and start

For Cloudflare R2, follow [the R2 setup](../../docs/pilot/CLOUDFLARE-R2.md), then start the external-storage deployment without the local object-storage profile:

```bash
docker compose -f deploy/pilot/compose.yml -f deploy/pilot/compose.images.yml up -d postgres
docker compose -f deploy/pilot/compose.yml -f deploy/pilot/compose.images.yml --profile setup run --rm install
docker compose -f deploy/pilot/compose.yml -f deploy/pilot/compose.images.yml up -d
```

The local S3 rehearsal is optional and isolated behind `--profile local-object-storage`; it uses a pinned SeaweedFS S3 service and the immutable Node worker to create and verify the versioned, object-locked bucket. It is not a dependency of the app, workers, installation, backup, or recovery paths. Cloudflare R2 remains the production object-storage path.

The published port is `4317`. PostgreSQL, the outbox publisher, and Prometheus stay on the internal network. Workers additionally receive an egress network so they can reach the configured R2 endpoint. OIDC is the only accepted pilot identity. Legacy fixture-token APIs return `404` when `PILOT_DEPLOYMENT=true`.

## Storage

- PostgreSQL 16 retains coordination, tenant quotas, lineage, cost, audit, and outbox state.
- Row-level policies use `app.tenant_id`; worker and publisher identities have narrowly assigned bypass roles.
- Cloudflare R2 stores encrypted results. A named R2 Bucket Lock rule protects the `tenants/` prefix for the configured retention period.
- Every result is encrypted with AES-256-GCM before upload. The tenant prefix, plaintext digest, IV, and authentication tag are bound to the retained envelope.
- Host volumes require encrypted disks in the deployment environment. Application encryption does not replace host or managed-volume encryption.

R2 uses external bucket locks rather than S3 Object Lock headers. The application refuses an R2 configuration without `PILOT_OBJECT_RETENTION_POLICY_ID`, and `pilot:verify-r2` must observe an encrypted round trip plus rejected deletion before the storage gate passes.

## Operations

Run `npm run pilot:backup` for an encrypted PostgreSQL and object snapshot. Run `npm run pilot:restore -- BACKUP.tar.enc` for an isolated PostgreSQL restore rehearsal. The restore command never targets the live database.

Prometheus reads `/api/pilot/metrics` with a secret bearer token. Alerts cover dead letters, queue saturation, and the proposed monthly cost warning. Supply the metrics to the organization alert receiver before declaring operations ready.

`/api/pilot/live` reports process liveness without claiming storage readiness or authority. The container healthcheck uses `/api/pilot/health`, which returns ready only after PostgreSQL and object storage checks pass and returns `draining` after termination begins. The app has a 20-second drain interval inside a 30-second stop window. Worker services receive a 75-second stop window, longer than the declared 60-second maximum kernel timeout.

`pilot:restore` restores PostgreSQL on an isolated internal Docker network and uploads the object snapshot only to the separately credentialed recovery bucket. It verifies every ciphertext hash and publishes no ports. Keep its JSON receipt with the encrypted-backup manifest, R2 verification receipt, bucket-lock evidence, and final image lock.

The following checks can run independently once PostgreSQL is healthy:

```bash
npm run pilot:verify-isolation
npm run pilot:verify-postgres-restore
```

The first creates no persistent probe data. The second restores a fresh dump into an ephemeral database and never changes the live volume. Neither substitutes for the full encrypted object-store restore command.
