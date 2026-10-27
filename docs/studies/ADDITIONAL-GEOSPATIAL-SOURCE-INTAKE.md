# Additional geospatial source intake

Date: 2026-10-27. This study covers the locally available `3d-geospatial.com-master.zip` and `three-geospatial-main.zip`, plus the explicit transfer limits for two other requested archives. It supplements the [Rust spatial study](RUST-SPATIAL-TWIN-SOURCE-INTAKE.md). It changes documentation only; it does not add a renderer, numerical package, data service, external plugin or operational authority.

## Source identity and qualification boundary

| Upload | Identity | What it actually contains | License and execution status |
| --- | --- | --- | --- |
| `3d-geospatial.com-master.zip` | 8,203,129 bytes; SHA-256 `3c6c9af7659b17bd395be13726bc5f9ec1337c2dc33ae3eb1f538c502065919c`; 712 archive files | Eleventy documentation site, package 1.0.0, guides/code examples, QA scripts and generated `_site` output | README reserves rights unless a license states otherwise; no root reusable-code license was found. Concepts assessed; prose/snippets were not copied into product code. No site or geospatial example was executed |
| `three-geospatial-main.zip` | 998,332 bytes; SHA-256 `d45bcc5166774a015fa09765a766f18752961ac27ebb795429510aa822760b8b`; 820 archive files | Nx/TypeScript monorepo; `@takram/three-geospatial` core 0.9.1; atmosphere/cloud/effects packages and Storybook examples | Root MIT. README labels core/effects Alpha and atmosphere/clouds Beta. Selected critical source reviewed; no dependency install, GPU build or donor tests run |
| `Hydro3DJS-main.zip` | User upload `file_00000000f7e481f583166620d5e40b52` | Source unavailable to this intake | Download tool refused: `file exceeds the executor transfer limit of 32 MiB`. No version, license, hydrodynamic capability or implementation equivalence inferred |
| `geospatial-main.zip` | User upload `file_000000000d7881f5ac8993caefc9fb01` | Source unavailable to this intake | Same 32 MiB transfer refusal; no source review or integration claim |

The [machine-readable record](ADDITIONAL-GEOSPATIAL-SOURCE-INTAKE.json) identifies selected reviewed paths and their hashes. All archive paths were inventoried; critical-path review was selective, not equal-depth review of 1,532 files. ZIPs identify bytes, not an upstream Git commit. Referenced websites, advertised performance and CI badges were not treated as execution evidence.

## Documentation library: useful engineering principles, not an executable system

The 3D Geospatial site has strong conceptual coverage of horizontal/vertical reference systems, local ECEF/ENU transforms, precision loss in GPU buffers, point-cloud coverage, mesh validity, multiresolution tiles and format-specific QA. Those topics fit Orphic's logistics facilities, UAV capture, terrain and industrial twin. It is a guide collection with examples, not a ready-to-mount ingestion or database runtime.

The reviewed vertical-datum and ECEF/ENU guides require explicit source and target compound CRSs and geoid grids. Their examples are instructional. Network-enabling PROJ does not by itself prove the selected operation used the required grid, and a plausible-looking output or zero height change does not prove datum agreement. Orphic's contract should retain the selected operation/grid digests, datum/epoch, units, axis order, area of use, accuracy/limits and a control-point check; it should refuse an unavailable required grid. Automatic remote grid discovery is not a substitute for reproducible retained inputs.

The IFC validation example selects the first map conversion after warning about multiple conversions. That is insufficient for a model with several contexts. A future Orphic IFC importer must bind the conversion to the actual representation context and retain unit, scale and placement composition. There is currently no claim that the existing OBJ/brief methods implement full IFC. The source's default-tolerance and sample-data assumptions must not become universal acceptance thresholds.

The precision guide correctly highlights why absolute ECEF coordinates in float32 lose sub-metre detail. Orphic already has [WGS84/ENU utilities](../../src/geo/referenceFrames.ts), a render budget and a [local-origin terrain view](../../src/industrialReview/terrainLayer.ts). Future tiles should store small local vertex coordinates with declared high-precision transforms. Render-origin changes may change display transforms; they must not mutate retained source positions or accepted state.

The site's `scripts/check-codeblocks.mjs` parses JSON, checks Python/Bash syntax, invokes linters and checks code-block formatting. It does not execute a complete PDAL/PROJ/Open3D/IFC pipeline against retained real datasets. Consequently, neither the site's engineering claims nor a syntactically valid snippet supplies physical accuracy, memory, throughput, data-rights or production evidence for Orphic.

Because the uploaded README reserves rights and no root permissive license was found, retain this as a reference study. Build original bounded implementations from standards and already licensed libraries; do not vendor the guide text or snippets as if they had an MIT license.

## Three-geospatial: compatible rendering ideas with explicit seams

The donor takes a modular Three.js approach, so it fits the current rendering stack better than replacing the app with a Bevy application. It still has material compatibility and trust boundaries:

- `packages/core/package.json` declares core 0.9.1 with `three >=0.170.0`, React >=19 and R3F >=9 peers. The donor workspace develops against Three 0.184.0 and types 0.182.0; Orphic currently uses Three 0.180.x with a plain TypeScript frontend. A permissive peer range is not proof every shader/plugin or WebGPU API is compatible. R3F/Storybook are not reasons to replace Orphic's current view architecture.
- `Geodetic` uses longitude/latitude **radians** and ellipsoidal height. Orphic's evidence-facing [reference-frame seam](../../src/geo/referenceFrames.ts) uses explicit degree/metre fields. Conversion requires named units and datum, not tuple-position guessing. `Geodetic.set` preserves an existing height when height is omitted, so object reuse must not fabricate a height for a partial observation.
- `Ellipsoid` and ellipsoid-surface projection are rendering/math utilities. `projectOnEllipsoidSurface` returns no projection at the centre and iterates to a numerical tolerance; the reviewed loop has no explicit iteration budget. A server method over untrusted inputs would need finite/range checks, a deterministic iteration cap, convergence status and independent numerical tests. It is not a ready-made governed geodesy contract.
- `TilingScheme.ts` explicitly leaves slippy-map/EPSG:3857 support as TODO. The implementation starts from a geographic rectangle and uses bit shifts for zoom sizes. Validate bounded integer zooms and the particular Y-axis convention; do not reinterpret it as an arbitrary XYZ/TMS provider client. `TileCoordinate.traverseChildren` can expand exponentially with depth; a display caller must bound both depth and total nodes.
- The Storybook `CesiumIonTerrainPlugin` extends remote Cesium authentication and registers a quantized-mesh plugin. Storybook is an example, not production integration. Do not put access tokens in the control panel or use this plugin as a way around current approved intake/read boundaries. Use retained/pinned local assets first.
- The example worker pool limits workers to eight and uses LIFO to favour current camera requests. That limits concurrent workers, not queue bytes or total pending tasks. Orphic needs cancellation/supersession, a finite queue, per-task decoded limits and a browser memory budget matched to the host; eight workers is not automatically appropriate for a five-CPU environment.
- The README documents an incompatible migration from shader-chunk APIs to node-based WebGPU APIs, with clouds still in progress. Pin one supported rendering profile. A WebGL fallback and browser/device checks must be demonstrated before exposing it as the default.

Atmosphere, clouds, glare and lighting are display products. They must not look like measured weather, visibility, thermal data or certified sensor simulation. Preserve source coverage and advisory status; label synthetic weather/lighting explicitly. The presence of a physically motivated shader does not qualify a logistics disruption model or train an AV policy.

## Application to the existing operating system

| Requirement | Existing seam | Relevant source contribution | Remaining gate |
| --- | --- | --- | --- |
| One workbench with existing views preserved | [control panel](../../src/controlPanel/model.ts), [scene workspace](../../src/sceneWorkspace/model.ts) | Modular rendering components and bounded worker ideas | Integrate one display layer through a current purpose-bound read; preserve tenant changes, selection, time and receipt lineage |
| Honest 3D location and height | [reference frames](../../src/geo/referenceFrames.ts), backend [geodetic coordinates](../../platform/industrial-data-platform/src/scientific/geodetic-coordinates.ts) | Named ECEF/ENU transforms, datum/epoch and unit gates | Independent surveyed/control fixtures and grid-specific transformations; no implicit NAVD88→ellipsoid conversion |
| Scalable geographic visualization | [render budget](../../src/core/renderBudget.ts), terrain layer | Finite LOD, local origins, immutable derivative tiles | Actual tile/decoded-memory/queue/GPU load tests; no accuracy claim from more triangles |
| Evidence-rich point clouds and facility models | Retained objects, exact methods, artifact lineage | Coverage checks, valid mesh/format metadata, derived asset manifests | Bounded decoder and dataset rights; full IFC, LAS/COPC and city-scale 3D Tiles remain individually scoped work |
| AV/UAV/digital-twin experimentation | Existing advisory fleet/simulation methods | Realistic display context and reproducible scene assets | Sensor/physics calibration, trained policy/holdout evaluation and hardware-in-loop qualification remain separate |

This intake closes the missing source-disposition record for the two available uploads. It does not mark all desired renderers, formats, physical models or unavailable archive sources implemented. Continue the root's sequential local queue; these mechanisms can be admitted as one retained-input/contract/artifact/read/display slice at a time without another authority layer.
