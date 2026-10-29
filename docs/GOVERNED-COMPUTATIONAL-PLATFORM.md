# Governed computational platform

Capabilities define the boundaries; languages implement them. The existing control panel, evidence ledger, PostgreSQL queue and encrypted object store remain the platform authorities. Workers are isolated implementations, not separate applications or separate durable stores.

The [supply-chain operating loop](SUPPLY-CHAIN-OPERATING-LOOP.md) maps these capabilities to visibility, digital-twin modelling, planning, separately authorized execution and outcome feedback. It records the current implementation limits and the interpretation of observability, controllability, coordination cost and chokepoint exposure.

The [economic scenario and operational-record increment](GOVERNED-ECONOMIC-SCENARIOS.md) adds finite-game checks, deterministic policy replay, linked physical-plan review, all-stop shipment state and immutable financial mismatch assessment within the same platform.

The [29 October documentation implementation](DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) adds seven explicit semantic profiles, append-only operator dispositions and deterministic investigation refusal custody. It preserves historical qualification scopes below.

## Current status key

- **Implemented / locally exercised:** the stated bounded behavior has execution evidence; it does not establish scientific accuracy or production authority.
- **Partial:** executable parts exist, with the stated integration or qualification still pending.
- **Planned / disabled:** no qualified execution path is exposed.

The current catalog has **117 capability definitions and 118 implementation bindings**, organized into seven bundles. All 117 explicit semantic profiles accept governed capability jobs. The 98 legacy adapters declare exact method conventions and bind 998 selected input fields; no new method is enabled by a generic fallback. Existing bounded submission paths remain compatible. The [resin shipment assessment](RESIN-SHIPMENT-ASSESSMENT.md) and [linked molding-readiness assessment](COUPLED-MOLDING-OPERATING-MODEL.md) use the existing bounded operational submission path. Covariance has interchangeable guarded Node and Julia implementations. This is not a claim that every implementation is interchangeable.

The [ten-run host acceptance record](evidence/unified-platform-ten-runs-v1/README.md) qualifies one connected operator workflow at clean source `9481ba5`: ten consecutive fresh runs, 53 browser checks and eleven first-attempt jobs per run, all four worker languages, compatible Node/Julia interchange, six exact-preview workflow controls, a four-stage durable parent, publication and verified cleanup. The 110 job identities are distinct; no source/build change, failed job, retry or worker skip occurred. This closes the stated local host workflow gate. Current complete-image/recovery, broader semantic-adapter and independent domain/production qualification remain separate work.

```mermaid
flowchart TD
  UI["Presentation: shared control panel / command terminal\nImplemented locally"] --> JOB["Tenant-bound job: immutable references, selection,\nbudget, deadline and idempotency\nImplemented for enabled profiles"]
  ACQ["Acquisition: retained bytes, claims and partial observations\nImplemented bounded sources; rights separately gated"] --> SUPPORT["Spatial / temporal / unit and support checks\nExplicit profiles; broader coverage partial"]
  SUPPORT --> JOB
  JOB --> Q["Existing queue, leases and immutable attempt history\nImplemented locally"]
  Q --> WORKERS["Analysis / simulation / logistics implementations\nNode, Python, Rust and pinned Julia CPU workers"]
  WORKERS --> OUTCOME["Execution outcome and retained implementation evidence\nImplemented locally; result remains UNADMITTED"]
  OUTCOME --> VALID["Independent numerical and domain validation\nGate contracts implemented; owner integration partial"]
  OUTCOME --> STORE["Existing encrypted object store / journal / PostgreSQL\nCustody implemented; current composed recovery pending"]
  STORE --> UI
  VALID --> REVIEW["Existing admission and exact-action review\nSeparate authority"]
  REVIEW --> ACTION["External or physical action\nSeparate authorization required"]
  GPU["C++ / CUDA acceleration and jlrs embedding\nDisabled / unqualified"]
```

## Capability bundles and language responsibilities

| Bundle | Existing implementation boundary | Current extent |
| --- | --- | --- |
| Acquisition | Intake and acquisition controller; Python/network adapters | Bounded source portfolios and retained lineage; no general live-source or commercial-rights qualification |
| Spatial foundation | Native Rust AABB index; coordinate, geometry and support contracts | Explicit declared frames; STAC metadata, abstract boxes and sampled corridor coordinates do not imply interchangeable physical support |
| Analysis | Existing Node methods, Python normalization and separate Julia model environments | Numerical and uncertainty products retain their stated limits; covariance demonstrates actual language interchange |
| Simulation and design | Existing dynamics, scenario, optimization and explicitly synthetic kernels | Bounded declared models; successful simulation is not physical validation |
| Logistics | Existing transport, routing, allocation and candidate-verification implementations | Algorithms retained; fixed Rust → Julia → route search → route verification handoffs and one durable abstract corridor parent are implemented and locally exercised; current composed image qualification is pending |
| Presentation | TypeScript/JavaScript maps, workbench, command terminal, read/export interfaces | Submits governed jobs and reads evidence; cannot authorize arbitrary computation or dispatch |
| Shared infrastructure | Existing identity, queue, journal, database/object retention, replay and release tooling | Immutable attempt custody is exercised; final current-source image/recovery qualification is pending |

The corridor parent binds a frozen abstract transport graph and separate explicit spatial mapping. It preserves the original deadline through resume, bounds child attempts and resource reservations, retains child input/output and attempt identities, and holds before scheduling when mapping is absent. A partial Julia projection remains partial in routing. Route verification currently recomputes with the same implementation; it does not establish independent scientific agreement or measured physical support. Synthetic acquisition exercises its own retained source and extraction trail and does not manufacture measurements for that corridor.

Rust remains the target for bounded systems work where justified. The existing TypeScript supervisor and C process guardian are retained. Credentialed supervisors share the Node image; isolated execution kernels retain their language-specific images. Execution specifications, results and attempts bind the selected kernel image, while release service identities separately retain the supervisor's actual image. A language preference does not justify replacing working scheduling or routing behavior. Durable data remains in the database/object store.

Julia corridor and covariance models use separate pinned projects. C++/CUDA acceleration requires a qualified equivalence check and a whole-workload benchmark, including transfer and synchronization. No GPU test or thermal-gate bypass is authorized. Warm-worker reuse and jlrs embedding require their own isolation and deadline evidence.

## Fittings and gates

Enabled jobs bind capability and implementation versions, schemas, units, coordinate/time conventions, immutable tenant references, runtime/source/image identities, uncertainty meaning, resource ceilings and deadlines. Every actual lease generation has its own retained attempt events. Legacy history has an explicit cutover boundary; missing historical attempts are not manufactured.

Source eligibility, support validity, runtime qualification, execution outcome, independent validation, retention/admission and physical authority remain separate decisions. A solver result cannot satisfy all those gates merely by returning successfully. Independent gate assessment consumes trusted owner evidence; its pure transition functions are not a second approval ledger.

Control messages stay bounded. Larger data belongs behind immutable artifact references. Current numerical workers use bounded JSON; typed-array and Arrow descriptors do not yet supply an Arrow byte consumer or a universal zero-copy path. Arrow C Data shares compatible in-process buffers, not network or GPU memory automatically.

See [capability contracts and implementation details](../platform/industrial-data-platform/docs/capability-architecture.md), [immutable attempt custody](../platform/industrial-data-platform/docs/compute-attempt-custody.md), [release operations](../platform/industrial-data-platform/deploy/pilot/README.md), and [the historical audit and current follow-up log](LOCAL-COMPLETION.md). Historical receipts retain their original source and scope; later source fixes do not relabel older images as qualified.

## Local qualification checkpoint — 28 October 2026

The [full frozen-source regression](evidence/frozen-15be755-regression/README.md) at `15be755` ran 1,351 tests: 1,349 passed, zero failed, and two complete-image Docker gates were skipped. Actual CPU native processes, synthetic PostgreSQL/S3, lease expiry, the original corridor deadline, attempt history and ACL refusal checks were enabled. The host Node provider was v24; this run does not qualify the pinned Node22 images.

The [independently reviewed guardian packaging change](evidence/julia-guardian-reuse-independent-v1/README.md) reuses the successful same-source Node build's C guardian through a bounded, verified two-file context. All 100 specifications and both Julia model environments remain unchanged. Actual extraction passed in the [incomplete `7b9a836` build](evidence/source-7b9a836-build-failure/README.md); Julia then failed before package preparation because the Node slim build stage lacked assumed system certificate tools. The [reviewed transient-trust correction](evidence/julia-build-transient-trust-independent-v1/README.md) preserves public roots and TLS verification without runtime certificate changes. All four partial images were retired, and no complete lock was published. A fresh corrected-source build must establish Julia preparation, runtime compatibility and the complete release gates.

The [supervisor and kernel boundary review](evidence/node-supervisor-boundary-independent-v1/README.md) passed 37 focused checks and confirmed all 100 implementation specifications and 379 worker/runtime source files are unchanged. It establishes the source boundary; actual images and composed capacity remain unqualified.

The [owned-command and nested restore correction](evidence/producer-command-lifecycle-independent-v1/README.md) closes the reproduced process-lifecycle source gaps within its reviewed scope. Commands await owned descendant termination, and nested restore resources carry exact pre-creation identity and owner intent. Uncertain cleanup preserves its private evidence. Independent process/resource probes and focused tests passed. The next recovery clone will execute the reviewed restore source without modification; actual Docker and encrypted recovery still require execution.

No complete image lock was published for `15be755`; its four partial images were retired. The [resource recovery record](evidence/local-build-resource-recovery-15be755/README.md) retains the failed attempts, exact cache retirement and preservation of all existing data volumes. Current complete-image content, runtime, scanner/SBOM, browser/controller/storage and correlated restore gates remain open. These are local engineering tasks, not prerequisites for requesting external credentials.

## Public intelligence source increment

The [source portfolio and cross-check contract](PUBLIC-INTELLIGENCE-SOURCES.md) add 26 descriptive entries, one fixed anonymous SWPC capture adapter and the bounded `evidence.source-corroboration` operation. Declared shared ancestry and retained-reference aliases collapse into one component; comparable direct conflicts remain explicit. Actual SWPC capture and authenticated PostgreSQL/S3 handler intake passed. Other source entries do not imply installed acquisition adapters, verified independence, source admission or scientific qualification. Account-held SAR and requester-pays raw LAZ remain disabled. The four enabled capability-job profiles are unchanged; the new operation uses the existing bounded operational submission path. Historical image evidence above retains its original 100-binding source scope.
