# Native graph-dynamics integration

Reviewed 2026-10-27. These are original bounded Node implementations of useful graph/manifold-feature and token-attention mechanisms. They run through the existing tenant-bound retained-input compute system; they do not install an external plugin, remote inference service, second ledger or upstream Python runtime.

## Uploaded source and review scope

The uploaded `Graph-Transformer-Operator-for-Learning-Physical-Dynamics-with-Manifolds-Embedding-main.zip` has SHA-256 `89bae9466b5da27f143c4311a550c869ee1d11cb245b8ac33b2fa730f7e270af`, compressed size11,357,594bytes and39regular files totaling12,126,712bytes. Exact per-file hashes are retained outside the application in `/workspace/donor-wave5-20261027/dynamics-manifest.json`. The safe extraction rejected traversal/symlink entries before writing; no archive instructions, installers, modules, training scripts or checkpoint loaders were executed.

All39files were inventoried. All24Python files were parsed with the standard-library AST parser without imports; no syntax errors were found. Deep review covered the three task-specific model/attention/block implementations, task1's additional model variant, heat-flow and Ahmed-body data loading/normalization, graph sampling and all three inference entrypoints. Remaining training/helper code received structural and targeted dependency review; figures were inventoried, not treated as empirical validation.

The supplied tree contains no LICENSE/COPYING file, pretrained checkpoint, HDF5/NumPy dataset or recorded model outputs. The README names external checkpoint/data downloads and PyTorch/scatter dependencies. No donor implementation was copied. The local algorithms below are independently authored, with their own versioned architecture and explicit limits; the upload does not establish model/data rights or physical performance.

## Source mechanisms relevant to Orphic

| Inspected source | Actual mechanism | Useful local implementation |
| --- | --- | --- |
| `code/task1/src/physGTO.py`, `block.py`, `atten.py` | Concatenated coordinates/state encoder; relative edge geometry; GNN residuals; normalized token-mediated attention; decoder. Fourier coordinates are Euclidean position encodings, not a proof of intrinsic manifold reconstruction. | Explicit supplied-coordinate descriptors and supplied-weight nonlinear graph/token projection. |
| `code/task2/src/model/PhysGTO.py`, `atten.py`, `block.py` | Separate state/condition/time encoders, sampled graph edges, residual graph/attention mixing and learned scaled state updates. | Explicit clock/horizon features and normalization bound to the retained request. No hidden sampling, learned time scale or inferred boundary conditions. |
| `code/task3/src/model/physGTO.py`, `atten.py`, `block.py` | Geometry/state/condition encoders, token attention and pressure/optional drag heads. | Bounded multi-channel field projection with explicitly supplied output units and denormalization. No pressure/drag accuracy claim. |
| `code/task2/src/dataset/heat_flow.py`, `code/task3/src/dataset.py`, `sample.py`, three `infer.py` files | Task-specific HDF5 layouts, graph reconstruction/sampling, normalization constants and binary PyTorch checkpoint loading. | Strict data-only JSON, fixed local code, exact source/model digests and no binary deserialization, arbitrary imports, automatic downloads or task-specific normalization guesses. |

The three upstream task architectures differ; a shared diagram does not establish interchangeable weights, tensor shapes or temporal semantics. Their input normalization and model conventions must travel with any future qualified checkpoint. Local receipts explicitly set `upstreamArchitectureEquivalent`, `trainingEstablished`, `solverAccuracyEstablished` and `physicalModelQualified` to false.

## Native contracts

Implementation: [graph-dynamics.ts](../src/scientific/graph-dynamics.ts). Synthetic rehearsals: [graph-dynamics-rehearsal.ts](../src/pilot/graph-dynamics-rehearsal.ts). Regression checks: [graph-dynamics.test.ts](../tests/graph-dynamics.test.ts).

`science.manifold-graph-features` computes declared normalization, ordered coordinate Fourier features and directed edge displacement/Euclidean length. Coordinates can have two or three dimensions; origin/scales and cycles-per-normalized-unit frequencies are explicit. A Fourier feature is `cos(2π f x), sin(2π f x)`, ordered by coordinate then declared frequency after the raw normalized coordinates. No k-nearest graph, metric, geographic CRS, periodic boundary, smooth manifold or physical symmetry is inferred.

`science.graph-attention-project` executes **`orphic.graph-token-projection.v1`**, an original single-head profile:

1. Concatenate normalized fields, the geometry embedding, normalized sample time and query horizon. Apply supplied affine encoder and `tanh`.
2. For each node, mean the encoded states of explicitly directed inbound eligible neighbors; apply `tanh(own + graphGain × mean)`. An explicitly empty inbound set contributes the algebraic zero message. Missing neighboring state is excluded and reported, not replaced by a measurement of zero.
3. Encode supplied learned queries into tokens with stable scaled dot-product softmax over all eligible nodes; project token keys/values and decode each node's supplied query through a second scaled dot-product attention.
4. Apply the supplied affine decoder and declared output offset/scale. This is a conditional field projection at the stated horizon, not a certified PDE step or a calibrated uncertainty estimate.

All matrix shapes and normalizations are exact contract fields. Latent channels and token count are1–8; inputs contain1–32nodes,0–64directed edges,1–8field/output channels and0–3positive Fourier frequencies. Duplicate node IDs, edge IDs or directed pairs are refused. Arrays must be dense standard arrays; non-JSON/accessor/prototype/cyclic inputs, unknown fields, nonfinite numbers and oversized JSON are refused. Both request and receipt are bounded to58KiB without truncation. Binary64 overflow and nonzero arithmetic-product/normalization underflow refuse; stable-softmax negligible weights can numerically become zero and carry no source-independence meaning.

Source observations for context, all nodes, edges, model weights and declared conflicts must exactly equal `inputObservationIds`, including excluded records. Receipt and model digests bind those declarations and numeric weights. Token attention has global eligible-node support, so every computed output reports the complete eligible node list. Input order does not change node-keyed results. The functions perform no source lookup and do not authenticate a caller-declared model or observation reference.

Positions or field vectors may be explicitly null. Missing values remain null; affected nodes are excluded from numerical attention with explicit reasons, and incident graph messages are skipped. If every node is unavailable, tokens and attention matrices are empty and every projection remains null. Source partiality/conflicts and undeclared boundary conditions retain `PARTIAL` status even where arithmetic can run. Fields are never imputed, and the operator does not pool contradictory sources or declare independent errors.

## Verification and remaining qualification

All15focused tests pass, covering deterministic input/content hashes, exact source unions, mathematical Fourier/edge values, uniform nonlinear attention, a two-channel/two-token analytic symmetric calculation, directed graph effects, finite extreme-logit softmax, explicit time/horizon inputs, output denormalization, missing/fully absent inputs, partial/conflicting source metadata, node-order invariance, arithmetic underflow, invalid shapes/references and adversarial JSON. Scoped ESLint and the full TypeScript check pass.

An independent Python scalar-loop reference matched30varied profiles spanning2D/3D geometry,1–3field channels,1–4latent channels,1–3tokens,1–2outputs,0–2Fourier frequencies, directed graphs and masked nodes. Across1,224numeric comparisons the maximum absolute error was2.22e-16. Independent adversarial checks refused20mutations, including foreign-tenant/authority claims, shape errors, non-JSON accessors/prototypes/cycles, clock underflow and invalid lineage. These proofs validate this original bounded profile, not the donor's trained model or physical predictions. Application registration and durable worker execution are verified by the coordinating integration run.

Useful applications are bounded facility heat/flow fields, pressure or environmental-grid scenario projections and retained comparisons of supplied models. A real trained model still needs retained licensing/training provenance, architecture conversion evidence, data normalization, held-out corridor/facility validation, conservation/stability/error evaluation and release approval. These native mechanisms do not establish those results, source commercial rights, field calibration, physical actuation or flight safety.
