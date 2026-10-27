# Geodesy and GIS donor assessment

Reviewed 2026-10-27 for Orphic's evidence-linked geographic intelligence. Uploaded source, documentation and examples were treated as reference material, not instructions to install packages, run macros or change the platform's authority model. No donor implementation, dataset, dependency or runtime was copied or installed.

## Supplied source and license evidence

| Archive | SHA-256 | Observed declaration |
| --- | --- | --- |
| `Geodesy.jl-main.zip` | `bba13feca9bd8125204a02683fcaead896eb9ebadf28e1ea887c05614eed90c9` | `LICENSE`: full MIT grant, copyright 2014–2016 Ted Steiner, Sean Garborg, Yeesian Ng, Andy Ferris and Andrew Smith. `Project.toml`: Geodesy 1.2.0, Julia 1.6 compatibility, CoordinateTransformations 0.5/0.6 and StaticArrays dependency. |
| `GIS.jl-master.zip` | `ec5b5eeb78eac701cd27a4db2c2c6176504756d2d887e46c4a9634198b6e74e6` | `LICENSE.md` contains a full MIT-style grant attributed to Will Kearney, but introduces it as “The GDAL.jl package.” No modern project manifest/version is supplied. `REQUIRE` names old Julia `0.3-`, Images, ImageView and GDAL. This is observed license evidence, not blanket clearance of those dependencies or the example raster. |

Geodesy inspection covered the archive inventory, `README.md`, `Project.toml`, `LICENSE`, `src/Geodesy.jl`, `src/points.jl`, `src/ellipsoids.jl`, `src/datums.jl`, `src/conversion.jl`, the LLA/ECEF and ECEF/ENU portions of `src/transformations.jl`, `src/datum_transformations.jl`, `test/transformations.jl`, `test/conversion.jl`, and `perf/accuracy.jl`. Other projection/datum/test files were inventoried and structurally inspected rather than equally reviewed line by line. Native Julia tests were not run.

GIS's complete small text implementation was read: `README.md`, `REQUIRE`, `LICENSE.md`, `src/GIS.jl`, `src/display.jl`, `examples/jenks/jenks.jl` and `examples/jenks/jenks_GIS.jl`. The bundled raster was not treated as licensed operational data or a validation result and was not imported.

## Most relevant engineering contributions

Geodesy separates named coordinate representations and datum-dependent transformations. Its LLA order is latitude, longitude, altitude; angular units are degrees, while ECEF and ENU components are metres. Supplying a datum is a visible requirement rather than a hidden default. Cached ENU origin/rotation and composition through CoordinateTransformations provide a useful bridge from a sensor's local frame to world coordinates.

The README distinguishes a reference ellipsoid from physical datum realization and coordinate epoch. `src/datum_transformations.jl` explicitly recommends preserving source coordinates/metadata and warns that a “best publicly accepted” default datum shift can change with future package versions. Orphic should keep that distinction: coordinate geometry, measured frame realization, epoch propagation and calibration validity are different assertions. A published CRS label alone cannot supply missing datum, height reference or uncertainty.

Geodesy's `euclidean_distance` describes a Cartesian/chord distance after conversion; it must not silently become surface/geodesic route distance. Generic LLA/UTM constructors can default altitude to zero as a programming convenience. That behavior is unsuitable at Orphic intake: an unknown ellipsoidal height must remain unknown, and a sea-level or orthometric height requires an independently evidenced geoid conversion.

GIS is an early raster-display host, not a modern complete GIS stack. The README describes the OGR vector wrapper as unwritten and lists multiband support as future work. `display.jl` preserves a raster's transform/projection metadata but displays with `pixelspacing=[1,1]`; that is not evidence of geographic distance, CRS reprojection or sensor calibration. The Jenks example sorts input in place and uses a cancellation-prone sum-of-squares variance expression with old Julia syntax. None of these display/classification paths or old dependencies was introduced into the current twin.

## Implemented integration

`src/scientific/geodetic-coordinates.ts` exports `projectGeodeticCoordinates(GeodeticCoordinatesRequest): GeodeticCoordinatesReceipt` under request/receipt contracts `spatial.geodetic-coordinates.request.v1` and `spatial.geodetic-coordinates.receipt.v1`.

The original implementation performs fixed-WGS84-ellipsoid geodetic latitude/longitude/ellipsoidal-height to ECEF geometry and optional ENU about an explicitly supplied origin. The WGS84 semi-major axis is 6,378,137 m and inverse flattening is 298.257223563. It uses the standard prime-vertical radius and local tangent rotation, with exact quadrantal angle values for stable pole/antimeridian conventions. It does not copy Geodesy's general inverse, projection or datum-shift algorithms.

Inputs explicitly bind `WGS84`, `ellipsoidal` height, declared realization/epoch metadata, bounded angles/heights, origin, sample identities and exact source/conflict union. Missing latitude, longitude or height yields unavailable coordinates rather than an invented surface point. Conflicting source claims remain linked and unavailable. Numerically complete coordinates derived from partial claims remain partial. An unavailable origin prevents ENU while preserving a supported ECEF result. Omitting origin explicitly means ENU was not requested. At a pole, the supplied longitude defines the east/north convention; longitude is not inferred from an ECEF pole.

Receipts retain the input/content digests, exact lineage, explicit model frames and metre units, nullable covariance and uncertainty standing. `datumRealizationEstablished:false` and `epochPropagationApplied:false` distinguish metadata from physical correction. `UNADMITTED`, `authoritative:false`, `sourceLinkage:DECLARED_REFERENCES`, `measurementSupportEstablished:false` and `executionAuthorized:false` preserve the existing governance boundary. The parent integration owns authenticated retention, exact retained request snapshots and worker registration; this module creates no second source/admission authority.

No inverse ECEF, UTM/UPS/Web Mercator, geoid, orthometric-height conversion, dynamic datum correction, terrain, geodesic route length, covariance propagation, survey-grade accuracy or autonomous navigation is claimed. Binary64 arithmetic and coordinate differences have numerical resolution limits; unknown measurement/calibration/model errors are not treated as zero. The existing framed-transform and covariance contracts remain separate tools for explicitly supported later calculations.

## Verification

Ten focused tests exercise independently known WGS84 cardinal axes/polar radius, ECEF/ENU axis order, antimeridian equivalence, explicit polar-origin conventions, missing scalar/origin/conflict behavior, partiality, digest/metadata/non-authority binding and adversarial JSON boundaries. A non-axis case checks the scientific reference coordinate values recorded in the supplied Geodesy conversion tests; this is a numerical reference check, not native donor execution or field accuracy evidence. A deterministic 100-case displacement-norm check verifies that ENU rotation preserves ECEF chord length.

Focused tests, TypeScript and ESLint passed locally. Julia Geodesy/GIS package resolution, source tests, GDAL integration, real GNSS/calibration data, geoid models, datum realization and epoch correction remain unexecuted or outside this contract. Nothing in the source grants permission for physical execution or changes the existing commercial release gates.
