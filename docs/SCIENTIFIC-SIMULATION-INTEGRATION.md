# Simulation, environmental intelligence and structured evidence

Ten accessible archives in the second donor group informed five new original kernels plus optional Julia reporting/developer tools. They extend the existing evidence, compute and operations platform. No donor application, agent workflow, dataset, model weight, solver or replacement database was installed. [Archive provenance](./DONOR-WAVE2-PROVENANCE.md) records exact bytes, licensing, review scope and the unavailable SemSegBuoyShip upload.

## Implemented runtime additions

| Source projects | Compute ID / version | Observable integration | Limit |
| --- | --- | --- | --- |
| TruckDrive; Autonomous-Truck-Sim | `simulation.truck-replay` / `simulation.truck-replay.v1` | Recorded/simulated longitudinal sample assessment with interval stopping gaps, gap margins, TTC, conflicts and explicit unsupported temporal intervals | A declared braking model, not continuous trajectory safety, autonomous driving, CARLA installation or trained policy qualification |
| Graphify | `graph.import-graphify` / `graph.import-graphify.v1` | Imports actual NetworkX node-link exports into the existing `SystemGraph`; preserves legacy direction, parallel links, conflicts and raw source metadata; holds/rejects unmapped relations | Candidate graph only; no ontology admission, crawler, model agent or unsupported relation inference |
| CoordinateTransformations.jl | `spatial.frame-transform` / `spatial.frame-transform.v1` | Digest-bound calibrated 3D frame chains, explicit m/mm scale, forward/inverse order, point/vector semantics, partial coordinates and correlated covariance | Conditional on supplied calibration; no calibration estimation, geodetic CRS conversion, field accuracy or action authorization |
| Oceananigans.jl; ClimateTools.jl; DynamicGrids.jl | `environmental.corridor-exposure` / `environmental.corridor-exposure.v1` | Frozen rectilinear ensemble-grid exports with producer/code/config/artifact identities; exact space/time-cell containment and threshold checks at requested stationary corridor samples | No native NetCDF/JLD2/Zarr reader, PDE/grid solver, live forecast or moving-corridor coverage claim; missing/dry/land/out-of-support cells remain unavailable |
| DataFrames.jl | `transformation.evidence-table-join` / `transformation.evidence-table-join.v1` | Typed, digest-bound many-to-one left joins with unit/key validation, row/cell provenance, explicit null handling and held duplicate-right-key diagnostics | No row multiplication, arbitrary duplicate selection, invented zero, database replacement or automatic admission |

The current catalog has **68 transformations**, including **65 Node kernels** and **57 operational kernels**. The five additions use the same retained source references, exact immutable request snapshot, authenticated compute API, durable queue, image binding, isolated worker, deterministic supervisor recomputation, encrypted artifact storage, lineage, outbox, audit and governed read boundaries as the first group.

See [operational submission and read protocol](./OPERATIONS-DONOR-INTEGRATION.md). The additional request schemas are `simulation.truck-replay.request.v1`, `graphify.import.request.v1`, `spatial.frame-transform.request.v1`, `environmental.corridor-exposure.request.v1` and `transformation.evidence-table.join-request.v1`. `scientificRehearsalCases()` provides small deterministic synthetic payloads for all five and is included in the normal Node image rehearsal.

Every receipt carries exact source lineage, a request/input digest, content digest, `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`. Retention establishes custody of declared claims. It does not establish that a source document supports a scalar, that a calibration describes installed hardware, that an ensemble is calibrated, or that a simulator reflects road conditions.

## Integration details that matter operationally

Truck evidence retains recorded versus simulated mode. Model checks apply only to supplied sample intervals. All positive gaps between intervals remain visible, including gaps below the configured policy threshold; a sparse replay cannot become a continuous safety certificate. Unknown velocity/gap/model inputs remain unknown.

Graphify export edges require an explicit relation-to-Orphic mapping. `directed: false` does not erase the donor's documented ordered arc semantics; legacy `_src`/`_tgt` markers are handled explicitly. Missing source bindings and unknown relations remain visible. Hyperedges are not silently expanded into pairwise facts. Imported nodes and relations remain candidates within the existing graph authority.

Frame transforms compose in listed application order and distinguish translating points from translating vectors. Calibration validity is half-open, frames/units must connect exactly, and digests bind the full calibration payload. Unknown coordinate components propagate only to dependent output axes. Covariance uses a stable factor pushforward and remains conditional on fixed calibration; unobserved calibration error is not treated as zero.

Environmental exports declare cell-bound support, coordinate/value units, Gregorian calendar, member identity, masks and flattening order. Queries cannot extrapolate, wrap coordinates, assume a uniform field, interpolate across gaps, or turn missing members into zero. Reported duration coverage applies to requested stationary samples; it does not certify the entire route. Native solver point samples, averaged fields, staggered coordinates, halos and alternative calendars require explicit upstream normalization before this contract accepts them.

Evidence joins validate frozen table content digests and matching key types/units. Duplicate right keys hold the whole join with diagnostics. Null keys either never match or hold according to explicit policy. Numeric join keys must be safe integers. Missing right cells retain absence reasons and source context; zero and false remain actual values.

## Optional Makie and JETLS paths

The [optional Julia tools](../platform/industrial-data-platform/scripts/optional-julia/README.md) add a real Node exporter from an actual governed `{job,result}` response into a strict report. It independently verifies the expected tenant, job and retained-result digest before exporting supported risk, additive explanation, truck-margin or environmental-envelope panels. Files are created without overwrite, with restricted permissions; CLI output contains metadata/hashes rather than analytical values.

The original CairoMakie renderer plots independent interval marks and explicitly lists missing rows. It requires the exact prepared-file SHA-256 and visibly labels `UNADMITTED`, tenant, job and retained output digest. The separate profile pins top-level CairoMakie/JSON/Julia versions; it has no resolved transitive manifest. Node preparation tests are included in `npm run test:reports` and the standard backend test command.

JETLS has an opt-in launcher for an operator-selected, provisioned, trusted checkout and target project. It installs nothing and does not enter the production worker. Analysis can load Julia code; skipped inference is not successful qualification.

Julia is unavailable on this host. Package resolution, Makie rendering/visual inspection and JETLS execution are **unverified**. No installed native solver, resolved renderer image or successful Julia diagnostic run is claimed. The existing web twin and its visualization/provider contracts remain the workbench; optional Julia graphics are presentation derivatives, not another control panel or evidence authority.

## Verification scope and unavailable source

Focused tests cover independent braking bounds, graph schema/direction/conflict handling, frame inversion/scaling/PSD/partiality, grid masks/thresholds/time containment, join cardinality/nulls/digests, and report result/tenant/privacy bounds. Independent reviewers checked braking interval corners and covariance pushforward numerics. Integration tests exercise every new operation through retained request custody, actual isolated Node processes and supervisor validation. The real PostgreSQL/S3-compatible test exercises all fifty-seven operational kernels through authenticated source/request retention, encrypted results, artifact lineage, outbox and read/audit receipts.

These tests do not run CARLA, train a neural policy, execute ocean/climate/grid solvers, establish real sensor accuracy, connect a licensed provider, validate semantic segmentation or authorize physical control. Existing clean-image, hosted identity/storage/recovery and commercial/operational gates still apply.

`SemSegBuoyShip-main.zip` exceeded the transfer tool's 32 MiB limit and was unavailable locally. Its contents, rights, dataset splits, weights and accuracy remain unreviewed. A smaller source-only archive or exact accessible revision is needed for that portion; no different upstream version was substituted.
