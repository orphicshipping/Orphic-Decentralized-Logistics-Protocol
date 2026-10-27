# Native mesh differential geometry and unavailable archive scope

Review date: 2026-10-27.

## Source availability

The uploaded `Computational-Geometry-on-Manifolds-main.zip`
(`file_00000000b98c81f5bb4e74c6e03ba509`) exceeds the upload downloader's 32 MiB
transfer limit. Its bytes, archive digest, inventory, license and implementation
were **not available for inspection**. This report does not claim an archive audit
or successful execution of that project.

Exact GitHub repository-path lookups under `orphicsystems`, `atomtrapping` and
`notationsystems` returned HTTP 404. Exact-name repository search including forks
returned no match. Broader search returned unrelated repositories, which were
not treated as substitutes. No uniquely identified fallback was pinned, and no
archive/repository equivalence was established. The outside-application lookup
record is `/workspace/donor-wave5-20261027/geometry-fallback-manifest.json`.
Unavailable source instructions and code were not executed or copied.

The implemented operation below is an **original native mathematical capability**,
not a port or claimed equivalent of the unavailable uploaded implementation. Its
bounded numerical behavior is useful independently and can later be compared
against an exact supplied source after that source is available.

## Useful missing numerical capability

The existing [geometry instruments](../src/scientific/geometry-instrumentation.ts)
already include circle tangent covariance, flat-torus references, sphere
geodesics, SPD geometry, mesh-edge paths and square-tile flows. The existing
[dynamics reference](../src/scientific/dynamics-reference.ts) includes a
constant-curvature Jacobi reference. Neither supplies a discrete scalar gradient
or cotangent Laplace–Beltrami operator on a supplied triangular surface.

`geometry.mesh-differential` adds that operation in
[manifold-geometry.ts](../src/scientific/manifold-geometry.ts), with its synthetic
[rehearsal](../src/pilot/manifold-geometry-rehearsal.ts) and independent
[tests](../tests/manifold-geometry.test.ts). It can examine declared elevation,
density, thermal or congestion fields on retained yard/facility/terrain meshes.
The operation reads supplied values; it does not acquire, calibrate or admit
them, predict an unseen field, smooth measurements or authorize a route.

Inputs bind a tenant, operation, stable mesh identity, coordinate frame and
coordinate/scalar units. Coordinate units are explicitly `m`, `mm` or
`normalized_length`; they are not converted. Support coverage is explicit
`PARTIAL`, `UNKNOWN` or `DECLARED_COMPLETE`. The source's complete-coverage claim
does not establish physical coverage. All source and conflict references must
appear in the exact retained input-lineage union. No reference lookup or source
authenticity is inferred.

The supplied profile contains 3–32 indexed 3D vertices and 1–64 triangular faces.
Each scalar is explicitly finite or null. Positions are bounded by `1e7` and
scalar magnitudes by `1e9`. Dense plain finite JSON, closed fields, unique
identities, a 58 KiB envelope and bounded structural depth/node counts are
required. Edges shorter than `1e-6` coordinate units and triangles whose twice
area is at most `1e-12` times longest-edge squared are refused rather than
repaired. Units therefore matter when interpreting these numerical bounds.

## Numerical contract

For each triangle the method computes area and the exact piecewise-linear
surface gradient in the declared ambient coordinates. It assembles the standard
cotangent edge weight `w_ij = 0.5 * sum_opposite cot(angle)` and a barycentric
vertex area `A_i = sum_incident triangle_area / 3`. The reported convention is:

```text
Delta_h f_i = sum_j w_ij * (f_j - f_i) / A_i
```

The receipt retains sparse edge weights, incident faces, boundary diagnostics,
per-face gradients and energy, vertex areas and conditional Laplacians. It also
reports the triangle/edge Dirichlet-energy identity residual and the
area-weighted Laplacian sum, where their scalar supports are available. These
are numerical diagnostics rather than independent physical validation.

Duplicate triangles, repeated/unknown corners, nonmanifold edges with more than
two faces and disconnected/branched vertex links are refused. Boundary vertex
links must be a single path and interior links a single cycle. Isolated supplied
vertices remain visible with held derivatives. Self-intersections and global
orientation are not established; the scalar differential expressions do not
require a globally oriented normal field.

Missing scalar values are never zero-filled. A triangle gradient needs all three
corner values. A vertex Laplacian needs its own value and every neighbor with
a nonzero assembled weight; zero-weight neighbors do not manufacture missing
dependencies. Unknown total energy or conservation diagnostics remain null.
Source partiality, unresolved coverage, explicit conflicts or held vertices
make the receipt partial without erasing any supplied sources.

Open-boundary rows include weak-form boundary flux and must not be interpreted
as pointwise interior continuum Laplacians. Obtuse triangles can produce
negative cotangent weights; these are retained, not clipped or presented as a
monotone averaging rule. No boundary conditions, Delaunay repair, convergence
proof, continuous surface reconstruction, uncertainty propagation or physical
model qualification are supplied. Nonzero product/quotient underflow and
nonfinite arithmetic are refused.

## Authority and verification

The output is deterministic and content-digested, retains exact request identity
and source references, and remains `UNADMITTED`. `authoritative`,
`measurementSupportEstablished` and `executionAuthorized` are false. It is
dispatched through the existing governed worker/artifact path; no second ledger,
database, native mesh service, plugin or external computation is introduced.

Fifteen focused tests pass, covering the analytic right-triangle gradient and
weak boundary stencil, a constant field, rigid transformation/winding,
dimensional scaling, a regular tetrahedron's known coordinate eigenfunction,
Dirichlet/conservation identities, missing support, zero-weight dependencies,
negative cotangents, partial/conflicting sources, isolated vertices,
nonmanifold/degenerate geometry, exact digest custody, finite-JSON boundaries
and arithmetic underflow. Scoped ESLint passes. Combined TypeScript and worker
registration/build verification are performed by the coordinating integration.
