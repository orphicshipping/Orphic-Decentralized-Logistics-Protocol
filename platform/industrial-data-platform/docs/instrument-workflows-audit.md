# Source-bound calibrated process and identified design workflows

Date: 2026-10-27. Two original local operations compose the platform's existing numerical kernels. They run inside one existing governed computation job. They introduce no provider subprocesses, remote calls, plugin dependencies, acquisition bus, scheduler, canonical write path or equipment control.

## Source review and rights

The supplied pasted request was read as the user's requested integration scope. Its capability labels were checked against the following immutable source, rather than adopted as runtime or physical qualification evidence:

- Repository: [orphicsystems/Notations-Control-Protocol](https://github.com/orphicsystems/Notations-Control-Protocol).
- Exact source commit: `861e29fa8f78e3f953991ca7f5f62790a3088df7`.
- Source license: GNU Affero General Public License, version 3, from `LICENSE` at that commit.
- Guides read: `docs/CALIBRATED_OBSERVABLE.md`, `docs/IDENTIFIED_DESIGN.md`, and `docs/INTEGRATION_COVERAGE.md`.
- Source paths inspected for actual scientific bindings: `src/ciw/calibrated_observable.py` (clock, calibration/cross-covariance, observability, estimation, reconciliation, residual adapters and request construction); `src/ciw/identified_design.py` (fixed operation graph, source validation, model/candidate/prediction request construction and replay boundaries); `src/ciw/identified-design-runtimes.json`.

The source was accessed through a pinned shallow Git tree and specific raw Markdown documents outside the product repository. No donor implementation, runtime executable, Python adapter string or test code was copied. These local workflows are original TypeScript compositions of the platform's already-built local methods and standard linear-model formulas. This audit does not assert native CIW API/schema compatibility, equal donor runtime closure, source-to-binary attestation, or independent scientific verification.

The inspected coverage guide explicitly distinguishes built-in numerical calculations, separately bound providers, client interfaces and planning guides. Its historical execution/qualification records do not qualify this environment. Likewise, the new local workflows exercise their stated bounded calculations; they do not complete the broader native-provider, physical measurement, proof, live-device or general fault-isolation workloads.

## Implemented operations

`src/pilot/instrument-workflows.ts` exports `WORKFLOW_TRANSFORMATIONS` and `executeInstrumentWorkflow(id, payload, tenantId, executeCallback, allowedDeclarations)`. The two IDs are:

| Transformation | Version | Request / receipt contract |
| --- | --- | --- |
| `instrumentation.calibrated-process` | `instrumentation.calibrated-process.v1` | ID plus `.request.v1` / `.receipt.v1` |
| `instrumentation.identified-design` | `instrumentation.identified-design.v1` | ID plus `.request.v1` / `.receipt.v1` |

The callback selects only literal child IDs present in the local source. Exact child method version, request schema and receipt schema must match the existing declarations. Each returned receipt must bind its resolved input digest, content digest, tenant, exact source set, result contract and unadmitted/no-authority fields. There is no user-supplied transformation list, callback URL, executable path or nested investigation/replay/workflow child. The identified operation privately recomputes the fixed upstream calibrated graph; it does not dispatch another workflow operation or accept a caller-rehashed posterior as trusted state.

### Calibrated process

The fixed graph executes:

1. Two `measurement.clock-affine` operations retaining original clocks, mapped origin/delta and their complete within-channel joint time/parameter covariance.
2. Two `measurement.calibration-affine` operations retaining raw/indicated/corrected values, profile applicability, full indication/parameter covariance and coefficient block/mean binding.
3. `estimation.observability` using the exact declared process model, frame, ordered kg quantities and state scales; an additional scaled two-column Gram calculation supplies a conditioning gate.
4. `measurement.reservoir-linear` using the calibrated values and full four-coordinate prior/measurement error covariance, including its cross-block.
5. `instrumentation.innovation-monitor` using the actual retained snapshot innovation and full innovation covariance. The CUSUM scalar is selected from that same innovation, rather than supplied as an unrelated value.

An optional local call to the existing `reconcileAffineState` retains a **separate** exact total-mass conservation candidate. A held conservation candidate leaves the original posterior visible. Its status holds the workflow receipt; it never silently replaces the posterior used for identified design.

This contract is restricted to two distinct sensor declarations, two ordered mass quantities in kg, the stationary model `F = H = I`, and explicitly zero process covariance. Both nominal channel times must align exactly with the snapshot; calibration acquisition timestamps must match their own reconciled channel times, and reference clocks/order must match the process. Loss of binary64 precision when adding clock origin and delta is refused. Model content is hashed independently of its digest field; a rehashed nonstationary model remains outside the method contract.

Clock uncertainty remains retained under a **nominal stationary alignment** policy. Calibration applicability is evaluated at the nominal declared acquisition time. This does not prove that all possible uncertain event times fall inside the calibration interval, establish synchronization accuracy, authenticate clock evidence or supply a general dynamic time-to-measurement uncertainty model.

The combined `calibratedCovariance` is an explicit **caller-declared full post-calibration 2×2 covariance**, not a recovered six-variable raw/parameter pushforward. This follows the inspected donor's declared combined-covariance boundary. Its diagonal must match the two actual scalar calibration variances; the complete lower-right block of the reservoir's supplied 4×4 joint covariance must match it exactly. `calibratedCovarianceDeclaration` binds the matrix, quantity order, kg units, declared source references and policy by content digest. A policy of `unknown`, missing matrix, missing scalar covariance or missing prior/measurement joint covariance blocks the unsupported update. Zero cross-covariance can only be supplied explicitly; no independence is inferred from absent fields.

The fixture uses raw and indicated values `51` and `45` kg, with explicit affine offsets producing `52` and `46` kg. It does not embed the donor example's separate raw-count conversion or claim that `51000` counts is already `51` kg.

The calibrated child clock/calibration source sets must be contained in the **calibrated subgraph's** retained input set, even when the enclosing identified workflow has additional training/holdout references. Outer evidence cannot be substituted into the upstream graph and then disappear from its posterior lineage.

### Identified design

The identified workflow recomputes its supplied calibrated source and retains that upstream graph. Its design prior is explicitly the **unreconciled original posterior**. It then:

- Fits the existing `estimation.linear-fit` point model from fully observed, uniformly sampled state/input trajectories. Training and a mandatory holdout have disjoint sample identities, evidence references and time intervals. Both must end by the retained prior time and share the upstream clock, coordinate order, frame and kg units. Each partition has at most 16 state rows.
- Binds the exact fitted `A`, its input matrix `B` and the fit receipt digest to every candidate's `estimation.observability` call. Up to four one- or two-channel candidates must pass both the existing numerical rank test and a separate declared conditioning limit.
- Predicts one step using the original posterior and `A P Aᵀ + Q`. Process covariance and independence from the upstream state must be supplied. The next input is explicitly a correctly sized all-zero vector; `B` remains retained. Unknown process covariance/dependence blocks prediction. Parameter covariance remains `null`, with scope `CONDITIONAL_ON_IDENTIFIED_POINT_MODEL`.
- Evaluates eligible future sensors with the existing `instrumentation.sensor-information` full-covariance method. Candidate noise and independence from the prior must be explicit. Unknown noise, partial/conflicting candidates, singular noise, rank/conditioning failures and candidates exceeding the observation budget are excluded with reasons. Ranking uses log-determinant information gain, with deterministic ID ties. It is one candidate block, not portfolio optimization or reduction-per-cost optimization.
- Sends the selected candidate's separately declared token/compute request to `workload.yield-budget`. Observation credits and advisory computation caps are separate. A computation denial holds the receipt while retaining the selected observation option. No reservation, purchase or physical observation is made.
- Passes an actual heldout one-step residual from the same fitted model to `instrumentation.innovation-monitor`, using separately declared full residual covariance. Unknown residual covariance stays unknown and holds that diagnostic; it is not estimated from residual scatter or set to zero.

Prediction and sensor ranking contain no future observed measurement value or fabricated innovation. The heldout diagnostic is explicitly a retrospective conditional check, not evidence that the selected future sensor has acquired data. Selecting a sensor does not repair a prior calibration or establish future noise performance.

## Numerical and evidence boundaries

The composed kernels retain their existing numerical/refusal policies. The workflow's two-state covariance declarations additionally use exact binary64 dyadic determinant signs for the 2×2 PSD boundary. Prediction covariance uses bounded compensated product sums and constructs each symmetric output pair from one scalar expression. Nonzero arithmetic product underflow and nonfinite outputs are refused. The additional observability condition estimate uses a scaled two-column Gram matrix; cancellation can conservatively produce an unresolved conditioning result. It is a bounded numerical gate, not a nonlinear or global observability certificate.

Input bounds are 58 KiB (leaving room inside the 60 KiB retained request envelope), depth 32, 4,096 JSON nodes, 32 retained input references, finite numbers of magnitude at most `1e12`, two states, four candidates, at most two declared input channels, and at most 16 state rows per training/holdout partition. Receipt size is bounded to 256 KiB. The calibrated path executes seven child kernels plus optional local conservation; the identified path executes at most fifteen child kernels with the maximum four-candidate portfolio. Graphs are fixed and acyclic. There are no callbacks selected by payload data.

Only plain finite JSON is accepted. Accessors, symbols, cycles, custom prototypes, sparse/decorated arrays, unexpected top-level fields, unsafe object keys and nested authority/tenant escalation are refused. Child inputs are copied through canonical JSON, separating aliases before strict lower-level boundaries. Returned receipts and rehearsals own their snapshots.

Every result retains workflow/input/content identities, exact tenant/source references and `standing: UNADMITTED`, `authoritative: false`, `executionAuthorized: false`, `measurementSupportEstablished: false`, `sourceLinkage: DECLARED_REFERENCES`. Source content, method binding, numerical consistency, independent verification, measurement support and operational approval remain different claims. Explicit source references are not authenticated instrument evidence.

## Tests and exercised scope

`tests/instrument-workflows.test.ts` independently checks:

- Calibrated values `[52,46]`, snapshot posterior `[50+7/12, 50-11/12]`, covariance entries `19/96` and `1/96`, actual innovation `[2,-4]`, NIS `58/3`, and separately reconciled masses `[50.75,49.25]`.
- Fitted `A = [[0.9,0.1],[0.1,0.9]]`, `B = [[0.05],[-0.05]]`, predicted covariance diagonal `209/1200`, off-diagonal `53/1200` and trace `209/600`, while retaining unknown parameter covariance.
- Selection of the precise second-channel candidate, exclusion of the unobservable sum-only and over-budget premium options, changing selection under observation credits, and independent computation denial.
- Mandatory holdout, future/oversize trajectory refusal, exact zero next input, mismatched clocks/frames/model/values/covariance blocks, explicit unknown/partial cases, ill-conditioned full-rank candidates, callback declaration/result substitution, outer-source injection into upstream calibration and cross-covariance content substitution.
- Actual retained request envelopes and fixture mutation isolation.

`src/pilot/instrument-workflows-rehearsal.ts` exports `instrumentWorkflowRehearsalCases()` with two synthetic cases for the existing governed worker path. These are exercised bounded local operations. Native donor conformance, broader residual fault signatures/isolation, live acquisition, hardware/calibration commissioning, independently established model adequacy, source authenticity, physical validation and actuation remain separate workloads.
