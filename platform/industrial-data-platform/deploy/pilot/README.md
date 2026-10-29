# Commercial pilot deployment

This package deploys a single-corridor, single-commodity shadow pilot. It cannot book freight, admit observations, or deliver a customer decision. The append-only journal remains the only evidence authority.

## Build and lock images

```bash
cp deploy/pilot/.env.pilot.example deploy/pilot/.env.pilot
set -a; source deploy/pilot/.env.pilot; set +a
PILOT_TWIN_OIDC_CLIENT_SECRET_FILE=/secure/path/twin-client-secret \
  scripts/create-pilot-secrets.sh
set -a; source deploy/pilot/.env.pilot; set +a
npm run pilot:images
set -a; source deploy/pilot/.image-digests.env; set +a
```

`pilot:images` builds ten internal images and pins the session-cache vendor image. One `pilot.image-lock.v3` inventory binds all eleven roles and every service, including inactive maintenance profiles, to a clean source commit, critical configuration hashes and the Linux/amd64 platform. It publishes the ignored image environment and build-free overlay first, then the lock. Launch preflight refuses interrupted or mixed generations. These local image IDs do not establish registry publication or remote deployment qualification.

Backup, restore, composed rehearsal and local attestation require the schema declared by the source owner in `SCALE_SCHEMA_VERSION`. Application, driver and attester commits may differ while that schema remains compatible. Historical receipts retain their original schema; checking them requires their matching source and does not rewrite them into a later release.

Register the exact `${PILOT_TWIN_PUBLIC_URL}/oauth2/callback` URI with the identity provider before startup. The supplied client-secret file is copied into the pilot secret directory; it is never accepted through a Vite variable or written to an image. The identity provider must issue API access tokens with the configured pilot audience, tenant claim, and `pilot:twin-read` role. `twin_cookie_secret` signs the Secure HttpOnly browser ticket. OAuth tokens stay in the memory-only `twin-auth-session` service on its dedicated internal network, so a browser never stores token material and a session-service restart safely signs everyone out.

On a builder behind an intercepting proxy, provide the proxy settings and CA file to BuildKit:

```bash
export HTTP_PROXY=http://proxy.example:8080
export HTTPS_PROXY=http://proxy.example:8080
export PILOT_BUILD_CA_FILE=/path/to/proxy-ca.pem
npm run pilot:images
```

The image script resolves a host-only proxy name to an IPv4 address before invoking BuildKit, because build sandboxes do not consistently inherit the host DNS entry. The proxy URL is kept in memory and is not written to the image lock or build output.

The build runs images sequentially to bound peak memory use. Builds use Docker's bundled BuildKit frontend except the Julia worker, whose precise `COPY --exclude` requires the stable `docker/dockerfile:1.19.0@sha256:b6afd42430b15f2d2a4c5a02b919e98a525b785b1aaff16747d2f623364e39b6` frontend. Its digest is a build-tool input retained in the source-controlled Dockerfile and Julia packaging receipt; the clean-source gate checks that Dockerfile against its committed Git blob. This permits one final vendor copy without an additional large VFS filtering layer. On VFS builders, reserve space for image layers and container copies before building or rehearsing. This script never prunes unrelated caches, images or volumes. Generated secret files are readable by their non-root Compose bind mounts; their parent `deploy/pilot/secrets` directory remains mode `0700`.

The default dependency source is `https://registry.npmjs.org/`. During a registry outage, set `PILOT_NPM_REGISTRY` to an approved npm-compatible mirror and `PILOT_NPM_REPLACE_REGISTRY_HOST=always`; `npm ci` continues to enforce the committed lockfile and package integrity hashes.

Each service build retries transient registry failures three times by default while retaining the BuildKit cache. Use `PILOT_BUILD_ATTEMPTS` (1–10) and `PILOT_BUILD_RETRY_SECONDS` (0–60) to tune the bounded retry policy.

Build input overrides must retain the exact content digest declared in the source-controlled Dockerfile. A registry mirror may change the repository name while keeping that digest; a local image ID also needs an inspected matching repository digest. Mutable tags and different content pins are refused before building. All eight checked defaults are exported explicitly so an implicit Compose `.env` file cannot replace them.

The Julia worker loads packages and compiled code from the immutable `/opt/julia-depot` before consulting its writable `/tmp` scratch depot. This keeps read-only execution independent of executable temporary storage.

Julia runtime packaging omits four whole upstream development trees: `share/julia/base/JuliaSyntax/docs`, `share/julia/stdlib/v1.13/Tar/test`, and `share/julia/test` under `/usr/local/julia`, plus `packages/PrecompileTools/QUxvR/docs` under `/opt/julia-depot`. These contain documentation, benchmark and distribution-test environments rather than the two fixed application projects. The vendor mount remains complete during dependency installation and precompilation. Libraries, compiled caches, standard-library source (including `Test`), runtime help, application manifests and upstream licenses remain. `/usr/local/share/orphic/julia-runtime.json` records exact omitted tree digests and the retained file bytes, modes, ownership, links and license inventory; `pilot:verify-images` checks that inventory using the clean checkout's verifier as the kernel UID. Image runtime and security qualification must still pass for the resulting source-bound image.

Image scanning inherits container proxy settings from the Docker client's configuration; those addresses must resolve inside containers. Set `PILOT_SCAN_CA_FILE` (or reuse `PILOT_BUILD_CA_FILE`) when the scanner must trust an enterprise proxy CA.

The scanner runs with the invoking POSIX UID:GID and uses a fixed 4 GiB tmpfs ceiling for advisory downloads, Docker image exports and analysis. Its cache and reports remain in caller-owned directories with mode `0700`; the retained advisory database occupies the separate cache mount. The scratch ceiling allows the reviewed Julia image export to exceed 1.3 GB while keeping temporary storage bounded.

After a clean-commit build, exercise every runtime kernel inside its matching read-only, non-root image with networking disabled, then generate per-image CycloneDX SBOMs and HIGH/CRITICAL vulnerability reports:

```bash
npm run pilot:verify-images
npm run pilot:rehearse-images
npm run pilot:scan-images
```

The direct Node fixture rehearsal can validate catalog coverage on the host, but only `pilot:rehearse-images` executes each runtime through its locked container image. Retain the multi-runtime image receipt with the exact image lock used for deployment.

`pilot:verify-images` adapts the forbidden-path and reverse-runtime-file checks from Notations State Ledger commit `4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec`. Worker images use explicit runtime allowlists and fail verification if development evidence, tests, documentation, local configuration, or a required executed/read file is misplaced.

The full 44-script review and adaptation record is in [`docs/pilot/NOTATIONS-STATE-LEDGER-REVIEW.md`](../../docs/pilot/NOTATIONS-STATE-LEDGER-REVIEW.md).

The scan reports stay under the ignored `deploy/pilot/reports/` directory; the committed evidence contains their SHA-256 digests. Registry signatures still require the selected registry and signing identity.

## Install and start

Use `pilot:compose` and the supplied maintenance scripts for a sealed local release. Set `PILOT_COMPOSE_PROJECT` to an explicit local project, then export it for maintenance commands. The historical default project name is refused. Preflight verifies source, all image IDs, generated environment/overlay, critical files and the effective Compose configuration; maintenance also refuses containers from another image generation. It does not grant source rights, scientific validation, deployment approval or physical action authority.

For Cloudflare R2, follow [the R2 setup](../../docs/pilot/CLOUDFLARE-R2.md), then start the external-storage deployment without the local object-storage profile:

```bash
npm run pilot:compose -- --project "$PILOT_COMPOSE_PROJECT" -- up -d postgres
npm run pilot:compose -- --project "$PILOT_COMPOSE_PROJECT" --profile setup -- run --rm install
npm run pilot:compose -- --project "$PILOT_COMPOSE_PROJECT" -- up -d
```

The local S3 rehearsal is optional and isolated behind `--profile local-object-storage`; it uses a pinned SeaweedFS S3 service and the immutable Node worker to create and verify the versioned, object-locked bucket. It is not a dependency of the app, workers, installation, backup, or recovery paths. Cloudflare R2 remains the production object-storage path.

Start and complete local bucket initialization before installing the pilot or starting workers:

```bash
npm run pilot:compose -- --project "$PILOT_COMPOSE_PROJECT" --profile local-object-storage -- up -d minio
npm run pilot:compose -- --project "$PILOT_COMPOSE_PROJECT" --profile local-object-storage -- run --rm minio-init
```

The local object server reads `object_server_identity`, generated from the existing object key files and configured bucket. Its identity has `Admin:BUCKET` authority for that one bucket; it does not accept anonymous or mismatched credentials. Existing identity drift is refused until an explicit key/bucket migration. The local object server uses only the internal backend network; its loopback port remains available for host-side rehearsal without creating a second container interface.

The platform API remains published on `4317` for controlled API clients. The browser twin binds `127.0.0.1:4320` for an approved TLS terminator and authenticates every UI and projection request through the pinned `twin-auth` OIDC gateway. PostgreSQL, the outbox publisher, and Prometheus stay on the internal network. Credential-bearing worker supervisors receive the database and R2 networks needed for custody. Each supervisor dispatches over a dedicated Unix-domain socket volume to a separate executor container with no secrets and `network_mode: none`. Executors are single-job services with read-only roots and runtime-specific CPU, memory, and process caps. A root-only bootstrap creates the supervisor-owned socket, then drops irreversibly to a distinct runtime identity with zero effective capabilities before accepting a request; kernel code cannot open or replace the socket. OIDC is the only accepted pilot identity. Legacy fixture-token APIs return `404` when `PILOT_DEPLOYMENT=true`.

## Storage

- PostgreSQL 16 retains coordination, tenant quotas, lineage, cost, audit, and outbox state.
- Row-level policies use `app.tenant_id`; worker and publisher identities have narrowly assigned bypass roles.
- Cloudflare R2 stores encrypted results. A named R2 Bucket Lock rule protects the `tenants/` prefix for the configured retention period.
- Every result is encrypted with AES-256-GCM before upload. The tenant prefix, plaintext digest, IV, and authentication tag are bound to the retained envelope.
- Host volumes require encrypted disks in the deployment environment. Application encryption does not replace host or managed-volume encryption.

R2 uses external bucket locks rather than S3 Object Lock headers. The application refuses an R2 configuration without `PILOT_OBJECT_RETENTION_POLICY_ID`, and `pilot:verify-r2` must observe an encrypted round trip, atomic conditional creation, and rejected deletion before the storage gate passes.

## Governed observation and compute intake

An OIDC access token with the configured audience, authenticated tenant claim, and `pilot:observation-retain` role can submit one Observation at a time to `POST /api/pilot/observations`. The body is exactly `{ "observation": { ... } }`; the Observation needs a bounded `id`. The service supplies the tenant custody fields, digest, content-addressed key, `UNADMITTED` standing, and `authoritative: false`. It refuses cross-tenant identities and stronger authority claims anywhere in the submitted object. The response's `observationId` and `observationDigest` form the source-evidence binding used by covariance, affine-reconciliation, and system-graph requests to `POST /api/pilot/compute` with the separate `pilot:compute` role.

Settlement compute is admitted to a non-leaseable staged row before its decision envelope is written. Only the exact immutable envelope digest can activate that row. A failed object write therefore cannot reach a worker, and repeating the same idempotency key resumes retention and activation. Staged rows count toward the tenant's queue quota. Observation retention and compute results remain evidence and derived products; neither endpoint admits canonical state or authorizes an operational decision.

## Operations

For a disposable loopback-only recovery exercise independent of the full image set, run `npm run pilot:rehearse-recovery -- /tmp/receipt.json` with the local test service settings described in [the local completion log](../../../../docs/LOCAL-COMPLETION.md). It restores a real completed job, encrypted objects and journal into fresh resources. `npm run pilot:release-check` separately refuses a stale, incomplete or unavailable image set; a recovery pass never overrides that gate.

Run `npm run pilot:backup` for an encrypted PostgreSQL, encrypted-object, and authoritative-journal snapshot. The journal snapshot validates its hash chain and every retained content-addressed blob before it enters the encrypted archive. Run `npm run pilot:restore -- BACKUP.tar.enc` for an isolated PostgreSQL, object, and journal verification rehearsal. The restore command never targets the live database or journal volume.

Recovery requires the journal-complete backup format. Older PostgreSQL-and-object-only archives are rejected because they cannot re-establish the evidence authority.

Prometheus reads `/api/pilot/metrics` with a secret bearer token. Alerts cover dead letters, queue saturation, and the proposed monthly cost warning. Supply the metrics to the organization alert receiver before declaring operations ready.

`/api/pilot/live` reports process liveness without claiming storage readiness or authority. The container healthcheck uses `/api/pilot/health`, which returns ready only after PostgreSQL and object storage checks pass and returns `draining` after termination begins. The app has a 20-second drain interval inside a 30-second stop window. Worker supervisors receive a 75-second stop window, longer than the declared 60-second contract deadline. The supervisor and executor each enforce the deadline. Every runtime kernel runs in a lease-free subprocess with TERM-to-KILL process-group escalation, so synchronous or signal-resistant work cannot block the credential-bearing supervisor or executor indefinitely.

For the browser twin, `/live` is Nginx-only liveness. Its `/health` endpoint requires both `twin-auth/ready` and the platform `/api/pilot/health`; `twin-auth` itself requires its isolated session service. An absent session gateway can no longer pass readiness while every browser request fails. The gateway keeps OAuth tokens out of JavaScript and browser storage and overwrites any browser-supplied authorization header before the platform request.

`pilot:restore` restores PostgreSQL on an isolated internal Docker network, verifies the copied journal without mounting the live journal volume, and uploads the object snapshot only to the separately credentialed recovery bucket. It refuses the source endpoint-and-bucket pair, verifies every ciphertext hash, publishes no ports, and reports restored and duplicate object counts from the actual import receipt. Every succeeded compute result is reread from the target under a bounded byte budget, authenticated with the configured object-encryption key, and checked against its restored tenant/job/contract/version and canonical-newline digest before a receipt can pass. Current digest-addressed keys take precedence over retained legacy keys; a corrupt current result cannot fall back to a legacy copy. The `computeRecovery` witness binds these reads to the backup checkpoint, exact snapshot and recovery bucket and is mandatory for v6 release custody and local attestation. Keep its JSON receipt with the encrypted-backup manifest, R2 verification receipt, bucket-lock evidence, and final image lock.

The following checks can run independently once PostgreSQL is healthy:

```bash
npm run pilot:verify-isolation
npm run pilot:verify-postgres-restore
```

The first creates no persistent probe data and behaviorally exercises a bounded subset of the RLS surface; it does not prove every schema `0006` policy. The second restores a fresh dump into an ephemeral database, requires the current schema (`0013`, at least 35 `scale_runtime` tables), all four named workflow tables with their exact tenant policies, and the current transformation catalog, and never changes the live volume. Neither substitutes for the full encrypted object-store restore command. Retain new receipts after every schema or catalog change; earlier receipts do not qualify the current source tree.

Schema `0006` also adds [durable temporal claims and reconstruction](../../../../docs/DURABLE-TEMPORAL-STATE.md). `POST /api/pilot/state` requires `pilot:state-write` and verified retained sources. `GET /api/pilot/state` requires `pilot:state-read`, exact valid-at/known-at parameters and the `temporal-state-inspection` read purpose. The server supplies recording time; claims remain unadmitted. Rerun the pilot installer before using these routes.
