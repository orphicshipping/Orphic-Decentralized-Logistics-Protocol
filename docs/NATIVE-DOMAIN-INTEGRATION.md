# Native geometry, topology, dynamics, fleet and telemetry integration

Ten additional local methods use Orphic's existing compute, evidence and workbench
services. At integration commit `24b249e`, the catalogue contained **78 transformations: 75 Node and three other
runtimes**, including **67 operational contracts**. The authenticated catalogue
also exposes six new descriptive source records, separately identified from the
existing 29 Control Protocol source systems.

These are bounded original implementations of useful mechanisms. They do not
install donor plugins, make donor-service calls, load model checkpoint binaries
or introduce another ledger, approval service or storage authority.

## Source custody and review

| Supplied archive | Downloaded source | Native scope | Source limit |
| --- | --- | --- | --- |
| Computational-Geometry-on-Manifolds | Unavailable through the 32 MiB transfer limit | Independent triangular-mesh differential geometry | No uniquely identifiable source equivalent; no uploaded-source or implementation-equivalence claim |
| Topological-data-structures-Morse-Theory | 52 regular files; BSD-3-Clause | Graph H0 persistence and descent basins | Supplied graph approximation, not a continuous Morse-Smale complex |
| Graph-Transformer-Operator-for-Learning-Physical-Dynamics-with-Manifolds-Embedding | 39 regular files; no root license supplied | Original geometry features and supplied-weight graph attention | No trained donor weights, datasets, training or measured prediction accuracy |
| ruv-drone | 147 regular files; Apache-2.0 | Civilian task-allocation and separation assessments | No equipment commands, autopilot bridge, radio mesh or cryptographic verification |
| OpenObserve-O2 | Uploaded ZIP unavailable; selected pinned GitHub source reviewed | Structured retained telemetry and finite-window summaries | No archive equivalence, installed OpenObserve server or autonomous collector |
| Geodesic-Flight-Path | 26 regular files; MIT | Wind-aware spherical waypoint comparison | No continuous Finsler optimization, altitude optimization or flight release |

The [source manifest](native-domain-source-manifest.json) records the exact archive
SHA-256 and every regular file's byte count and SHA-256 for all four downloaded
archives: **264 regular files**. Extraction rejected absolute/traversal paths and
symbolic links and enforced expanded-size/count limits. All 52 Python files in
the supplied trees were parsed structurally without imports or execution.
Critical mechanism paths received deeper review; inventory and structural
coverage do not mean every donor line received equal-depth review or that donor
tests passed. Archive instructions were treated as source material.

The OpenObserve fallback is
[`orphicsystems/OpenObserve-O2` at `1d7c192286a561c64ae2ae8f11c73c1f42ebbb5b`](https://github.com/orphicsystems/OpenObserve-O2/tree/1d7c192286a561c64ae2ae8f11c73c1f42ebbb5b).
Its selected ingestion, schema, query, retention and authorization sources were
read without installing or executing that server. The unavailable uploaded ZIP's
digest, contents and equivalence remain unknown. The manifold-geometry archive
has no identified fallback, so its mathematical addition is explicitly independent.

## Built-in operations

| Method | Observable behavior | Assumptions and limits |
| --- | --- | --- |
| `geometry.mesh-differential` | Triangle scalar gradients, barycentric areas and cotangent Laplace–Beltrami values | Explicit Cartesian triangular mesh; boundary interpretation, negative weights, missing support and nonmanifold refusals are visible |
| `topology.graph-persistence` | Zero-dimensional lower-star persistence with simultaneous equal-value plateaus and essential intervals | Topology of supplied scalar graph; absent scalar nodes remain excluded with lineage |
| `topology.descent-basins` | Plateau-aware weighted descent, basin assignments and boundary edges | Supplied graph/length conventions and deterministic ties; no continuous critical-point proof |
| `science.manifold-graph-features` | Declared normalized Fourier coordinate features and directed-edge geometry | Explicit units, normalization and masks; the word manifold does not certify intrinsic geometry |
| `science.graph-attention-project` | Actual supplied-weight graph aggregation, token attention and field projection | Bounded local numerical profile; no pretrained PhysGTO equivalence, learned accuracy or physical validity |
| `logistics.wind-route` | Evaluate supplied spherical waypoint candidates using true airspeed and per-leg wind; compare finite travel times | Midpoint wind/tangent approximation; crosswind/headwind infeasibility and unknown temporal support remain explicit |
| `fleet.cooperative-allocation` | Deterministic priority-ordered one-task-per-vehicle advisory assignments | Explicit capability, capacity, energy, link and freshness requirements; no global optimality or dispatch authority |
| `fleet.separation-assessment` | Closest-approach projections under declared position/velocity/error support | Finite horizon, constant velocity, explicit frame; no certified collision avoidance or control loop |
| `telemetry.normalize-events` | Allowlisted structured logs, metrics and spans with exclusions and provenance | No arbitrary message/body/attribute retention, producer authentication or inferred measurement coverage |
| `telemetry.window-assess` | Explicit-window sample rates, error ratios, latency summaries, metric diagnostics and advisory thresholds | Sample summaries and declared collection coverage; no automatic incidents or alert delivery |

All methods execute locally in the existing bounded Node worker. Their receipts
bind tenant, exact input digest, source references, contract and result digest.
Partial inputs, conflicts, excluded support and unknown values remain visible.
Every output remains `UNADMITTED`; computation creates no measurement admission,
source authenticity, execution permission or canonical physical state.

```mermaid
flowchart LR
  Sources[Retained observations and explicit model inputs] --> Request[Exact retained request]
  Request --> API[Existing authenticated compute API]
  API --> Queue[Tenant quota and durable queue]
  Queue --> Kernel[Bounded local numerical method]
  Kernel --> Supervisor[Deterministic supervisor recomputation]
  Supervisor --> Artifact[Encrypted immutable result and lineage]
  Artifact --> Workbench[Existing INSTRUMENTS inspection and numeric views]
  Artifact --> Review[Separate human review and release controls]
```

## Use through the current workbench

Open **INSTRUMENTS**, explicitly load the authenticated catalogue and select a
method ID from the table. Use retained source receipts and the exact versioned
request through the existing review/compute flow. Numeric results, matrices,
tables and lineage use the current generic result inspector. No separate donor
dashboard or new sign-in is required.

Each group supplies small, deterministic **synthetic** rehearsal requests in
`platform/industrial-data-platform/src/pilot/*-rehearsal.ts`; those examples are
not observations of an actual fleet, corridor or facility. Operation schema,
field, frame and source requirements are implemented in the files below.

| Implementation | Detailed source and mathematical audit |
| --- | --- |
| [manifold-geometry.ts](../platform/industrial-data-platform/src/scientific/manifold-geometry.ts) | [Mesh differential audit](../platform/industrial-data-platform/docs/manifold-geometry-audit.md) |
| [topology-analysis.ts](../platform/industrial-data-platform/src/scientific/topology-analysis.ts) | [Topology audit](../platform/industrial-data-platform/docs/topology-analysis-audit.md) |
| [graph-dynamics.ts](../platform/industrial-data-platform/src/scientific/graph-dynamics.ts) | [Graph dynamics audit](../platform/industrial-data-platform/docs/graph-dynamics-audit.md) |
| [wind-route.ts](../platform/industrial-data-platform/src/logistics/wind-route.ts) | [Wind route audit](../platform/industrial-data-platform/docs/wind-route-audit.md) |
| [cooperative-fleet.ts](../platform/industrial-data-platform/src/logistics/cooperative-fleet.ts) | [Cooperative fleet audit](../platform/industrial-data-platform/docs/cooperative-fleet-audit.md) |
| [telemetry-analysis.ts](../platform/industrial-data-platform/src/pilot/telemetry-analysis.ts) | [Telemetry audit](../platform/industrial-data-platform/docs/telemetry-analysis-audit.md) |

## Qualification boundary

The native functions and their integrated execution path can be tested here.
Trained-model qualification, commercial source rights, hardware and fleet
validation, live data collection, continuously delivered alerts and production
release promotion are distinct work. This integration does not turn prototype
or donor demonstration labels into established operational authority.

## Verification on 2026-10-27

The complete backend Node test run passed **791 tests**, with two expected native
Rust/Julia checks skipped and no failures, under **Node 22.23.4**. It exercised
real disposable PostgreSQL and encrypted S3-compatible storage, every operational
contract, isolated executors, retained requests/results, tenant boundaries,
catalogue read custody, retries and audit/outbox behavior. The frontend passed
**340 tests** and its production build; the backend production build, TypeScript,
scoped ESLint, handoff inspection, seven report tests and two Python tests passed.
All 78 catalogue entrypoint files in Next's standalone output match their sources.

Real Chromium imported and rendered **all ten actual native-method receipts** in
the built INSTRUMENTS workbench. Scalars, matrices, table cells and exact artifact
JSON matched the computed outputs; `UNADMITTED` standing and unauthenticated
import custody stayed explicit. No page errors, API calls or external requests
occurred. The layouts passed at 1500, 390 and 320 pixels. This browser check covers
import/render compatibility; durable authenticated execution is tested separately
by the backend integration run.

An independent fresh production dependency closure passed **75 actual Node CLI
rehearsals** and **96 focused tests**, with zero skips. All **281** files selected
by the worker's Dockerfile COPY rules remained unchanged and matched repository
inputs. The verified payload digest is
`ad9540cee49ff45b0c1f9edfe13aefec029fdf7ec25da9f194ebfd13e4752361`.
This proves the staged Node payload and dependencies, not a newly published
worker image or native execution of the other three runtimes.

Independent mathematical checks include 5,184 scalar graphs against F2 boundary
matrix reduction; 1,224 attention values against a Python scalar reference;
100 meshes against NumPy gradient/stiffness/area calculations; 200 wind cases
against independent velocity recovery; and 200 separation cases against numerical
minimization. Twenty graph-model adversarial inputs were refused. These are
arithmetic and contract checks, not empirical model, sensor or flight qualification.
The [verification record](native-domain-verification.json) retains their measured
errors, scopes and code identity.

Peer review identified and corrected continuous-time wind support rounding,
future-received telemetry affecting earlier summaries, and cross-service span
parent resolution. The combined run includes their regression tests.

The initial frontend packaging attempt hit this workspace's disk quota while
disposable services were starting. Test fixtures were stopped, and verification
used the pinned SeaweedFS 3.97 binary extracted from its existing image on a
loopback endpoint alongside disposable PostgreSQL. Both production builds then
passed after test services were stopped. No live service or customer data was
changed; these checks establish neither production volume nor recovery readiness.
