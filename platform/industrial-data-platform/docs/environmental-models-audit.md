# Environmental model donor review and corridor exposure integration

Review date: 2026-10-27. The supplied archives were inspected as evidence, not as instructions to install or run software. No upstream source code, simulation data, compiled package, model result, credential, or license-restricted routine was copied into the product.

| Donor archive | SHA-256 | Manifest version | License evidence |
| --- | --- | --- | --- |
| `Oceananigans.jl-main.zip` | `e66faca7fdfa40b9833ebbe010009f0d9e7fde90315217e02cf9dff9f730b378` | `0.116.1` | `LICENSE`: MIT, Climate Modeling Alliance |
| `ClimateTools.jl-master.zip` | `2e257f24df7218bf5218fd416ce27cef0b1e40eec5ae3e9d26a905cfcb1cec8d` | `0.27.0` | `LICENSE.md`: main ISC-style permission grant; named xclim-adapted files under Apache 2.0; `drought_dc` function under GPL-2 |
| `DynamicGrids.jl-dev.zip` | `9281d6960097a559a81a4d69d693fc4bf3f93b24b5c6b68ba52a6c9be98ad9e7` | `0.21.4` | `LICENSE.md`: MIT Expat, Rafael Schouten |

ClimateTools' README uses an MIT badge, but its actual license file contains a different main grant and specific notices. That file-level distinction must survive any future package redistribution or source reuse. No code from its ISC-style, Apache or GPL sections was ported here. Manifest versions identify the supplied source trees; they do not prove a Julia installation, reproduced simulation or field qualification.

## Scope and inspected implementation

These are substantial scientific libraries, not small logistics demonstrations. Review covered their manifests, licensing, public data/output model, critical normalization and masking paths, and corresponding tests. It was targeted deep inspection, not equal-depth verification of every file, GPU kernel or numerical solver.

**Oceananigans:** `Project.toml`, `README.md`, `LICENSE`, `src/Grids/rectilinear_grid.jl`, `src/OutputWriters/output_serialization.jl`, `src/OutputReaders/field_time_series_indexing.jl`, `src/ImmersedBoundaries/mask_immersed_field.jl`, `ext/OceananigansNCDatasetsExt/netcdf_writer.jl`, `docs/src/simulations/output_writers.md`, `docs/src/simulations/checkpointing.md`, `test/simulation/netcdf_writer.jl`, and `test/simulation/output_readers.jl`.

**ClimateTools:** `Project.toml`, `README.md`, `LICENSE.md`, `src/ensembles.jl`, `src/regrid.jl`, `src/cf_conventions.jl`, `docs/src/datasets.md`, `docs/src/scenarios.md`, `docs/src/validation.md`, `test/ensembles_test.jl`, and `test/regrid_test.jl`.

**DynamicGrids:** `Project.toml`, `README.md`, `LICENSE.md`, `src/outputs/array.jl`, `src/simulationdata.jl`, `src/extent.jl`, `src/settings.jl`, `src/boundaries.jl`, and the relevant output/rule/masked-grid portions of `test/outputs.jl`, `test/rules.jl`, and `test/integration.jl`.

No upstream test suite was executed. Existing Julia/GPU runtime availability and package compatibility were not assumed from archive content.

## What strengthens Orphic

1. **Ocean and port process models as explicit derived evidence.** Oceananigans can produce currents, tracers, free-surface and related fields on CPU or GPU. It separates model setup from output schedules and writes location/grid metadata. Those are useful producers for port-access, berth, channel, coastal exposure and disruption scenarios. Its checkpointing documentation explicitly requires reconstructing configuration; a checkpoint restores prognostic state rather than proving the forcing, closures and boundary setup. Orphic therefore retains separate code, configuration and output-artifact digests.
2. **Ensemble identity, coordinates and missingness before statistics.** ClimateTools' ensemble implementation normalizes axis order and requires coordinate equality across members; its tests exercise NetCDF/Zarr member stacking, member identities and axis permutations. Its regridding tests distinguish strict NaN propagation from configured missing-data tolerance. Those practices fit Orphic's partial-evidence model. Member counts must remain visible when comparing a corridor exposure against a bound.
3. **Mask and boundary semantics are part of a simulation contract.** DynamicGrids distinguishes array history from final-result-only output, exposes physical or abstract timesteps, and makes padding, masks and `Remove`/`Wrap`/`Reflect` boundary behavior explicit. A final frame or a masked-out cell must not be treated as a measured history or zero environmental risk. Arbitrary cellular rules require their own calibration; the framework is not itself a calibrated flood, queue, traffic or cargo-loss model.
4. **Normalization must preserve scientific distinctions.** Oceananigans supports staggered `Center`/`Face` locations, halos, multiple grids, snapshot and averaged output schedules. ClimateTools handles multiple calendars, rotated/curvilinear coordinates and bias-correction workflows. DynamicGrids may use abstract timesteps and mutable object states. A single unnamed array cannot safely represent all these cases.

## Implemented integration

`src/scientific/environmental-exposure.ts` exports `assessEnvironmentalExposure(EnvironmentalExposureRequest): EnvironmentalExposureReceipt`. The contract is an original deterministic adapter/assessment over a bounded normalized frozen export. It does not reimplement any donor solver.

- Request schema: `environmental.corridor-exposure.request.v1`.
- Frozen export schema: `environmental.frozen-grid.v1`.
- Receipt schema: `environmental.corridor-exposure.receipt.v1`.
- Grid fields retain producer name/version, model identity, code/config/output digests, frame, coordinate/value units, calendar, cell/time edges, member identities and source references.
- The export uses strictly increasing rectilinear edges with x-fastest indexing: `x + nx * (y + ny * time)`. Time and spatial cells are half-open. Masked `dry`, `land` and `missing` cells retain `range: null`; `valid` cells require a finite lower/upper interval and source references.
- Each scheduled stationary sample supplies its frame, location and exact start/end interval. Queries outside support or crossing a declared temporal cell return unavailable rather than being clamped, wrapped or extrapolated. Bounds and grid value units must match exactly.
- Threshold output distinguishes a complete interval within declared bounds, an interval straddling a threshold, a supported breach in at least one model member, and unknown support. A known member breach is retained even if another member is missing. Missingness prevents an all-clear; available-member envelopes are explicitly partial where applicable.
- Coverage is duration support for the requested stationary samples, not whole-corridor, area, moving-route, or probability coverage. Samples must be ordered and nonoverlapping; no inference is made between stations.
- Requests are bounded to 1,024 member-cells, 16 members, 128 samples, exact source union, finite numbers, safe JSON data, and 52 KiB. Model output is never accepted as code or deserialized as a Julia object.
- Receipts bind request/content digests and remain `UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`.

The parent integration registers this operation on the existing governed computation rail. Existing request/source retention proves custody of the declared input, not the truth or physical validity of a model. The environmental adapter does not create another evidence authority, scheduler, database or autonomous action service.

## Producer handoff requirements

The new contract is not a native NetCDF/JLD2/Zarr reader. A qualified upstream exporter must prepare a frozen bounded subset and retain the original artifact separately. Useful mappings are:

| Producer | Qualified preparation before Orphic submission |
| --- | --- |
| Oceananigans | Select an explicit depth/surface and scalar field; remove halos; preserve immersed-boundary masks; resolve staggered components through a versioned derivation; retain output schedule/time semantics, grid and forcing/configuration provenance. Do not label one snapshot or a time average as a guaranteed interval bound. |
| ClimateTools | Select the variable/member axis and matching coordinates, normalize calendar and coordinate convention through a declared method, preserve masks/NaNs as missing, and retain regridding/bias-correction assumptions and held-out validation. Unsupported calendars/curvilinear grids require preprocessing; this kernel does not silently transform them. |
| DynamicGrids | Export retained frames with explicit physical coordinates/times, mask and rule/boundary configuration. A result-only output does not supply earlier frames; abstract iteration numbers require a justified time mapping. |

`support: declared-cell-interval-bounds` is an explicit claim requiring upstream justification. Exporters must not manufacture temporal support from the gap between two instantaneous samples. This intentionally excludes nearest-time filling and the donor readers' optional linear/clamped/cyclical interpolation behavior. Likewise, a masked Oceananigans field may contain numerical zero because masking writes zero; zero alone is not evidence of valid water-domain conditions. The mask must be exported separately.

Installing all scientific dependencies into every application worker would add unnecessary native/GPU libraries and deployment coupling. Native Julia model execution belongs in separately pinned, qualified producer images, with bounded workload, solver diagnostics, seeds, checkpoint/configuration custody, raw output retention and a frozen JSON handoff. No such producer image or physical forecast is claimed as installed or validated by this change.

## Verification and remaining limits

`tests/environmental-exposure.test.ts` verifies independent cell/time indexing, interval threshold calculations, partial ensemble masks, duration coverage, support-edge ownership, no extrapolation, digest changes, calendar/unit/frame/lineage refusal, and non-evaluated accessors/hidden/sparse data. Nine focused tests, focused ESLint and backend TypeScript passed on the implementation handoff.

This provides a usable governed consumer for qualified frozen model products. It does not establish a live meteorological/ocean feed, forecast skill, navigation clearance, real-time CFD, container/ship stability, calibrated cellular disruption model, geodetic conversion, cargo-loss probabilities, or automatic route actuation. Commercial source rights, calibration, hardware/solver qualification and the existing production release gates remain necessary.
