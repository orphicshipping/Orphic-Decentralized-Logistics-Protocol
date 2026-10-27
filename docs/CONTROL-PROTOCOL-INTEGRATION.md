# Built-in instrumentation for Orphic

The Control Protocol atlas now maps to local Orphic mechanisms. Twenty-two new
Node transformations extend the existing governed platform: twenty numerical or
domain methods, one exact rational constraint method and one bounded investigation
composition. The current catalogue has **87 registered transformations: 84 Node, one Python, one
Rust and one Julia**, with **76 operational contracts** using exact retained
request custody. The new implementations load no donor service, plugin or remote
numerical endpoint. Existing PostgreSQL and encrypted object storage remain the
shared persistence services.

This is a first integration of the relevant mechanisms, not a complete port of
every upstream application. The [29-system register](CONTROL-PROTOCOL-INTEGRATION-REGISTER.md)
records exact source revisions, license evidence, implemented scope and remaining
gaps. The atlas lists 28 systems; its stack inventory additionally lists the
Conformance and Replay Retainer. Systems Terminal and Control Protocol resolve to
the same inspected source revision.

```mermaid
flowchart TD
  S[Retained partial source observations] --> R[Exact retained investigation request]
  R --> A[Existing authenticated compute API]
  A --> Q[Existing tenant quota, job and lease]
  Q --> W[Isolated local Node executor]
  W --> C[Clock, calibration and causal features]
  C --> E[Estimation, diagnostics and sensor ranking]
  E --> G[Geometry and exact constraints]
  G --> D[Declared facility, control and workload checks]
  D --> V[Supervisor recomputes exact composition]
  V --> O[One retained UNADMITTED result and outbox event]
  O --> I[Authenticated result inspection and read custody]
```

The computation boxes are available mechanisms, not a mandatory execution order.
An investigation declares its own finite steps and data bindings.

| Built-in operations | Logistics application | Important boundary |
| --- | --- | --- |
| `measurement.clock-affine`, `measurement.calibration-affine` | Reconcile supplied device clocks; apply declared load-cell, temperature or pressure calibration | Full joint input/parameter covariance; first-order propagation; no inferred UTC conversion or traceability |
| `measurement.streaming-linear` | Causal window means, differences and other supplied linear telemetry features | Exact ordered window, arrival/deadline checks and full cross-sample covariance; no future samples or gap filling |
| `measurement.reservoir-linear` | Conditional two-tank or inventory-bin snapshot | Correlated prior/measurement errors; no CFD, time prediction or inferred conservation law |
| `estimation.linear-gaussian`, `estimation.residual-replay` | Conditional asset/load state; compare retained residual claims | Fixed supplied linear model; explicit independent-noise policy; replay is a scoped arithmetic check |
| `estimation.observability`, `estimation.linear-fit` | Detect unidentifiable states; fit fully observed dynamics with separate holdout | Finite numerical rank/nullspace and bounded QR fit; no latent-system identification |
| `instrumentation.innovation-monitor`, `instrumentation.sensor-information` | Inspect covariance-aware innovations and CUSUM; rank finite candidate sensors | Declared thresholds and noise assumptions; no physical fault attribution or sensor deployment authority |
| `geometry.circle-tangent`, `geometry.flat-torus` | Periodic instrument coordinates, direction and winding investigations | Joint tangent covariance; bounded area-one lattice search and explicit shortest-path ties |
| `geometry.sphere-geodesic`, `geometry.spd-affine-invariant` | Spherical reference sensitivity; compare covariance geometry | Declared sphere, singular endpoint handling; 2×2 affine-invariant SPD geometry, not an ellipsoidal navigation service |
| `geometry.mesh-edge-path`, `geometry.square-tile-flow` | Finite facility mesh routes; exact rational periodic-flow experiments | Edge-graph baseline is not a continuous surface geodesic; exhausted/corner trajectories remain partial |
| `reconciliation.rational-constraints` | Inspect exact declared mass, count or balance equations | Bounded rational strings, exact feasibility/nullspace and separate binary64 closure; no nearest-state or covariance correction |
| `control.lyapunov-verdict`, `facility.bim-disposition` | Conditional linear stability checks; compare facility measurement intervals | Sufficient matrix test and declared revision/frame/freshness checks; no controller or as-built acceptance |
| `retrieval.retained-candidate-rank`, `workload.yield-budget` | Filter supplied retained candidates; plan bounded analytical workloads | Local metadata/term ranking and advisory usage arithmetic; no semantic search, live reservation or spending capability |
| `instrumentation.investigate` | Compose these methods with existing local logistics and spatial operations | One to eight steps; no recursive composition, scripts, network requests or second scheduler |

The existing covariance/Jacobian, floating-point affine reconciliation, graph,
settlement, intake, review and twin mechanisms remain available. Rational
feasibility and floating-point covariance conditioning have distinct contracts;
their results are not interchangeable.

## A working local logistics composition

[The synthetic load-cell example](../platform/industrial-data-platform/src/pilot/logistics-instrumentation-example.ts)
binds a calibrated mass and its full propagated covariance into a conditional
linear estimate, then binds the resulting innovation and covariance into the
innovation monitor. Its independent reference calculation checks calibrated mass
7 kg, variance 21.55 kg², posterior mass `6 + 4/25.55` kg and NIS `1/25.55`.
These are synthetic arithmetic controls, not measured operational performance.

Generate its JSON request from the mounted platform:

```bash
node --import tsx -e 'const {logisticsInstrumentationExample}=require("./src/pilot/logistics-instrumentation-example.ts"); console.log(JSON.stringify(logisticsInstrumentationExample(),null,2))' > /tmp/orphic-instrument-request.json
```

For governed execution, retain the actual source observations through
`POST /api/pilot/observations`, retain the exact request using
`createOperationsRequestObservation`, then submit its payload and the returned
source/request digest bindings to `POST /api/pilot/compute` with contract
`instrumentation.investigate` and version `instrumentation.investigate.v1`.
The existing `pilot:observation-retain`, `pilot:compute` and `pilot:compute-read`
roles, authenticated tenant and purpose requirements apply. Results are read with
`GET /api/pilot/compute?jobId=...&include=result` and purpose
`compute-result-inspection`.

`GET /api/pilot/instruments` exposes the local source/method inventory to
`pilot:compute-read` with `x-read-purpose: instrumentation-catalog-inspection`.
It records a tenant-bound read receipt and audit event before serving the
manifest. Its source digests describe installed code, not deployed worker
readiness. The standalone build retains the entrypoint files needed to calculate
those digests. The twin's current session proxy covers its existing projection
endpoint; this change does not claim a new browser instrument-control UI.

## Composition and evidence boundaries

Each step selects a registered operation and exact input contract. A binding can
copy only an existing value from an earlier result into an existing input field.
Identity, authority, lineage and digest fields are protected. Overlapping
destinations, forward references and cycles are refused. A dependent step must
retain every upstream source identity; the outer request must contain exactly
the union used by its steps. Interpretations are retained declarations, not
automatic proof of compatible units, frames, physical support or independence.

The resolved input and child result have separate content digests. The supervisor
recomputes the actual local operations and entire composition; a self-rehashed
numerical forgery is refused. All results remain `UNADMITTED`, with no measurement
support or execution authority established. Missing calibration values stop the
example's downstream estimator instead of becoming zero.

Inputs are bounded by retained JSON size/depth/node limits; bound inputs are
checked again after substitution. Individual numerical methods have tighter
dimension, sample, event or integer-bit limits. Native JSON numeric semantics
apply consistently in-process, in isolated executors and in retained artifacts,
including normalization of negative zero. The investigation declares the union
of permitted child package versions in its runtime metadata.

A successful outer result retains its intermediate receipts together. There is
no durable checkpoint or separate job for every step. A malformed/refused request
can fail during admission before any job is queued; earlier temporary calculations
are not independently retained. Content equality, source-version metadata,
independent scientific verification and physical validity remain separate claims.

## Initial integration verification at revision 911d6f3

The integrated Node suite passed **545 tests**, with **two expected native
Rust/Julia checks skipped**, using real temporary PostgreSQL and S3-compatible
services. It included all 41 operational handlers and authenticated catalogue
inspection. The frontend passed **326 tests**. Independent checks passed **153
tests under Node 22.23.4** and the actual rehearsal CLI executed **all 49 Node
contracts** from a fresh production-dependency worker payload. That staged
payload remained byte-for-byte unchanged; it is not a newly built worker image.

Both production application builds, TypeScript, ESLint, seven report tests, two
Python tests and the three production dependency audits passed. The standalone
application contains exact source matches for all 52 catalogue entrypoints.

## Qualification still required

The system register explicitly retains partial SCR proof/heat-workload and ICRH
foreign-profile capabilities. Other bounded implementations disclose missing
native solvers, hardware gateways, full application workflows and scientific
extensions. Source applications were inspected, not executed or wholesale
vendored. In particular, absent source-license evidence does not grant copying
rights; the new kernels are original local implementations.

This source change does not deploy a new container release, admit real sensor
data or authorize vehicles, facilities, bookings or controllers. Production
promotion still uses the existing signed-image, recovery, source-rights, identity,
shadow-pilot and exact-action approval gates.
