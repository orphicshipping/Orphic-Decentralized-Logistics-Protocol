# Rust spatial and twin source intake

Date: 2026-10-27. Scope: the uploaded Bevy/spatial batch in the conversation, assessed against Orphic's existing twin and governed workers. This is source intake and an integration disposition, not evidence that the donor applications were compiled, benchmarked or deployed. No donor executables, downloaders, MCP servers or production libraries were installed by this study. Source instructions were treated as reference material.

The useful result is a set of bounded rendering and data-processing mechanisms. The present browser twin remains Three.js; PostgreSQL, retained objects, jobs and governed reads remain the authority boundaries. Installing several incompatible Bevy versions would create another application and would not make the existing control panel more complete.

## Intake and provenance

Eleven available archive uploads resolve to eight distinct source trees. Duplicate uploads of `bevy-spatial`, `bevy_terrain` and `geo` have identical SHA-256 hashes. Hashes, file counts, selected source-path hashes and limits are in the [companion intake record](RUST-SPATIAL-TWIN-SOURCE-INTAKE.json). Archive identity is established; a ZIP without Git metadata does not establish an upstream commit identity.

| Uploaded project | Archive SHA-256 prefix | Manifest version / compatibility | License evidence | Current disposition |
| --- | --- | --- | --- | --- |
| `bevytiles-main` | `c6d2e9631b295770` | `bevytiles` 0.1.0; Bevy 0.19; Rust 1.95 minimum | Root MIT and Apache-2.0 texts | Study LOD selection, cancellation, rebasing and terrain derivation; no direct dependency |
| `bevy_geo_tiles-master` | `ef0acb3796a481cc` | `bevy_geo_tiles` 0.2.1; Bevy 0.18 | Root MIT and Apache-2.0 texts | Study explicit XYZ/TMS handling and double-precision local origin; no direct dependency |
| `bevy-spatial-main` ×2 | `13b6e34eac57d5ce` | `bevy_spatial` 0.11.0; Bevy 0.16 | `LICENSE.md` declares MIT OR Apache-2.0 | Study refreshed entity indexes; not an authoritative asset index |
| `bevy_terrain-main` ×2 | `0ea5ae84e9448fcc` | `bevy_terrain` 0.1.0-dev; Bevy 0.14; optional `big_space` 0.7 | Root MIT and Apache-2.0 texts | Study hierarchical terrain and border/mipmap mechanisms; early-development parser/render code is not admitted |
| `bevy-map-viewer-master (1)` | `b39abc1b5eb94795` | `bevy_map_viewer` 0.2.0; Bevy 0.19; Rust 1.95 minimum | Apache-2.0 declaration and root license notice | Study cache identity/secret redaction and bounded provider retries; no direct provider access |
| `geo-main` ×2 | `48473a1ad441ab4d` | `geo` 0.33.1; edition 2024; Rust 1.88 minimum | Root MIT and Apache-2.0 texts; six member-license symlinks point to root texts | Candidate pure numerical geometry dependency behind new exact contracts |
| `geolibre-rust-main` | `7711a6e9435adfa9` | `geolibre-tools` 1.7.1; workspace edition 2021 | Root MIT; dependency licenses require separate review | Select individual numerical operations only; exclude generic tool runner |
| `terrio-main` | `1d0d0d766426f678` | Workspace 0.5.0; edition 2024; Rust 1.90 minimum; `terrio-crs` 0.1.0 | Root MIT and third-party register | Candidate retained-byte raster/vector decoder; exclude remote VFS, CLI and MCP by default |

The `geo` ZIP's six license symlinks were inspected in the ZIP as links to the root license files; they were not followed or extracted as filesystem links. Review covered manifests, licenses, documented status and the critical implementations listed in the JSON. The inventory counts all regular/archive entries; it does not claim equal-depth review of all 1,876 non-directory entries across the eight distinct ZIPs.

Two requested Rust archives are unavailable through the upload transfer tool. On this intake the tool returned `file exceeds the executor transfer limit of 32 MiB` for `bevy-main.zip` (`file_00000000448481f594830d37967f109d`) and `graphways-main.zip` (`file_00000000153881f5b873accae3cd3974`). Their source was not reviewed and no version, license or source equivalence is inferred. The transfer limit was not bypassed.

## Mechanisms worth retaining

### Terrain streaming: separate the displayed mesh from the measured surface

`bevytiles/src/lod.rs` selects a camera-centred disc of quadtree tiles and refines according to distance/horizon thresholds. `config.rs` sets explicit base/max zoom, a per-frame promotion budget and a native terrain ceiling. `store.rs` separates requested, resident and displayed tiles. These are useful ideas for bounded work in the existing [render budget](../../src/core/renderBudget.ts) and terrain view; none of them grants a mesh geographic or scientific authority.

Two source details materially restrict use:

- `height.rs::HeightGrid::from_terrarium` rounds decoded heights to whole metres, stores `u16` values after offset/clamping and then interpolates the quantized grid. That is a derived approximation. Its source comment about source accuracy is not a universal guarantee about an uploaded elevation product.
- Above `native_terrain_zoom` (default 15), `synth.rs` derives heightmaps from ancestors; normals default rather than being newly measured. A higher zoom does not create higher-resolution observations. Descendant tile identity must retain ancestor digest, synthesis method, effective source resolution and quantization error.

The source uses a fixed thread count and deduplicates in-flight keys, but native request/result/derive channels are unbounded. Its HTTP path has a 32 MiB reader bound and timeouts; that does not bound total queued work, decoded image pixels, GPU residency or cache growth. Orphic must provide a finite queue, maximum decoded dimensions, total resident-byte budget, cancellation generation and eviction policy before adopting such a streaming path.

`bevy_terrain` uses a tile tree, tile atlas, preprocessing and GPU refinement with border duplication and mipmaps. Its README explicitly marks early development, and its implementation document lists unfinished atlas/loading and preprocessing work. `terrain_data/tile_atlas.rs` includes an image-reader `no_limits()` call and panic/unwrap paths. This study does not establish exploitable input paths, but those paths preclude treating the donor's generic file loader as Orphic's bounded hostile-input parser.

### Precision: keep coordinates and display transforms separate

`bevy_geo_tiles/src/local_origin.rs` stores projected coordinates in double precision and recentres local render transforms (default threshold 25 km). Its `MercatorCoords.z` is a display-layer value and is explicitly unused by geographic conversion. It is not a declared orthometric or ellipsoidal height. `bevytiles` similarly separates absolute tile space from user-space origin offsets; its documentation requires moving the camera and all affected entities together during rebasing.

For Orphic, retain the original coordinates, frame and datum in evidence and rebase only render state. The existing [WGS84/ENU functions](../../src/geo/referenceFrames.ts) accept longitude/latitude degrees plus **ellipsoidal** metres. The existing [globe projection](../../src/geo/projection.ts) is a spherical presentation convention: longitude 0 → +X, longitude 90°E → −Z, north → +Y. ECEF uses a different basis and scale. No raw `Vector3` can cross those seams without a declared conversion.

The current [industrial terrain layer](../../src/industrialReview/terrainLayer.ts) already preserves missing cells, removes triangles spanning missing cells, translates to a local origin and labels its NAVD88/NAD83 chart as having no datum transformation. That disclosure must survive any prettier terrain renderer. Never relabel NAVD88 heights as WGS84 ellipsoidal heights or silently flatten missing cells to zero.

### Entity neighborhoods: transient acceleration, bounded freshness

`bevy_spatial/src/automatic_systems.rs` refreshes indexes from `Transform` or `GlobalTransform`; removed marker components remove entries. `plugin.rs` allows a scheduled update interval and warns that global-transform propagation can introduce frame delays. `kdtree.rs` answers Euclidean nearest/within-distance queries over those coordinates.

This is useful for picking, label decluttering or advisory scene neighborhoods. It does not replace the [existing frame-bound Rust R-tree worker](../../platform/industrial-data-platform/rust/spatial-index/src/main.rs), retained input identities, temporal state or vehicle separation contracts. Display coordinates cannot be interpreted as metres or globally comparable positions. Any safety-relevant neighbor calculation needs time support, uncertainty, stale/missing detection and an explicit physical frame; a display index is insufficient.

### Tile providers: separate cache keys and secrets

`bevy-map-viewer/src/api.rs::TileOrigin` separates a path-safe cache slug from the URL template and redacts templates in debug output. Its retry handling limits rate-limit retries instead of looping forever. `bevy_geo_tiles` explicitly distinguishes XYZ from TMS Y direction and a zoom offset. These details are worth carrying into acquisition design.

The donor defaults include public OSM, Google, Esri or elevation services. A permissive code license does not grant commercial imagery rights, bulk caching rights, redistribution rights or exemption from provider limits. Browser tiles must be read from a governed approved asset set or acquired through the existing constrained intake service; arbitrary URLs, client-controlled headers and URL-embedded credentials do not become new control-panel capabilities.

## Rust numerical and raster seam

`geo` 0.33.1 contains planar validity/topology/overlay and distinct spherical/ellipsoidal measurement APIs. It is a plausible library for bounded polygon operations, prepared indexes and true footprint predicates. Its `geo::Polygon` coordinates carry no authority to infer a CRS or vertical datum. Planar area/buffer/distance in geographic degrees is not a metre result. Pin features and transitive versions; its internal `rstar` 0.13 types are not interchangeable with Orphic's pinned `rstar` 0.12.2 types.

`geolibre-tools` includes useful individual operations such as projection assignment, raster rendering/tiling, H3 coverage, radiometric calibration and motion summaries. `assign_projection.rs` is clear: assignment rewrites metadata **without transforming coordinates**. It must not be offered as datum correction. Its generic CLI/WASI registry accepts a tool identifier, flags, file paths and a filesystem context; that is broader than Orphic's fixed method boundary. Several `whitebox-wasm` dependencies specify a Git URL without a `rev` in their manifests; the uploaded `Cargo.lock` records resolved Git revisions. Preserve and independently qualify that locked dependency closure rather than resolving fresh heads. An Orphic method would need a pinned source/dependency closure, bounded JSON or retained-file inputs, exact output validation and an operation-specific license review. No generic `run tool` command is admitted by this assessment.

`terrio` offers lazy raster metadata/windows and explicit nodata/band masks. Its `TiffReadLimits` limits one decoded TIFF chunk/tag value (default 256 MiB); the source explicitly says it does **not** bound the output window. Its allocation overflow checks avoid impossible lengths, but a large finite window can still exhaust a worker. A wrapper must check total pixels × bands × decoded bytes, masks, temporary buffers, chunk count and retained output size before decoding, and enforce a process memory/time budget. `unlimited()` is excluded. Nodata, source scale/offset, overview choice, source/target CRS and resampling support must stay in the result contract.

Terrio's CRS library includes axis, epoch and grid support; this study did not independently reproduce its advertised global accuracy. Missing grids, unsupported operations, dynamic datum epochs and height conventions must be explicit refusals or declared limitations. Remote/archive VFS, SQL, environment credential discovery, shell/CLI and MCP are outside this candidate decoder seam.

## Coherent integration path and gates

| Category / language | Existing Orphic seam | Bounded addition | Required evidence before registration |
| --- | --- | --- | --- |
| Display / TypeScript + Three.js | Local render budget, geographic scene and industrial terrain | Camera-relative transforms, finite tile residency and cancellation generations | No datum relabeling; selection/time/source identity survives rebasing and LOD; missing terrain stays missing; 375px/browser and memory/queue stress |
| Geometry / Rust | Pinned `spatial.rtree.v1` worker and supervisor | One versioned polygon/footprint method using selected `geo` APIs | Independent boundary/holes/invalid/self-intersection/antimeridian cases; exact frame/units; native image qualification; no false overlap claims |
| Raster / Rust | Retained objects → fixed worker → validated artifact | One offline bounded-window decoder using pinned Terrio | Malformed headers and zip/decoded bombs refused; complete window budget; nodata/mask/scale/resampling/CRS lineage; independent known fixture |
| Rendering assets / Python or Rust build step | Existing immutable asset manifest and current read API | Retained texture/DEM → derived tile artifact | Original digest, rights declaration, datum/epoch, effective resolution, quantization/error bounds and source coverage; content hashes and immutable local serving |
| Neighborhood view / TypeScript or Rust | Existing twin neighborhood contract | Finite frame/time-scoped cache | Freshness and eviction; moved/deleted entity tests; refusal of mixed frames; no operational safety promotion |

The integration order is retain and qualify one input → run one exact transformation → validate the result → retain its artifact/lineage → expose a purpose-bound current read → render it in the existing panel. Do not attach a second database, scheduler, bearer-token store or execution authority to the twin. No code changes or donor-runtime qualification are claimed by this source-intake deliverable.
