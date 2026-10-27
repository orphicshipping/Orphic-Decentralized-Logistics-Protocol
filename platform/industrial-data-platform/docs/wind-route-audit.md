# Native wind-route projection and source audit

The local `logistics.wind-route` operation evaluates bounded supplied waypoint
candidates under declared wind and airspeed assumptions. It builds on Orphic's
existing spherical geometry instrument, retained-request computation and review
boundaries. It does not run a donor plugin, a climate API or an autopilot.

## Exact uploaded source

The reviewed archive is `Geodesic-Flight-Path-main.zip`, SHA-256
`6c3a1dc1427683b98e5c3a6bbe816efb86c276f0043139eab8689df829f57578`:
13,833,863 archive bytes and 26 regular files totaling 13,993,064 extracted bytes.
Source remains outside the application in `/workspace/donor-wave5-20261027/flight`.
No Git revision or equivalence to a current remote tree is inferred from a ZIP.
The root MIT license names FrederikMR, copyright 2025; its SHA-256 is
`7dd24006f1a9e90bf5ea5fe24e80c79f1902ce19a0bd7bf51b53269eae86b7eb`.

All 12 Python source files were inventoried and structurally parsed without
imports or execution; none had a syntax error. The eight `.pyc` files were not
loaded or treated as authoritative source. The numerical core in
`flight_model/metrics.py`, `manifold.py`, `geodesics.py`, `line_search.py` and
`interpolation.py` received targeted deep review, together with the downloader's
source/data conventions and the entry-point import contracts. Plotting and GUI
code received structural/interface review rather than equal-depth numerical
analysis. Embedded commands and organizational documents were treated as source
data, not instructions.

## Relevant mechanisms and limitations

The donor models a force-field travel-time metric on an ellipsoid through a
stereographic chart. Its GEORCE-style routine iterates discrete controls and
chart points with automatic differentiation and backtracking. It returns
gradient/iteration information; that is not a global-optimality certificate.
`ForceFieldMetric` divides by `speed² − g(force,force)` without establishing the
admissible force-field domain in the method itself. Chart singularities,
conditioning, convergence and units require qualification before a physical
route can be relied upon.

The exact uploaded source also contains concrete integration gaps:

- `main.py`, `main_evaluate.py` and `main_mean.py` request static/time download
  classes and multiple interpolation classes absent from the supplied modules.
  The supplied interpolation file defines only `BilinearInterpolation`.
- Those entry points import `flight_model.region_penalizer`, whose source file
  is absent. An advertised restricted-region path cannot be assumed runnable.
- `WGS84Earth_Chart` declares semi-axes `(6378.137, 6378.137, 6356.752)` but its
  geodetic/ECEF methods select indices 0 and 1 as major/minor axes. With those
  defaults the conversion computes zero eccentricity, unlike the declared polar
  axis. The local operation therefore makes no donor-WGS84 equivalence claim.
- Bilinear index selection clips cell indices while leaving interpolation
  weights unconstrained outside the grid, which can extrapolate rather than
  establish coverage. The downloader perturbs duplicate coordinates by `1e-5`;
  Orphic does not copy this source-coordinate mutation or silently interpolate
  missing coverage.
- The CDS downloader performs live acquisition and converts source wind from
  m/s to km/h. Its provider credentials, data access and data rights are distinct
  from the MIT software license; none was installed or invoked here.

The local code is an original bounded counterpart of the useful route/wind
mechanism. It is not a port of the JAX optimizer, ellipsoidal chart, GUI or CDS
client, and no donor implementation or binary was copied into the application.

## Implemented contract

[wind-route.ts](../src/logistics/wind-route.ts) exports the registered native
operation. [wind-route-rehearsal.ts](../src/pilot/wind-route-rehearsal.ts) supplies
a deterministic synthetic retained-request fixture.

The request declares a sphere radius, constant true airspeed, cruise altitude,
UTC departure, explicit source stamps, common-endpoint candidate waypoints and
one explicit east/north wind record per leg. Each wind must declare
`LEG_CONSTANT_AT_MIDPOINT`; its validity interval and altitude may be unknown.
The numerical profile permits 1–16 candidates, 2–32 points each, radius
6,000,000–7,000,000 m, airspeed 1–1,000 m/s and wind components within ±1,000 m/s.
Legs must be at least 1 m and no more than 20 spherical degrees long. Polar
midpoint frames, coincident/antipodal paths and unsupported dimensions are refused.

Each leg reuses `geometry.sphere-geodesic` for arc length and angle, retaining its
receipt digest, and constructs the midpoint great-circle tangent. In that
east/north basis the fixed-track solution is:

```text
v_parallel_air = sqrt((airspeed − abs(w_cross)) * (airspeed + abs(w_cross)))
v_ground = w_parallel + v_parallel_air
time = spherical_leg_distance / v_ground
```

Crosswind above airspeed and nonpositive ground speed remain explicit conditional
infeasibilities. A tailwind can exceed airspeed in this directed wind-triangle
model; that does not establish a globally strongly convex Finsler metric. At
crosswind equality, a positive tailwind permits a numerical limiting time, while
zero forward airspeed margin keeps the result partial. Stalled or extreme times
outside the one-year numerical profile remain unknown instead of producing an
infinite ETA.

The algorithm preserves continuous binary64 start/end time internally and checks
the supplied wind interval against that whole interval. Displayed starts are
floored and ends ceiled to milliseconds, without introducing waypoint waiting.
A wind interval beginning at the displayed rounded-up arrival cannot cover an
earlier actual fractional-millisecond start. Missing
components are not filled with calm wind. Partial sources, incoming/outgoing
conflicts, unknown support, altitude mismatch and insufficient time coverage
remain explicit. Unknown early duration prevents a fabricated start time for
later legs or a sum over only the available legs.

Every model, route, wind and conflict reference must appear in the exact input
lineage union, including excluded or unresolved candidates. Original input is
not mutated. Strict finite JSON rejects accessors, symbols, sparse/custom arrays,
cycles, unsafe keys, unknown fields and authority additions.

Ranking distinguishes a provisional numerical minimum, the best fully supported
candidate and a winner across the declared candidate set. An unresolved or
partial rival can hold the last of these. Exact numerical ties are exposed.
These are comparisons of supplied candidates, not continuous route optimization.
Outputs remain `UNADMITTED` with all authority/execution flags false.

## Verification and remaining scope

[wind-route.test.ts](../tests/wind-route.test.ts) contains 21 focused checks,
including analytic equatorial distance/time, head/tail/crosswind, crosswind
limits, missingness, conflict lineage, temporal/altitude support, sequential
timing, detour comparison, incomplete rivals, dateline travel and strict JSON.
The absent operation was first demonstrated by a failing import; the implemented
fixture and complete focused suite pass. Scoped ESLint and project TypeScript
checking pass. Independent review reproduced and helped correct a fractional-
millisecond support gap; its two-leg regression now remains partial rather than
manufacturing time coverage. Application registration, authenticated worker dispatch and
combined production verification are exercised by the coordinating integration.

No weather-grid interpolation, climate fetch, ellipsoidal flight solver,
climb/descent, fuel/reserves, calibrated uncertainty, terrain/obstacle or airspace
checks, hardware control, airworthiness or production operating release is
established by this contract. Cruise altitude conditions the declared wind; it
does not silently increase the supplied sphere radius.
