# Orphic integrated real-time system

This repository now preserves both original Git histories and mounts the governed Industrial Data Platform at `platform/industrial-data-platform`. The root application is the read-only system twin and control panel. The mounted platform remains the evidence, computation, storage, review, and delivery boundary.

```mermaid
flowchart LR
  S[Partial source observations] --> L[Governed evidence and state ledger]
  L --> C[Versioned compute contracts]
  C --> P[UNADMITTED or accepted projection envelope]
  P --> O[Encrypted tenant object storage]
  I[OIDC identity and tenant] --> A[Authenticated twin read API]
  O --> A
  A --> R[Hash-chained read receipt and audit event]
  A --> T[Read-only globe and operations dashboard]
  T --> H[Human inspection and held decisions]
  H -. separate exact-action review .-> L
```

## Authority boundary

- The browser never writes canonical evidence, admits observations, executes jobs, or approves actions.
- The platform route requires a verified `pilot:twin-read` role, the token tenant must match `x-tenant-id`, and the exact read purpose must be `twin-inspection`.
- Projections are immutable encrypted objects under `tenants/<tenant>/twin/projections/<projection>.json`.
- The envelope binds tenant, projection ID, source digest, authority label, generated time, the full snapshot, and declared per-entity state with a canonical SHA-256 digest.
- The browser recomputes that digest, validates every world record, requires complete state coverage, and refuses mismatched response headers.
- `UNADMITTED` remains visible as an authority label. Rendering does not promote it.

## Runtime configuration

The default remains the deterministic synthetic provider. The production image selects the governed provider at build time:

```text
VITE_TWIN_PROVIDER=platform
VITE_PLATFORM_TWIN_URL=/api/pilot/twin
VITE_TWIN_TENANT_ID=<non-secret tenant identifier>
VITE_TWIN_PROJECTION_ID=current
```

The supplied Nginx configuration serves the static control panel and proxies `/api/pilot/twin` to the platform application. Deploy an OIDC-aware access gateway in front of the twin so requests carry a short-lived bearer token; the browser bundle contains no service token or object-store credential.

The normal release image uses `deploy/twin/Dockerfile`, which installs the exact
lockfile in digest-pinned Node and Nginx stages and copies only the compiled
output into the unprivileged runtime image. An air-gapped or split CI pipeline
can build the same runtime layer after a separately verified `npm run build`:

```bash
docker build -f deploy/twin/Dockerfile.prebuilt -t orphic-real-time-twin:prebuilt .
```

`Dockerfile.prebuilt` accepts only the generated `dist` directory and the pinned
Nginx base. The producing build must retain its lockfile, source commit, build
environment, and artifact digest in CI provenance.

## Retaining a projection

Create a JSON draft containing `tenantId`, `projectionId`, `sourceDigest`, `generatedAt`, `authority`, `stateMode`, the explicit `spatialReference`, `snapshot`, and complete `stateRecords`, then run from the mounted platform:

```bash
PILOT_TENANT_ID=pilot-huron-south \
PILOT_TWIN_RETAINED_BY=operator-subject \
npm run pilot:retain-twin -- ./projection-draft.json
```

The command creates the canonical envelope and digest, encrypts and retains it through the configured MinIO/S3/R2 adapter, and records the retention audit event. Existing immutable keys accept only identical bytes.

## Local topology

The platform Compose file now includes `twin` on port `4320`, alongside the app on `4317`, reviewer on `4318`, PostgreSQL, object storage, workers, outbox, and monitoring. The existing pilot secrets and image-digest gates still apply. Synthetic mode can run independently with `npm run dev` at the repository root.

Real operational use remains blocked until hosted identity, storage, signed images, source rights, recovery evidence, named operators, and approved decision thresholds exist.
