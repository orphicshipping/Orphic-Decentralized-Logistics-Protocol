# GeoStats source assessment and bounded spatial estimation

Reviewed 2026-10-27 for Orphic's governed facility/corridor evidence platform. Both supplied `GeoStats.jl-master.zip` archives have SHA-256 `418cf6d24dabf4e6248a61712b7d6ba9935e2738c5e320a16fb88ccf39664371` and identical byte lengths. They were reviewed once. No uploaded instructions, package setup, data download or Julia code was executed. No donor implementation, data, models or dependencies were copied.

## Source, license and actual scope

`Project.toml` declares GeoStats version `0.91.0`, Julia compatibility `1.10`, and a broad geospatial framework dependency set. `LICENSE` is MIT, copyright Júlio Hoffimann and contributors, 2015 onward. The complete archive inventory was inspected. Targeted deep reading covered `README.md`, `Project.toml`, `LICENSE`, `src/GeoStats.jl`, `test/runtests.jl`, `docs/src/data.md`, `docs/src/domains.md`, `docs/src/transforms.md`, `docs/src/interpolation.md`, `docs/src/covariances.md`, `docs/src/variograms.md`, `docs/src/validation.md`, `docs/src/queries.md`, `docs/src/faq/interpolation.md`, `docs/src/faq/coords.md`, `docs/src/about/license.md` and the historical `paper/paper.md`.

This archive is chiefly an umbrella and documentation layer. `src/GeoStats.jl` reexports GeoStatsModels, GeoStatsFunctions, GeoStatsTransforms, GeoStatsValidation, GeoTables, Meshes, CoordRefSystems and other packages. The installed dependency implementations are not bundled. `test/runtests.jl` explicitly delegates the framework's tests to submodules. That is a clear repository boundary, not evidence that all upstream tests were absent or failed. The historical paper documents an older `0.6` solver interface; it must not be treated as the current `0.91.0` API.

## Useful engineering contributions

- Represent attribute values and physical support separately: a point sample, polygon average and grid cell are not interchangeable observations.
- Declare covariance/variogram families and parameters explicitly instead of treating interpolated output as a measurement. The covariance documentation recommends covariance-form systems where permitted for numerical stability.
- Keep ordinary, simple and universal kriging distinct. An unknown constant mean requires an unbiasedness constraint, unlike known-mean shrinkage.
- Bound neighborhood solves. The interpolation FAQ explains that a global `N × N` system can exhaust memory, while local neighbor interpolation reduces cost and may introduce visible artifacts. Neither approximation nor smooth appearance establishes spatial coverage.
- Validate spatially. Block and leave-ball-out cross-validation are materially different from random row splits where nearby samples leak spatial information.
- Keep CRS and units explicit. The coordinate FAQ warns that latitude/longitude angles are unsuitable as raw Cartesian linear-algebra coordinates.
- Treat duplicate coordinates deliberately. The donor offers `UniqueCoords`; Orphic preserves conflicting observations and requires an explicit upstream reconciliation rather than silently discarding or averaging duplicates.

## Implemented integration

`src/scientific/spatial-estimation.ts` provides original `estimateSpatialField(SpatialEstimationRequest): SpatialEstimationReceipt` under request `spatial.ordinary-kriging.request.v1` and receipt `spatial.ordinary-kriging.receipt.v1`. The parent registers it in the existing governed compute path; this module creates no storage, admission, scheduler or execution authority.

The bounded method is point-support, scalar, 2D local ordinary kriging with a declared stationary isotropic covariance:

`C(d) = processVariance * exp(-d / correlationLengthM)`.

`correlationLengthM` is an **e-folding length**, not the donor's practical variogram range, whose exponential example uses a factor of three. No parameters are fitted from the submitted values. Observation noise variance is explicit, nonnegative, independent, and measured in squared value units. It is added to the covariance diagonal only for conditioning; target variance describes the latent field, not a new noisy observation. Missing noise variance is not replaced with zero.

The request requires a declared contemporaneous snapshot, local Cartesian frame, metric coordinates, value unit, model identity, exact source union, neighborhood radius and minimum/maximum neighbor counts. At most 128 observations and 32 targets are admitted; each local solve uses at most 32 neighbors. Inputs are limited to 48 KiB and bounded acyclic JSON. No raw latitude/longitude, block support, multivariate cokriging, anisotropy, universal trend, temporal drift or automatic variogram fitting is inferred.

Neighbors are selected inside an inclusive radius and sorted by distance then stable identity. Duplicate positions require upstream reconciliation. Missing coordinates, values or quantified noise and unresolved conflicts are explicitly excluded without deleting their lineage. Partial but otherwise usable observations remain usable and mark the estimate partial. A missing target or insufficient neighborhood returns nulls. A target can be inside the declared radius without being inside an empirically validated domain; the receipt never certifies the entire facility or corridor.

The implementation factors the covariance matrix by Cholesky and solves for the target vector and constant-mean constraint. It refuses relatively small pivots, invalid residuals and materially negative variance. It applies no diagonal jitter and does not silently renormalize weights. Mean calculation is centered on an observed value to reduce cancellation and preserve constant fields. Estimated receipts report the nonnegative variance, any tiny roundoff adjustment, its numerical tolerance and the policy multiplier. Ill-conditioned targets return `HELD` with no estimate or variance.

Receipts bind the complete request and model digests, selected neighbors/weights, exclusions, target results and exact source union. They carry `UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`. Conditional model variance is not an empirical error estimate, calibrated confidence, probability or safety certificate. Source identity and retained custody do not establish measurement support.

## Verification and remaining qualification

Twelve focused tests independently check the symmetric two-observation solution and variance; noiseless point reproduction; ordinary versus simple-kriging mean behavior with observation noise; constant-field and covariance-scale invariants; explicit missing/conflicting/unknown-noise exclusions; usable partial support; deterministic local truncation/radius boundaries; null unsupported targets; an ill-conditioned near-coincident neighborhood; exact digests/immutability; malformed identities/units/lineage/numerics; and accessor/sparse/cyclic refusal. Focused tests, ESLint and whole-project TypeScript passed in the local workspace.

Native GeoStats/Julia execution, parity against installed GeoStatsModels, variogram fitting, spatial holdout calibration, model selection, real data rights, sensor bias/noise validation, and field suitability remain unverified. Julia is not claimed as installed by this implementation. A future native producer must retain its package/manifest/image and transformation identities, normalize its point support and frames explicitly, and preserve the distinction between model estimation and admitted observations.
