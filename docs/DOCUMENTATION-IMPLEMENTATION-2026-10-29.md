# Documentation audit and implementation — 29 October 2026

The documentation review started at `7a24724c5913a767562f273d509e27e701cbe526`. All **157 project documents** were read in full. The complete tracked Markdown/RST/AsciiDoc inventory contains **237 files / 11,572,829 bytes**; the other 80 files are retained evidence, third-party notices or embedded source archives. Those received a mechanical inventory, not a new claim of equal-depth semantic review. There were 1,035 mechanically selected requirement candidates and no missing repository file links at the baseline. A candidate may describe history or optional research; it is not automatically an unfinished requirement.

Selected implementation and test paths were checked against each requirement family. This is a documentation-led engineering audit, not a claim to have read or security-qualified every source line. Review hashes identify the exact versions read; later corrections do not retroactively change those snapshots. The [retained audit evidence](evidence/documentation-audit-v1/README.md) contains the coverage index and original findings; execution receipts are retained separately from this current status overlay.

## Current source inventory

The [generated source inventory](CURRENT-CAPABILITY-INVENTORY.json) is the current count owner: **118 capability definitions / 119 implementation bindings**, implemented by **115 Node, one Python, one Rust and two Julia bindings**. All 118 capabilities have explicit `capability.job.v1` semantic profiles, including 98 individually implemented legacy adapters with pinned method conventions. They retain their existing bounded legacy submission paths. The [local completion increment](LOCAL-COMPLETION-2026-10-29.md) covers current adapters, domain extensions, alerts, workload and recovery gates. Domain freight brokerage is a later dry-run assessment on those same contracts; it does not add a second ledger or execution authority. Catalogue presence does not establish deployment, source rights, scientific validity, admission or physical authority.

Regenerate or check it from `platform/industrial-data-platform` with Node 22:

```bash
node --import tsx scripts/write-capability-inventory.ts --write
node --import tsx scripts/write-capability-inventory.ts --check
```

The unified acceptance runner and backend CI command execute the check. Source identities, definition digests, category membership, runtimes, schema version and release service roles are included. It is a source census, not a build SBOM or release attestation. Historical registers and receipts retain their original counts.

## Implemented in this increment

Every new method uses existing tenant-bound immutable requests, source retention, queue, worker supervision, validation, result custody and shared workbench. No additional ledger, scheduler or dispatch authority is introduced.

| Documented gap | Implementation | Exact boundary |
| --- | --- | --- |
| Shipment timing exceptions, NCP-T01/T02 | `logistics.shipment-exception` | One shipment/asset/event kind, supplied versioned timing rule, UTC intervals and declared clock uncertainty. Observed crossing, possible crossing, timely supplied evidence and insufficient evidence stay distinct. Stale, partial, conflicting and future-received evidence cannot manufacture clearance. |
| Operational disposition, NCP-T03 | `stage disposition` through the existing observation API | Reloads the actual tenant job, retained result and original request custody. The authenticated actor accepts/rejects an assessment or requests evidence. Corrections append an exact predecessor reference; no release or external-action authority follows. Reserved disposition outputs cannot be forged through generic observation intake. |
| Offline shadow evaluation, NCP-T04 | `logistics.shipment-exception-evaluation` | Independently supplied label identities, confusion counts, abstentions and unknown denominators; supplied timings are described as observations. Duplicate requests cannot inflate sample size. Distinct labels are not proof of independent populations or field validation. |
| Raw clock/calibration cross-covariance | `measurement.calibrated-window` | At most 16 samples with ordered units, full raw/shared-parameter covariance, exact dyadic PSD checks and first-order propagation. Common-mode uncertainty survives aggregation. Nominal causal support is explicit; this is not nonlinear uncertainty integration or measurement calibration. |
| Material lot lineage | `logistics.material-genealogy` | Exact decimal kg, full-batch receipt/split/merge/transfer/repack/consumption DAG, known-at corrections and downstream quality holds. Unknown losses stay unknown. Partial withdrawal requires an explicit split. No WMS balance, grade substitution or quality-release authority. |
| Source-bound supplier engineering record | `logistics.supplier-dossier` | Exact supplier/case/order/lot/grade/specification/part-revision/tool/machine bindings. Repeated source occurrences do not count as new evidence. Synthetic, partial, expired and missing support stays visible. Readiness means engineering review only. |
| Equipment review invalidation | `logistics.equipment-review` | Configuration, repair, calibration, condition and custody epochs invalidate stale review claims. Explicit supersession selects current known-at review heads. Unknown costs remain absent; supplied review claims are not authenticated release approvals. |
| Ambiguous external effect, NCP-T06 | `logistics.action-reconciliation` | No-network intent/send/acknowledgement/refusal/UNKNOWN reconciliation assessment, exact recipient/payload/authorization-epoch/idempotency bindings. Ambiguous send does not authorize blind retry. This is not an installed external-action sender. |
| Investigation preflight and refusal custody | Existing `instrumentation.investigate` | Validates all static steps before any kernel runs. A deterministic child contract refusal retains the completed prefix and explicit unexecuted suffix. Cancellation, crash and untrusted failures remain outer attempt failures; arbitrary durable per-step resumption is still open. |
| Root launch bypass | Existing sealed `pilot:compose` owner | All seven root `stack:*` launch/maintenance aliases delegate through the same checked project/configuration/image boundary. An explicit project is required. There is no unchecked raw Compose fallback. |
| Quote/actual financial conflation | Existing freight enquiry workflow | A legacy `reconciled: true` flag can no longer promote quoted revenue/charges into actual margin. Accrued/realized views require separate observed actuals with source references and reconciliation support. The pure desk treats them as supplied claims. |
| Historical GGTO missing fields | Existing fixed-width historical parser | Empty TOW/week fields must not become numerical zero. Accepted historical corrections remain non-operational; no live GNSS correction or positioning qualification is introduced. |
| Native scientific test visibility | Explicit required-native gate | Absent binaries no longer count as a successful numerical call. Pure guard checks stay separate; pinned actual CPU execution has its own receipts. |
| Documentation drift | Generated census, current map and dated overlays | Active instructions point to actual owners; historical donor applications, corporate language, old images and old test counts do not become current operational claims. |

Independent review found and corrected stale-review invalidation, future-known review pollution, missing part-revision binding and late quality-resolution chaining in the new industrial slice. It also checked disposition impersonation/roles/tenant isolation, orphan-object custody repair, exact covariance cancellation and maximum composed-unit length. Passing a source contract test does not establish independence of the catalogued scientific validator.

## Integration and verification scope

The acceptance harness now requires **27 distinct successful jobs per run**, including all ten additions and browser-operated alert custody, authenticated disposition plus correction, and a retained investigation refusal prefix. It retains the prior Node/Python/Rust/Julia, cross-runtime covariance, molding, economic and durable-corridor coverage. It rejects a series missing the new checks rather than counting an older receipt as a pass. Ten runs require 270 distinct job identities with no hidden failed, retried or skipped worker attempts.

The [required native checkpoint](evidence/documentation-audit-v1/native-spatial-qualification.json) executes actual pinned SOFA/PROJ calls: 24 focused checks passed with zero skips. Required mode rejects missing artifacts; optional mode explicitly reports four native skips. Build and runtime-library hashes are retained; national datum and field qualification remain open.

Focused checks cover pure contracts, exact source binding, hostile metadata, full-prefix preflight, shared covariance, immutable correction and the actual authenticated API/PostgreSQL/encrypted-object/worker/outbox path. The fresh full regression and ten-run checkpoint are recorded separately after the source is frozen. Until that receipt exists, source implementation and focused checks must not be presented as a fresh ten-run pass.

The [previous ten-run series](evidence/economic-platform-ten-runs-v1/README.md) remains evidence for `fb9e8a0`: 16 jobs and 58 browser checks per run, 160 jobs total. It does not qualify the changed source or current physical images.

## Local completion work, in dependency order

The [29 October completion increment](LOCAL-COMPLETION-2026-10-29.md) implements the durable benchmark, bounded continuous alerts, three domain extensions and all98 legacy semantic adapters. The table below preserves the originating requirements; it is not a claim that those implementations are still absent. Current statuses are in the machine-readable register, and final aggregate/current-image qualification is determined by separately retained exact-source receipts.

The [machine-readable gap register](DOCUMENTATION-GAPS-2026-10-29.json) records implemented increments, partial mechanisms, optional work and separate external evidence. No universal completion claim is made.

| Work | Implemented foundation | Closure still needed |
| --- | --- | --- |
| Current physical release and recovery | Eleven image roles / 28 service bindings, sealed launch, source-bound image checks, encrypted backup and ACL/object verification | Resource-qualified serial build, all current fixtures at executor identity, startup/process checks, per-image SBOM/scans, complete composed browser path, then correlated restore of that exact release and its actual worker outputs. Historical seven-image receipts are not current qualification. Preserve the disk reserve, volumes and protected caches. |
| Representative workload, cost and soak | Durable quota, reservations/settlement, metrics and bounded functional acceptance | Actual PostgreSQL/object/worker benchmark with bounded concurrency, failure/retry counts, queue and end-to-end percentiles, memory/storage changes and cleanup. Ten functional runs are not a load test or approved SLO. |
| Continuous telemetry and notification | Retained measurement/window contracts, metrics, Prometheus rules, existing outbox | Product-specific durable collector, bounded alert receiver/delivery/acknowledgement state, retry/late/duplicate/loss/recovery rehearsal and retention/deletion exercise. Avoid another authoritative monitoring database. |
| Broader polymer process record | Shipment readiness, lot DAG, supplier dossier and equipment epochs | Scale/tare/time/measurement uncertainty, moisture/sample/test basis, cleaning and residual carryover, explicit partial unloading, facility/WMS reconciliation, lot-costing and independently supplied process criteria. Existing full-batch lineage is a bounded part of this product. |
| Oversize and custody products | Route/fleet methods, source extraction and package custody | Exact load/vehicle/route/permit-revision and carrier/insurance/custody dossier, support completeness, contradictions/expiry and correction fixtures. A dossier is not a safe-route finding or regulatory filing. |
| Physical-economy semantics | Separate quote/actual/cash meanings and operational records | Typed quantity/flow/capacity accounting, explicit row-level cost allocation and remedy projection. Source-specific capture remains separate from pure assessment. |
| Generic workflows and semantic adapters | Durable closed mass and corridor workflows; bounded investigation | Arbitrary typed graph compiler, crash/cancel durable child prefixes and the completed98 individually declared legacy adapters, with mathematical/field qualification still separate. No blanket unit/frame/time inference. |
| Selected acquisition/spatial workers | Synthetic durable acquisition, one-shot public SWPC capture, metadata/geometric formulas | Product-specific no-key decoders and support validators, selected COG/LAS/IFC/geoid-grid consumers, source-pair association and independent derivative provider. A public-source catalogue does not install a collector. |
| Correction transport and scalable history | Retained recipient acknowledgements and bounded temporal reconstruction | Actual notification transport custody and explicit larger-history pagination/reconstruction when required. Overflow refusal is preferable to silent truncation. |
| Optional presentation and interchange | Synthetic view sharing and retained numerical artifacts | Governed operational view delivery, bounded foreign numerical/surface-transfer inspection and optional resolved Makie/JETLS rendering/diagnostics. Producer authenticity and recipient authority need explicit support. |
| Optional interchange/native research | Typed artifact descriptors and bounded JSON workers | Arrow byte consumer/lifetime validation, warm-worker isolation or jlrs only when measured workload justifies them; selected native/model parity has separate fixtures. These are conditional optimizations, not five required applications. |

Hosted Actions startup, branch/security settings, actual customer/source rights, domain/field calibration, commercial brokerage authority and physical actuation remain separately evidenced decisions. They are not prerequisites for the local software tasks above. No GPU execution is authorized by this architecture or audit.

```mermaid
flowchart LR
  I["Retained partial sources"] --> J["Tenant-bound request and job"]
  J --> W["Interchangeable bounded workers"]
  W --> V["Validation / result custody"]
  V --> D["One panel: inspect / compare / disposition"]
  D --> C["Append correction / exact prior reference"]
  C --> I
  V -. "separate release evidence" .-> R["Current images / recovery / workload"]
  D -. "separate authority" .-> A["External or physical action"]
```

Solid edges describe implemented owners and the locally exercised path; dotted edges identify separate qualification or authorization decisions. No display, solver success or operator opinion bypasses those decisions.
