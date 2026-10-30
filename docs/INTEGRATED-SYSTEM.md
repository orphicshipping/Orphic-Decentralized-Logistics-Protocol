# Orphic integrated real-time system

> Component clarification, 29 October: the geographic renderer is read-only. The integrated control panel can submit exact compute/review/workflow requests; server-side roles and existing services remain the authority. See [current operating map](CURRENT-STATE.md).

This repository now preserves both original Git histories and mounts the governed Industrial Data Platform at `platform/industrial-data-platform`. The root application is the read-only system twin and control panel. The mounted platform remains the evidence, computation, storage, review, and delivery boundary.

```mermaid
flowchart LR
  S[Partial source observations] --> L[Governed evidence and state ledger]
  L --> C[Versioned compute contracts]
  C --> P[UNADMITTED projection envelope]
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
- The envelope binds tenant, projection ID, source digest, authority label, generated time, the full snapshot, and declared per-entity state with a canonical SHA-256 digest. Projection IDs use the same 2–128 character `[A-Za-z0-9][A-Za-z0-9_.-]+` grammar in the producer, API, and browser.
- The browser recomputes that digest, validates every world record, requires complete state coverage, and refuses mismatched response headers.
- `UNADMITTED` remains visible as an authority label. Rendering does not promote it.
- The current retention path refuses `ACCEPTED_PROJECTION`. A future accepted projection must be produced by a tenant-bound, non-revoked review workflow rather than a caller-supplied label.

## Runtime configuration

The default remains the deterministic synthetic provider. The production image selects the governed provider at build time:

```text
VITE_TWIN_PROVIDER=platform
VITE_PLATFORM_TWIN_URL=/api/pilot/twin
VITE_TWIN_TENANT_ID=<non-secret tenant identifier>
VITE_TWIN_PROJECTION_ID=current
VITE_TWIN_SESSION_MODE=gateway-session
```

The release topology includes a digest-pinned OAuth2 Proxy as a same-origin OIDC session gateway. OAuth tokens stay in an ephemeral Redis session store on a dedicated internal Docker network; the browser receives only an opaque, Secure, HttpOnly, SameSite session ticket. Nginx checks that session with `auth_request`, captures the access token on the internal subrequest, discards browser-supplied identity headers, and injects the verified access token only while proxying `/api/pilot/twin` to the platform API. The JavaScript bundle cannot read or store that token. Restarting the ephemeral session service signs users out rather than persisting identity material.

The identity-provider client must issue an access token whose issuer, API audience, tenant claim, and roles satisfy the platform verifier. Configure the HTTPS callback as `<PILOT_TWIN_PUBLIC_URL>/oauth2/callback`. The committed pilot binds port 4320 to loopback; terminate public TLS at an approved edge proxy. Secure `__Host-` cookies intentionally do not work through a raw HTTP public endpoint.

The runtime callback mode remains available for an embedding that already owns a secure OIDC client:

```ts
globalThis.orphicRuntimeAuthentication = Object.freeze({
  getAccessToken: async () => oidcSession.getAccessToken(),
});
```

Set `VITE_TWIN_SESSION_MODE=runtime-token` for that embedding. `getAccessToken` is called for each request, and a missing or malformed callback fails startup. The Compose release uses `gateway-session`; it does not install this callback. Do not place access tokens in `VITE_*` variables, URLs, source, local storage, or session storage.

`/live` reports only Nginx process liveness. `/health` first requires the OIDC proxy's `/ready` response and then proxies the platform's dependency-aware health endpoint. Missing identity configuration, unavailable identity middleware, unavailable PostgreSQL, or unavailable object storage therefore keeps the twin unready.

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

Create a JSON draft containing `tenantId`, `projectionId`, `sourceDigest`, `generatedAt`, `authority: "UNADMITTED"`, `stateMode`, the explicit `spatialReference`, a valid world `snapshot`, and exactly one state record for every node, route, and flow, then run from the mounted platform:

```bash
PILOT_TENANT_ID=pilot-huron-south \
PILOT_TWIN_RETAINED_BY=operator-subject \
npm run pilot:retain-twin -- ./projection-draft.json
```

The command creates the canonical envelope and digest, encrypts and retains it through the configured MinIO/S3/R2 adapter, and records the retention audit event. Existing immutable keys accept only identical bytes.

## Local topology

The platform Compose file now includes the loopback-bound `twin` on port `4320` and its `twin-auth` OIDC session gateway, alongside the app on `4317`, reviewer on `4318`, PostgreSQL, object storage, workers, outbox, and monitoring. The existing pilot secrets and image-digest gates still apply. Synthetic mode can run independently with `npm run dev` at the repository root.

Real operational use remains blocked until hosted identity, storage, signed images, source rights, recovery evidence, named operators, and approved decision thresholds exist.

The reviewed research basis and the staged path from supervised sensing to bounded fleet autonomy are documented in [OMNIMODAL-AUTONOMY-RESEARCH-APPLICATION.md](./OMNIMODAL-AUTONOMY-RESEARCH-APPLICATION.md).

Five original logistics, fleet, booking-integrity, explanation and camera-ground kernels extend the governed computation path. Their contracts, retained request custody, provider adapters, validation and explicit limits are documented in [OPERATIONS-DONOR-INTEGRATION.md](./OPERATIONS-DONOR-INTEGRATION.md).

Five further truck-replay, Graphify-import, framed-transform, environmental-exposure and evidence-table kernels, plus optional retained-result reports, extend that same path. See [SCIENTIFIC-SIMULATION-INTEGRATION.md](./SCIENTIFIC-SIMULATION-INTEGRATION.md) for their actual capabilities and native Julia execution limits.

Spectral indices, WGS84/ECEF/ENU, local ordinary kriging, movement-event evidence and bounded resource-aware routing add five more operations. Their contracts, provider adapters, source custody and limits are documented in [GEOSPATIAL-ROUTING-INTEGRATION.md](./GEOSPATIAL-ROUTING-INTEGRATION.md).

Imagery candidate screening, RTKLIB solution exports, Turf geofences and actual Proj4 projections add four further operations. Exact package pins, corrected production rehearsal lineage and spatial/time/rights limits are documented in [IMAGERY-GNSS-SPATIAL-TOOLKIT.md](./IMAGERY-GNSS-SPATIAL-TOOLKIT.md).

The [built-in instrumentation integration](./CONTROL-PROTOCOL-INTEGRATION.md) adds twenty-two local methods and composition contracts over the same retained-request, worker and evidence boundary. The [29-system register](./CONTROL-PROTOCOL-INTEGRATION-REGISTER.md) records pinned source identity, local bindings and the distinction between bounded implementations and remaining upstream capabilities.

The [retained instrument workbench](./RETAINED-INSTRUMENT-WORKBENCH.md) connects oscillator playback, explicit exchange inspection/mapping, named calibrated and identified-design workflows, and fresh durable replay to a shared browser inspection and review surface. Its catalogue, evidence and compute APIs use the existing tenant, role, custody and audit boundaries.

The [local acquisition integration](./LOCAL-ACQUISITION-INTEGRATION.md) adds reviewed NOAA/USGS payload capture and extraction, plan/checkpoint candidates, source-intent matching, explicit observation tables and covariance, instrument-batch projection and correction-impact tracing. Exact source-archive coverage and remaining provider/native boundaries are recorded alongside it.

The [native manifold, topology, dynamics, fleet and telemetry integration](NATIVE-DOMAIN-INTEGRATION.md) extends the same compute and retained-result workbench with ten bounded methods and explicit uploaded-source custody.

The [native freight, carrier, facility and maritime integration](FREIGHT-MARITIME-INTEGRATION.md) adds nine bounded methods, retained SAFER HTML capture and a derived facility preview through the same workbench.
