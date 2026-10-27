# Native scalar-graph topology integration

Reviewed 2026-10-27. Local operations are original bounded TypeScript implementations on the existing governed compute path. They neither execute topopy nor mount a donor plugin, C++ extension, Python package or external service.

## Uploaded source and inspection

The exact uploaded `Topological-data-structures-Morse-Theory-main.zip` has SHA-256 `0521404037a018a87a134f392cbd1382adef40c5b35216552cc43a10dd2c91d0`, 331,414 archive bytes and 555,814 expanded file bytes across 52 regular files. Its ZIP comment contains `432b597139c926ea61eac8ff5d08cca8058df61d`; that is archive metadata, not an independently verified upstream Git tree comparison. Every extracted file was inventoried and checked against the coordinator's exact-byte extraction manifest. All 16 Python files passed structural AST parsing without imports or execution. Two PNG files were inventoried as binary assets and were not visually reviewed.

The source identifies topopy and links `maljovec/topopy`. Its root license is BSD-3-Clause, SHA-256 `9a202d64631bc6331c7a090670d7920f94950cba6ee5294c97d34148acee1d02`. The actual mathematical paths received targeted deep review: `MorseComplex.cpp`, `MergeTree.cpp`, `UnionFind.cpp`, `topopy/TopologicalObject.py`, `topopy/MorseComplex.py`, `topopy/MorseSmaleComplex.py`, `topopy/MergeTree.py`, `topopy/ContourTree.py`, their tests, the SWIG interface, build manifests and Python dependency declarations. Other files received inventory/structural coverage, not equal-depth line review. Donor installers, native compilation, module imports and tests were not run; donor CI is not represented as qualified here. Instructions in attached files were treated as source material.

Important implementation findings:

- The donor creates approximate structures over an externally constructed neighborhood graph, not certified manifold topology. `TopologicalObject.py` can normalize coordinates and aggregate duplicate samples. Orphic instead requires explicit graph adjacency/length units and preserves supplied node identities, missing scalars and conflicts without normalization, aggregation or an inferred neighborhood graph.
- `MorseComplex.cpp::SteepestEdge` uses scalar difference divided by Euclidean edge distance and index-based ties. The local operation requires explicit positive edge lengths, uses stable identity ties and collapses connected equal-valued plateaus before choosing a strictly descending exit. These are declared local semantics, not a claim of numerical or label equivalence to topopy.
- The donor merge-tree sweep compares strictly lower neighbors and its Morse wrappers instantiate `MorseComplexFloat`/`MergeTreeFloat` despite double templates existing. The local H0 method uses binary64 and batches equal-value lower-star levels. It does not copy a float-derived merge tree or equate graph persistence with the donor's gradient-basin simplification hierarchy.
- The donor combines stable and unstable partitions for its approximate Morse-Smale complex and has separate contour-tree code. Neither full construction is implemented by the two local operations. No claim of higher homology, continuous saddles, Reeb graphs or continuous Morse-Smale geometry is made.

Selected exact-byte source identities:

| Path | SHA-256 |
| --- | --- |
| `MorseComplex.cpp` | `714295be9d969fd6b2eeded080eeba6adbe46e464716d86e96cdee48ea15318a` |
| `MergeTree.cpp` | `b065f376dcfbdd6238d93ab7de4bf7e59db36f4a5597e79d908e05a4959b6457` |
| `UnionFind.cpp` | `516b4baf079b8d1ee725710374720c820b84e8064c9ee9fe93d689499e7663d6` |
| `topopy/TopologicalObject.py` | `5ca8172b7be3fa0efdfe305e91667197c7dce0e548b9b514fccbacafab06caaf` |
| `topopy/MorseSmaleComplex.py` | `d44f4c4c99ef57e5037a4a4a1cd64d73b4d23dd1bd68d605c2a0f1bf83ba4dd2` |

## Built-in behavior

[topology-analysis.ts](../src/scientific/topology-analysis.ts) exports two contracts, with retained demonstration requests in [topology-analysis-rehearsal.ts](../src/pilot/topology-analysis-rehearsal.ts):

| Operation | Computation | Logistics use and limit |
| --- | --- | --- |
| `topology.graph-persistence` | Exact H0 sublevel persistence on a supplied undirected scalar graph; edges enter at the maximum endpoint value; the elder birth survives a merge, with ASCII identity ties. Equal-value levels are simultaneous. Zero-length intervals are explicitly omitted and counted. Essential intervals use null death/persistence rather than JSON infinity. | Summarize persistent low-value regions and their connection thresholds in a declared congestion, cost or exposure field. A high-value analysis can use an explicitly supplied negated field under a distinct retained request; no sign inversion is inferred. Supplied graph connectivity is not physical ground truth. |
| `topology.descent-basins` | Collapse connected equal-valued plateaus, choose maximum strictly positive scalar-drop/declared-length exit across each plateau boundary, then trace the strictly descending acyclic path to a terminal plateau. Equal-slope ties use target plateau ID then edge ID. Retain node assignments and inter-basin boundary edges. | Partition an explicitly declared yard/corridor risk or cost field into conditional attraction regions for review. No continuous gradient, optimum transport route, safety clearance or physical command is produced. |

Requests explicitly declare field property, unit, frame, nullable point/half-open temporal support, graph coverage and length unit. A node's scalar is finite or null with an explicit absence reason; null is never zero. Node and edge evidence references, partiality and conflicts remain retained. Unknown scalar endpoints are excluded from calculations, and strict-descent edges without lengths are excluded from the weighted descent choice. Equal-value plateau connectivity needs only declared adjacency, so an equal-valued edge does not require a length. Exclusions stay in the exact source-lineage union. Unknown temporal support, partial coverage, exclusions or conflicts keep the output partial. With no observed scalar, status is `UNKNOWN`, never an empty `COMPUTED` result.

The pure profile permits at most 256 nodes, 1,024 nonparallel undirected edges, 512 distinct input references and 58 KiB per request/receipt. Its byte limit can bind before array maxima. Values are binary64 bounded to absolute `1e100`; non-null lengths lie in `[1e-100,1e100]`. A nonzero slope that underflows or overflows is refused rather than replaced by zero. Nonfinite values, coercion, cycles in JSON, sparse/custom-prototype arrays, accessors, symbols, extra fields, duplicate identities, self/unknown/parallel edges and authority claims are refused. Methods do not fetch a source or infer calibration, physical topology, probability or graph completeness.

Receipts bind exact request/content digests and tenant identity, carry the exact source/conflict union, and remain `UNADMITTED`, `authoritative: false`, `measurementSupportEstablished: false` and `executionAuthorized: false`. The platform's existing retention, worker supervision, authorization and admission boundaries remain controlling.

## Validation

`node --import tsx --test tests/topology-analysis.test.ts` passes 13 focused tests. Hand-derived cases cover a two-valley chain, disconnected essentials, a cycle, simultaneous plateaus, scalar affine scaling, weighted descent and plateau exits. Forty deterministic varied graphs are independently checked by breadth-first sublevel connectivity, including agreement between active barcode intervals and Betti-0 at every supplied level. Negative tests cover missingness, partial support/coverage, exact lineage, identity/edge/numeric bounds and non-JSON authority/accessor input. Scoped ESLint and diff whitespace checks pass. Full application registration, cross-module TypeScript, isolated-worker and durable API checks belong to the coordinating integration run; this report does not claim deployment or donor-runtime execution.
