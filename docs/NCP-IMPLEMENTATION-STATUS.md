# NCP adoption implementation checkpoint

> Current overlay, 29 October: NCP-T01–T04 now have bounded timing/evaluation methods, retained request/worker integration and authenticated exact-result dispositions with append-only correction. NCP-T06 has a no-network effect reconciliation method, including UNKNOWN without blind retry; no live sender is installed. See the [implementation and verification register](DOCUMENTATION-IMPLEMENTATION-2026-10-29.md). The 28 October checkpoint below is historical. T05 owner-issued evidence linkage, T07 current physical release, T09 selected raster decoding and T10 task-specific field evidence remain separate open scopes. The original adoption JSON is intentionally not rewritten.

Reviewed 28 October 2026 (America/Toronto). The [adoption map](NCP-ADOPTION.md), [machine-readable register](NCP-ADOPTION-TASKS.json) and [shipment-exception design](designs/SHIPMENT-EXCEPTION-SHADOW.md) retain their exact `0c18980` source snapshot. This checkpoint records subsequent work without relabelling that snapshot.

## Implemented locally

NCP-T08 is corrected for the active gateway qualification harness. An exact-source boundary reproduction showed eight incorrect acceptance outcomes under optimized Python: unsafe API binding, enabled fixture APIs, reviewer application credentials and reviewer object credentials passed when assertions were removed. This was a private fragment reproduction, not a full gateway run or an authentication bypass.

The first executable statement in `main()` now refuses optimized interpreters and optimized compiled code before Docker, HTTP, resource creation or receipt publication. Ordinary execution preserves the existing behavior. CI runs the dependency-free regression suite after the pinned Python setup. Five tests pass under both ordinary and optimized runners; independent entry-point probes also passed. These overlapping counts are not added together.

See the [author proof](evidence/optimized-qualification-mode-v1/README.md), [additional review](evidence/optimized-qualification-mode-independent-v1/README.md) and [independent review with merged checks](evidence/ncp-adoption-independent-v1/README.md). The reviewed source is `095ab45344a6a2d8ca92541f05b276b3f834784f`; its merged source commit is `f411a9e`.

## Still open

NCP-T01–T04 remain a design and acceptance-fixture specification for shipment-exception advice. No provider was registered, no shipment decisions were fabricated and no new ledger, scheduler or dispatch service was introduced. The design defines sixteen required fixture cases, preserves unknown/stale/conflicting evidence, and uses the existing retained-observation, compute-job and authenticated-review boundaries.

NCP-T05 has a descriptive evidence-stage register. It does not authorize admission or establish field validation. NCP-T06 external-action acknowledgment and unknown-effect reconciliation is a separate future contract; live dispatch stays unavailable. NCP-T09 COG decoding is a separate bounded worker task where needed, not an inferred capability of the existing spectral formulas. NCP-T10 requires actual task-specific data and field evidence; synthetic fixtures cannot supply those claims.

NCP-T07 current-source container qualification remains open. The corrected frozen `fbd99ec` build installed and precompiled both Julia projects, then hit the enforced local disk reserve during final assembly. No complete image lock was published. Application, Node, Python and Rust images from that same source remain unqualified partial outputs. Actual complete-image contents, runtime fixtures, scans, browser/controller/storage behavior and restore remain separate gates. The existing data volumes and protected cache are preserved.

No GPU execution, source-rights qualification, scientific/domain validation, physical action or production release is established by this checkpoint.
