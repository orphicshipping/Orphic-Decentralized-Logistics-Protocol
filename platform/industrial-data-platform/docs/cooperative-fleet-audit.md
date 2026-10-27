# Native cooperative civilian-fleet projections

## Uploaded source and review scope

The supplied `ruv-drone-main.zip` has SHA-256
`9d07b374e07dadd17e5d3612bf4b016fa022117880f2a5e2aa82264cd66fc597`.
The safe extraction contains **147 regular files**, including 84 Rust files,
and 1,240,097 expanded bytes. The root license is Apache-2.0; its SHA-256 is
`cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`.
The complete path/byte/hash inventory is retained outside the application in
`/workspace/donor-wave5-20261027/drone-manifest.json`.

All supplied paths were inventoried. Targeted implementation review covered
`src/allocation/{auction,fnn}.rs`,
`src/formation/{reynolds,leader_follower,virtual_structure}.rs`,
`src/planning/rrt_apf.rs`, `src/integration/flight_controller.rs`,
`src/security/{geofence,mavlink_signing}.rs`, `src/failsafe/mod.rs`, and the
relevant authority, state, signature, replay, transport and forecast seams in
`src/latentmesh/{policy,state,node,protocol,transport}.rs`,
`src/forecast/mod.rs`, `src/topology/raft.rs` and `src/marl/{actor,candle_ppo}.rs`.
The associated LatentMesh/RuForecast threat models and Cargo feature/dependency
declarations were also inspected. This is targeted mechanism review, not equal
line-by-line verification of all Rust files or successful execution of donor tests.
Archive instructions, harness prompts and install scripts were treated as source
data; no donor code, package installer, radio transport or flight interface ran.

## Useful source mechanisms and concrete limits

| Source mechanism | Actual implementation and limitation | Local counterpart |
| --- | --- | --- |
| Contract-net allocation | `auction.rs` independently chooses each task's minimum bid from a `HashMap`; it does not enforce one task per vehicle, a global capacity schedule or deterministic equal-score identity ties. Its score combines distance, battery and link quality. | Deterministic priority-ordered, one-task-per-vehicle allocation with explicit capability, payload, endurance, deadline and telemetry holds. This is a declared greedy policy, not a globally optimal assignment. |
| Formation models | Leader/follower and virtual structures compute position targets. Position-only Reynolds computation omits alignment; coincident points are skipped by its separation loop. A formation target is not a collision or clearance proof. | Finite-horizon pairwise closest-approach assessment retains co-location and uses declared initial-position/velocity error envelopes. No target positions, velocities or actuator commands are emitted. |
| RRT/APF planning | The inspected planner uses potential-field corrections and a direct-line fallback when its search fails. The inspected body does not establish continuous segment collision clearance or a rewiring-optimal RRT* result. | Neither fallback nor optimality claims are inherited. Existing governed route/geofence projections remain separate. |
| Flight integration | `FlightController` is an interface; the included `SimulatedFlightController` immediately changes its stored position and treats several mode/arm calls as no-ops. | No autopilot, hardware protocol or flight-control implementation is mounted or claimed. |
| Advisory transport | Optional LatentMesh code contains real signed-envelope, replay/freshness and fixed-state validation seams. Its `VerifiedAdvisory` facade deliberately exposes no flight-control handle. | The distinction between source identity, declared data and operating authority is retained. No signature is accepted or synthesized by the local projections. |
| MAVLink signing helper | The local helper is a truncated HMAC with a demo/test timestamp search. That body and its tests do not establish interoperable MAVLink signing, persistent replay defence or deployed key custody. | No cryptographic verification or MAVLink compliance claim is made or imported. |
| Learned and forecast features | The actor has random/default constructors; Candle PPO is optional. RuForecast is an optional pinned dependency with shadow/reduce-only advisory behavior. Both optional dependency source trees and qualified learned weights are absent from the ZIP. | No trained fleet policy, learned collision avoidance, deployed radio mesh, consensus authority or field forecast qualification is inferred. |

## Built-in operations

`fleet.cooperative-allocation` in
[cooperative-fleet.ts](../src/logistics/cooperative-fleet.ts) evaluates up to 16
vehicles and 16 supplied civilian tasks in one declared local Cartesian metre
frame. Tasks are processed by descending declared priority and then task ID.
The lowest dimensionless eligible score wins, with vehicle-ID ties, and each
vehicle is used at most once in the pass:

```text
score = direct_distance / distance_scale
      + battery_weight * (1 - battery_percent / 100)
      + link_weight * (1 - link_quality)
duration = direct_distance / supplied_cruise_speed + supplied_service_duration
```

Unknown task/vehicle inputs, stale/future telemetry, source partiality and conflicts
hold the candidate. Conflicts hold both the declaring record and any supplied
record whose source is referenced. Excluded sources remain in the exact lineage
union. All resource and deadline refusals remain visible. Empty supplied fleets
remain partial and unassigned. An unassigned task after the one-task-per-vehicle
budget does not fabricate another assignment.

`fleet.separation-assessment` projects 2–16 supplied members under a constant
velocity model. Last-observed positions are propagated to the explicit `asOf`;
future or stale observations do not become current. For each pair, relative
position `r` and velocity `v` give:

```text
t* = clamp(-dot(r,v) / dot(v,v), 0, horizon)  # t*=0 if relative speed is zero
d* = norm(r + t* v)
E  = position_bound_a + position_bound_b
   + (age_a + horizon) * velocity_bound_a
   + (age_b + horizon) * velocity_bound_b
lower_separation = max(0, d* - E)
```

The horizon-wide error ball is deliberately conservative; it cannot shrink a
later uncertainty radius using the nominal closest-approach time. Missing
uncertainty remains unknown. Partial/conflicting/stale/future state produces
`INCOMPLETE`, never `DECLARED_MODEL_CLEAR`. A lower separation below the supplied
minimum is a conditional `POTENTIAL_CONFLICT`; it does not confirm a collision.
Binary64 arithmetic is not an interval-certified numerical proof.

## Integration and authority boundary

These are original native TypeScript implementations with no new dependency,
plugin, external numerical endpoint or imported Rust runtime. They expose metadata
and rehearsal fixtures for the existing governed compute catalogue and supervised
worker. Requests and receipts bind exact tenant, contract, source-reference union
and canonical digests. Receipt standing is `UNADMITTED`; authority, equipment
execution, authenticated source identity and measurement support remain false.

Requests are limited to 58 KiB, 128 unique input references, eight source and eight
conflict references per record, 16 members/tasks, explicit numeric ranges and
bounded JSON structure. Outputs above 256 KiB are refused rather than truncated.
Plain-JSON validation rejects nonfinite values, cycles, custom prototypes,
serialization hooks, accessors, hidden/symbol properties and sparse arrays.

Physical safety, fleet-wide completeness, sensor calibration, vehicle identity,
flight clearance, wind/obstacles/acceleration, equipment interfaces and hardware
recovery are not established. Allocation uses last-observed points and direct
travel. Supplied endurance is the operator's remaining budget effective at the
request's `asOf`, after reserves; it is not a historical budget automatically
decremented from `observedAt`. This time anchor is a contract assumption, not
verification that the budget is current. Allocation does not
add a return leg or certify a trajectory. Existing authenticated exact-action
review, source custody, tenant isolation and production release controls remain
the only authorities.

## Verification

The focused public-operation suite checks analytic travel/score values,
one-task-per-vehicle priority/tie behavior, resource/deadline refusals, partial
and bidirectional source-conflict holds, empty fleets, exact lineage/digests,
head-on/equal-velocity/horizon-clamped closest approach, error growth, unknown
uncertainty and hostile non-JSON values. Source registration and real supervised
execution are verified by the coordinating integration run rather than claimed
from these focused tests alone.
