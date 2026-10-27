# Native methods connected to the Orphic control plane

Ten previously isolated methods now use the existing transformation catalog, compute admission, retained request/source verification, isolated Node execution, supervisor recomputation, artifact storage and outbox flow. The catalog contains 97 methods: 94 Node, one Python, one Rust and one Julia. This register describes local software integration; it does not establish physical deployment or neural-model execution.

| Method | Implemented boundary | Material limits |
| --- | --- | --- |
| `logistics.satellite-activity` | Screens supplied counts against declared clear-road support; retains gaps and links repeated scenes. | Does not run a detector, extrapolate unseen vehicles or establish throughput/accuracy. |
| `logistics.terminal-readiness` | Applies an explicit planning cutoff to supplied mass, destination, customs and commercial claims. | Missing clearance remains unknown; candidates do not grant legal or physical release. |
| `logistics.terminal-allocation` | Deterministic first-fit allocation uses upper mass bounds, slot capacity and destination compatibility; every overflow remains unassigned. | Not vessel stability, safe stowage, optimization or an infeasibility proof. |
| `inference.clock-heading` | Composes existing affine-clock and Joseph-update kernels for one concentrated scalar heading specimen. | Uncertain clocks, partial evidence and antipodal innovations remain held; no general SE(3) or autonomy claim. |
| `inference.trajectory-prefix` | Wraps the existing exact square-tile flow and preserves corner/budget stop partiality. | Dimensionless trajectory, not geographic routing or physical control. |
| `industrial.recorded-machine` | Parses a bounded recorded TSV with row hashes, malformed rows, missing values and conflicts preserved. | Read-only export parsing; no machine connection, calibration verification or actuation. |
| `industrial.thermal-support` | Evaluates declared contact temperature bounds and half-open calibration applicability. | Palette/radiometric images are not treated as temperature measurements; no continuous cold-chain compliance. |
| `industrial.segmented-ewma` | Produces a bounded indicator that resets across missing, conflicted or excessive-gap samples. | No interpolated values, control limits, covariance or fault probabilities are invented. |
| `twin.spatial-neighborhood` | Bounded 2D/3D Cartesian KD-tree queries preserve source references, excluded points, conflicts, deterministic limits and render-relative coordinates. | Not a geodesic, collision clearance, history reconstruction or canonical state authority. |
| `physical-ai.clip-custody` | Selects causal camera metadata under an explicit Alpamayo profile, clock, calibration and availability declarations. | No video decoding, artifact-byte validation, neural inference, model accuracy or autonomous operation. |

## Shared execution and custody

The existing `OPERATIONS_TRANSFORMATIONS` declaration supplies the public method identities. `operations-compute.ts` dispatches their actual functions and enforces the same tenant, exact input-source union and unadmitted output boundary as existing operations. The Node supervisor independently recomputes each bounded result before accepting an executor response. A self-rehashed fabricated receipt does not pass that comparison.

Each operational request is retained independently of its cited measurement observations. The retained request attests which exact claim was submitted; it does not attest that a source physically supports that claim. The new spatial and clip methods additionally require each nested declared observation digest to equal the actual tenant-bound retained observation digest. Even a self-consistently re-retained forged request cannot replace those bindings.

Spatial requests explicitly declare `inputObservationIds`; their union includes all supplied point sources, including excluded observations. Conflicting versions of an entity coexist as separate points. One immutable observation identity cannot carry different declared digests. Pure empty indexes remain possible with an empty source union, but the existing governed operations admission requires nonempty retained lineage.

Clip metadata includes frame artifact digests, but this method only verifies observation-reference custody at admission. It does not load or validate the encoded image/video bytes. All generated/derived frame labels and missing clock/calibration support survive as such. Binding a digest is not evidence of model availability or rights.

## Corrections made during completion

- Industrial partiality now derives from explicit row/branch states. A legitimate ID containing `HELD` no longer changes the result's partiality.
- Decimal token underflow is retained as a malformed recorded row rather than manufacturing an observed zero.
- A nonzero EWMA multiplication that underflows to zero is refused. Legitimate zero samples and exact cancellation remain valid.
- Spatial digest validation checks type before regex evaluation, so arbitrary objects cannot be coerced. Inconsistent sample/recording timestamps remain explicit exclusions.
- Inference and clip receipts now carry the existing `measurementSupportEstablished:false` boundary required by operational execution.
- The clip's integer microseconds use `BigInt(...)` under the existing TypeScript target; no floating-point timestamp conversion was added.
- Rehearsal fixtures are independent objects. Test-only binding helpers use sources actually retained by each rehearsal; they never alter production payloads or bypass verification.

## Verification

On 2026-10-27, 44 focused method/catalog/rehearsal tests passed, followed by three additional tests covering exact source-digest attacks and all ten dispatchers. All ten methods also passed the existing retained-byte → governed reference queue → isolated kernel → supervisor → artifact/outbox flow. Those tests use explicit in-memory byte retention and the reference queue; they do not claim PostgreSQL or live S3 qualification. TypeScript, changed-file ESLint and whitespace checks passed.

The broader operational suite passed 89 tests while the first nine methods were being integrated. Its module snapshot preceded clip registration, so it is historical evidence rather than a complete current-source qualification. A fresh combined PostgreSQL/S3/API run and current-source build/recovery remain the coordinator's integration gate. The new methods automatically join those existing shared rehearsals.

See [verification record](../evidence/native-module-verification-2026-10-27.json) for implementation hashes and exact command/result records. Source-specific archive reviews remain in the study registers and agent handoffs; the runtime does not import or execute donor repositories or external plugins.
