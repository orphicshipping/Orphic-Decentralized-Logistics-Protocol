# Orphic operating system: current local map

28 October 2026. This is the navigation index for the current implementation. The [capability register](SYSTEM-CAPABILITY-REGISTER.md) and its [machine-readable companion](SYSTEM-CAPABILITY-REGISTER.json) organize the source by functional category, programming language, authority gate and pipeline. Their baseline inventory is pinned to `e7dcc42`; subsequent changes are recorded in the integration overlay, not silently applied to historical evidence.

The application has one control panel and a bounded command terminal. Observations, computations, claims, reviews, deliveries and later corrections retain separate identities. The geographic twin displays those records; it does not promote them to accepted facts or physical control commands.

```mermaid
flowchart TD
  source["Partial source observations · Q"] --> intake["Encrypted immutable intake · Q"]
  schedule["Recurring acquisition/checkpoints · P"] --> intake
  intake --> admission["Canonical source admission · P"]
  intake --> queue["Tenant quota / exact request / fenced job · Q"]
  queue --> runtime["Node / Python / Rust / Julia execution · P"]
  runtime --> verify["Supervisor result validation · Q"]
  verify --> retain["Artifact / audit / outbox retention · Q"]
  retain --> state["Valid-at / known-at claims · Q"]
  retain --> package["Exact package / review / release / correction · Q"]
  state --> reads["Purpose-bound reads + refusal custody · Q"]
  package --> reads
  retain --> reads
  reads --> panel["Shared terminal / instruments / twin / scenes · Q"]
  panel --> queue
  panel --> review["Exact-action human review · Q"]
  review --> package
  workflow["Durable semantic workflow steps · P"] --> queue
  telemetry["Continuous telemetry / alerts · P"] --> intake
  restore["Encrypted restore / ACL / tenant checks · Q"] -.-> intake
  images["Current six-image release qualification · P"] -.-> runtime
```

**Key:** `Q` means a bounded local contract has retained execution evidence; `P` means useful implementation exists with an integration or qualification boundary still open. Neither label establishes commercial rights, scientific calibration, production admission or equipment safety. The runtime node remains partial until the current physical image set is qualified, even though all four host runtimes execute.

| Organization | Source of truth |
| --- | --- |
| Functional categories and donor/request families | [32 categories and 23 request families](SYSTEM-CAPABILITY-REGISTER.md) |
| Programming languages and runtime ownership | [Language inventory](SYSTEM-CAPABILITY-REGISTER.md#programming-language-ownership) |
| Authentication, tenant, request, compute, review and read gates | [16 authority gates](SYSTEM-CAPABILITY-REGISTER.md#authority-gates) |
| Retention, execution, delivery, read and recovery pipelines | [14 pipeline definitions](SYSTEM-CAPABILITY-REGISTER.md#end-to-end-pipelines) |
| Observation, export, object, graph, dossier and MCP access | [Current read-surface map](READ-SURFACE-COVERAGE.md) |
| Task status and sequential completion queue | [Local completion](LOCAL-COMPLETION.md), [original audit and overlay](SYSTEM-AUDIT-TASKS-2026-10-27.md) |
| Security findings and exact review limits | [Independent scoped audit](SECURITY-AUDIT-2026-10-27.md) |
| Backup restoration and privilege rejection | [Encrypted restore qualification](ENCRYPTED-RESTORE-QUALIFICATION.md) |

The current catalog has **99 public compute identities**. The six previously missing native/older Node adapters now retain exact requests and their complete source unions. The shared advanced workbench selects each method's declared [request profile](PUBLIC-COMPUTE-PROFILES.md), while existing native inputs and public formats remain compatible. Direct-route and compiled HTTP qualification exercise the six adapters with actual local PostgreSQL, encrypted object storage and native execution. Their immutable-image browser path remains a separate release check.

Local work proceeds through one integration objective at a time: qualify the corrected physical images and supervised browser path, then add durable acquisition scheduling, semantic workflow custody and continuous telemetry. The [release checkpoint](LOCAL-IMAGE-QUALIFICATION.md) preserves the rejected image set, corrections and outstanding execution gates. The [full task register](SYSTEM-AUDIT-TASKS-2026-10-27.json) retains the broader backlog. Historical green evidence cannot satisfy a changed-source release gate.

The active correction adds a source-built Go identity gateway after actual browser testing exposed the pinned vendor's Redis secret-file signing defect. The patched prototype passes source/runtime/license checks and scans with zero HIGH/CRITICAL findings. Seven-image lock v2, 21 service bindings, source-safe receipts and fail-closed report checks are now implemented; the fresh clean release and complete browser workflow are still pending. This adds an operations service while preserving the 99-method catalog and four compute runtimes.
