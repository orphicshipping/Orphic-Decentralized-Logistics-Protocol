# Orphic Systems operating workspace

The root application is one persistent control panel. It keeps the existing geographic twin, scene workspace, industrial review and instrument visualizations, and adds a shared bounded terminal for authenticated data and operations. It uses the current intake, ledger, compute queue, retained result, review and release mechanisms.

The uploaded archive is exactly the earlier `4ed1877` tree. It contributed no unique files; the accumulated local checkout retains its subsequent commits and source changes. See [comparison](UPLOADED-SYSTEM-COMPARISON.md).

## System graph and completion key

**L** = implemented and locally exercised for the documented bounded contract. **P** = broader operational integration or qualification remains partial. **U** = uninspected/unverified source or runtime. These labels do not grant scientific validity, commercial rights or physical operating authority.

```mermaid
flowchart TD
    UI["L · Shared control panel / bounded command terminal"]
    GEO["L · Geographic twin / retained projection or labelled synthetic view"]
    SCENE["L · Existing 3D scene and industrial review tools"]
    METHODS["L · 97 method declarations / instrument inspector"]
    API["L · Exact same-origin API routes / OIDC tenant roles / read purposes"]
    INTAKE["L · Retained observations / partial coverage / immutable source digests"]
    JOB["L · Bounded admission / durable queue / supervised result custody"]
    NATIVE["L · Registered native freight, spatial, inference, industrial and AV clip methods"]
    STATE["L · Valid-time / known-time claims, corrections and retractions"]
    REVIEW["L · Separate reviewer service / exact current action dispositions"]
    PRODUCT["L · Immutable packages / grants / reviewed release / correction notices"]
    PG["L · PostgreSQL schema 0007 / 26 tables / runtime role boundaries"]
    OBJECT["L · Encrypted retained objects / local recovery rehearsal"]
    FUTURE["P · Continuous acquisition, wider read surfaces, full image set, operational telemetry and qualification"]
    MODELS["U / P · Large model runtimes, weights, field calibration and inaccessible source archives"]
    UI --> GEO
    UI --> SCENE
    UI --> METHODS
    UI --> API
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

The four visual views are retained as isolated same-origin documents so their existing rendering engines, inspectors, imports, playback and layout remain usable. Only these four documents allow same-origin framing. The root, APIs, identity routes and unknown paths remain frame denied. The session bridge resolves the parent's current token provider per request; tokens are not placed in URLs or browser storage. Production gateway identity comes from its verified session subrequest.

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

## Evidence and remaining scope

Use [the current verification record](evidence/local-unified-verification-2026-10-27.json), [browser rehearsal](evidence/local-control-browser-2026-10-27.json), [gateway checks](evidence/local-control-gateway-2026-10-27.json), [product custody](evidence/local-product-verification-2026-10-27.json) and [encrypted recovery](evidence/local-recovery-2026-10-27.json) for exact commands, source hashes, counts and limitations.

The original [37-task audit](SYSTEM-AUDIT-TASKS-2026-10-27.json) remains a broader deployment/enterprise backlog. One control panel and a registered method do not complete continuous feed installation, general scientific-model execution, every permissioned read surface, all six immutable runtime images, operational telemetry, field qualification or commercial source rights. These remain separate, visible work items. The current shadow service is specifically Huron South / PE-HD-4360 and remains held.

For development, use the existing frontend `npm run dev` and backend local build/start commands with configured loopback services. The default frontend development proxy targets application port 4317 and reviewer port 4318. Public static hosting cannot provide those authenticated APIs. Container deployment retains the current release preflight; a locally built frontend image does not qualify the complete release set.
