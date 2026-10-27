# Native ship replay and kinematic-step audit

Audit date: 2026-10-27. The native additions are `maritime.replay-window` and
`simulation.ship-step` in [ship-replay.ts](../src/scientific/ship-replay.ts), with
[synthetic rehearsals](../src/pilot/ship-replay-rehearsal.ts) and
[contract tests](../tests/ship-replay.test.ts). These are original bounded Node
implementations. No Gymnasium engine, Python plugin, trained policy, checkpoint
or donor code is installed or executed.

## Exact uploaded source and coverage

`ShipNaviSim-main.zip` is 155,659 bytes, archive SHA-256
`700b0359189cb1cd9e077d229814cc437ad48eb6e994bb1d15b52765433cfc6e`.
The extracted 13 regular files total 418,628 bytes. Their individual byte counts
and hashes are inventoried in `/workspace/donor-wave6-20261027/ship-manifest.json`.
Source remains outside the application under `/workspace/donor-wave6-20261027/ship`.
No Git revision or remote-tree equivalence is inferred from the ZIP.

The root MIT license names `quanganh1999`, copyright 2025. Its exact-byte SHA-256
is `5169916bf5be51697c524fd7c8b12292702f18cddc5abcaccf5d4c208a094aa3`.
All six Python files were structurally parsed without imports or execution.
`ship_env.py` received deep review of state reset, action scaling and stepping,
history collection, neighbor selection, padding, reward/terminal handling,
expert-action extraction and geographic resampling. `utils.py` received targeted
review of bearings, angular interpolation, drift, ego-frame transformation and
time/overlap conventions. `split_chunks.py`, `test_env.py`, `IL-BC.py` and
`det_bc.py` received interface/data-flow review of chunking, demonstration replay,
behavior cloning, checkpoint loading and evaluation. Broad neural-network and
training-library wrappers were structurally reviewed rather than claimed as
independently qualified numerical implementations. README, dependency manifests,
ignore rules, sample-data schema and image inventory were also accounted for.
The CSV and image are not imported into Orphic or treated as operational evidence.
Instructions and commands in donor documents were inspected as source material.

## Useful mechanisms recovered

| Donor mechanism | Native bounded implementation | Important distinction |
| --- | --- | --- |
| Fixed-length ego and neighbor histories | Exact requested UTC timestamp grid for up to eight supplied tracks and 16 target times | Explicit null values and masks; a measured all-zero state remains a real state |
| Neighbor-to-ego frame conversion | Same-time EN displacement projected to ego forward/right axes at each target | Each history row uses its own ego pose, without silently applying the latest pose to older observations |
| AIS-derived Cartesian replay | Explicit already-declared local EN metres, m/s and clockwise-from-north radians | No automatic conversion from AIS identifiers, geographic degrees, knots, course or body heading |
| Continuous displacement/heading actions | One supplied world-frame Cartesian increment under an explicit integer-second kinematic profile | Simulation only; no learned policy, controller, hydrodynamics or equipment command |
| Goal, region, horizon and reward assessment | Explicit supplied goal radius, rectangular region, finite episode limit and independently weighted progress/absolute-acceleration/absolute-turn terms | Unknown prior speed or missing goal/region keeps dependent reward terms and total unknown |

The implementations reuse existing tenant/request retention, pure bounded
execution, deterministic supervisor checks, artifact lineage and result-read
custody. They introduce no second state store, history authority or simulator
scheduler. All results remain `UNADMITTED`, source linkage stays declared and all
execution/measurement authority flags remain false.

## Input and numerical profile

Both requests have exactly `contract`, `tenantId`, `operationId`,
`inputObservationIds` and `data`. Source IDs must be the exact union of every
context, record, model, action, policy and conflict reference, including excluded
records. Every observation declares an identity, observed/received UTC millisecond
time, nullable position/speed/heading, partiality and conflict/source references.
Context declares frame, clock, EN axis order, metres, m/s and clockwise-from-north
radians. Unsupported units/conventions are refused, not converted implicitly.

The replay window accepts at most 64 records, eight tracks and 16 strictly
increasing targets no later than `asOf`. Only a unique record at the exact target
with receipt no later than `asOf` can supply a cell. Missing targets, unknown
components, duplicates, partial/conflicting values and excluded records retain
distinct reasons. Future-received records cannot contaminate earlier duplicate
or conflict indexes. No interpolation, nearest-timestamp matching, carry-forward,
neighborhood reconstruction or assumed vessel absence is performed.

The step profile is `world-displacement-step.v1`, with 1–3600 integer seconds,
declared displacement/turn/state-age limits and a bounded episode horizon.
Coordinates lie within ±10,000,000 metres and state/projected speed within
0–200 m/s; these engineering caps do not certify physically admissible vessel
motion. Missing required state/action, source conflicts, future/stale state,
exhausted horizon and exceeded model limits hold the step without clipping.
The simulation interval starts at the supplied state observation time; it is
not silently advanced to `asOf`. Goal and boundary tests are endpoint tests on
the declared rectangle/displacement model. Neighbor collision assessment is
explicitly `NOT_COMPUTED`; existing separate encounter/separation methods remain
necessary for that distinct question.

The numerical implementation uses binary64. Nonfinite inputs/results, product or
quotient underflow, and increments too small to represent at the supplied state
scale are refused. Receipts bind canonical input and result SHA-256. Input/output
JSON is capped at 58 KiB, with bounded depth/node count and no silent truncation.
Sparse/custom arrays, getters, cycles, symbols, hidden fields, exotic prototypes,
unknown schema fields, mismatched nested tenants and authority grants are refused.

## Donor limitations not inherited

The donor's all-zero padding is also used to decide whether a vessel observation
exists, so a real stationary state at the origin can be mistaken for missing
data. `_get_agent_observation` appends returned observations in sequence and pads
to a length; it does not independently align every slot to an explicit target
timestamp. `utils.transform_neighbors_to_ego_frame` uses the current ego state
to transform the entire neighbor history. The native exact-grid/per-time profile
does not claim identical behavior.

`chunk_to_traj` interpolates positions, speed and angular trajectories into a
regular grid and casts to float32. Its start-time construction advances by one
interval even when the starting second is already aligned. Local replay neither
silently drops that endpoint nor turns interpolated values into observations.
The source converts maritime bearings to mathematical counterclockwise headings;
the native profile instead requires one explicit EN/clockwise convention.

The donor assigns `CPD = 0` when no neighbor is supplied, while later near-miss
logic treats `CPD < 555` as a near miss. A missing neighbor therefore cannot be
interpreted as an observed zero clearance here. Its acceleration/steering feature
signs are not symmetric absolute penalties, and terminal aggregate metrics can
divide by counters without a separately established nonzero denominator. Native
reward definitions are explicit and do not advertise donor-score equivalence.

The training scripts reference CUDA, external Minari datasets, checkpoint files
and optional tracking services. No trained checkpoint is supplied in this ZIP.
`det_bc.py` loads Torch policy files through `th.load`; local numerical requests
never select or deserialize such binaries. Source availability, simulation
scores and successful unit tests establish neither behavioral-policy quality,
collision safety, source rights nor readiness to operate a real vessel.

## Verification

Twenty-two focused tests cover real zero states versus absence; exact targets;
per-time ego frames; future receipt/conflict exclusion; competing records;
unknown/partial/conflicting support; independent 3-4-5 displacement, speed,
acceleration and reward arithmetic; heading wrap; stationary course; unknown
reward terms; model/horizon holds; strict timestamps/units; exact lineage;
projected-position profile limits in both directions;
binary64 underflow and unrepresentable increments; JSON/authority guards;
deterministic hashes and nonmutation. TypeScript and scoped ESLint are verified
separately from this source audit. Integration through the authenticated API,
durable worker, storage and browser is coordinated by the main implementation.
