# Orphic Systems operating workspace

> Current overlay, 29 October: catalogue/schema/image counts below are historical; [current source inventory](CURRENT-CAPABILITY-INVENTORY.json) owns the active counts. Raw observation reads and bounded denial custody are implemented (see [read surfaces](READ-SURFACE-COVERAGE.md)). The fixed terminal also stages acquisition, workflow and disposition requests through existing authenticated APIs; UI confirmation grants no server authority. See [current implementation](DOCUMENTATION-IMPLEMENTATION-2026-10-29.md).

> Inventory scope: counts and qualification labels below retain their stated historical baseline. The current source catalogue is **107 definitions / 108 bindings**, with 104 Node methods, nine enabled capability-job semantic profiles and 98 unresolved adapters. The [resin shipment increment](RESIN-SHIPMENT-ASSESSMENT.md) and [coupled molding-readiness increment](COUPLED-MOLDING-OPERATING-MODEL.md) have their own bounded verification scope. Use the [governed platform](GOVERNED-COMPUTATIONAL-PLATFORM.md) for current boundaries and the [25-finding follow-up](SUPPLIED-AUDIT-REMEDIATION-2026-10-28.md) for the earlier hardening verification and open hosted/release controls.

The [economic scenario and operational-record increment](GOVERNED-ECONOMIC-SCENARIOS.md) adds five bounded methods and extends fresh acceptance to 16 distinct jobs per run; its new evidence must be read separately from prior checkpoints.
The root application is one persistent control panel. It keeps the existing geographic twin, scene workspace, industrial review and instrument visualizations, and adds a shared bounded terminal for authenticated data and operations. It uses the current intake, ledger, compute queue, retained result, review and release mechanisms.

The uploaded archive is exactly the earlier `4ed1877` tree. It contributed no unique files; the accumulated local checkout retains its subsequent commits and source changes. See [comparison](UPLOADED-SYSTEM-COMPARISON.md).

## System graph and completion key

**L** = implemented and locally exercised for the documented bounded contract. **P** = broader operational integration or qualification remains partial. **U** = uninspected/unverified source or runtime. These labels do not grant scientific validity, commercial rights or physical operating authority.

```mermaid
flowchart TD
    UI["L · Shared control panel / bounded command terminal"]
    GEO["L · Geographic twin / retained projection or labelled synthetic view"]
    SCENE["L · Existing 3D scene and industrial review tools"]
    METHODS["L · 99 method declarations / instrument inspector"]
    API["L · Exact same-origin API routes / OIDC tenant roles / read purposes"]
    INTAKE["L · Retained observations / partial coverage / immutable source digests"]
    JOB["L · Bounded admission / durable queue / supervised result custody"]
    NATIVE["L · Registered native freight, spatial, inference, industrial and AV clip methods"]
    STATE["L · Valid-time / known-time claims, corrections and retractions"]
    REVIEW["L · Separate reviewer service / exact current action dispositions"]
    PRODUCT["L · Immutable packages / grants / reviewed release / correction notices"]
    PG["L · PostgreSQL schema 0008 / 26 tables / runtime role boundaries"]
    READ["L · Typed fresh read / export / retained graph-object / bounded MCP custody"]
    OBJECT["L · Encrypted retained objects / local recovery rehearsal"]
    FUTURE["P · Continuous acquisition, wider read surfaces, full image set, operational telemetry and qualification"]
    MODELS["U / P · Large model runtimes, weights, field calibration and inaccessible source archives"]
    UI --> GEO
    UI --> SCENE
    UI --> METHODS
    UI --> API
    API --> READ
    READ --> PG
    API --> INTAKE
    API --> STATE
    API --> JOB
    JOB --> NATIVE
    NATIVE --> JOB
    INTAKE --> JOB
    STATE --> PRODUCT
    JOB --> PRODUCT
    INTAKE --> PRODUCT
    API --> REVIEW
    REVIEW --> PRODUCT
    PRODUCT -->|"separate notice and recipient acknowledgement"| API
    JOB --> PG
    STATE --> PG
    PRODUCT --> PG
    INTAKE --> OBJECT
    JOB --> OBJECT
    GEO -->|"read-only projection"| API
    FUTURE -.-> API
    MODELS -.-> JOB
```

## Control and query behavior

The terminal accepts a fixed application grammar. It does not interpret shell commands, SQL, arbitrary URLs or model-generated instructions. Opening the panel, choosing a local view and staging JSON do not call the backend. Read operations can record normal read custody. Explicit confirmation sends a frozen request; the server independently enforces its roles and contracts.

| Command | Existing service / effect |
| --- | --- |
| `help`, `open <workspace>`, `clear` | Local workspace navigation and session display |
| `catalog [filter]`, `method <operation-id>` | Tenant catalog inspection and existing method workbench |
| `twin <command>`, `scene <command>` | Existing geographic/scene application commands |
| `status <job-id>`, `result <job-id>` | Purpose-bound retained run inspection; no replay |
| `state <entity> <validAt> <knownAt>` | Exact UTC bitemporal reconstruction |
| `package <id> <version>` | Immutable package metadata |
| `delivery <grant> <delivery-id> <purpose>` | Previewed recipient release; rechecks current grants/reviews |
| `correction <id>`, `notice <correction> <delivery>` | Proposed correction and exact recipient-notice inspection |
| `reviews <action-sha256>` | Separate reviewer service, current exact dispositions |
| `stage state/package/review/shadow/observation/compute/replay/acquire` | Exact JSON editor request, followed by confirmation |
| `stage read/review-read/mcp` | Typed current-resource inspection through the API or isolated reviewer service; no arbitrary URL or execution tool |
| `health` | Gateway dependency readiness inspection |

Examples use explicit identities from retained data; no example is submitted automatically:

```text
catalog spatial
method twin.spatial-neighborhood
state shipment-1 2026-10-27T12:00:00.000Z 2026-10-27T16:00:00.000Z
package dossier-1 1
reviews <64-character-action-digest>
```

The twin offers explicit synthetic/platform source and projection selection. A platform view and the instrument workbench require the selected global tenant. Switching tenants aborts pending browser reads and clears results, drafts, command recall and embedded views, including A→B→A switches. A request already sent can still have committed under its original tenant; inspect its durable identifiers before retrying.

For a typed retained inspection, select request target `read`, paste the following into the existing JSON editor, and review the exact request. Replace the job identity with an existing retained job; this example does not submit automatically.

```json
{"surface":"ui","source":{"kind":"compute","jobId":"retained-job-id","include":"result"}}
```

The four visual views are retained as isolated same-origin documents so their existing rendering engines, inspectors, imports, playback and layout remain usable. Only these four documents allow same-origin framing. The root, APIs, identity routes and unknown paths remain frame denied. The session bridge resolves the parent's current token provider per request; tokens are not placed in URLs or browser storage. Production gateway identity comes from its verified session subrequest.

`Review fresh export…` previews the original resource selector, then rereads it with current identity and `pilot:export` permission. Delivered packages also recheck their exact recipient grant, purpose and current action reviews. The response links its new surface receipt to the fresh API receipt in the existing PostgreSQL audit chain. Cached response bytes and client-supplied receipt hashes cannot authorize an export. A copy already delivered remains outside revocation's reach.

Explicit `stage read` requests select `ui`, `export`, `dossier`, `object`, `graph` or `mcp`; object reads currently select only exact retained compute results, and graph reads only registered graph-producing results. Ordinary terminal GETs and existing twin reads retain `api` receipts. The read-only MCP profile has one `inspect_retained` tool, requires `pilot:agent-read` and original resource roles, and exposes no execution or release tools. Its gateway currently uses the existing browser session; a standalone external agent connection is not qualified. Raw observation reads and durable denied-read custody remain in T14. See [surface coverage](READ-SURFACE-COVERAGE.md).

## Native integration scope

Ten new methods now pass through the existing source checks, dispatcher and worker/result path:

| Area | Registered methods |
| --- | --- |
| Freight | `logistics.satellite-activity`, `logistics.terminal-readiness`, `logistics.terminal-allocation` |
| Inference and time | `inference.clock-heading`, `inference.trajectory-prefix` |
| Industrial evidence | `industrial.recorded-machine`, `industrial.thermal-support`, `industrial.segmented-ewma` |
| Twin spatial queries | `twin.spatial-neighborhood` |
| Physical AI evidence | `physical-ai.clip-custody` |

The AV clip method selects causal, digest-bound metadata with exact microsecond times and retains gaps, duplicate exposures, calibration limits and generated/observed origin. It does not decode images or run a foundation model. Donor code/model/data licenses, runtime incompatibilities and archive limits are recorded in [the source audit](studies/PHYSICAL-AI-SOURCE-AUDIT.md); [native integration evidence](studies/NATIVE-MODULE-COHERENCE.md) separates unit, reference-worker and durable-worker qualification.

Covariance and affine reconciliation now preserve small legitimate variances and exact cancellations, and refuse unrepresentable nonzero collapse. [Numerical evidence](evidence/COVARIANCE-SCALE-FIX.md) records the reproduced defects and regressions.

Two further local methods use the same retained-source, isolated Node worker, supervisor and result/outbox path: `routing.vehicle-routing` and `logistics.terminal-events`. Routing verifies supplied proposals or exhaustively searches its small declared problem, retaining incomplete and budget-limited outcomes. Terminal simulation projects a supplied FIFO population and preserves horizon/event censoring. They do not dispatch vehicles or turn simulation into observed throughput. [Routing assessment](studies/ROUTING-SOLVER-INTAKE.md) and [Salabim/source assessment](studies/LOGISTICS-SIMULATION-INTAKE.md) separate original kernels, actual native comparisons and missing production providers.

The [Rust–Julia profile assessment](studies/JULIA-PROFILE-ARCHITECTURE.md) covers ten workload families and adds a data-only closure/CRS/synthetic-model preflight. It is unregistered and cannot claim native provider availability. The existing Julia corridor runtime now rejects unknown uncertainty instead of filling zero and starts with user startup files disabled. CoordRefSystems conversions and TuringPatterns physical qualification are not inferred from metadata.

## Evidence and remaining scope

Use [the current verification record](evidence/local-read-verification-2026-10-27.json), [browser rehearsal](evidence/local-read-browser-2026-10-27.json), [gateway checks](evidence/local-read-gateway-2026-10-27.json), [product custody](evidence/local-product-verification-2026-10-27.json) and [encrypted recovery](evidence/local-read-recovery-2026-10-27.json) for exact commands, source hashes, counts and limitations. Earlier records retain their historical source identities and scope.

The original [37-task audit](SYSTEM-AUDIT-TASKS-2026-10-27.json) remains a broader deployment/enterprise backlog. One control panel and a registered method do not complete continuous feed installation, general scientific-model execution, every permissioned read surface, all six immutable runtime images, operational telemetry, field qualification or commercial source rights. These remain separate, visible work items. The current shadow service is specifically Huron South / PE-HD-4360 and remains held.

For development, use the existing frontend `npm run dev` and backend local build/start commands with configured loopback services. The default frontend development proxy targets application port 4317 and reviewer port 4318. Public static hosting cannot provide those authenticated APIs. Container deployment retains the current release preflight; a locally built frontend image does not qualify the complete release set.
