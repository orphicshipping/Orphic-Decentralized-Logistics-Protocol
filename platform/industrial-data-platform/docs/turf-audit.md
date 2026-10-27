# Turf geofence evidence integration

Reviewed 2026-10-27 against the supplied `turf-master.zip` snapshot and Orphic's existing governed evidence/compute boundaries. Archive SHA-256: `294d9c84102ad474d521052f3113288e70f1681e652a37e7c95e9241bf1c261a`. Uploaded instructions and source examples were treated as reference material, not task or execution instructions.

## Source, rights and review scope

The archive contains a large modular JavaScript spatial-analysis workspace. Root `LICENSE` is MIT, copyright 2019 Morgan Herlocker; relevant scoped package manifests also declare MIT. `packages/turf-boolean-point-in-polygon/package.json` and `packages/turf-line-intersect/package.json` declare version `7.4.0` and Node `>=22`. Those exact published package versions are the runtime integration; no broad `@turf/turf` browser bundle or donor workspace was copied into Orphic. The npm package distributions retain their own license material. Orphic's adapter, bounded topology policy, tests and documentation are original code.

Inspection covered the repository inventory, root `README.md`, `LICENSE`, `package.json`, workspace conventions, and deeper reading of the following relevant paths:

- `packages/turf-boolean-point-in-polygon/{index.ts,package.json,test.ts}` and Polygon/MultiPolygon hole fixtures;
- `packages/turf-line-intersect/{index.ts,package.json}`, its robust-predicate sweep-line implementation under `lib/`, and intersection tests/fixtures;
- `packages/turf-boolean-valid/{index.ts,package.json,test.ts}`;
- `packages/turf-kinks/{index.ts,package.json}`;
- relevant `turf-boolean-point-on-line`, helpers/invariant and geometry conventions.

This is targeted deep review of membership/topology paths and structural inventory of the larger workspace, not equal-depth audit of every module or source fixture.

## Useful engineering and limits found in the donor

The scoped point-in-polygon API explicitly supports Polygon/MultiPolygon and holes, with separate inclusion/exclusion of boundary points. It uses coordinate order `[x,y]` and is a planar coordinate-space membership operation. Orphic exposes that as explicit `OGC:CRS84` `[longitude,latitude]` order. It does not reinterpret the same array as latitude/longitude or infer a physical datum realization.

The API permits a caller-provided bounding box as a quick rejection. A stale or fabricated box can therefore change the answer even if polygon coordinates are unchanged. The Orphic boundary accepts a strict raw geometry with only `type`/`coordinates`; a caller cannot insert an inconsistent bbox or side-channel CRS object.

`booleanValid` has useful closure/spike checks but does not establish every topology condition needed for an operational geofence. In the inspected Polygon path, generic nonadjacent segment crossings and strict containment of every hole are not comprehensively established. `kinks` supplies a separate crossing check, but its arithmetic also needs care with collinear segments and cross-ring cases. Orphic therefore does not claim that one boolean validator certifies an arbitrary imported geographic boundary.

The current `line-intersect` implementation uses robust orientation predicates. Orphic invokes it for bounded nonadjacent segment pairs and additionally refuses collinear overlap, repeated/degenerate segments, invalid closure, holes not strictly contained, nested/overlapping holes and touching/overlapping multipart regions. Adjacent shared endpoints are allowed; adjacent backtracking/overlap is held. Geometry is never snapped, simplified, buffered or repaired automatically.

## Built integration

`src/scientific/geofence-evidence.ts` exports:

- `assessGeofenceEvidence(GeofenceEvidenceRequest): GeofenceEvidenceReceipt`;
- `geofenceGeometryDigest(Omit<RetainedGeofence, "contentDigest">): string`;
- strict request/receipt and Polygon/MultiPolygon boundary types.

The request schema is `spatial.geofence-evidence.request.v1`; output is `spatial.geofence-evidence.receipt.v1`. A retained boundary binds identity, geometry, half-open declared validity interval, source partiality and source observation references into its content digest. Samples carry explicit coordinates or null, observation time or null, horizontal uncertainty or null, partiality, conflicts and source IDs. The exact union of all boundary/sample/conflict references must equal top-level input lineage.

Two real scoped runtime packages are used: `@turf/boolean-point-in-polygon@7.4.0` and `@turf/line-intersect@7.4.0`. Their versions are retained in the result. The original wrapper accepts at most four polygons, eight rings, 128 total positions and 64 samples within a 60 KiB JSON bound. Boundary latitude is limited to ±75 degrees and total latitude/longitude span to 10 degrees; polar, antimeridian and larger geographic polygons are held rather than incorrectly presented as globally geodesic geometry.

Valid point claims receive `INSIDE`, `BOUNDARY` or `OUTSIDE` for the supplied planar coordinates. Missing/conflicting positions, absent clocks, stale observations, future observations and held boundaries receive null membership. Both the assessment instant and each observation instant must fall within the boundary's half-open validity interval; a newly activated boundary cannot retrospectively classify earlier point claims. Source partiality stays `PARTIAL`. Expired or otherwise unsupported/invalid boundaries produce a `HELD` assessment; geometry diagnostics remain explicit.

Every output binds exact tenant/input/geofence/content identity and source lineage, remains `UNADMITTED`/nonauthoritative, declares source linkage as `DECLARED_REFERENCES`, and states `measurementSupportEstablished: false` and `executionAuthorized: false`. Each sample states `physicalMembershipEstablished: false` and `uncertaintyComplete: false`. Declared horizontal uncertainty is preserved, not converted into an unsupported membership probability or clearance distance. Retained custody does not establish actual device accuracy, legal access, continuous trajectory support or safe movement.

## Verification and remaining boundaries

Ten focused tests exercise real package execution for shell interior/exterior, holes and both boundary types; partial support/unknown uncertainty; missing/stale/future/conflicting observations; exact freshness and assessment/observation half-open validity boundaries; self-intersection, collinear/backtracking/degenerate/unclosed rings; orphan/nested holes; disjoint versus touching/overlapping multipart regions; polar/antimeridian/large-support holds; exact tenant/CRS/digest/lineage/JSON bounds; and accessor/sparse/hidden/cyclic input refusal. Independently known square/hole coordinates provide expected values. TypeScript and focused ESLint pass.

This is a small local coordinate-model assessment, not a universal topology engine, geodesic fence, buffer/clearance service, geospatial legal-rights validator, trajectory monitor, source admission or physical controller. Binary64 finite precision remains explicit; no epsilon snapping or numerical tolerance expansion was introduced. Broad spatial operators and unsupported geographic domains require separately qualified contracts and tests.
