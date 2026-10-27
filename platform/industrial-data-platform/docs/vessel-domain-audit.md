# Native maritime point-domain assessment

The two local methods `maritime.ship-domain` and
`maritime.domain-encounters` use Orphic's existing retained-request computation
boundary. They perform actual bounded numerical geometry without installing ROS,
Gazebo, VRX, a donor plugin or an equipment gateway.

## Exact uploaded source and coverage

The supplied `MultiVessel_Simulation-main.zip` has SHA-256
`180d446b6f0f58f266fcbf3c76f5a1d62736ecb81fdfb8dcdb55564651f234c4`.
It contains 55 regular files, 3,201,643 compressed bytes and 5,262,670 extracted
bytes. Every supplied regular file was rehashed against the extraction manifest.
All 20 Python files were structurally parsed without imports or execution, with
no syntax errors. The original bytes remain outside the application under
`/workspace/donor-wave6-20261027/multivessel`. No Git revision or equivalence to a
remote tree is inferred from an uploaded ZIP.

Targeted deep review covered the ship-domain node, perception distance filtering,
pose aggregation interface, RRT path/obstacle geometry, switch mechanism,
pure-pursuit controller, configuration and vessel message schemas. The parallel
user-defined-vessel variants, launch/world definitions and plotting/logger
surfaces received structural/interface review. Inventory/AST coverage is not
equal-depth review of every line. No donor code, launch script, installer, binary,
test, simulation dataset or embedded instruction was executed or copied.

There is **no root LICENSE** in the supplied tree. The ROS `package.xml` license
declarations are `TODO`; they do not establish application reuse rights. The
separate `multiple_vessels/test/helpers.hh` has an Apache-2.0 Open Source Robotics
Foundation header, which does not license the whole application. These native
methods are original implementations of mathematical mechanisms.

## Relevant donor mechanisms and limits

- The configured `Circular_Ship_Domain` selects `L*Lc`: vessel length times a
  coefficient. Width, draft and velocity coefficient fields are read, but that
  node's implemented selected branch uses only length. It filters the supplied
  perception list by geodesic distance and publishes vessels within that circle.
  The native quadrant domain is an explicit extension, not a claim that the donor
  already implements anisotropic ellipses.
- Perception uses supplied GPS/pose values and a sensing-range threshold. Empty
  published perception is not proof of complete real-world sensing coverage.
  The local method therefore never establishes target coverage from an empty list.
- `Generate_COLREGS_Virtual_Obstacles` uses `atan(y/x)` rather than `atan2`, which
  loses quadrant information and divides by zero on the vertical axis. Its printed
  rule-sector labels and virtual obstacles do not prove general COLREG compliance.
- `Remove_Obstacles_That_Collide_With_Starting_Point` removes vessel obstacles
  near the starting point. That convenience is not retained: an initial contact
  remains present in the native assessment.
- `crossObstacle` tests 201 samples on a proposed edge. It is a sampled obstacle
  check, not an exact continuous segment-intersection proof. Native encounters
  split at quadrant axes and solve each ellipse segment analytically.
- The RRT iteration timeout compares time since the previous iteration, then
  resets its clock every loop. It does not establish the documented total search
  budget. This integration adds no RRT or universal motion-planning scheduler.
- The switch mechanism changes global/local planning modes, and pure pursuit
  publishes thrust velocities/angles using simulator-specific steering signs.
  None of those actuator or planning-mode outputs is ported into this advisory
  evidence method. Their simulator behavior is not hardware qualification.

## Native numerical contract

Both requests declare one local Cartesian **east/north metre** frame and a
clockwise-from-north radian heading. Relative coordinates become:

`forward = east*sin(heading) + north*cos(heading)`

`starboard = east*cos(heading) - north*sin(heading)`

The four declared semiaxes are:

- forward: `length * forwardLengthFactor + speed * forwardLookaheadSeconds + bufferM`;
- aft: `length * aftLengthFactor + bufferM`;
- starboard: `beam * starboardBeamFactor + bufferM`;
- port: `beam * portBeamFactor + bufferM`.

`speed` is the norm of the supplied constant own velocity. Length/beam factors
are model parameters, not implied bow/stern dimensions or regulatory separation.
The profile uses a point target and is neither a vessel hull nor a Minkowski
safety-envelope construction. Own state is projected to `asOf` only within the
explicit age bound; unknown, future or stale own support holds the projection.

`maritime.ship-domain` assesses only a supplied offset-zero target waypoint. A
first later waypoint does not become an observed initial position. Its explicit
dimensionless boundary band around normalized squared distance one produces a
partial result, preserving numerical ambiguity.

`maritime.domain-encounters` uses a frozen heading/domain and supplied
piecewise-linear **model** target waypoints. It accounts for constant own velocity,
splits each segment at forward/starboard sign changes, then solves the normalized
ellipse crossing within each quadrant. Windows use level `1+tolerance`, retain
initial occupancy, include tangent-band contact and merge only overlapping or
touching computed intervals. They are conditional model offsets, not operational
arrival events or newly observed future positions. Missing points are not
interpolated across; partial/conflicting sources and incomplete horizon coverage
remain visible, including when known segments yield conditional intervals.

The bounded profile permits at most eight targets with sixteen waypoints each,
a one-hour horizon, a 58 KiB request and a 256 KiB receipt. It refuses unsupported
schema/frames, nonfinite arithmetic, detected overflow/underflow, unsafe object
structures and budget overflow rather than truncating or filling gaps. Binary64
arithmetic and the declared numerical band are **not interval-certified** or
physical uncertainty bounds.

All receipts bind the exact request digest, tenant, operation and complete union
of source/conflict references, including held and unused waypoints. Source
references remain declared until checked by the existing authenticated compute
service. Outputs stay `UNADMITTED`, with measurement support, source authenticity,
target coverage, execution authorization and commands all false.

## Verification

Fifteen focused tests cover independent fore/aft and transverse crossing times,
heading rotation, asymmetric port/starboard factors, speed/age projection,
relative-motion equivalence, stationary occupancy, tangent bands, disjoint
contacts, missing points, stale/future state, source conflicts, exact digests and
strict JSON/authority guards. All fifteen tests also pass under actual Node
22.23.4; scoped ESLint and full TypeScript checking pass. Independent review
checked 160 varied asymmetric domains against complex-coordinate rotation,
NumPy quadratic boundary roots and SciPy bounded minimization. All cases passed,
including 36 contact cases; maximum contact endpoint error was 6.54e-13 seconds
and normalized minimum error was 1.14e-13. These checks establish arithmetic
agreement within their tested profile, not interval certification. Application registration,
durable execution, production payload and browser compatibility are verified by
the coordinating integration run. None of these checks establishes sensor,
hardware, COLREG, route optimization or production qualification.
