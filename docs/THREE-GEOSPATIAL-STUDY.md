# Three-geospatial rendering study

## Review record

The user-supplied `three-geospatial-main.zip` has SHA-256
`d45bcc5166774a015fa09765a766f18752961ac27ebb795429510aa822760b8b`
and contains 906 entries. It is the MIT-licensed
`takram-design-engineering/three-geospatial` monorepo. The review covered the
complete inventory and concentrated on its four publishable packages, core
geodetic types and tests, ellipsoid and local-frame math, atmosphere/celestial
orientation, cloud quality presets, post-processing, WebGL/WebGPU transition,
and CI structure.

## What applies to Orphic

The strongest architectural idea is modularity. Reference-frame math,
atmosphere, clouds, and effects are separate packages with independent quality
and compatibility limits. Orphic should keep the same separation in its own
terms: geodetic placement is part of a spatial contract; atmospheric and weather
effects are presentation layers; operational weather observations remain data
records and do not become true because a renderer displays clouds.

The core package confirms the useful 3D placement model:

1. Retain source coordinates and their declared horizontal and vertical datum.
2. Transform qualified 3D delivery assets to WGS84 ellipsoidal geodetic
   coordinates and then to ECEF metres.
3. Store mesh vertices in a small local east-north-up frame to retain float32
   precision.
4. Apply a double-precision local-to-ECEF transform at runtime.
5. Keep camera/view effects separate from entity state and evidence.

Its rendering packages also reinforce the adaptive-budget model. Expensive
features are grouped into named quality presets; resolution, ray steps, shadow
maps, turbulence, and light shafts can degrade together. The quality choice is
visible and benchmarked per device class. Orphic's current twin applies the same
principle first to pixel ratio; future atmosphere or cloud layers must plug into
that same tier rather than silently changing fidelity.

## Applied immediately

Orphic now includes original, dependency-free WGS84 reference-frame utilities
in `src/geo/referenceFrames.ts`:

- validated OGC:CRS84 longitude/latitude plus ellipsoidal-height input;
- WGS84 geodetic-to-ECEF conversion in metres;
- right-handed east-north-up basis construction;
- local ENU metre placement into ECEF; and
- tests at the equator and pole, local-axis placement, and invalid inputs.

These utilities prepare a qualified 3D-asset seam without changing the current
unit-sphere global renderer. They explicitly require ellipsoidal height and do
not pretend to convert orthometric values. A source using NAVD88, EGM2008, chart
datum, or another vertical reference must pass through a declared transformation
contract before using this boundary.

## Deliberate exclusions

- The reference WebGPU API is under active rewrite and is not introduced into
  the current stable WebGL twin.
- Volumetric clouds are too expensive to add without qualified weather inputs,
  performance targets, and a clear presentation label.
- Default remote texture URLs are incompatible with the twin's repeatable,
  same-origin production image.
- Atmosphere, haze, glare, and temporal filtering cannot be used to imply sensor
  measurement or improve the authority of a projection.
- The reference library's alpha/beta package status requires a pinned evaluation
  before any direct dependency is adopted.

## Next qualified increments

1. Define a versioned 3D asset manifest with source CRS, vertical datum, epoch,
   local origin, ENU-to-ECEF transform, bounds, units, input digests, and rights.
2. Add round-trip and bounds tests before a mesh or point cloud becomes a twin
   delivery asset.
3. Keep large coordinates out of float32 vertex buffers and reconstruct picked
   positions through the retained transform.
4. Extend the visible render-quality tier to any later atmospheric, terrain,
   cloud, shadow, or tiled-asset cost knobs.
5. Benchmark fixed projection digests and scripted camera paths before enabling
   new effects in a commercial pilot.
