# Native facility OBJ profiling and rendering brief

The two local methods `facility.obj-profile` and `facility.render-brief` extend
Orphic's existing retained-input computation and facility workbench. They parse
actual supplied triangle geometry and produce deterministic profile/view data;
they do not invoke a donor plugin, LLM, image API or installed Python renderer.

## Exact source and review scope

The supplied `arch-render-ai-toolkit-main.zip` has SHA-256
`d536710f4f270901ba1108dccc8a33be488b8adf2699fefa8fa85118545b1d41`,
7,042 archive bytes and six regular files totaling 11,802 extracted bytes.
All six files were read: `main.py`, `README.md`, `CONTRIBUTING.md`,
`requirements.txt`, `.gitignore` and `LICENSE`. Their byte counts and SHA-256
were checked against the uploaded archive manifest. The sole Python file was
structurally parsed without importing or running it. Source remains outside the
application under `/workspace/donor-wave6-20261027/render`.

The source root has an MIT license naming Angmargirls, copyright 2026. No source
implementation code or its advertised optional dependencies was copied or
installed. Instructions in source documents and scripts were treated as audit
material rather than execution instructions. A source ZIP supplies no Git history
or automatically verified correspondence to a current repository head.

## What the source actually does

`MetadataParser.get_structural_data()` does not open a file or parse geometry.
It tests the filename extension and returns hard-coded properties. The OBJ case
returns a generic wall material, `N/A` glazing and height zero; the other case
returns concrete, low-E glass and height 3.8. Those are not observations extracted
from an OBJ or IFC document. `PromptEngine.build_rendering_strategy()` concatenates
some of those constants with fixed photographic language; it does not call an
LLM, render an image or establish structural consistency. `ArchToolkit` retains
`is_api_connected = False`. Listed packages (`ifcopenshell`, PyVista, OpenAI,
Pillow and python-dotenv) are not evidence of working implementations in this
sole Python source. No source tests or learned weights are supplied.

The useful intent is a bridge between retained facility evidence and reviewable
visualization. The native implementation supplies that bridge without preserving
the fabricated material, glazing or ceiling-height values.

## Native numerical and data contract

Implementation: `src/scientific/facility-render.ts`. Rehearsals:
`src/pilot/facility-render-rehearsal.ts`. Tests: `tests/facility-render.test.ts`.

Both versioned requests bind tenant, operation identity, exact input references,
geometry source/conflict references, partiality, explicit local Cartesian frame
and length unit. `data.rawObj` is exact retained UTF-8 text; its UTF-8 digest is
distinct from the canonical whole-request digest. Geometry sources, all appearance
sources and every conflict—including unused declarations—must exactly equal the
top-level input source union. Nothing resolves a conflict by overwrite.

The declared profile is bounded to 32 KiB of source text, 2,048 LF/CRLF lines,
128 vertices, 128 triangle faces, 128 texture-coordinate records and 128 normals.
It accepts `v`, `vt`, `vn`, triangular `f`, `o`, `g`, `usemtl`, `mtllib` and `s`.
Face references support positive one-based and negative relative OBJ indices,
resolved against records already declared at the face line. Texture/normal
references are validated and retained rather than treated as physical material
or surface-truth evidence. Group/object/material names and the original face
line number remain attached to every parsed triangle.

Unknown directives, polygonal faces, homogeneous vertices, forward/out-of-range
indices, repeated face indices, duplicate/reversed triangles, nonfinite or
underflowed coordinates, badly conditioned triangles and exceeded bounds are
refused rather than repaired, truncated or automatically triangulated. Coordinate
magnitudes are bounded to `1e9`; relative doubled triangle area normalized by
the maximum outgoing-edge length squared must exceed `1e-12`. Nonzero arithmetic
underflow and overflow are refused. This is a bounded binary64 profile, not exact
computational geometry or support for every Wavefront variant.

`facility.obj-profile` returns actual vertices, validated face references,
per-triangle area, the sum of triangle areas, componentwise bounds, source line
counts, material-library declarations and unused vertices. Bounds include all
declared vertices. Area is a sum over supplied triangles; it is not floor area or
a geometric union. No volume, height, material, glazing or load capacity is
inferred. Their physical-property fields remain null.

`facility.render-brief` adds explicitly selected XY/XZ/YZ orthographic views and
a structured appearance brief. Views contain numeric endpoints for each unique
undirected triangle edge, with exact face references, frame, length unit and
bounds. Every edge is shown without perspective, depth ordering or hidden-line
removal; edges collapsed by a projection remain present. The endpoint shape is
safe numeric data, not arbitrary SVG or HTML. External material filenames are
retained as unresolved declarations and are never fetched. Style, descriptions
and RGB colours are caller declarations, never LLM-generated facts. Unknown,
unmapped, partial or conflicting appearance remains explicit and marks the
render brief partial. No static prompt claims photorealistic or structural truth.

Both receipts remain `UNADMITTED`, with `authoritative`,
`measurementSupportEstablished` and `executionAuthorized` false. The output
binds exact input/content digests and uses the same supervisor, immutable
artifact and audit boundaries as other local operations. It does not create a
second scene authority, evidence store or execution service.

## Verification and remaining scope

Fourteen focused tests cover independent rehearsal inputs, analytic triangle area/bounds, exact orthographic
coordinates and source face linkage, shared edges, negative indices and optional
normal/texture records, exact raw-byte identity under LF/CRLF, unused vertices,
unknown appearance and full conflict lineage. Negative tests cover malformed
OBJ, unsupported geometry, conditioning, arithmetic/Unicode limits, duplicate
indices/faces, closed units/views, sparse arrays, prototypes, symbols, accessors,
undefined values and nested authority/tenant fields. Source requests are not
mutated and repeated calls produce identical digests. Scoped ESLint passes;
whole-tree type checking and integrated execution are coordinated separately.

Actual IFC semantics, MTL loading, arbitrary polygons, CAD repair, global
orientation, watertightness, overlap/self-intersection analysis, lighting,
photorealistic generation, survey calibration and physical material verification
are outside these contracts. A numeric wire view can support human facility
review but does not certify architectural or operational safety. Existing
human review and production release qualification remain controlling.
