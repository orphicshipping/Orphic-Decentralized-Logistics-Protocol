# Project integration audit — 2026-10-27

> Subsequent source closure, 29 October: graph/settlement twin overlays are implemented in platform `src/twin/governed-overlay.ts` and consumed by root `src/data/platform/provider.ts`; they are no longer a missing projection seam. The supplied-Jacobian validation limitation remains. This dated audit retains its original findings; see the [current implementation register](DOCUMENTATION-IMPLEMENTATION-2026-10-29.md).

This audit treats the four supplied archives as reference implementations. Their documentation describes intent; it does not override this repository's operating contracts. The integrations below preserve the existing ledger, admission, worker, tenant, and decision authorities.

## Evidence inspected

| Archive | Scope inspected | License | Executable evidence | Disposition |
| --- | --- | --- | --- | --- |
| Notations State Recompiler | Complete 16-file tree; affine kernel, contract, fixtures, validation pins and tests | AGPL-3.0 | 70 passed, 4 optional cross-repository tests skipped | Reimplemented the standard affine conditioning equation behind a new local contract. No source was copied because bringing AGPL implementation code into this GPL-3.0 application would change distribution and network-use obligations. |
| Notations Retrieval Agent | Complete 55-file tree; graph IR, traversal, content binding, eligibility, adapters and tests | MIT | 93 passed, 3 failed, 12 live tests deselected. The failures are real pin drift: install URLs use `atomtrapping/*` while receipt constants still use `giasonpooni/*`. | Added a native governed system graph and current-content kernel binding. Did not vendor its Python runtime or accept its stale companion identities. |
| Notations Sensitivity Testbed | Complete 65-file tree; covariance artifacts, derivative checks, coordinate consistency, compositions, Rust gate and tests | MIT | 116 passed, 1 optional JAX test skipped | Added full correlated covariance pushforward with ordered quantities, frames, basis, linearization point, partial coverage and immutable digests. Did not claim derivative verification or global nonlinear validity. |
| Notations FrameMapper RunTime | 1,134-file, 15 MB tree; 98 colocated TypeScript test files plus 6 top-level suites, economy graph, temporal views, outcome capture, spend control, source rights, UI and deployment | GPL-3.0 | Static/source review completed. Its dependency tree was not installed because the archive omitted `node_modules` and the active deployment rehearsal was operating under a constrained Docker disk. | Integrated the distinct settlement-to-observation adapter pattern. Existing target implementations already supersede its bitemporal reconstruction and process-memory spend governor. A wholesale merge would duplicate authority and UI. |

## Implemented integrations

### Governed system graph and kernel eligibility

`platform/industrial-data-platform/src/scientific/system-graph.ts` supplies:

- tenant-bound typed nodes and edges across observations, entities, models, transformations, constraints, certificates, decisions and outcomes;
- strict content digests, finite JSON attributes, endpoint validation and source-observation lineage;
- deterministic bounded breadth-first retrieval by direction, depth and edge kind;
- content-bound kernel declarations over the target, ordered inputs and relevant edges;
- explicit `ELIGIBLE` / `NOT_ELIGIBLE` decisions that never grant execution or admission.

This adopts the useful separation in Retrieval Agent between graph retrieval and numerical eligibility while using this repository's canonical digest and error contracts. It also closes the donor's pin-drift failure mode: eligibility binds the current runtime digest and current input content, rather than repository display names.

### Correlated covariance pushforward

`platform/industrial-data-platform/src/scientific/covariance-propagation.ts` supplies:

- ordered quantity, unit, frame, basis and reference-value declarations;
- full covariance validation, including symmetry and positive-semidefinite checks without clipping or jitter;
- bounded first-order `J Σ Jᵀ` propagation that preserves cross-covariance;
- model, Jacobian and linearization-point digests;
- explicit partial coverage whose absent contributions remain excluded and are never represented as zero variance;
- an `UNADMITTED`, non-authoritative receipt with the local/nonlinear limitation stated.

The shared-offset test demonstrates why this matters operationally: averaging three readings with variance `1.09` and covariance `1` produces variance `1.03`, not `0.363…`. The common error does not disappear through averaging.

### Exact affine state reconciliation

`platform/industrial-data-platform/src/scientific/affine-reconciliation.ts` supplies:

- a bounded candidate-state and full-covariance contract;
- declared exact affine laws with units and source lineage;
- residual conditioning with a caller-declared hold threshold;
- retained pre-state, correction, pre/post residuals and reconciled covariance;
- refusal of singular or redundant constraints without adding numerical jitter;
- `UNADMITTED`, non-authoritative outputs.

The integration is suitable for mass balance, inventory conservation and other explicitly declared linear logistics constraints. It does not discover constraints, promote tangent approximations to global laws, or establish that a declared law is physically valid.

### Operational settlement feedback

`platform/industrial-data-platform/src/decision/settlement.ts` converts retained operational settlement evidence into decision observations for transit, dwell, realized margin and rejection. Missing endpoints or costs become missing observations with remedies and lineage. Currency conflicts refuse margin arithmetic. Physical times cannot occur after `knownAt`.

The existing operational-observation digest was also strengthened to cover presence, unit, uncertainty, coverage, conflicts and intervals. Two records with the same numeric value but different units or coverage no longer share an identity.

## Relevant donor capabilities already present here

| Donor capability | Existing target authority | Decision |
| --- | --- | --- |
| FrameMapper `validAt` / `knownAt` reconstruction and correction chains | `src/state/bitemporal.ts`, observation intervals, recorded/reported stamps | Keep the target implementation; do not create a second temporal state authority. |
| FrameMapper source rights and redistribution posture | `src/architecture/rights.ts`, `src/platform/source-policy.ts`, qualified source inventory | Keep existing admission and rights gates. |
| FrameMapper in-memory reserve/settle spend governor | PostgreSQL `tenant_budget` / `compute_cost`, advisory transaction locks, tenant row-level security | Keep the durable target path. The donor explicitly labels its decisions `process_memory`. |
| FrameMapper flow graph and basis refusal | Decision relationships, mathematical multigraphs, system graph integration and logistics money/route contracts | Reuse existing domain functions; do not import its parallel economy state. |
| FrameMapper UI/control tower | Existing real-time twin and governed platform provider | Do not mount a second dashboard or canonical store. Project useful records into the twin. |
| Retrieval Agent Mermaid/OpenUSD renderers | Existing twin projection and geospatial scene stack | Treat renderers as future read-only projections; they are not required for compute eligibility. |
| Sensitivity derivative and Monte Carlo experiment suite | Current multi-runtime worker contract | Keep as a future pinned provider. The implemented covariance operation deliberately accepts a supplied Jacobian and says it did not verify that derivative. |
| State Recompiler uncertain/nonlinear reconciliation names | No executable donor implementation | Do not advertise or register them until executable versioned methods and validation exist. |

## Verification

- New target tests: 9 passed, covering graph bounds and tenancy, current-content eligibility, correlated and partial covariance, affine accept/hold/refusal, and settlement feedback/refusal.
- Target TypeScript check: `tsc --noEmit` passed.
- The covariance transformation was registered in a fresh PostgreSQL installation, accepted through the tenant-scoped durable queue, executed by the supervised Node worker, encrypted and retained in object storage, and completed with output digest `0d9f13ada413930f9968b14c51b2d57ccf75d62cea176b6ceaefa31c82dcd78d` plus a successful audit event.
- Donor test results are recorded above. Donor failures were not hidden or treated as target failures.

## Remaining integration work

The covariance and affine contracts are registered in the transformation catalog and dispatched through the existing Node worker, so durable queue/outbox installations execute them without a second scheduler. Worker outputs are already encrypted and retained in object storage before queue completion. Remaining work is to project selected graph nodes and settlement outcomes into a future twin projection version. That wiring must preserve the current approval and admission boundaries. A pinned derivative provider is still required before a Jacobian can be treated as computed rather than supplied. The FrameMapper archive's test suite should be run in its own dependency-qualified environment before any later module-level reuse.
