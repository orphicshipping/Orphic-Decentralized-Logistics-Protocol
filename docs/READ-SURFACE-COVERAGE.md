# Permissioned read-surface coverage

**Assessment:** 2026-10-27. **Source baseline:** `cce21ece6f62cc1d361e21f133ab2ae97b1d804c`. The original inventory below is a static baseline. The T14 verification update at the end records subsequent local implementation and actual PostgreSQL, S3-compatible storage and signed-route tests. Neither establishes a security certification or live deployment qualification.

**Latest verified read checkpoint:** schema `0009` implements the previously missing exact observation reads and bounded authenticated denial custody. The [schema `0009` closure update](#schema-0009-observation-and-denial-closure-update) records the current 19-test compiled HTTP proof, browser observations, gateway qualification and full encrypted-restore gate. Earlier baseline and schema `0008` findings below remain historical.

The existing authority path is verified OIDC identity → tenant/role and exact resource checks → retained object or PostgreSQL capability → hash-chained read receipt and audit. Extend that path. Do not make a second global grant registry, receipt writer, object browser or agent executor.

## Original baseline surface map

| Surface | Implemented path | Baseline status and limit |
| --- | --- | --- |
| `api` | Pilot twin, instruments, compute, state, package and reviewer routes | Wired, with the specific purpose/query/digest inconsistencies below. SQL runtime capabilities admit only enumerated purpose/resource pairs. |
| `ui` | Shared control panel, instrument workbench and governed geographic provider | They use authenticated API reads, then display locally. Receipts are recorded as `api`, not independently as `ui`. Tenant changes clear/abort the shared panel's prior scope. Imported JSON and synthetic/demo displays remain distinct. |
| `export` | `Export inspected JSON` in the shared panel | Copies the already loaded response to a local Blob; no fresh authorization/read or export receipt. Scene draft/GeoJSON/video exports are separate local-authoring/rendering operations. |
| `dossier` | Package manifest, reviewed delivery, correction and exact recipient notice | Durable API implementation exists. Delivery rechecks current grant/reviews and creates release custody; a notice stays available to its exact prior recipient after data-grant revocation. Receipts are currently `api`. |
| `graph` | Validated governed overlay inside a loaded twin projection; retained graph-producing compute results | Bounded data is available through its original API authorization. `get_governed_evidence` returns the already loaded overlay. There is no separate server graph query/export authority or graph-surface receipt. |
| `object` | `PilotObjectStore` inside credentialed controllers/supervisors; exact source/result loaders | Internal encrypted transport is implemented. No admitted raw retained-observation GET, arbitrary key listing, public object URL or object-surface user read is implemented. Observation API is POST-only. |
| `mcp` | Browser `payloadEarth.tools` / `invokeTool` view facade | No external MCP binding or transport is implemented. It can inspect/control the existing local presentation; it is not an authenticated server agent endpoint. The read enum alone does not implement MCP authorization. |

`src/governance/read.ts` declares all seven surface names and a filesystem `ReadGrant`/`ReadReceiptStore` prototype. Production imports only its `ReadSurface` type from `src/scaling/postgres.ts`; the executable grant/JSONL store is used by `tests/governed-state.test.ts`. It must not become an additional production authority merely because its API already exists.

The PostgreSQL table accepts the seven names, but baseline `record_read_receipt_v1` explicitly restricts `pilot_api` and `pilot_reviewer` to `surface='api'` and `decision='ALLOWED'`. Owner-session test writes to other surfaces do not establish runtime-role coverage. This also means denied reads currently lack a general runtime receipt path. A denied response is not evidence that a denial receipt was retained.

## Pilot GET API inventory

All evidence-serving pilot routes below authenticate a signed bearer token and require its tenant claim to equal `x-tenant-id`. Package roles vary by mode. Health/liveness and metrics are separate operational endpoints, not evidence reads.

| Route | Required role / query | Purpose and result custody at baseline |
| --- | --- | --- |
| `/api/pilot/twin` | `pilot:twin-read`; `projectionId` | Exact `twin-inspection`; validates retained tenant/projection/digest; records receipt + audit; returns projection and receipt headers. Duplicate/unknown query keys are ignored. |
| `/api/pilot/instruments` | `pilot:compute-read`; no query needed | Exact `instrumentation-catalog-inspection`; descriptive manifest with no execution authority; records receipt + audit and digest headers. All supplied query keys are ignored. |
| `/api/pilot/compute` | `pilot:compute-read`; `jobId`, optional `include=status/result` | Exact purpose selected from `compute-status` / `compute-result-inspection`; tenant job and retained completed result are checked; receipt + audit. Duplicate/unknown keys are ignored. See digest semantics below. |
| `/api/pilot/state` | `pilot:state-read`; exactly `entityId`, `validAt`, `knownAt` once each | Exact `temporal-state-inspection`; source references and unadmitted bitemporal state; receipt + audit + digest headers. Query shape is already strict. |
| `/api/pilot/packages?mode=manifest` | `pilot:package-write`; exactly mode/packageId/version | Exact `package-management`; immutable manifest, not raw content release; receipt + audit. |
| `/api/pilot/packages?mode=delivery` | `pilot:package-read`; exactly mode/grantId/deliveryId | Exact current grant purpose; recipient, expiry, revocation, corrections and current exact-action reviews rechecked. Reloads/hashes source contents, then repeats authorization under the shared locks before release. **This GET is a release effect.** |
| `/api/pilot/packages?mode=correction` | `pilot:package-write`; exactly mode/correctionId | Exact `package-correction-inspection`; proposed correction and per-release notice closure. Receipt + audit. |
| `/api/pilot/packages?mode=notice` | `pilot:package-read`; exactly mode/correctionId/deliveryId | Exact `package-correction-notice`; only the named recipient's correction metadata/acknowledgement, not replacement bytes. Receipt + audit. |
| `/api/pilot/review` | `pilot:review`; actionDigest | Uses reviewer-only DB identity. At baseline it ignores incoming purpose and extra/repeated query fields; records fixed `review-action-status`. Receipt is in body only; no receipt/digest/Vary headers. |
| `/api/pilot/metrics` | Constant-time service metrics token; no user OIDC surface | Prometheus aggregate job counts and per-tenant costs. Must remain outside browser/export/MCP credentials. No ordinary read receipt. |
| `/api/pilot/live` | None | Minimal process status, shadow mode and no authority. No evidence or read receipt. |
| `/api/pilot/health` | None | Dependency status only, bounded unavailable result; no source data. No evidence or read receipt. |
| `/api/pilot/review/health` | None | Reviewer DB dependency status only. No evidence or read receipt. |

The frontend Nginx gateway exposes exact twin/instrument/compute/observation/replay/acquire/state/package/shadow/review paths. It verifies the cookie session, replaces browser identity headers with the session token, forwards tenant/purpose and applies same-origin JSON controls to writes. Reviewer requests go to `reviewer:4318`, not the credentialed API service. Unknown API paths return 404. Operational `/health` checks identity middleware readiness and proxies the API dependency probe; `/live` is only Nginx liveness.

## Concrete gaps and classifications

### 1. Reviewer purpose and query intent are not checked

Baseline `src/app/api/pilot/review/route.ts` reads the first `actionDigest`, ignores the request's `x-read-purpose` and stores a fixed purpose. Missing or conflicting user intent can therefore be labelled as `review-action-status`. This is a confirmed source-level contract inconsistency. It is not a demonstrated role, subject or tenant bypass: signed `pilot:review` and PostgreSQL action scoping still apply.

Add the same exact purpose check used by the other controlled reads; reject unknown/duplicate query members; normalize the accepted hexadecimal digest consistently; supply `cache-control: no-store`, the auth/tenant/purpose `Vary`, receipt hash and explicitly defined result-digest headers. Test missing/wrong purpose, repeated digest and foreign tenant before claiming closure.

### 2. Several controlled routes silently accept ambiguous query shapes

Compute/twin/review use `URLSearchParams.get`, which selects the first repeated member. Instruments ignores all query data. State and package reads already reject extra/repeated members. There is no confirmed cross-tenant leak in the former routes, but a caller's apparent request and the served/receipted request can differ when fields are silently discarded.

Use one small typed query parser with per-route allowed/required keys and duplicate refusal. Preserve the existing compute compatibility: POST currently returns `Location: /api/pilot/compute?jobId=...`, and GET intentionally defaults omitted `include` to status. Either keep that optional field or update the producer and consumers together. Do not change accepted uppercase review digests unintentionally.

### 3. Digest names currently refer to different projections

They cannot be treated as a universal hash of complete HTTP response bytes:

- Compute `include=status` records `hashCanonical({job})` in its read receipt, but a succeeded job still emits `x-result-digest=storedJob.outputDigest`, naming an artifact absent from the status response.
- Compute `include=result` intentionally binds the retained result envelope, not the whole `{job,result}` response. `InstrumentApi.inspect` requires that header to match the job's retained output digest.
- Twin `x-projection-digest` binds the defined projection representation, excluding its self-digest field.
- State and package metadata bind their response projection. Package delivery header binds `bundle`, not the wrapper containing delivery/read receipts.
- Reviewer computes the status digest before adding the returned read receipt.

Keep artifact/projection identities intact. Introduce a separately defined exact response/export projection digest or a typed per-resource canonicalization policy. A generic export controller must not hash an arbitrary wrapper and call it the old artifact digest, or reuse the artifact digest as proof of status bytes.

### 4. Browser export is a local copy, not a fresh server export

`src/controlPanel/main.ts` creates the download from `result.value`, without refetching or recording a new read. A recipient can export an earlier delivered bundle after a server grant is revoked, because those bytes were already received. That is a missing explicit export policy/custody path, not proof that the server has served new bytes after revocation.

A server-backed export should reauthenticate, reread the same typed resource under its current checks, preserve its exact source identity and append an `export` receipt using the existing PostgreSQL authority. If the resource is a package release, current recipient/grant/reviews must run again; never substitute metadata-writer permission for recipient release permission. Preserve exact-action preview for a release even if the transport is GET. Deny or clearly label exports without a re-readable server resource. Local imported files and authored scene drafts are already user-held material and need separate labels rather than fabricated server read receipts.

No implementation can revoke a copy that was already delivered. Do not claim DRM or retroactive erasure as a benefit of fresh export checks.

### 5. Deployment fixture boundaries differ between services

The legacy catch-all `src/app/api/[...path]/route.ts` returns 404 only when `PILOT_DEPLOYMENT='true'`. The API app receives this flag through the shared pilot environment. The reviewer does not inherit that environment and lacks the flag at baseline, so its same Next image can still expose legacy fixture endpoints on its direct port. The legacy `/desk` server page also calls `loadDeskView()` without OIDC; this is synthetic/local fixture state, not proof of pilot PostgreSQL/customer disclosure.

Compose publishes `4317:4317` and `4318:4318` on all host interfaces. A direct caller can bypass the cookie gateway (pilot data APIs still demand their own JWT). Set the reviewer deployment fence explicitly, and remove or narrow host publication where only the gateway should be externally reachable. Do not promote fixture SSR/domain pages into authenticated workbench surfaces without an actual authenticated serving contract. This audit did not send network requests to either service.

### 6. New object/graph/agent surfaces need explicit serving contracts

`PilotObjectStore` verifies tenant-prefixed authenticated encryption and plaintext digests; it is not an end-user permission service. Never expose arbitrary `key`, prefix listing or caller-chosen tenant to it. A bounded retained-observation read should require the current authenticated tenant, exact observation ID and digest-addressed key, then validate the complete retained envelope. Reusing a completed compute result must retain its job/output binding. Existing helper functions already implement these checks.

The browser graph tool only returns the loaded bounded overlay. It does not perform a fresh graph query. An external agent binding should call the same typed, authenticated read boundary and record its surface/purpose; it must not gain access because a browser tool exists or because `mcp` appears in an enum.

## Minimal coherent implementation sequence

1. Centralize exact query/purpose and response-header policy for the existing production reads. Preserve their existing role, package-grant and reviewer-service ownership. Add negative route tests at those boundaries.
2. Add one typed retained-observation inspection path using the current object loader, current tenant identity and the current receipt/audit store. Accept exact immutable references, not storage paths.
3. Add fresh current-read export for the currently supported resource kinds. Keep artifact identity and response/export identity explicit. Preserve package release semantics and preview; enforce whatever extra export role/scope is chosen as policy, rather than assuming the surface label grants it.
4. Extend the existing PostgreSQL capability narrowly for the implemented non-`api` surfaces. A linked prior receipt can be provenance, never an authorization token. A new network read must re-run current authorization; old grants/receipts cannot bypass revocation. Keep reviewer recording under its own DB role.
5. Decide and implement bounded denied-read custody only for authenticated known tenant/subject scope, or label it as absent. Do not record unverified caller-supplied tenants as authoritative denials. Operational unauthenticated-request counters are separate from evidence receipts.
6. Connect graph and actual agent transports only after their typed resource selection and identity/receipt path exist. Keep browser-loaded graph inspection and local draft exports available without claiming those are external governed reads.

Useful acceptance cases: correct role/purpose; missing/wrong role; foreign JWT tenant/header mismatch; unknown/repeated query keys; exact observation ID/digest substitution; revoked package grant; expired/superseded action review; fresh export after revocation; content mutation; body-versus-artifact digest distinction; tenant A→B→A response invalidation; direct runtime SQL denial for unrelated surface/resource; reviewer attempts through the API DB identity; local-fixture routes disabled in both production service configurations; and real graph/agent transport only where implemented.

## Initial T14 checkpoint: schema `0008`

This section supersedes the baseline statuses only where explicitly described. Production changes belong to the coordinating implementation task; the read-surface audit contributed this document and the two focused test files.

| Surface | Current implemented boundary | Fresh evidence and remaining limit |
| --- | --- | --- |
| `api` | Shared typed read purposes and exact query keys for compute, twin, instruments, state and review; existing package mode rules retained. | Negative API scope/purpose tests are in `tests/read-policy-api.test.ts`. The focused surface suite also proves source role checks remain active. Compute status remains compatible with omitted `include`. |
| `ui` | `POST /api/pilot/read` accepts only typed source selectors, opens the original authenticated GET, then projects its fresh API receipt into the existing PostgreSQL receipt/audit chain. Reviewer reads use `POST /api/pilot/review/read` and the separate reviewer DB role. | Actual signed-route tests pass for catalogue, completed/status compute, temporal state, retained twin, package metadata and review status. Original terminal/workbench/twin GETs still record `api`; explicit staged surface reads record `ui`. Frontend wiring is a separate coordinator-owned check. |
| `export` | Requires `pilot:export` **and** the selected source's existing roles/grant checks. The server reloads the selected resource; request bodies cannot supply cached bytes, prior receipt hashes or arbitrary URLs. | Actual catalogue/result/package exports pass. Missing export or source roles fail. Revoked package grants deny a fresh export; injecting a previously delivered bundle or receipt hash fails closed. A historical copy already delivered to a browser cannot be recalled. |
| `dossier` | Typed manifest, delivery, correction and notice selectors delegate to existing package controllers. A delivery remains a release operation requiring its exact recipient, current grant and exact-action reviews. | Actual package manifest and reviewed recipient delivery pass. A recipient's read role does not grant package-management access. Revocation denies new network delivery/export bytes. Correction/notice semantics retain their existing product tests; the new suite does not repeat their full lifecycle. |
| `graph` | Exact retained completed compute result, with SQL contract allowlist `graph.import-graphify` / `graph.retrieve-bounded`. No arbitrary graph path or new graph authority. | Actual `graph.import-graphify` runs in the Node worker, retains its result, and passes a graph-surface read. A completed USGS extraction is accepted as an object but rejected as a graph. The browser's loaded overlay tool remains a separate local view facade. |
| `object` | Exact retained completed compute result through its original tenant-bound API loader. No caller-provided bucket, key, filesystem path or public storage URL. | Actual worker-result object reads pass; foreign tenants, missing compute role, status-only selectors and arbitrary object selectors fail. Direct raw retained-observation inspection remains unimplemented; observations are retained/verified and can be released through governed packages, not browsed by arbitrary storage key. |
| `mcp` | Bounded authenticated JSON-RPC/MCP POST profile at `/api/pilot/mcp`, protocol `2025-06-18`, with one `inspect_retained` tool. Requires `pilot:agent-read` plus existing selected-resource roles. | Actual initialize/initialized, tools/list, catalogue inspection, protocol/auth/purpose errors and linked MCP receipts pass. Accepted cancellation/unknown/no-ID tool notifications return `202` with no reply body, execution or read receipt. Unknown execution requests and package release arguments are refused; no job or agent release is created. Hosted agent connectivity, additional transports and a universal executor are not qualified. |

The surface extension uses schema `0008` and the existing `read_receipt` / `audit_log` tables. `project_read_receipt_v1` inherits the exact tenant, subject, resource, result digest and count from an **API** receipt created no more than ten seconds earlier. A derived surface receipt cannot be used as another API witness. Runtime API/reviewer roles cannot replace/delete receipts, and Node/Python/Rust/Julia worker, publisher and metrics logins cannot acquire the new read capability. Their role flags remain without superuser, role/database creation, inheritance or RLS bypass.

A source witness is provenance, not an authorization token. The private PostgreSQL helper may describe a recent historical delivery after its grant is revoked; it returns custody metadata only. Public surface requests always reopen the source GET and cannot submit that witness instead. The tests explicitly distinguish historical custody from permission to deliver new bytes. This preserves correction notices and delivery history without introducing another grant registry.

Digest meanings remain explicit: `x-result-digest` inherits the source's retained identity (a completed compute envelope, package bundle, twin projection or status/view digest); `x-response-canonical-digest` binds the actual JSON response. For MCP the latter binds the JSON-RPC envelope. A successful status read of a completed job binds the status view, not the job's stored artifact digest.

All three new POST controllers require an empty query string after verified authentication. Authenticated unknown/repeated query members fail before source reads or custody. Their resource scope is the closed typed JSON selector only. The gateway currently exposes MCP through its existing authenticated browser-session and same-origin JSON controls; a separate bearer-only public agent entry point is not established by these tests.

MCP applies a UTF-8 source budget of **6 MiB minus 4,096 bytes** before a projected surface receipt is created, reserving space for its bounded JSON-RPC ID, annotation and envelope. The final JSON-RPC response independently enforces the full **6 MiB** wire limit. The ordinary surface limit remains 6 MiB. `tests/read-policy.test.ts` covers the exact source/reserve boundaries and multibyte strings; the service-backed suite verifies malformed JSON maps to `-32700` while a valid but unsupported root request shape maps to `-32600`, both with HTTP 400. These remain `pilot-json` format errors for the other existing HTTP controllers.

The test-first review caught and the coordinating implementation corrected three concrete production faults: package delivery added an unsupported query member; an unsorted audit field list rejected all derived reads; and twin audit used the user's optional OIDC client identity instead of the configured API service identity. Positive and negative tests were rerun after these fixes. The nested audit helper now sees the newly recorded surface receipt, and each successful projection is checked for its exact source link and audit detail.

Local command, with private generated loopback fixture settings loaded and no compiled host required:

```bash
CLOSURE_PRODUCT_HTTP=false node --import tsx --test --test-concurrency=1 \
  tests/surface-read.test.ts tests/surface-read-api.test.ts
```

Result: **11 tests passed; zero failures, skips or cancellations**. This comprises four selector tests, six sequential service-backed subtests and their enclosing fixture test. PostgreSQL 16.10, S3-compatible storage, real OIDC signatures, runtime DB logins, isolated Node execution and encrypted retained bytes were exercised. The local R2-compatible fixture verifies AES-256-GCM envelopes, retention metadata and wrong-key rejection; it does **not** establish externally enforced Cloudflare bucket lock.

After the final backend build, the current combined suite was also run sequentially in both modes:

```bash
CLOSURE_PRODUCT_HTTP=false node --import tsx --test --test-concurrency=1 \
  tests/read-policy-api.test.ts tests/surface-read.test.ts tests/surface-read-api.test.ts
CLOSURE_PRODUCT_HTTP=true node --import tsx --test --test-concurrency=1 \
  tests/read-policy-api.test.ts tests/surface-read.test.ts tests/surface-read-api.test.ts
```

Both runs passed **12/12, with zero failures or skips**. HTTP mode exercised compiled Next API and reviewer processes with separate database identities. The updated suite includes the ordinary-user shadow audit regression, unknown/repeated queries on the new POST routes, malformed JSON `{` (`-32700`) versus root `[]` (`-32600`), and no-op notification handling. Required authorization/tenant/purpose `Vary` fields are checked as header members, preserving Next's additional routing fields. The compiled run completed in 11.36 seconds; its servers, generated databases and buckets were cleaned up before the broader database run.

Deployment source now binds API/reviewer host ports to loopback and sets `PILOT_DEPLOYMENT=true` on both services. Compiled controller behavior is covered above. Gateway, browser and recovery qualification retain their separate coordinator-owned evidence. Runtime denied-read receipts remain absent: forbidden responses are tested, but no durable denial record is claimed.

### Separate local qualification receipts

These reviewed artifacts extend the local picture without combining their different proof boundaries into a production certification:

| Evidence | Verified result | Boundary |
| --- | --- | --- |
| [Browser workflow](evidence/local-read-browser-2026-10-27.md) / [machine receipt](evidence/local-read-browser-2026-10-27.json) | 32 browser checks, 41 actual API requests, three downloads, zero uncaught page errors; retained catalogue has 99 declarations. | Current built frontend plus compiled API/reviewer, actual PostgreSQL and encrypted S3-compatible storage, with a loopback bearer relay. Separate from cookie/session gateway verification and physical/GPU/model qualification. |
| [Nginx gateway](evidence/local-read-gateway-2026-10-27.md) / [machine receipt](evidence/local-read-gateway-2026-10-27.json) | 140 actual gateway checks; exact routing, session/header replacement, origin/JSON/body limits, custody headers and loopback Compose configuration. | Pinned real gateway with synthetic session/application/reviewer peers; it does not independently establish actual OIDC or backend resource authorization. |
| [Frozen frontend image](evidence/local-read-frontend-image-2026-10-27.md) / [machine checkpoint](evidence/local-read-frontend-image-2026-10-27.json) | 362 build tests, zero failures/skips; non-root image, 35 packaged HTTP checks, five pinned models, and 140 gateway checks against the built image. | Qualifies the local frontend image and its 115 unchanged admitted inputs, packaged assets and gateway boundary; not the backend image or a live deployment. |
| [Recovery checkpoint](evidence/local-read-recovery-2026-10-27.json) | Passed source/restore boundaries for schema `0008`, 26 tables and all 99 exact contract identities. Four encrypted objects restored; repeated restore recognized all four duplicates. Read custody, lineage and least-privilege capabilities were preserved. | Disposable local database/object/journal recovery, including 18 API, five reviewer and two metrics capability functions. No live volume was modified; hosted backups, RPO/RTO under operational load and production recovery are not established. |

## Schema `0009` observation and denial closure update

This subsequent implementation closes the raw-observation inspection and authenticated-denial gaps identified above. It extends the original source retention, API roles, PostgreSQL receipt/audit chains and service identities. It adds no global grant registry, storage-key browser or resource-authority dispatcher.

| Aspect | Implemented and verified behavior |
| --- | --- |
| Exact observation inspection | `GET /api/pilot/observations` requires `pilot:observation-read`, purpose `observation-inspection`, and exactly one observation ID plus `sha256:` digest. Its tenant-prefixed encrypted object is reloaded and its retained envelope, source ID/digest and retention audit are checked. Caller-supplied storage paths and changed ID/digest references are refused. |
| Observation projection surfaces | The same exact reference is available through `ui`, `object`, `export` and the read-only MCP tool. Export additionally requires `pilot:export`; MCP additionally requires `pilot:agent-read`. A raw observation cannot be relabelled as a graph. Zero, null, absence, time intervals, coverage and conflicts survive inspection/export without admission or overwrite. |
| Observation digest meanings | `x-observation-digest` identifies the raw retained observation; `x-result-digest` is its digest without the `sha256:` prefix. `x-response-canonical-digest` binds the returned retained envelope, including its tenant and unadmitted authority fields. The existing source/surface receipt chain remains separate from these payload identities. |
| Authenticated denial custody | Refused public reads with HTTP 400, 403, 404, 409, 413 or 422 append a `DENIED` receipt and linked `read.denied` audit under the verified subject and matching tenant. All seven surfaces are implemented. Refused source reads inside the typed wrapper are suppressed only by a server-owned `WeakSet<Request>`; the outer requested surface records once. HTTP headers cannot activate that suppression. |
| Denial privacy | Denied rows contain a `read-requests/<digest>` resource, bounded policy purpose, null result digest/count and exact tenant/subject. Audit detail contains only error code, receipt hash, request digest, fixed route, status and surface. It does not copy raw query/body bytes, bearer tokens, source IDs, source contents or output digests. Missing/invalid identities and JWT/header tenant mismatches create no denial record. |
| Denial write authority | The storage append is private and ungranted to API, reviewer, worker, publisher and metrics roles. Public runtime receipt writers accept allowed reads only; a caller-set custom GUC cannot authorize a denial append. The bounded denial capability admits API routes only under the API role and reviewer routes only under the reviewer role. Workers and other service logins cannot acquire it. |
| Budgets and persistence failure | SQL serializes the existing receipt chain and caps denials at 120 per subject/minute and 1,200 per tenant/minute. Exhaustion returns HTTP 429 with `Retry-After: 60`. Inability to persist denial custody returns 503 with no source bytes or invented receipt. An audit-write failure rolls back the denial receipt in the same transaction. |
| MCP refusal semantics | An ordinary refused resource remains an HTTP 200 MCP `isError` result with its actual scoped `DENIED` headers and underlying refused status in the audit. Persistence outages and exhausted budgets propagate HTTP 503/429 instead of being hidden behind 200. Protocol HTTP 400/403 refusals retain bounded MCP denial custody when identity is valid; accepted notifications still execute no read and create no receipt. |

The test-first failure exercise found MCP converting a denial-persistence 503 into an HTTP 200 tool error. The coordinator corrected its status propagation. The same tests then verified both 503 persistence failures and real 429 budget exhaustion, including no extra receipt/audit writes and no source bytes.

With private loopback fixture settings loaded, the updated three-file direct suite passed **14/14**, zero failures or skips:

```bash
CLOSURE_PRODUCT_HTTP=false node --import tsx --test --test-concurrency=1 \
  tests/read-denial-boundaries.test.ts tests/read-policy-api.test.ts tests/surface-read-api.test.ts
```

After the current backend rebuild, the four-file HTTP suite passed **19/19**, zero failures or skips, in 25.11 seconds:

```bash
CLOSURE_PRODUCT_HTTP=true node --import tsx --test --test-concurrency=1 \
  tests/read-policy-api.test.ts tests/surface-read-api.test.ts \
  tests/read-denial-boundaries.test.ts tests/observation-read-custody.test.ts
```

The HTTP run used actual compiled API/reviewer processes, PostgreSQL, encrypted S3-compatible storage, signed OIDC identities and isolated Node computation. It recomputed denial and audit hashes, verified their links, exercised all seven denial surfaces and each runtime service login, and confirmed unchanged `ALLOWED` custody on refused requests. Fault injection revoked denial execution and separately rejected an audit insertion only inside disposable fixture databases. All grants/constraints were restored in cleanup, then every fixture database, bucket and child server was removed. Targeted ESLint passed for the three updated API/denial test files.

Current supplementary evidence is separate from those controller tests:

| Evidence | Verified result | Proof boundary |
| --- | --- | --- |
| [Observation browser receipt](evidence/local-observation-browser-2026-10-27.json) | 38 checks, 47 actual API requests, four downloads, 99 catalogue declarations and zero uncaught page errors. All earlier 32 checks remain, with exact observation export/MCP, null/zero/absence/interval/conflict preservation, visible and DB-verified digest-only refusal receipts, wrong-digest refusal and no tenant-mismatch receipt/data delta. | Current built frontend and compiled API/reviewer with real local PG/S3 and a bearer relay. Does not substitute for cookie/session gateway or model/hardware qualification. |
| [Public identity and observation gateway](evidence/local-security-observation-gateway-2026-10-27.md) / [machine receipt](evidence/local-security-observation-gateway-2026-10-27.json) | 191 actual pinned-Nginx checks and ten separate static guards, including exact observation GET/HEAD/POST routing, session-check path denial, stripping credential response headers from public identity paths, original source query/purpose forwarding and existing custody/origin/body/framing checks. | Real gateway with synthetic identity/application/reviewer peers. Qualifies routing/header/configuration behavior; not actual OIDC verification, backend payload authorization or a rebuilt product image. |
| [Complete encrypted-restore qualification](ENCRYPTED-RESTORE-QUALIFICATION.md) / [machine receipt](evidence/local-encrypted-restore-gate-2026-10-27.json) | Seven checks passed without skips. An intact schema `0009` archive retained all 99 exact contract identities, 19 API, six reviewer and two metrics capabilities. Missing native contract versions, revoked projection access, leaked receipt-table access and disabled temporal RLS each refused before object import or a passing receipt. | Actual complete decrypt/restore/import/journal path on newly generated local Docker resources, with source ACLs restored into an unprivileged fixed owner. The fixture contains one encrypted partial object and one journal event; it does not qualify a completed worker result, production image set, live R2/IAM, PITR or operational RPO/RTO. |

T14's bounded local contract is implemented and exercised across all seven declared surfaces: exact current source authorization, linked allowed custody and digest-only authenticated refusal custody. A `ui`, `export`, `dossier`, `graph`, `object` or `mcp` label never supplies a missing source role or an expired package grant. Existing browser GETs retain their `api` identity; explicit fresh surface requests add the selected surface. Imported files, authored scene exports and already delivered copies remain user-held material without invented server custody.

The schema `0008` image and recovery receipts in the earlier table retain their original versions and input hashes; the separate schema `0009` encrypted-restore receipt above does not relabel them. Its successful ACL/isolation recovery also does not establish a rebuilt coherent six-image release. Hosted agent entry points beyond the existing browser-session gateway, additional MCP transports and physical model/hardware qualification remain outside this bounded read profile.

## Evidence boundary

The original inventory was source/configuration review only. The subsequent checkpoints added the actual local executions described above against disposable services and synthetic evidence. They did not admit operational decisions, establish source rights, deploy a live service, or qualify physical performance. Exact raw observation inspection and bounded authenticated denial custody are now implemented and service-tested; earlier statements that they were absent refer only to their labelled historical checkpoints. Each image, browser, gateway and recovery receipt retains its own source version and proof scope.
