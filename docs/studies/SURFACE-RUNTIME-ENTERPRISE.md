# Surface Runtime for the Orphic operating system

Study date: 2026-10-27. This is an engineering design and source study. It changes no production module, operational authority or current runtime qualification. The active product-delivery workstream continues independently.

## Decision

Use Surface Runtime as a specialist source of **curved-path sensitivity, declared validity and joint uncertainty contracts** inside Orphic's existing governed computation system. Its strongest immediate contribution is a concrete way to close a false-certainty defect in the current covariance implementation. Next, adapt retained transfer records and their small shared-heading uncertainty cases. Add a general curved-surface solver only after those contracts are qualified and a specific operational case needs it.

The enterprise operating system remains the existing evidence → computation → state/decision → reviewed action → outcome/correction chain. Surface Runtime supplies one numerical instrument in that chain. It does not replace the ledger, database, scheduler, twin, commercial policy or physical-control authority.

## Source identity and scope

| Item | Verified value |
|---|---|
| Uploaded source | `Notations-Surface-RunTime-main.zip` |
| Archive bytes | 1,762,130 |
| Archive SHA-256 | `36141c1a2cd11b0002d3d3ce946f70d496a05ae59833d20a7e7ec771fdd4c782` |
| Inventory | 149 ZIP entries; 134 files; 3,802,108 expanded bytes |
| Exact source revision | `22aec8665cf6c183d1e3722fef4c4d7f68750dfe` |
| Revision check | Every one of the 134 archive files matches the Git blob identity in that revision's complete tree. The earlier local sparse checkout populated 103 of those files. |
| Distribution/runtime | `curved-surface-geodesic-sensitivity` / `geodesic_testbed`, version `0.3.0` |
| Main record | `path-transfer-record-v2`; boundary `path-sensitivity-boundary-v1` |
| License | MPL-2.0; LICENSE SHA-256 `3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04` |
| Existing Orphic source-register identity | `CSGSR` in `src/platform/control-protocol-systems.ts`, already pinned to this source revision |

[Pinned donor tree](https://github.com/atomtrapping/Notations-Surface-RunTime/tree/22aec8665cf6c183d1e3722fef4c4d7f68750dfe).

ZIP paths, symlink entries and total expansion were checked before extraction. Documents were treated as source material, not instructions to change Orphic. Review covered the complete file inventory and deeply inspected the contracts, transfer/geometry solvers, covariance, imported-path, observation/filter, planning/routing and interoperability boundaries and their tests. Repetitive examples and figures did not receive equal-depth review.

The donor's organizational text describes Notation Systems Inc and its divisions. That is attribution and donor context, not Orphic's corporate structure. Adapting the enterprise design does not rename package IDs, rewrite historical record identities or transfer copyright. Any incorporation of MPL-covered source must preserve its notices and applicable source obligations. Software licensing does not establish commercial rights to scans, CAD, telemetry or customer data.

## What is already present in Orphic

| Current seam | Implemented scope | Consequence for this integration |
|---|---|---|
| [Dynamics reference](../../platform/industrial-data-platform/src/scientific/dynamics-reference.ts) | `geometry.curvature-transfer.v1`: bounded constant-K RK4 Jacobi transfer with analytic reference, nullable initial perturbations, explicit units and conditional supplied covariance | Keep this method/version. It already supports bounded positive, zero and negative constant curvature; do not relabel it as a full surface solver. |
| [Geometry instruments](../../platform/industrial-data-platform/src/scientific/geometry-instrumentation.ts) | Spherical great-circle distance/sensitivity; triangle-edge Dijkstra baseline; separate bounded SPD/flat-torus methods | A spherical distance is not WGS84 ellipsoidal routing. A mesh-edge path is not a continuous surface geodesic. |
| [Mesh differentials](../../platform/industrial-data-platform/src/scientific/manifold-geometry.ts) | Bounded triangle-mesh differential references with explicit source coverage and quality | These outputs do not automatically supply a qualified smooth surface, continuous geodesic or curvature interpolation. |
| [Geodetic coordinates](../../platform/industrial-data-platform/src/scientific/geodetic-coordinates.ts) | Declared WGS84 ellipsoidal LLA → ECEF/ENU; absent positions remain unavailable; datum/epoch qualification is explicit | Map an asset-local surface into geographic space only with a named registration and compatible height/datum/epoch semantics. |
| [Covariance propagation](../../platform/industrial-data-platform/src/scientific/covariance-propagation.ts) | Ordered quantities/units, source lineage, partial covariance metadata and a supplied Jacobian pushforward | Reuse this authority after the scale/zero-erasure defect below is corrected. Do not add a competing covariance eligibility policy. |
| [Instrument exchange](../../platform/industrial-data-platform/src/scientific/instrument-exchange.ts) | Strict bounded JSON custody and specific observation/result/verification profiles; explicit measurement mapping | Reuse its parsing/custody discipline. A CSR transfer record is not one of its currently accepted SET schemas; accepting it requires a named new profile/operation. Its private correlation-coordinate covariance check is a useful local consolidation candidate. |
| Existing intake, jobs, isolated workers, retained results, system graph and temporal claims | Source/request/result custody, tenant isolation, versioned jobs, unadmitted artifacts, correction history and purpose-bound reads | Integrate through these services. Product delivery/correction is the separate active T13 workstream; this study does not declare it complete. |

The current source register says `BUILT_IN_BOUNDED` and donor `sourceExecution: NOT_EXECUTED`. The study execution evidence below is a new **study scope**, not proof that a donor provider is installed in Orphic. Record that distinction if the register is updated.

## The mathematical contribution

For a unit-speed geodesic on a declared smooth surface, the transverse first-order state is lateral displacement and heading error:

\[
z(s)=\begin{bmatrix}j(s)\\j'(s)\end{bmatrix},\quad
j''(s)+K(\gamma(s))j(s)=0,\quad
z(s)=\Phi(s)z(0).
\]

The donor carries both transfer columns: `a,a_rate,b,b_rate`. On a varying-curvature parametric surface, it advances the geodesic coordinates and the Jacobi columns together. The state `(u,v,u',v',a,a',b,b')` couples the path to the curvature evaluated along that path. Plane, cylinder, sphere, pseudosphere, saddle and torus examples exercise distinct intrinsic/extrinsic behavior.

This is nonlinear geometry with **local first-order sensitivity**, not a globally linear world model. A finite perturbation requires a declared validity range. Near a conjugate point, a small endpoint separation can mean poor identifiability rather than robustness. `det(Phi)=1` applies to this normalized transverse Jacobi system in its declared transported frame. It is not an invariant of arbitrary Orphic Jacobians, covariance matrices, cost models, dissipative vehicles or economic graphs.

The boundary is unusually useful because a transfer record also carries:

- Units, ordered lateral/heading quantities and the transported frame.
- The actual arclength grid; nonuniform sampling is meaningful.
- Optional starting covariance, its basis, coverage convention and units/frame.
- Source/geometry identity and producer version, with opaque calibration references.
- Geometry and triad vectors when an embedding exists; a supplied curvature profile has no inferred world geometry.
- Chart coverage, requested versus retained samples and truncation reason.
- Separate convergence estimates for position, transfer, curvature, focus and covariance, or `not-established`.
- Separate lateral/heading/joint validity claims and the evidence used to establish them.
- An observation mode valid for the particular source domain.

Unknown covariance, calibration, model validity or convergence remains unknown. The importer must not convert these declarations into zero variance, an identity registration or a complete coverage flag.

### Shared uncertainty across samples

The narrow polyglot producer exports one uncertain initial heading to one through eight selected samples:

\[
y_i=b(s_i)\,\delta\alpha,\qquad
\Sigma_{ij}=b(s_i)b(s_j)\,\operatorname{Var}(\delta\alpha).
\]

For samples `s=[0.4,1]` in a flat reference and heading variance `1e-8`, the covariance is `[[1.6e-9,4e-9],[4e-9,1e-8]]`: rank one, with essential off-diagonal terms. Replacing it with independent marginal variances loses the common heading error. Zero/singular covariance can be valid; adding jitter changes the claim. A genuinely zero transverse response at a conjugate point does not imply robust or invertible pose inference; retain the focus and heading diagnostics separately.

`heading_response_case` preserves the selected sample, units/scales and a full domain-separated SHA-256 snapshot of the transfer record. It requires supported units and an established heading bound. It exports an affine mean response; it does not port the surface integrator or validate a native C++/Julia provider. The uncertainty export deliberately leaves source evidence IDs empty. Orphic must bind actual retained sources and mark missing uncertainty contributions rather than treating an empty producer list as complete provenance.

A variance also does not prove that a distribution is contained within a deterministic heading envelope. A tolerance box becomes a probabilistic model only with an explicit distribution/coverage convention.

### Measurements and information

The donor distinguishes in-surface distance, ambient chord and instrument-specific observations. A scanner or camera does not become a calibrated distance sensor because coordinates can be plotted. General parametric-surface initial-value integration does not solve a point-to-point intrinsic shortest-path boundary-value problem.

The stronger follow-on contracts worth retaining are `y=H Phi z0`, full stacked covariance, shared calibration/registration terms, and correlated noise. Filtering must transform both prediction and covariance: `y_f=F H Phi z0`, `R_f=F R F^T`. A window uses the relevant submatrix of `R` before inversion; a submatrix of `R^-1` is conditional information from a different experiment. Continuous noise density and discrete sample covariance are not interchangeable without a stated sampling conversion.

## Confirmed local false-certainty defect

This finding was reproduced against Orphic `covariance-propagation.ts` SHA-256 `eae6e00b9964ca984175192fd559aa476779b7aff4aede94dad897ff0c34bde4`. The root agent has queued a separate sequential hardening step after product custody. This study does not modify that implementation.

1. The local validator accepts `[[1e-24,2e-24],[2e-24,1e-24]]`, whose eigenvalues are `3e-24` and `-1e-24`. Its absolute PSD tolerance treats these dimensionful entries as zero. The donor rejects this matrix in correlation coordinates.
2. The local identity pushforward of valid `diag(1e-24,1e-24)` returns an all-zero matrix. `cleanSymmetry` replaces every magnitude below `Number.EPSILON` with zero, including legitimate variances. The donor preserves the supplied tiny covariance.

Minimal reproduction from `platform/industrial-data-platform`:

```bash
node --import tsx --input-type=module <<'JS'
import {validateCovarianceArtifact, propagateCovariance} from './src/scientific/covariance-propagation.ts';
const common={contract:'governed-covariance-artifact.v1',id:'scale-probe',
  quantityIds:['x','y'],units:['m','m'],frame:'probe-frame',basis:'probe-basis',
  referenceValues:[0,0],sourceObservationIds:['synthetic-observation'],
  coverage:{isPartial:false,absentQuantityIds:[],treatment:'none',note:null},
  assumptions:['Synthetic scale probe only.']};
validateCovarianceArtifact({...common,matrix:[[1e-24,2e-24],[2e-24,1e-24]]});
console.log('Indefinite covariance was accepted.');
const receipt=propagateCovariance({contract:'governed-covariance-propagation.request.v1',
  operationId:'probe',operationVersion:'v1',input:{...common,matrix:[[1e-24,0],[0,1e-24]]},
  jacobian:[[1,0],[0,1]],output:{id:'out',quantityIds:['x','y'],units:['m','m'],
  frame:'probe-frame',basis:'probe-basis',referenceValues:[0,0]},
  linearizationPoint:[0,0],modelNodeId:'model-probe',modelContentDigest:'sha256:'+'a'.repeat(64)});
console.log(receipt.output.matrix); // Observed before fix: [[0,0],[0,0]]
JS
```

Expected behavior is scale invariant: reject the indefinite matrix and preserve the valid diagonal under identity. The local exchange inspector already contains a narrower normalized-correlation check; consolidate the policies rather than creating a second permissive gate.

The hardening acceptance set should include mixed units, zero-variance rows, valid singular matrices, permutations, extreme finite scales, overflowing products and exact singular cancellation. Inspect computed covariance before any declared roundoff symmetrization. Remove the absolute zeroing rule. A nonzero variance lost through floating-point cancellation must be distinguished from mathematically exact zero; the donor uses a bounded exact-rational fallback for that diagnostic.

Compatibility matters: previously accepted indefinite inputs will become refused; small valid outputs will become nonzero. Retain old results and identify the corrected method/version instead of rewriting historical artifacts. Changes can alter risk buffers, covariance rank and downstream thresholds, so reproject the affected retained inputs and trace corrected deliveries through the existing graph/custody services.

## Fit to Orphic's enterprise and operating domains

| Use | Credible contribution | Boundary that must remain explicit |
|---|---|---|
| Yard, terminal and warehouse inspection | Quantify how sensor setup/heading uncertainty changes a constrained inspection path, coverage and clearance | A known mathematical surface is not a calibrated as-built surface; sparse or failed coverage remains partial. |
| Hull, tank, pipe, bridge and rail infrastructure | Surface-aware inspection swaths, curvature-sensitive fixture tolerances and repeat-pass alignment | Material damage, detection probability and inspection acceptance need separate measured models. |
| Sensor placement and acquisition planning | Compare a finite set of candidates using declared tolerances, observation models and correlated information | An unevaluated required constraint holds the candidate. Numerical feasibility is not permission to execute. |
| UAV and robot digital twins | Study terrain/surface-constrained trajectories and first-order sensing sensitivity before considering control | Free flight, steering, vehicle dynamics, timing, communications, dynamic obstacles and emergency controls are not supplied by this solver. |
| International route and margin decisions | Feed qualified geometric exposure into a separate logistics delay/risk model with source lineage | Geographic great-circle geometry is not a legal freight route; surface sensitivity is not a dollar loss or ETA distribution by itself. |
| Operational feedback | Retain later scan/registration/trajectory outcomes, compare predicted error and revise the model contract | New actuals are new observations and corrections, not edits to the original transfer record. |

Road vehicles typically follow constrained, steered, non-geodesic routes. Maritime lanes also depend on currents, weather, rules and vessel dynamics. `path_type='non-geodesic'` is an explicit warning that the Jacobi-geodesic assumption is not satisfied. A tagged imported artifact may still yield a mathematical transfer matrix; the Orphic consumer should hold physical eligibility for that case. A small Wronskian residual does not validate the missing dynamics.

The commercial benefit is evidence-backed avoidance of false clearance/coverage confidence and more useful inspection allocation. Any margin effect must pass through an explicit, separately versioned economic model. Threshold costs, nonlinear delay penalties and capacity withdrawal may require ensembles or interval methods rather than a Jacobian across a discontinuity. Unknown charges or absent operational support remain unknown.

## Proposed integration architecture

```mermaid
flowchart LR
  O[Retained geometry / path observations] --> Q[Existing source and request custody]
  Q --> S[Proposed bounded surface contract]
  S --> R[Existing governed result retention]
  R --> C[Proposed covariance hardening / explicit mapping]
  C --> W[Existing twin and workbench inspection]
  R --> G[Existing evidence graph and temporal claims]
  G --> P[Package correction and recipient custody]
  W --> A[Existing exact-action review]
  A --> H[Operational action remains held until separately qualified]
```

`S` and covariance hardening in `C` are proposed; the other boxes name existing services or the active product-custody workstream, not a newly installed end-to-end surface provider.

The sequence should be:

1. **Harden the existing covariance seam.** Add the concrete scale/identity regressions above and qualify its unchanged scientific consumers before expanding method breadth.
2. **Add a bounded transfer-record inspection profile.** Preserve original bytes and digest separately from normalized data. Validate schema, units/frame, grid, observation mode/domain, source identity, chart coverage and unknown fields before constructing donor objects. Reuse `strict-json` and existing retained-observation custody. The existing SET profile's eight-component/20-KiB limits do not become universal limits or permission to silently truncate a larger record.
3. **Add shared-heading uncertainty as a thin composition.** Keep the donor one-input/one-to-eight-output contract and its snapshot identity. Bind retained sources, create an ordered local covariance artifact and apply the hardened shared pushforward. Preserve omitted lateral, geometry, registration and sensor-noise contributions as explicit absent coverage. Reuse the existing queue, budgets, worker isolation, supervisor validation and result store.
4. **Only then add a distinct general-surface method.** A candidate `geometry.parametric-surface-transfer.v1` should be separate from `geometry.curvature-transfer.v1`. Start with an allowlist of built-in surface families and typed parameters; refuse arbitrary code, callable deserialization and undeclared CAD/fitting behavior. Keep imported sampled curvature as another explicit domain with its own declared interpolation.
5. **Compose measured uncertainty and logistics consequences.** Add separate declared observation/calibration/registration contributions, correlation structure and a qualified business model. A display mesh or a calibration ID alone is not that qualification.

The runtime choice is a concrete engineering dependency. The current Python worker installs Pydantic only, and `runtime-handlers.ts` maps Python execution to `python/stac_observation.py` with Observation-shaped output handling. A Python/NumPy CSR kernel needs explicit id/version dispatch, pinned NumPy/solver dependencies, derived-artifact output validation, source/image bindings and an actual isolated-worker rehearsal. A catalog row alone cannot install this capability. An original bounded TypeScript implementation is an alternative, but it needs independent numerical comparisons and should not claim donor parity by name.

For volume, keep the complete retained path while computing bounded requested views. Shared-pose covariance across many samples has a low-rank structure; a future factor/structured-covariance contract can preserve its correlations without materializing an unbounded dense matrix. That needs its own validated representation: current full-matrix artifact limits cannot be bypassed by replacing the matrix with diagonal marginals or an undocumented factor.

### Required contract details

- Distinguish the original byte digest, donor record/snapshot identity, normalized local request digest, method identity, invocation and output digest. Do not overwrite abbreviated historical geometry identifiers with new full snapshot hashes.
- Require actual source payload binding, not just a list of unrelated retained IDs. Kernels remain credential-free; any source hydration/validation happens at the existing controlled boundary before dispatch.
- Declare the arclength interval, actual grid, surface/model epoch, units, path type and transported frame. Latitude/longitude degrees, local metres and graphics coordinates do not convert implicitly.
- Record requested/retained coverage and truncation reason. Unknown curvature cannot become zero; interpolated values remain model outputs under a named interpolation policy.
- Keep integration error, linearization error, source-geometry uncertainty, initial-pose covariance, shared calibration/registration uncertainty and sensor noise distinct. Sum terms only under declared dependence assumptions. Covariance completeness is relative to its declared quantity set; report physical-budget incompleteness separately without inventing absent scalar quantity IDs.
- State whether a result is first-order tangent response, intrinsic distance or ambient chord. Refuse unavailable mode/domain pairs. An imported path does not acquire a continuous shortest-path solver or a measured validity envelope.
- When converting `m` to `mm`, transform coordinates/arclength and the appropriate transfer/covariance terms consistently; curvature scales as inverse length squared. A scale used for numerical normalization is not a physical unit conversion.
- Use existing quota/deadline/memory/lease controls. Bound steps, probes, candidate count, output bytes and joint-covariance dimension before execution. Retain a typed refusal or partial result; do not silently return a prefix as a complete route.
- Reuse existing read custody and `UNADMITTED`, `authoritative:false`, `executionAuthorized:false` boundaries. The viewer cannot improve the qualification state of the source it renders.

## Local acceptance before a new surface capability is called complete

1. Existing constant-curvature receipts and all existing visualization options remain compatible.
2. Plane/cylinder/sphere/pseudosphere anchors reproduce the expected transfer columns; cylinder curvature is not confused with Gaussian curvature.
3. Analytic-jet and finite-difference surfaces are compared with explicit error; step refinement and perturbation refinement are separate checks.
4. Near chart boundaries or conjugate points, results carry a refusal/truncation/identifiability status with actual requested coverage preserved.
5. Shared-heading covariance retains off-diagonal entries and legitimate rank deficiency. Unknown additional contributions do not become zero. Unit/scale changes preserve the physical result or fail explicitly outside a declared numerical profile.
6. Imported curvature requires an explicit interpolation policy; failed upstream artifacts are refused. Unverified geodesic assumptions cannot satisfy an operational route gate.
7. Retained-source bytes, exact request, isolated execution, supervisor validation, result retention, read custody and replay are exercised as one local workflow, including source tampering, tenant mismatch, timeout and unavailable-input cases.
8. A corrected geometry/model produces a new projection and correction path to affected claims/packages. Earlier known-at state and delivered artifacts remain reconstructible.

These are locally constructible engineering checks. Passing them would qualify the stated computational path, not physical sensor performance, commercial source rights, vehicle safety or autonomous control.

## Execution evidence and limits

- Python `3.12.14`, NumPy `2.3.5`, isolated pytest `8.4.2`; no global package installation.
- An isolated wheel built successfully as version `0.3.0`.
- Focused donor suite: **239 passed**, including shared-heading export, covariance eligibility, integrators, surfaces and transfer-record contracts.
- Full non-numerical donor suite after package installation: **1,003 passed, 45 skipped, 65 deselected**. The 45 skips are conditional documentation assertions whose text names no applicable report schema/check count/failure claim; they are not 45 missing scientific runtime implementations.
- The first uninstalled source-tree run had one failure because distribution metadata was absent. Installing the real wheel corrected that environmental failure; the successful full run above is the follow-up evidence.
- Separately marked numerical suite: **65 passed, 1,048 deselected**, including the regenerated experiment/reference comparisons and measured validity-envelope probes. Together the disjoint runs exercised **1,068 passing tests and 45 conditional documentation skips**, with no remaining failures. Source pytest passes do not establish fresh native C++/Julia, Blender, Godot or deployed Orphic worker qualification.

A six-case cross-implementation check also compared the current Orphic constant-curvature RK4 matrices against the donor's analytic transfer implementation on `s ∈ [0,0.4]`. It confirms the existing narrow convention and expected refinement behavior; it is not parity with the donor's general-surface solver.

| K | Maximum absolute matrix error, step 0.1 | Error, step 0.05 |
|---|---:|---:|
| -1 | 3.5022e-7 | 2.2186e-8 |
| 0 | 0 | 0 |
| +1 | 3.1673e-7 | 1.9510e-8 |

The nonflat error ratios are approximately 16, consistent with RK4 refinement. The comparison is retained at `/tmp/orphic-surface-comparison.json`.

Executed donor-suite commands, from the extracted source tree:

```bash
PYTHONPATH=/tmp/orphic-surface-test-tools:src OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 \
  python3 -m pytest -o addopts='' -q -m 'not numerical' \
  --junitxml=/tmp/orphic-surface-contracts.xml
PYTHONPATH=/tmp/orphic-surface-test-tools:src OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 \
  python3 -m pytest -o addopts='' -q -m numerical \
  --junitxml=/tmp/orphic-surface-numerical.xml
```

Study artifacts are local: `/tmp/orphic-surface-contracts.xml`, `/tmp/orphic-surface-targeted.xml`, `/tmp/orphic-surface-numerical.xml` and corresponding logs. The source tree is `/tmp/orphic-surface-study/Notations-Surface-RunTime-main`. No branch was merged or pushed and no source register's production/execution status was changed by this study.

Related company adaptation: [Freight enterprise design](FREIGHT-ENTERPRISE-DESIGN.md). Current implementation sequence: [Local completion](../LOCAL-COMPLETION.md).
