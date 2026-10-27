# CoordinateTransformations donor and framed sensor transformations

Reviewed 2026-10-27 for Orphic's calibrated sensor, industrial twin and multimodal logistics evidence path. Archive instructions were read as source material, not as authorization to run setup or alter the operating environment.

## Source identity, license and review coverage

- Uploaded archive: `CoordinateTransformations.jl-master.zip`, 29,700 bytes, 29 archive entries.
- SHA-256: `c321115c59f5b5874505966765df25f29bb76b5f2a19880831e0f6b50608c8f0`.
- `Project.toml` declares CoordinateTransformations `0.6.4`, Julia `1.10` compatibility and the `LinearAlgebra`/`StaticArrays` dependencies.
- `LICENSE.md` supplies the MIT Expat license, copyright 2016 Fugro Roames, Andy Ferris and Chris Foster. License notices would need to accompany copied material. The implemented Orphic module is original TypeScript using general transformation mathematics; no donor source, tests, package or dependency was copied or installed.

The implementation review covered `src/CoordinateTransformations.jl`, `src/core.jl`, `src/affine.jl`, `src/coordinatesystems.jl`, `src/perspective.jl` and `src/kabsch.jl`; package and API documentation covered `README.md`, `Project.toml`, `LICENSE.md`, `docs/src/index.md` and `docs/src/api.md`. Test review covered `test/runtests.jl`, `test/core.jl`, `test/affine.jl`, `test/perspective.jl` and representative forward/inverse, derivative, quadrant and units cases in `test/coordinatesystems.jl`. Repetitive coordinate-system test cases were structurally reviewed rather than equally deeply verified. No Julia donor test suite was executed; current host Julia availability and dependency resolution were not established by this assessment.

## Relevant capabilities and integration choices

1. **Composition is a typed operation.** The donor's `compose(t1,t2)` applies `t2` first, then `t1`, and specializes common affine compositions instead of repeatedly applying arbitrary code. Orphic now records explicit steps in application order and emits the composed linear/translation map plus the calibration digest/direction/frame trace. This avoids an undocumented order convention when connecting LiDAR, camera, vehicle, yard and local twin frames.
2. **Inversion must invert the whole map.** A translation changes sign only after it is mapped through the inverse linear part. Orphic implements the full numerical affine inverse and tests metre-to-millimetre forward/inverse round trips, including covariance.
3. **Points and directions differ.** The donor's custom ray tests transform the ray origin with translation and its direction with the linear map only. Orphic makes `point`/`vector` an explicit request field, avoiding origin shifts being added to directions.
4. **Differentiate the declared model.** The donor provides coordinate and parameter derivatives and tests them against dual-number derivatives. Orphic's bounded linear map supplies the exact model Jacobian for input-coordinate covariance propagation. Calibration uncertainty is kept outside that conditional covariance, explicitly unknown.
5. **Convenient coordinates do not define a geodetic datum.** The donor's spherical convention uses azimuth and latitude-like elevation, and its camera map has an explicit negative offset convention. Orphic does not interpret those generic types as WGS84/ECEF or silently infer camera/CRS conventions. Existing correlated registration, affine reconciliation and camera-ground projection retain their distinct contracts.

## Observed boundaries and risks

The donor is a numerical library, not a source-admission, identity, calibration-history or execution-control service. Its transforms do not themselves carry Orphic tenant IDs, source observations, validity intervals or authoritative standing. Directly accepting a free-form matrix or frame label would not establish physical calibration or map accuracy.

The source explicitly warns in `src/affine.jl` that local affine approximation can suffer large-coordinate cancellation. `PerspectiveMap` deliberately projects behind-camera points and divides by the final coordinate, leaving culling and zero-depth handling to the caller. `transform_deriv_params` for general `LinearMap` and `AffineMap` remains marked TODO. Cartesian-to-polar/spherical/cylindrical derivative expressions divide through the first Cartesian component; source inspection identifies a potential nonfinite result on a non-origin axis where a more stable equivalent derivative exists. This is a source-level numerical observation, not a claim that the donor's Julia suite was executed. None of those nonlinear/perspective derivative paths was imported.

The Kabsch and point-pair affine fitting routines estimate transformations; they do not establish field accuracy, dense correlated covariance or held-out control quality. They therefore do not replace Orphic's existing correlated-registration contract. A future Julia-backed producer must bind its package/manifest, code, runtime image, numerical conventions, calibration evidence and replay validation before its output is used operationally.

## Built Orphic contract

`src/scientific/frame-transform.ts` exports:

- `frameCalibrationDigest(calibrationWithoutDigest)`.
- `transformFrameChain(FrameTransformRequest): FrameTransformReceipt`.
- Request schema `spatial.frame-transform.request.v1`; output schema `spatial.frame-transform.receipt.v1`.

The request permits one through sixteen proper 3D rotations with explicit `m` or `mm` coordinate units and destination-unit translations, one through sixteen forward/inverse steps, and one through 256 Cartesian point/vector samples. Every supplied calibration must be used. Each calibration's complete content digest, source/destination frames, unit labels and half-open validity interval are checked at the declared capture time. Sample source frame and unit must exactly match the composed chain. No Earth datum, map projection, polar/spherical conversion, moving-frame derivative or extrapolated calibration is inferred.

Null coordinate components remain unknown whenever the composite row depends on them. Exact zero coefficients can leave independent axes known; tiny nonzero coefficients are never dropped merely to fill a result. Unknown covariance remains null; a partial coordinate input cannot assert a complete covariance. Complete input covariance is validated for finite shape, symmetry and positive semidefiniteness, with a normalized `1e-12` roundoff tolerance. A pivoted factor pushforward constructs symmetric output covariance with nonnegative variances rather than a cancellation-prone direct matrix product. The output is conditional on fixed calibration; shared calibration, pose, timing and inter-sample uncertainty remain unrepresented and `uncertaintyComplete` stays false.

Requests have strict bounded JSON shape, no accessors, sparse/decorated arrays, hidden fields, symbols, nonfinite values or authority additions. Exact calibration/sample source union must match `inputObservationIds`; input and receipt digests bind the complete declared computation. Results retain tenant, capture time, frame/unit trace, transformed partial values, covariance basis and source lineage, and always carry `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`. The existing governed compute API/queue/retention path supplies identity and custody; this module adds no second authority.

`tests/frame-transform.test.ts` independently checks point versus vector translation, ordered composition, full inverse and unit/covariance round-trip, correlated and rank-one covariance, partial-axis propagation, tiny dependencies, half-open calibration times, calibration digest tampering, wrong source frame/unit, disconnected steps, reflection/invalid covariance/lineage/authority refusal, and sparse/accessor/nonfinite/bounded-input refusal. Focused tests and lint passed. These tests establish declared-model behavior, not physical sensor accuracy or permission to control a vehicle.
