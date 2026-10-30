# NotationsOS system graph

> Historical foundation and scaling snapshot. Counts, schema and image inventories below describe their original checkpoints. Use [current platform state](../../docs/CURRENT-STATE.md) and the [documentation implementation register](../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) for current scope. Fixture governance remains scoped to the original desk.

**Snapshot:** 27 October 2026
**Repository state:** initialized Git repository on `main`
**Release state:** 🔒 **Production NO-GO**

This schematic describes what is implemented in this repository today. Completion is categorical rather than percentage-based: a deliberately bounded component is working as designed but is not production-complete.

## Completion key

| Marker | Standing | Meaning |
|---|---|---|
| ✅ | **PRESENT** | Implemented and exercised for its declared engineering scope. |
| 🟡 | **BOUNDED** | Implemented and tested with explicit limits, refusals, or local-only operation. |
| 🔵 | **CONTRACT** | Interface, schema, or mathematical boundary exists; operational coverage is incomplete. |
| 🟣 | **DOCTRINE** | Governing rule is recorded and enforced, but it is not a deployable component. |
| 🧪 | **FIXTURE** | Synthetic or recorded demonstration data only. |
| ⛔ | **BLOCKED** | Known dependency, policy, authority, or acceptance gate is unsatisfied. |
| ⚪ | **ABSENT** | The component is identified but not implemented or integrated here. |
| 🔒 | **NO-GO** | Production authority has not been granted. |

## Current system

```mermaid
flowchart LR
  subgraph SRC["1. Sources and acquisition"]
    INV["✅ Source inventory<br/>23 tracked sources"]
    RIGHTS["🟡 Rights evaluation<br/>internal qualification"]
    REPLAY["🟡 Replay ingestion<br/>4 authorized families"]
    STAC["✅ Python STAC adapter<br/>Pydantic"]
    LIVE["⚪ Live sensor feeds<br/>not connected"]
    INV --> RIGHTS
    RIGHTS --> REPLAY
    RIGHTS --> STAC
    LIVE -.->|future observations| RIGHTS
  end

  subgraph EVID["2. Evidence and state"]
    RAW["✅ Content-addressed bytes<br/>append-only retention"]
    OBS["✅ Observation v2<br/>partial and conflict-aware"]
    ID["🟡 Identity resolution<br/>local assurance"]
    ADM["🟡 Admission authority<br/>real sources refused"]
    JOURNAL["✅ Ledger journal<br/>only receipt writer"]
    RESTORE["✅ Revoke and restore<br/>fail-closed replay"]
    BITEMP["🟡 Bitemporal claims<br/>valid-at and known-at"]
    RAW --> OBS
    OBS --> ID
    OBS --> ADM
    ADM --> JOURNAL
    JOURNAL --> RESTORE
    OBS --> BITEMP
  end

  subgraph COMPUTE["3. Contracted computation"]
    LAWS["✅ Transformation laws<br/>declared arrows"]
    REG["✅ Transformation registry<br/>immutable versions"]
    QUEUE["🟡 Compute control plane<br/>PostgreSQL leases"]
    COST["✅ Nonlinear cost<br/>volume breakpoints"]
    ROUTE["✅ Routing contract<br/>ordered feasibility"]
    RSTAR["✅ Rust spatial index<br/>rstar bounded view"]
    JULIA["✅ Julia delay model<br/>seeded Monte Carlo"]
    CORR["✅ Correlated registration<br/>dense covariance"]
    MMREPLAY["🟡 Multimodal replay<br/>exact-time, not fusion"]
    SPATIAL["🟡 Spatial and time stack<br/>PROJ, SOFA, EOP"]
    NCP["🟡 NCP execution<br/>cannot admit"]
    OBS --> LAWS
    OBS --> QUEUE
    REG --> QUEUE
    QUEUE --> COST
    QUEUE --> RSTAR
    QUEUE --> JULIA
    QUEUE --> CORR
    QUEUE --> MMREPLAY
    LAWS --> COST
    LAWS --> ROUTE
    OBS --> RSTAR
    OBS --> JULIA
    LAWS --> SPATIAL
    LAWS --> NCP
    COST --> OBS
    RSTAR --> OBS
    JULIA --> OBS
    CORR --> OBS
    MMREPLAY --> OBS
    NCP --> OBS
  end

  subgraph DECIDE["4. Retrieval and decisions"]
    INDEX["🟡 Projection index<br/>rebuildable view"]
    SCAN["🟡 Exact scan<br/>1 MiB oracle"]
    FLOW["✅ Flow graph<br/>reported and inferred"]
    DESK["✅ Decision workflow<br/>quote to reconcile"]
    FEEDBACK["✅ Outcome feedback<br/>new observations"]
    JOURNAL --> INDEX
    JOURNAL --> SCAN
    INDEX --> FLOW
    ROUTE --> DESK
    COST --> DESK
    FLOW --> DESK
    DESK --> FEEDBACK
    FEEDBACK --> OBS
  end

  subgraph PRODUCTS["5. Products and interfaces"]
    CAR["🟡 Caravan<br/>logistics workflows"]
    TRADE["🔵 Tradewind<br/>product contract"]
    LAND["🔵 Landshark<br/>product contract"]
    API["✅ Authenticated API<br/>local sessions"]
    UI["✅ NotationsOS workbench<br/>Next.js"]
    MAP["🟡 Schematic map<br/>display only"]
    DELIVERY["🟡 Delivery closure<br/>exact package and recall"]
    DESK --> CAR
    DESK --> TRADE
    DESK --> LAND
    CAR --> API
    TRADE --> API
    LAND --> API
    API --> UI
    INDEX --> MAP
    MAP --> UI
    CAR --> DELIVERY
  end

  subgraph RELEASE["6. Governance and release"]
    GOV["✅ Governance set<br/>9 documents"]
    CHECKS["✅ Cross-language checks<br/>138 assertions and tests"]
    QUAL["🟡 Engineering qualification<br/>synthetic evidence"]
    REMOTE["🟡 Pilot storage package<br/>hosted custody unconfigured"]
    AUTH["🟡 Pilot OIDC boundary<br/>provider unconfigured"]
    REVIEW["🟡 Exact-action review<br/>tenant and digest bound"]
    READ["🟡 Governed reads<br/>hash-chained receipts"]
    SIB["⚪ Sibling runtimes<br/>not integrated"]
    PROD["🔒 Production release<br/>NO-GO"]
    GOV --> QUAL
    CHECKS --> QUAL
    QUAL --> PROD
    REMOTE --> PROD
    AUTH --> PROD
    REVIEW --> PROD
    READ --> PROD
    SIB --> PROD
  end

  REPLAY --> RAW
  STAC --> OBS
  UI --> QUAL

  classDef present fill:#d9f7df,stroke:#177245,color:#102a18,stroke-width:2px
  classDef bounded fill:#fff3bf,stroke:#b7791f,color:#3d2b00,stroke-width:2px
  classDef contract fill:#dbeafe,stroke:#2563eb,color:#102a56,stroke-width:2px
  classDef absent fill:#f3f4f6,stroke:#6b7280,color:#374151,stroke-dasharray:5 5
  classDef blocked fill:#fee2e2,stroke:#b91c1c,color:#5f1010,stroke-width:2px
  classDef nogo fill:#7f1d1d,stroke:#450a0a,color:#ffffff,stroke-width:3px

  class INV,STAC,RAW,OBS,JOURNAL,RESTORE,LAWS,REG,COST,ROUTE,RSTAR,JULIA,CORR,FLOW,DESK,FEEDBACK,API,UI,GOV,CHECKS present
  class RIGHTS,REPLAY,ID,ADM,BITEMP,QUEUE,MMREPLAY,SPATIAL,NCP,INDEX,SCAN,CAR,MAP,DELIVERY,QUAL bounded
  class TRADE,LAND contract
  class LIVE,SIB absent
  class REMOTE,AUTH,REVIEW,READ bounded
  class PROD nogo
```

Solid arrows are active paths. Dashed arrows identify planned inputs. A computational result returns as a new Observation; it never overwrites its source or grants itself admission.

## Core evidence lifecycle

```mermaid
flowchart TD
  A["✅ Acquire permitted bytes"] --> B["✅ Preserve source digest"]
  B --> C["🟡 Parse and normalize"]
  C --> D["✅ Stamp partial observation"]
  D --> E["🟡 Resolve local identity"]
  E --> F{"🟡 Admission decision"}
  F -->|"synthetic demonstration"| G["✅ Append ledger receipt"]
  F -->|"real qualification input"| H["⛔ Refuse admission"]
  G --> I["🟡 Publish bounded index"]
  I --> J["✅ Investigate and decide"]
  J --> K["✅ Record operational outcome"]
  K --> D
  G --> L["🟡 Engineering release"]
  L --> M["🔒 Production NO-GO"]

  classDef present fill:#d9f7df,stroke:#177245,color:#102a18,stroke-width:2px
  classDef bounded fill:#fff3bf,stroke:#b7791f,color:#3d2b00,stroke-width:2px
  classDef blocked fill:#fee2e2,stroke:#b91c1c,color:#5f1010,stroke-width:2px
  classDef nogo fill:#7f1d1d,stroke:#450a0a,color:#ffffff,stroke-width:3px
  class A,B,D,G,J,K present
  class C,E,F,I,L bounded
  class H blocked
  class M nogo
```

## Capability status

### Architecture, evidence, and control

| Capability | State | Current evidence | Completion boundary |
|---|---|---|---|
| Shared contracts | ✅ PRESENT | Versioned registration, job, observation, refusal, publication, and retrieval boundaries | External sibling systems are not parties to the contract. |
| Capability map | ✅ PRESENT | Owners, dependencies, limits, and acceptance criteria are enumerated | It is not a file-level comparison with sibling repositories. |
| Source inventory | ✅ PRESENT | All 23 tracked sources remain in the denominator | No source is marked qualified. |
| Source rights | 🟡 BOUNDED | Qualification use can be allowed while redistribution and customer delivery are denied | No reviewed real-source admission policy. |
| Artifact retention | ✅ PRESENT | Original bytes are content-addressed; duplicates return `EXISTING` | Local journal and byte store are not a distributed transaction. |
| Ingestion runtime | 🟡 BOUNDED | Leases, retries, cancellation, quarantine, replay, and resume are exercised | Local replay is not continuous live harvesting. |
| Observation model | ✅ PRESENT | Intervals, missing fields, conflicts, producer metadata, and lineage are first-class | Live portfolio conflicts have not been fully qualified. |
| Admission | 🟡 BOUNDED | Synthetic demonstrations may receive a ledger receipt; qualification candidates are refused | No real-source production admission or release eligibility. |
| Identity resolution | 🟡 BOUNDED | Pilot OIDC verification enforces issuer, audience, tenant claim, requested tenant, and roles; the base profile remains local | A real IdP, key rotation, and hosted isolation exercise are not configured. |
| Ledger journal | ✅ PRESENT | Append-only evidence, decisions, correction, supersession, and revocation | Local retained-file profile only. |
| Revocation and restore | ✅ PRESENT | Revocation closes reads; restore reconciles current policy and seals without an owner | Remote custody is unqualified. |
| Geometry, publisher, relationship boundary | 🟡 BOUNDED | Declared synthetic records can be retained and bare records fail closed | Production adapters and Cesium remain absent. |
| Scheduling and replay | 🟡 BOUNDED | Operator replay, lease ownership, retry exhaustion, and parser-version history | No continuous production scheduler. |
| Bitemporal reconstruction | 🟡 BOUNDED | Valid-at and known-at queries preserve conflicts, corrections and later-known evidence without overwrite | The tested contract is not yet persisted in the pilot database or exposed in the workbench. |

### Scientific and numerical computation

| Capability | State | Current evidence | Completion boundary |
|---|---|---|---|
| Transformation laws | ✅ PRESENT | Domain, result, provenance, invariants, and invalidation conditions are enforced | It is a concrete contract system, not a general theorem engine. |
| Transformation registry | ✅ PRESENT | Sixty-eight Node, Python, Rust, and Julia contracts carry immutable versions, source/image digests, resource declarations, partial-input rules, and forced unadmitted outputs. Compose enforces runtime-level CPU, memory and process ceilings around single-job secret-free executors; contract `timeoutMs` is enforced per job. | `cpuMillis`, `memoryMiB`, and `maxConcurrency` remain scheduling/capacity declarations rather than exact per-process cgroups or local parallelism controls. Registry manifests, scans, signatures, and promotion remain unevidenced. |
| Compute control plane | 🟡 BOUNDED | PostgreSQL leases, RLS, service roles, quotas, retries, dead letters, typed lineage, tenant-scoped cache, cost ledger, audit chain, outbox, and clean bootstrap are exercised; behavioral cross-tenant coverage exists for the quota/action/audit/review/read subset | A fresh all-policy probe, hosted sizing, multi-node load, and managed service configuration remain open. |
| Python STAC bridge | ✅ PRESENT | Pydantic validates STAC and emits Observation v2 plus optional spatial bounds | Asset bytes remain separate from catalog metadata. |
| Rust spatial index | ✅ PRESENT | `rstar` returns bounded, same-frame, lineage-preserving views | Views are explicitly non-authoritative. |
| Julia delay projection | ✅ PRESENT | Interpolations.jl plus seeded Monte Carlo preserves gaps and emits a lineage-carrying estimate | It interpolates only inside observed linear-reference support. |
| Nonlinear volume cost | ✅ PRESENT | Volume breakpoints, partial-source propagation, units, and currency are enforced | Partial inputs cannot become executable costs. |
| Correlated rigid registration | ✅ PRESENT | Dense covariance ordering, whitening, scaled QR, backtracking, rank refusal and held-out controls are tested under a distinct method ID | Output is conditional, unadmitted and does not establish field accuracy. |
| Recorded multimodal replay | 🟡 BOUNDED | Modalities, exact integer nanosecond clocks, calibration intervals, capture-time poses and descriptive metric/pixel residuals are enforced without fusion | The pinned Boreas bytes and a second-session held-out set are not retained in this repository. |
| Routing | ✅ PRESENT | Ordered legs and feasibility blockers remain explicit | It is a contract-level route model, not a live carrier router. |
| Spatial reference registry | 🟡 BOUNDED | Axis order, grid compatibility, synthetic Helmert, pinned PROJ and SOFA paths | NAD83(CSRS) v8, approved national operations, and some grids are absent. |
| Time scales and EOP | 🟡 BOUNDED | Leap, UT1, GPS rollover, Galileo, and blank-field rules are exercised | Coverage is time-bounded; missing bulletins stay unavailable. |
| GNSS adapter | 🟡 BOUNDED | Recorded fixtures preserve DOP, fix quality, observables, and gaps | No receiver is attached; no survey authority. |
| Orbital adapter | 🟡 BOUNDED | SGP4 remains TEME; interpolation and covariance rules are explicit | SPICE and a complete IERS series are not pinned. |
| NCP execution | 🟡 BOUNDED | Pinned methods retain attempts and results and cannot self-admit | Three profiles remain blocked and approval pins remain held. |

### Retrieval, decisions, and products

| Capability | State | Current evidence | Completion boundary |
|---|---|---|---|
| Projection index | 🟡 BOUNDED | Bounded batch publication, stale-read refusal, abort, and rebuild are exercised | It is a rebuildable local view without scientific authority. |
| Exact scan | 🟡 BOUNDED | Correctness oracle agrees with the projection under its cap | Hard refusal above 1 MiB; no semantic retrieval. |
| Flow graph | ✅ PRESENT | Reported and inferred relationships stay distinct and revise without overwrite | No live shipment confirmation. |
| Decision workflow | ✅ PRESENT | Candidate, quote, booking, monitoring, exception, and reconciliation stages | Booking remains a dry run; production execution is unauthorized. |
| Operational feedback | ✅ PRESENT | Quote and booking outcomes append new partial Observations with lineage | No customer production outcomes. |
| Delivery and correction closure | 🟡 BOUNDED | Package digests bind exact membership; grants bind recipient/use; transitive dependencies identify unacknowledged correction recipients | Durable pilot persistence and customer delivery endpoints remain unwired. |
| Commerce knowledge | 🟡 BOUNDED | Quote, invoice arithmetic, unknowns, precedence, and held-out comparison are exercised | No customer book or production PostgreSQL/PostGIS. |
| Caravan | 🟡 BOUNDED | Logistics, routing, margin, flow, movement, and operations surfaces run | No production carrier booking or customer delivery. |
| Tradewind | 🔵 CONTRACT | Product identity and shared platform boundary are declared | Dedicated operational engine and acceptance evidence are absent. |
| Landshark | 🔵 CONTRACT | Product identity and shared platform boundary are declared | Dedicated parcel and entitlement engine is absent. |
| API | 🟡 BOUNDED | Shadow and reviewer APIs verify OIDC/tenant roles, bound strict JSON, separate proposal from review authority, retain review revocation/read receipts, and always hold execution | A real IdP and external penetration/isolation exercise remain open. |
| NotationsOS UI | ✅ PRESENT | Overview, path, construction, platform, portfolio, offering, decision, operations, flows, and industrial pages | It is an internal instrument, not a customer channel. |
| Map surface | 🟡 BOUNDED | Replaceable schematic view with explicit frame limitations | Cesium and authoritative navigation are absent. |

### Industrialization and release

| Capability | State | Current evidence | Completion boundary |
|---|---|---|---|
| Governance set | ✅ PRESENT | Nine governance documents and twelve seam hashes are inspectable | Governance documents do not grant production authority. |
| Industrial baseline | ✅ PRESENT | Tree, dependencies, spatial pins, and acceptance gaps are recorded | Hosted deployment and sibling integration are absent. |
| Operating contract | 🟡 BOUNDED | Required availability, freshness, uncertainty, recovery, cost, and support fields are named | Thresholds lack production workload evidence. |
| Reproducible checks | 🟡 BOUNDED | Python, Node, PostgreSQL, TypeScript, lint, Compose, standalone production build, and every app/worker image path has passed locally. BuildKit proxy DNS, CA injection, bounded fetches, and low-layer Rust/Julia assembly are automated. The release pipeline now includes the twin image. | The final ownership/dependency fixes need one simultaneous clean-source six-image lock after the external registries recover. Hosted CI, registry digests, scans, signatures and promotion remain. |
| Domain contracts | ✅ PRESENT | Materials and movement records share explicit meaning and fail-closed validation | They are not yet the ledger's only write path. |
| Storage design | 🟡 BOUNDED | PostgreSQL schema `0005`, 14 RLS policies, typed observation/artifact lineage, encrypted tenant object envelopes, Cloudflare R2 bucket-lock mode, provider-neutral backups, recovery-bucket restore, and a schema-aware isolated PostgreSQL verifier exist | The retained PostgreSQL receipt predates `0005`; live R2 buckets/tokens, hosted database volumes, continuous backup, full object restore receipt, and remote custody remain unconfigured. |
| Authority design | 🟡 BOUNDED | Admission and execution remain separate; pilot OIDC, eight runtime service identities (four runtime-bound workers plus publisher, API, metrics, and reviewer), tenant RLS, hash-chained audit/read events, exact-action reviews/revocations, and durable held proposals are defined | Real providers, named people, reviewed rights, and signed thresholds are absent. |
| Sibling repositories | ⚪ ABSENT | Pins and dispositions are recorded | Kernel, Ecosystem writes, GAT, WLS, and Cesium are not integrated. |
| Hosted custody and identity | 🟡 BOUNDED | Deployment contracts, local service roles, OIDC verification, encrypted objects, and backup tooling are present and fail closed | Requires selected hosted services, real IdP/KMS, restore evidence, image provenance, and qualified inputs. |
| Production release | 🔒 NO-GO | Only an engineering-qualification release can be retained | No production release authority exists. |

## Release gates

```mermaid
flowchart LR
  ENG["🟡 Engineering qualification"] --> PROD["🔒 Production release"]
  I["⛔ Production identity"] --> PROD
  G["⛔ Genuine qualified inputs"] --> PROD
  P["⛔ Publisher adapter"] --> PROD
  N["⛔ Non-point adapter"] --> PROD
  R["⛔ Relationship adapter"] --> PROD
  C["⛔ Remote custody"] --> PROD
  B["⛔ Private base image"] --> PROD
  X["⛔ Blocked execution profiles"] --> PROD
  A["⛔ Production authority"] --> PROD

  classDef bounded fill:#fff3bf,stroke:#b7791f,color:#3d2b00,stroke-width:2px
  classDef blocked fill:#fee2e2,stroke:#b91c1c,color:#5f1010,stroke-width:2px
  classDef nogo fill:#7f1d1d,stroke:#450a0a,color:#ffffff,stroke-width:3px
  class ENG bounded
  class I,G,P,N,R,C,B,X,A blocked
  class PROD nogo
```

The original seven engineering milestone gates still pass. The pilot package adds technical contracts for identity, storage, workers, monitoring, cost, backup, review and held shadow execution. Earlier source revisions produced local image-build, PostgreSQL isolation, and PostgreSQL-only recovery evidence. Schema `0005` and the current recovery contract require fresh release receipts before those earlier results can be used for the present source tree. Commercial rights, promoted and signed images, hosted providers, full object recovery evidence, named owners, approved thresholds, and production authority remain open.

## Verification snapshot

| Check | Result |
|---|---|
| Python adapter tests | ✅ 2 passed |
| Rust spatial-index tests | 🟡 Rust CLI unavailable on this host; an earlier release image compiled the kernel, while the current source still requires a clean immutable-image rehearsal |
| Julia numerical assertions | 🟡 The image resolved and precompiled its locked project; read-only rehearsal exposed and fixed the missing explicit Statistics dependency. The corrected layer precompiled, while a post-fix full runtime replay awaits registry recovery. |
| Node integration and system tests | ✅ Current schema-`0005` matrix passed against live PostgreSQL 16 and S3-compatible object storage; clean immutable-image rehearsal remains a separate release gate |
| TypeScript | ✅ Passed |
| ESLint | ✅ Passed with no warnings |
| Rust formatting | ✅ Passed |
| Handoff inspector | ✅ Passed |
| Development HTTP request | ✅ Returned 200 |
| Standalone production build | ✅ Passed without external font access |
| PostgreSQL 16 control-plane integration | ✅ Passed |
| Pilot benchmark | 🟡 Historical commit `86e0f1ac242a` measured 10,000 enqueues at 16,929.46/s and 0.078 ms p95. The queue/catalog have changed since that measurement; current-source, representative multi-node thresholds remain unapproved. |
| Docker Compose render | ✅ Passed |
| Runtime image build | 🟡 Earlier source revisions built app, Node, Python, Rust and Julia images in the 32 GB Docker/VFS workspace; Rust passed a non-root/read-only/no-network rehearsal. The current release definition also includes the twin, so a clean current-source six-image lock and complete image rehearsal remain required. |
| Dependency audit | ✅ Zero known production vulnerabilities after parser replacement and PostCSS override |
| Tenant isolation | 🟡 Schema `0005` declares 14 RLS policies. Retained behavioral evidence covers the earlier quota/action/audit/review/read-receipt surface, including hidden cross-tenant reads, rejected cross-tenant writes, and rejected reviewer proposal mutation; the current full policy set still needs a fresh hosted probe. |
| PostgreSQL recovery | 🟡 A retained pre-`0005` receipt verified ten tables and four contracts. The current verifier now requires schema `0005`, at least 15 tables, and the current catalog, but a new receipt has not yet been retained. |
| Cloudflare R2 integration | ✅ R2 endpoint, external bucket-lock mode, encrypted probe, provider-neutral snapshot, and separate recovery identity are implemented and locally tested |
| Full object recovery | ⛔ Live R2 buckets, scoped tokens, lock rules, and full restore receipt required |

## Detailed parts registry

This appendix mirrors the finer-grained architecture registry so that identified but unimplemented surfaces remain visible.

| Part | Standing | Part | Standing |
|---|---|---|---|
| Notation Systems and NotationsOS | 🟣 DOCTRINE | Domain products | 🔵 CONTRACT |
| Usage as telemetry | ⚪ ABSENT | Serving boundary and reasoner | 🔵 CONTRACT |
| Customers and channels | 🟣 DOCTRINE | Five fabrics and the cycle | 🟣 DOCTRINE |
| Seven doctrine rules | 🟣 DOCTRINE | Computation carrier and congruence | 🟣 DOCTRINE |
| Semantic separations | 🟣 DOCTRINE | Verification tiers | 🟡 BOUNDED |
| Runtimes | 🟡 BOUNDED | Storage | 🟡 BOUNDED |
| Verification harness | 🟡 BOUNDED | Sibling repositories and vendored contracts | ⚪ ABSENT |
| Source inventory | ✅ PRESENT | FMCSA Company Census | 🟡 BOUNDED |
| Samsara vehicle GPS | ⚪ ABSENT | Recorded dataset candidate | ⚪ ABSENT |
| Demonstration instances | 🧪 FIXTURE | Source rights and use evaluation | ✅ PRESENT |
| Evidence capture and receipts | ✅ PRESENT | Capture store and readback | 🟡 BOUNDED |
| Sensor families and concept mapping | 🔵 CONTRACT | Acquisition area | ✅ PRESENT |
| Local production rail | 🟡 BOUNDED | Normalization adapters | 🟡 BOUNDED |
| Candidate builds | 🟡 BOUNDED | Corpus object model | 🔵 CONTRACT |
| Correction and recall | 🟡 BOUNDED | Identity core and cross-line join | ⚪ ABSENT |
| Vessel state and the port set | 🔵 CONTRACT | Release manifest | 🟡 BOUNDED |
| Information products | 🔵 CONTRACT | Admission authority | 🟡 BOUNDED |
| Notation state kernel | ⚪ ABSENT | Three states of information | 🟣 DOCTRINE |
| Recorded observation replay | 🔵 CONTRACT | Registration and access geometry | ⚪ ABSENT |
| Spatial inquiry | ⚪ ABSENT | Clearance value of information | ⚪ ABSENT |
| Scalar Gaussian benchmark | ⚪ ABSENT | GAT IFC audit | ⚪ ABSENT |
| Estimation and invariant scoring | 🔵 CONTRACT | Scientific model roles | 🟣 DOCTRINE |
| Projection compiler | 🟡 BOUNDED | Corpus feed API | ⚪ ABSENT |
| MCP tools | ⚪ ABSENT | Earth surface | 🟡 BOUNDED |
| Scene interchange | 🔵 CONTRACT | Ruling projections | ⚪ ABSENT |
| App shell | ✅ PRESENT | Production path | ✅ PRESENT |
| Candidates rail | 🟡 BOUNDED | Notation workspace | ⚪ ABSENT |
| Case workbench | ⚪ ABSENT | Observation replay surface | ⚪ ABSENT |
| Inquiry instrument pages | ⚪ ABSENT | Corpus pages | 🟡 BOUNDED |
| Spatial key and geometric verdict | ⚪ ABSENT | Spatial derivation programme | 🟣 DOCTRINE |
| Stable | ⚪ ABSENT | Board | ⚪ ABSENT |
| Coordination contract | ⚪ ABSENT | — | — |

## Operational donor additions

Nineteen governed operational kernels extend the existing compute rail, including narrow package-backed Turf and Proj4 operations. These are implemented and tested, bounded analytical operations; their source references remain declared and their measurement support is unestablished. No operation grants admission, booking, dispatch or physical execution authority.

```mermaid
flowchart LR
  S[Retained source claims] --> Q[Exact retained operational request]
  Q --> A[Authenticated tenant-bound compute API]
  A --> J[Existing queue and isolated Node executor]
  J --> R[Risk and stock-cover intervals]
  J --> F[Dispatch feasibility and Fleetbase export adapter]
  J --> B[Signed booking-intent integrity]
  J --> X[Additive explanation and direct numerical checks]
  J --> C[Calibrated camera-ground hypotheses]
  R --> V[Supervisor recomputation]
  F --> V
  B --> V
  X --> V
  C --> V
  V --> O[Encrypted UNADMITTED artifact, lineage and outbox]
  O --> H[Governed result inspection and human review]
```

| Part | Standing | Remaining limit |
| --- | --- | --- |
| Interval supply-chain risk | 🟡 BOUNDED | Requires qualified demand, inventory, lead-time and supplier evidence |
| Fleet dispatch feasibility and retained-export adapters | 🟡 BOUNDED | No live Fleetbase connection, reservation or multi-order routing |
| Booking-intent integrity | 🟡 BOUNDED | Snapshot nonce check; independent provider/payment admission and current execution review remain separate |
| Additive decision explanation | 🟡 BOUNDED | Declared model only; no causal or black-box explanation claim |
| Camera-ground projection | 🟡 BOUNDED | Sparse plane hypotheses and conditional covariance; no inferred occupancy or trained neural BEV |
| Truck longitudinal replay | 🟡 BOUNDED | Declared stopping/TTC intervals; recorded/simulated modes remain separate; no continuous or physical safety claim |
| Graphify candidate import | 🟡 BOUNDED | Actual export adapter; explicit relation mapping and held unknowns; no ontology admission |
| Calibrated frame chains | 🟡 BOUNDED | 3D m/mm transforms, inverse and conditional covariance; no geodetic CRS conversion or calibration estimation |
| Environmental ensemble exposure | 🟡 BOUNDED | Frozen-grid adapter at stationary samples; no installed ocean/climate/grid solver or live forecast |
| Typed evidence table joins | 🟡 BOUNDED | Many-to-one cardinality and missingness preserved; no replacement database |
| Spectral NDVI/NDWI/NBR | 🟡 BOUNDED | Calibrated same-support reflectance intervals; masks/gaps unavailable; no scene or sensor certification |
| WGS84 ECEF and local ENU | 🟡 BOUNDED | Explicit ellipsoidal height and partiality; no geoid, physical datum realization or epoch correction |
| Local ordinary kriging | 🟡 BOUNDED | Fixed covariance/noise/neighborhood; conditional model variance, no calibrated confidence |
| Movement-event evidence | 🟡 BOUNDED | Native/WebSocket/canonical export adapters, clock/identity/conflict checks; no live feed or delivery authority |
| Resource-aware route search | 🟡 BOUNDED | Frozen simple-path graph model, explicit turns/budgets/unknowns; no money, legal-route or physical reachability claim |
| Imagery discovery and candidate screening | 🟡 BOUNDED | Archived catalogue references and metadata/rights checks; no acquired imagery or source permission grant |
| RTKLIB solution-file assessment | 🟡 BOUNDED | Strict LLH/ECEF exports, GPST/UTC/height and signed-root covariance/policy checks; no native receiver/positioning solver or safety claim |
| Turf-backed geofence evidence | 🟡 BOUNDED | Actual scoped packages, local topology and observation-time validity; no physical access or continuous trajectory proof |
| Proj4-backed CRS projection | 🟡 BOUNDED | Actual pinned package, allowlisted 2D CRS and round trips; no grids, geoid, physical datum or epoch transformation |
| Retained analytical report preparation | ✅ PRESENT | Node adapter verifies result/tenant/job/digest and preserves unknown intervals |
| Makie renderer and JETLS launcher | 🟡 BOUNDED | Opt-in scripts/profile written; native Julia installation, rendering and diagnostics remain unexecuted |
| SemSegBuoyShip source | ⚪ ABSENT | Upload exceeded the transfer limit; source, rights, model and accuracy unreviewed |
| Autonomous-fleet and LiDAR super-resolution donors | ⚪ ABSENT | Three uploads exceeded transfer limits; contents and licensing remain unreviewed |

See [integration and verification boundaries](../../docs/OPERATIONS-DONOR-INTEGRATION.md) and [source provenance](../../docs/DONOR-ARCHIVE-PROVENANCE.md). The catalog contains 87 transformations, including 84 Node kernels; synthetic image rehearsal covers every catalogued Node operation.

The second group's [simulation/scientific integration](../../docs/SCIENTIFIC-SIMULATION-INTEGRATION.md) and [archive provenance](../../docs/DONOR-WAVE2-PROVENANCE.md) record the native runtime and source availability boundaries.

The [built-in instrumentation integration](../../docs/CONTROL-PROTOCOL-INTEGRATION.md)
adds clock/calibration/window/reservoir instruments, linear estimation and checks,
bounded reference geometry, exact rational feasibility, facility/control/workload
assessments and a local composition contract. The [29-system register](../../docs/CONTROL-PROTOCOL-INTEGRATION-REGISTER.md)
separates existing mechanisms, bounded implementations and partial donor scope.
The authenticated instrument catalogue is descriptive and does not grant execution
authority; successful investigations retain intermediates in one outer artifact.

The third group's [geospatial/routing integration](../../docs/GEOSPATIAL-ROUTING-INTEGRATION.md) and [archive provenance](../../docs/DONOR-WAVE3-PROVENANCE.md) record spectral, geodetic, estimation, telemetry and route-search behavior, duplicate GeoStats handling and native runtime limits.

The fourth group's [imagery/GNSS/spatial toolkit](../../docs/IMAGERY-GNSS-SPATIAL-TOOLKIT.md) and [archive provenance](../../docs/DONOR-WAVE4-PROVENANCE.md) record real package execution, exact dependency identities, solution parsing, geometry/CRS limits and corrected production rehearsal behavior.

## Source-of-truth files

- `src/architecture/construction.ts` — capability ownership, dependencies, limits, and acceptance.
- `src/architecture/map.ts` — detailed part standings.
- `src/platform/contracts.ts` — shared ingestion and evidence boundaries.
- `src/foundation/foundation.ts` — journal, admission, projection, revocation, release, and restore.
- `src/decision` — partial observations, nonlinear costs, routing, native bridges, and decision workflow.
- `python/stac_observation.py` — Pydantic STAC adapter.
- `rust/spatial-index` — Rust `rstar` bounded-view kernel.
- `julia/corridor_delay.jl` — nonlinear Julia uncertainty projection.
- `src/foundation/handoff.ts` — milestone and production gate evaluation.
- `governance` and `evidence` — retained policy and qualification evidence.
