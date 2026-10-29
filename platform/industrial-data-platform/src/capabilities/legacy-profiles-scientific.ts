import type { LegacyMethodProfile } from "./legacy-profile-types"

/**
 * Reviewed scientific method conventions, pinned to the existing public schemas.
 * Numeric model validity and source declarations are deliberately kept separate
 * from physical measurement qualification, custody admission and action authority.
 * No entry infers a datum, clock realization, missing value or independent noise.
 */
export const SCIENTIFIC_LEGACY_PROFILES: readonly LegacyMethodProfile[] = [
  {
    "id": "measurement.clock-affine",
    "version": "measurement.clock-affine.v1",
    "inputSchema": "measurement.clock-affine.request.v1",
    "outputSchema": "measurement.clock-affine.receipt.v1",
    "entrypoint": "src/scientific/measurement-instrumentation.ts",
    "units": "Joint values are ordered [device time in seconds, dimensionless skew, offset in seconds]; output reference delta is seconds and covariance is seconds squared.",
    "coordinates": "Named sourceClock/referenceClock with explicitly supplied device/reference origins. These are clock coordinates, not a geographic frame or verified UTC mapping.",
    "time": "Supplied affine mapping only, valid on the closed device-time interval; retains reference origin plus delta so an epoch-sized scalar sum does not replace the split representation.",
    "uncertainty": "First-order full 3x3 joint covariance, including all parameter/time cross terms. Null covariance remains unknown; exact dyadic PSD validation does not establish measurement accuracy.",
    "limits": [
      "Three nullable joint values; skew must be positive when supplied. No fitting, synchronization service, leap-second conversion or temporal interpolation.",
      "Partial/conflicting sources retain HELD status; outside-validity or missing required values cannot create a corrected time.",
      "Binary64 arithmetic is bounded and nonzero underflow is rejected; no jitter or assumed independence."
    ],
    "conventionPaths": [
      "/model/sourceClock",
      "/model/referenceClock",
      "/model/deviceOriginS",
      "/model/referenceOriginS",
      "/model/validDeviceIntervalS",
      "/source/partial",
      "/source/conflictsWith"
    ],
    "referenceTests": [
      "tests/measurement-instrumentation.test.ts"
    ]
  },
  {
    "id": "measurement.calibration-affine",
    "version": "measurement.calibration-affine.v1",
    "inputSchema": "measurement.calibration-affine.request.v1",
    "outputSchema": "measurement.calibration-affine.receipt.v1",
    "entrypoint": "src/scientific/measurement-instrumentation.ts",
    "units": "Declared inputUnit/outputUnit apply to raw/corrected values; joint order [indicated value, gain, offset] has units [inputUnit, outputUnit/inputUnit, outputUnit]. Covariance follows that mixed-unit order.",
    "coordinates": "sensorId and quantity must match the supplied calibration profile exactly. No physical sensor identity, traceability chain or geographic frame is inferred.",
    "time": "acquisitionTimeS must lie in the supplied half-open validity interval; seconds are declared without an established UTC clock realization.",
    "uncertainty": "First-order full 3x3 input/parameter covariance with its gain/offset block bound to the profile coefficient covariance. Unknown covariance is not zero and source partiality remains explicit.",
    "limits": [
      "One affine gain/offset profile; indicated range is inclusive and profile identity/quantity/units must match.",
      "Raw indication is retained; missing values, source conflict or out-of-validity applicability hold the result.",
      "Does not verify calibration artifacts, establish metrological traceability or infer independence."
    ],
    "conventionPaths": [
      "/sensorId",
      "/quantity",
      "/inputUnit",
      "/outputUnit",
      "/acquisitionTimeS",
      "/profile/profileId",
      "/profile/sensorId",
      "/profile/quantity",
      "/profile/inputUnit",
      "/profile/outputUnit",
      "/profile/validAcquisitionIntervalS",
      "/profile/indicatedRange",
      "/profile/gain",
      "/profile/offset",
      "/source/partial",
      "/source/conflictsWith"
    ],
    "referenceTests": [
      "tests/measurement-instrumentation.test.ts"
    ]
  },
  {
    "id": "measurement.streaming-linear",
    "version": "measurement.streaming-linear.v1",
    "inputSchema": "measurement.streaming-linear.request.v1",
    "outputSchema": "measurement.streaming-linear.receipt.v1",
    "entrypoint": "src/scientific/measurement-instrumentation.ts",
    "units": "Samples and numerical weighted features use the explicit unit label; covariance entries are products of sample units. Coefficient dimensions are not separately typed, so derivative units cannot be inferred from a feature name.",
    "coordinates": "One explicitly named frame and ordered regular sample grid. Feature identifiers and coefficients define supplied linear maps; no physical axes or calibration are inferred.",
    "time": "clock, startS and positive periodS define [startS,startS+n*periodS); sample/arrival/cutoff/decision times are seconds. Every sample must match the exact grid and causal latency constraints.",
    "uncertainty": "Full cross-sample covariance is propagated through the supplied coefficient matrix; common-mode terms are retained. Unknown covariance and missing samples are not replaced by independent noise or interpolation.",
    "limits": [
      "1–16 samples and 1–8 distinct linear features; each coefficient row must match the sample count.",
      "Window end must be at or before receivedByS, which must be at or before decisionTimeS; arrivals must respect maximumLatencyS.",
      "No resampling, learned feature extraction or continuously supervised acquisition is established by this single bounded request."
    ],
    "conventionPaths": [
      "/clock",
      "/frame",
      "/unit",
      "/startS",
      "/periodS",
      "/receivedByS",
      "/decisionTimeS",
      "/maximumLatencyS",
      "/samples/*/timeS",
      "/samples/*/arrivalS",
      "/features/*/id",
      "/features/*/coefficients",
      "/source/partial",
      "/source/conflictsWith"
    ],
    "referenceTests": [
      "tests/measurement-instrumentation.test.ts"
    ]
  },
  {
    "id": "measurement.reservoir-linear",
    "version": "measurement.reservoir-linear.v1",
    "inputSchema": "measurement.reservoir-linear.request.v1",
    "outputSchema": "measurement.reservoir-linear.receipt.v1",
    "entrypoint": "src/scientific/measurement-instrumentation.ts",
    "units": "Exactly two nonnegative reservoir quantities in kg; posterior covariance uses kg squared.",
    "coordinates": "reservoirIds establish the ordered two-channel basis. Joint covariance order is [prior error 0, prior error 1, measurement error 0, measurement error 1]. No spatial geometry is declared.",
    "time": "One snapshot at sampleTimeS in named clock, with arrivalTimeS at or after sampling. No temporal prediction or continuous flow dynamics.",
    "uncertainty": "Full 4x4 covariance preserves prior/measurement cross terms; an observed subset can update conditionally while missing channels and source partiality keep the receipt HELD.",
    "limits": [
      "Two channels only; singular innovation covariance holds rather than using a pseudoinverse.",
      "No total-mass balance projection, conservation constraint, imputation or inferred independence.",
      "Unknown covariance and negative posterior candidates cannot become supported physical reservoir state."
    ],
    "conventionPaths": [
      "/clock",
      "/sampleTimeS",
      "/arrivalTimeS",
      "/unit",
      "/reservoirIds",
      "/source/partial",
      "/source/conflictsWith"
    ],
    "referenceTests": [
      "tests/measurement-instrumentation.test.ts"
    ]
  },
  {
    "id": "estimation.linear-gaussian",
    "version": "estimation.linear-gaussian.v1",
    "inputSchema": "estimation.linear-gaussian.request.v1",
    "outputSchema": "estimation.linear-gaussian.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "Ordered state and measurement coordinates each declare units; transition and observation maps operate on those numerical bases. Physical dimensional consistency of supplied coefficients is not independently established.",
    "coordinates": "Explicit coordinates.frame/names/units and measurement.coordinates bind row/column order; no CRS, datum, height convention or coordinate conversion is implied.",
    "time": "Scalar prior/prediction/measurement times use the declared clockFrame; measurement time must equal predictionTime and prediction must follow prior. The schema does not fix the clock unit to seconds or UTC.",
    "uncertainty": "Conditional linear-Gaussian prediction and Joseph update retain full within-vector covariance under declared-independent process/measurement errors; model/parameter uncertainty remains absent.",
    "limits": [
      "State and measurement dimensions are bounded to 1–8; strict covariance symmetry and PSD/SPD policies apply.",
      "No missing measurement completion, jitter, pseudoinverse or nonlinear/global inference.",
      "A computed conditional estimate does not qualify the physical model or authorize control."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/prior/time",
      "/prior/clockFrame",
      "/predictionTime",
      "/measurement/time",
      "/measurement/clockFrame",
      "/measurement/coordinates",
      "/noisePolicy"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "estimation.residual-replay",
    "version": "estimation.residual-replay.v1",
    "inputSchema": "estimation.residual-replay.request.v1",
    "outputSchema": "estimation.residual-replay.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "Bias, residual and RMSE follow each declared coordinate unit; covariance has corresponding pairwise units and normalized squared errors are dimensionless.",
    "coordinates": "Explicit ordered coordinates.frame/names/units; references are supplied vectors, not independently established ground truth or registration.",
    "time": "Strictly increasing scalar sample times define replay order. No clock unit, UTC epoch or acquisition interval is supplied, so none is inferred.",
    "uncertainty": "Supplied covariance supports conditional normalized error only when numerically invertible; absent reference/covariance remains unavailable. Replay does not calibrate probability or independently validate source truth.",
    "limits": [
      "Scope must be declared-reference-residuals-only; 1–128 samples with state dimension 1–8.",
      "Checks optional claimed residuals with explicit absolute/relative tolerances; missing references remain INDETERMINATE and mismatches are reported.",
      "No implicit reference interpolation or pooling across physical frames."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/scope",
      "/absoluteTolerance",
      "/relativeTolerance",
      "/samples/*/id",
      "/samples/*/time"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "estimation.observability",
    "version": "estimation.observability.v1",
    "inputSchema": "estimation.observability.request.v1",
    "outputSchema": "estimation.observability.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "State units are explicitly named; positive stateScales define numerical column scaling. Rank and nullspace are conditional linear-algebra quantities, not a dimensional measurement certificate.",
    "coordinates": "Ordered coordinates.frame/names/units bind the supplied transition and observation matrices. No geometric or sensor frame is inferred.",
    "time": "horizon counts discrete propagation steps; no step period, wall clock or continuous-time system is supplied.",
    "uncertainty": "Finite-horizon scaled rank/nullspace use explicit rankRelativeTolerance; no measurement covariance, statistical identifiability confidence or global nonlinear observability is computed.",
    "limits": [
      "1–8 state coordinates and horizon 1–16; tolerance is bounded to [1e-12,1e-2].",
      "Only the declared constant transition/observation matrices are assessed.",
      "Numerical full rank does not establish sensor placement feasibility, physical observability or control permission."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/horizon",
      "/stateScales",
      "/rankRelativeTolerance"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "estimation.linear-fit",
    "version": "estimation.linear-fit.v1",
    "inputSchema": "estimation.linear-fit.request.v1",
    "outputSchema": "estimation.linear-fit.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "State and input coordinate units are supplied explicitly; fitted A/B entries relate those bases per declared sample interval. No dimensional interpretation is guessed for coefficient labels.",
    "coordinates": "coordinates and inputCoordinates define ordered frames/names/units; fully observed states are required. No hidden-state or coordinate-system estimation.",
    "time": "Named clockFrame, positive sampleInterval and uniform ordered scalar times; training/holdout intervals must be disjoint. Clock units and UTC equivalence are not established by the schema.",
    "uncertainty": "QR least-squares coefficients and holdout residual summaries are conditional on supplied samples; parameter covariance remains null and stability is not inferred.",
    "limits": [
      "State dimension 1–8, input dimension 0–8 and 2–128 states per partition; no intercept or missing-state fit.",
      "Training and holdout sample identities, evidence identities and time intervals must not overlap.",
      "Rank loss or condition-limit failure yields no fitted candidate; conditionLimit is bounded to 1–1e8."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/inputCoordinates",
      "/clockFrame",
      "/sampleInterval",
      "/conditionLimit",
      "/training/times",
      "/training/sampleIds",
      "/holdout/times",
      "/holdout/sampleIds"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "instrumentation.innovation-monitor",
    "version": "instrumentation.innovation-monitor.v1",
    "inputSchema": "instrumentation.innovation-monitor.request.v1",
    "outputSchema": "instrumentation.innovation-monitor.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "Residual/covariance follow declared coordinate units; joint whitened residuals and NIS are dimensionless. The separate CUSUM value/drift/threshold use one supplied scalar scale whose physical unit is unspecified.",
    "coordinates": "Ordered coordinates.frame/names/units bind the residual covariance basis; no fault location or geographic frame is inferred.",
    "time": "One explicit CUSUM state transition increments sampleCount; the request has no sample timestamp or continuous-delivery guarantee.",
    "uncertainty": "SPD covariance supports Cholesky whitening and conditional NIS. Threshold crossings do not supply false-alarm probabilities, calibrated confidence or a fault cause.",
    "limits": [
      "1–8 residual dimensions; exact symmetry and positive-definite conditioning required without repair.",
      "NIS and two-sided CUSUM thresholds are explicit, positive and inclusive; resetOnAlarm applies after reporting observed state.",
      "No automatic remediation, persistent monitoring daemon or equipment action."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/nisThreshold",
      "/cusum/drift",
      "/cusum/threshold",
      "/cusum/resetOnAlarm",
      "/cusum/sampleCount"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "instrumentation.sensor-information",
    "version": "instrumentation.sensor-information.v1",
    "inputSchema": "instrumentation.sensor-information.request.v1",
    "outputSchema": "instrumentation.sensor-information.receipt.v1",
    "entrypoint": "src/scientific/estimation-instrumentation.ts",
    "units": "State coordinates declare units; supplied observation maps/noise covariance must already use consistent candidate measurement bases, which this schema does not independently label or qualify. Logdet information gain is dimensionless.",
    "coordinates": "Explicit ordered state frame/names/units and finite candidate IDs. Candidate matrices are declarative numerical maps, not verified sensor extrinsics.",
    "time": "Static one-step candidate comparison; no time horizon, sampling schedule or acquisition timestamp is inferred.",
    "uncertainty": "Conditional logdet(innovation covariance)-logdet(noise covariance) under declared-independent-of-prior noise; this score is not divided by two and is not a calibrated operational information value.",
    "limits": [
      "1–32 distinct candidates and 1–8 state/measurement dimensions; SPD prior/noise and strict numerical conditioning.",
      "Criterion must be logdet-information-gain; exact ties resolve by stable candidate identity.",
      "No continuous placement optimizer, field deployment, global observability guarantee or sensor command."
    ],
    "conventionPaths": [
      "/modelId",
      "/coordinates",
      "/noisePolicy",
      "/criterion",
      "/candidates/*/id"
    ],
    "referenceTests": [
      "tests/estimation-instrumentation.test.ts"
    ]
  },
  {
    "id": "inference.clock-heading",
    "version": "inference.clock-heading.v1",
    "inputSchema": "inference.clock-heading.request.v1",
    "outputSchema": "inference.clock-heading.receipt.v1",
    "entrypoint": "src/scientific/inference-time-integration.ts",
    "units": "Clock coordinates are seconds; headings/innovations are radians in [-pi,pi) and local angular variances are radian squared.",
    "coordinates": "heading.frame/modelId declare a local SO(2) heading basis; nested affine clock source/reference names and origins remain explicit. No SE(3), geodetic attitude or physical heading qualification.",
    "time": "Clock-aligned event must follow priorTimeS and not exceed arrivalTimeS, which cannot exceed decisionTimeS. Split-clock precision collapse holds temporal inference; no UTC mapping is inferred.",
    "uncertainty": "Scalar Joseph update requires declared-local-concentrated applicability and declared-independent noise. Any nonzero or unknown nested clock covariance holds the estimate because timing uncertainty is not propagated into heading.",
    "limits": [
      "Prior/process/predicted and measurement angular variance bounded by (pi/4)^2; measurement variance strictly positive.",
      "Antipodal innovation has no chosen continuation; missing inputs, source conflicts and partiality retain HELD status.",
      "Conditional computed values do not establish global circular distributions, field accuracy or controller safety."
    ],
    "conventionPaths": [
      "/clock/contract",
      "/clock/model/sourceClock",
      "/clock/model/referenceClock",
      "/clock/model/deviceOriginS",
      "/clock/model/referenceOriginS",
      "/clock/model/validDeviceIntervalS",
      "/clock/source/partial",
      "/clock/source/conflictsWith",
      "/heading/frame",
      "/heading/modelId",
      "/heading/priorTimeS",
      "/heading/applicability",
      "/heading/noisePolicy",
      "/arrivalTimeS",
      "/decisionTimeS",
      "/source/partial",
      "/source/conflictsWith"
    ],
    "referenceTests": [
      "tests/inference-time-integration.test.ts",
      "tests/measurement-instrumentation.test.ts"
    ]
  },
  {
    "id": "inference.trajectory-prefix",
    "version": "inference.trajectory-prefix.v1",
    "inputSchema": "geometry.square-tile-flow.request.v1",
    "outputSchema": "inference.trajectory-prefix.receipt.v1",
    "entrypoint": "src/scientific/inference-time-integration.ts",
    "units": "normalized_length coordinates and exact rational direction/duration are mathematical square-tile quantities, not metres, seconds or geographic velocity.",
    "coordinates": "Named frame plus connected right/up tile permutations define a square-tiled translation surface and canonical rational interior start. No physical terrain or CRS is inferred.",
    "time": "duration is an exact dimensionless flow parameter. Completion requires COMPLETED kernel status and requested duration reached; a corner or exhausted event budget still leaves a partial prefix.",
    "uncertainty": "Exact bounded rational arithmetic describes only the supplied combinatorial model; no physical uncertainty, stochastic trajectory or covariance is estimated.",
    "limits": [
      "Accepts the existing geometry.square-tile-flow.request.v1 schema, with 1–8 connected tiles, duration 0–16 and at most 64 edge events.",
      "Direction is nonzero and bounded; canonical reduced input rationals obey 32-bit bounds and internal arithmetic has a 256-bit bound.",
      "No continuation through corners, unbounded orbit claim, collision clearance or navigation authorization."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/right",
      "/data/up",
      "/data/start/tile",
      "/data/direction",
      "/data/duration",
      "/data/maxEvents"
    ],
    "referenceTests": [
      "tests/inference-time-integration.test.ts",
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.circle-tangent",
    "version": "geometry.circle-tangent.v1",
    "inputSchema": "geometry.circle-tangent.request.v1",
    "outputSchema": "geometry.circle-tangent.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Coordinates, center, radius and tangent arc-length errors are metres; full tangent covariance is metres squared.",
    "coordinates": "Declared two-dimensional Euclidean frame with a supplied fixed circle. Ordered point axes determine the original 2n covariance basis; no circle fitting or CRS is performed.",
    "time": "Static geometry request; no epoch, trajectory support or elapsed time is supplied.",
    "uncertainty": "First-order radial projection Jacobian propagates full joint point covariance, including cross-point terms. Missing covariance remains unknown and fixed circle uncertainty is excluded.",
    "limits": [
      "1–8 points, positive radius and exact symmetric PSD covariance; missing coordinates remain held.",
      "Near-center projection is nonunique and held; covariance arithmetic underflow/overflow is refused.",
      "Projection onto a declared circle is not measured geometry or an accepted constraint correction."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/center",
      "/data/radius"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.flat-torus",
    "version": "geometry.flat-torus.v1",
    "inputSchema": "geometry.flat-torus.request.v1",
    "outputSchema": "geometry.flat-torus.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Area-normalized flat-lattice coordinates and lengths use normalized_length; fractional coordinates and winding counts are dimensionless.",
    "coordinates": "Complex lattice parameter tau defines an area-one flat torus; fractional endpoints, integer winding and representationShear are explicit. This is not a curved embedded doughnut or Earth geometry.",
    "time": "Static distance/representation calculation; no temporal or navigation duration is supplied.",
    "uncertainty": "Shortest ties and certified outside-search lower bound are explicit; no physical error model, covariance or probabilistic route confidence.",
    "limits": [
      "abs(Re(tau)) <= 4, Im(tau) in [0.25,4], endpoints in [0,1), declared winding components within +/-64 and shear within +/-16.",
      "Shortest search spans winding components +/-16 and holds if its outside bound cannot certify completeness.",
      "All shortest ties remain visible; supplied winding transformations preserve representation only."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/tau",
      "/data/winding",
      "/data/representationShear"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.sphere-geodesic",
    "version": "geometry.sphere-geodesic.v1",
    "inputSchema": "geometry.sphere-geodesic.request.v1",
    "outputSchema": "geometry.sphere-geodesic.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Declared sphere radius and distance are metres; endpoint inputs are degrees ordered longitude,latitude; central angle is radians and sensitivities are metres per degree.",
    "coordinates": "Named frame and fixed radius define a mathematical sphere. Latitude is within +/-90 and longitude within +/-180; no ellipsoid, datum realization, height or CRS transformation is inferred.",
    "time": "Static endpoint geometry; no epoch, timing, weather or time-dependent route support.",
    "uncertainty": "Analytic endpoint sensitivities are conditional on a fixed sphere; no covariance or uncertainty propagation is supplied. Antipodal nonuniqueness and coincident sensitivity absence remain distinct.",
    "limits": [
      "Positive bounded radius and exactly two longitude/latitude endpoints.",
      "Antipodal paths are held; coincident points retain zero distance with undefined sensitivity.",
      "Spherical distance is not a certified Earth, terrain, clearance or executable-flight solution."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/radius"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.spd-affine-invariant",
    "version": "geometry.spd-affine-invariant.v1",
    "inputSchema": "geometry.spd-affine-invariant.request.v1",
    "outputSchema": "geometry.spd-affine-invariant.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Only dimensionless SPD matrices are accepted; affine-invariant log-eigenvalue distance and interpolation parameter t are dimensionless.",
    "coordinates": "Exactly two distinct ordered basis labels and named frame establish the 2x2 matrix basis. Physical covariance units cannot be introduced implicitly.",
    "time": "t in [0,1] is a geometric interpolation fraction, not physical time or a sample clock.",
    "uncertainty": "Computes SPD matrix geometry; it does not estimate uncertainty in those matrices, calibrate covariance or regularize singular inputs.",
    "limits": [
      "Exactly symmetric strictly positive 2x2 matrices with condition number at most 1e8.",
      "Affine-invariant metric/geodesic only; no higher-dimensional solver, jitter or singular extension.",
      "A matrix interpolation does not establish statistical calibration or physical state admission."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/basis",
      "/data/t"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.mesh-edge-path",
    "version": "geometry.mesh-edge-path.v1",
    "inputSchema": "geometry.mesh-edge-path.request.v1",
    "outputSchema": "geometry.mesh-edge-path.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Supplied Cartesian 3D vertices and edge/path distances use metres.",
    "coordinates": "Named Euclidean frame, indexed triangular mesh and source/target vertices. No Earth CRS, datum, height model or continuous surface reconstruction.",
    "time": "Static mesh graph; no speed, arrival time or dynamics are modeled.",
    "uncertainty": "Deterministic edge-constrained shortest distance only, with disconnected result explicit; no geometry covariance, discretization-error bound or collision probability.",
    "limits": [
      "3–32 vertices and 1–64 triangles; duplicate/degenerate faces, isolated vertices and edges with more than two faces are rejected.",
      "Dijkstra runs on supplied mesh edges; vertex-manifold and self-intersection checks are not performed.",
      "A graph path may exceed the true continuous surface geodesic and does not authorize routing or equipment movement."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/sourceVertex",
      "/data/targetVertex"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.square-tile-flow",
    "version": "geometry.square-tile-flow.v1",
    "inputSchema": "geometry.square-tile-flow.request.v1",
    "outputSchema": "geometry.square-tile-flow.receipt.v1",
    "entrypoint": "src/scientific/geometry-instrumentation.ts",
    "units": "Square-tile positions use normalized_length; direction and duration are exact rational dimensionless model quantities, not SI distance/speed/time.",
    "coordinates": "Connected right/up gluing permutations over indexed square tiles, named frame and canonical rational interior start define a translation surface.",
    "time": "Exact rational duration parameter in [0,16]; finite edge events retained. Neither wall-clock time nor global continuation is inferred.",
    "uncertainty": "Exact arithmetic for the supplied combinatorial flow; no physical uncertainty model, stochastic confidence or inferred boundary behavior.",
    "limits": [
      "1–8 connected tiles; nonzero direction bounded to magnitude 1024 per component; canonical input rationals fit 32-bit bounds and internal rationals 256-bit bounds.",
      "0–64 event budget; corner hits and exhausted budgets stop with explicit finite-prefix status.",
      "No continuation through singular corners, global ergodicity proof, collision avoidance or flight control."
    ],
    "conventionPaths": [
      "/frame",
      "/unit",
      "/partial",
      "/data/right",
      "/data/up",
      "/data/start/tile",
      "/data/direction",
      "/data/duration",
      "/data/maxEvents"
    ],
    "referenceTests": [
      "tests/geometry-instrumentation.test.ts"
    ]
  },
  {
    "id": "control.lyapunov-verdict",
    "version": "1.0.0",
    "inputSchema": "control.lyapunov-verdict.request.v1",
    "outputSchema": "control.lyapunov-verdict.receipt.v1",
    "entrypoint": "src/scientific/domain-instrumentation.ts",
    "units": "The existing schema provides numerical A, P and minimumDecrease but no physical state/time units; dimensional interpretation remains unqualified and no SI units are invented.",
    "coordinates": "A nullable frame label and modelDigest bind a declared constant linear model and quadratic form in one ordered matrix basis; missing bindings cannot support a verdict.",
    "time": "mode explicitly chooses continuous derivative or discrete step semantics. Actual continuous-time unit, sampling period and epoch are unspecified.",
    "uncertainty": "Only sufficient strict diagonal-dominance tests after scale normalization are used. Model, parameter and numerical uncertainty are not converted into a probabilistic or robust-control guarantee.",
    "limits": [
      "1–8 dimensions with bounded finite coefficients and exact symmetric P.",
      "Continuous Q=-(A^T P+P A); discrete Q=P-A^T P A. Inconclusive/nonpassing tests do not prove instability.",
      "Partial/conflicting models cannot certify decrease; no Lyapunov solver, nonlinear/uncertain plant qualification or controller/actuator runs."
    ],
    "conventionPaths": [
      "/mode",
      "/minimumDecrease",
      "/model/modelDigest",
      "/model/frame",
      "/model/partial",
      "/model/conflictsWith"
    ],
    "referenceTests": [
      "tests/domain-instrumentation.test.ts"
    ]
  },
  {
    "id": "geometry.curvature-transfer",
    "version": "geometry.curvature-transfer.v1",
    "inputSchema": "geometry.curvature-transfer.request.v1",
    "outputSchema": "geometry.curvature-transfer.receipt.v1",
    "entrypoint": "src/scientific/dynamics-reference.ts",
    "units": "Length is explicitly m, mm or normalized_length and angle is radian. Gaussian curvature has inverse-length-squared meaning; perturbation basis is [lateral separation, heading], with corresponding mixed covariance units.",
    "coordinates": "Named frame and a declared constant-curvature geodesic with parallel-transport interpretation; no embedded surface, chart, geographic datum or physical geometry is inferred.",
    "time": "arclength is the independent spatial parameter, starting at zero and increasing; it is not clock time or a vehicle trajectory duration.",
    "uncertainty": "Assumed 2x2 starting covariance propagates conditionally through Jacobi transfer; unknown covariance remains unknown. RK4 and analytic constant-curvature reference remain distinct, without general convergence or remainder certification.",
    "limits": [
      "2–64 arclength values over [0,8], abs(curvature)<=1, abs(curvature)*step^2<=0.01 and initial perturbations within +/-0.1.",
      "Only supplied constant curvature; relativeTolerance in (0,0.01]; near-conjugate heading inversion remains held.",
      "Heading linearization scale does not establish lateral validity, cut locus, global minimizing path or physical clearance."
    ],
    "conventionPaths": [
      "/frame",
      "/partial",
      "/data/units",
      "/data/arclength",
      "/data/gaussianCurvature",
      "/data/startingCovariance/basis",
      "/data/relativeTolerance"
    ],
    "referenceTests": [
      "tests/dynamics-reference.test.ts"
    ]
  },
  {
    "id": "science.align-observations",
    "version": "science.align-observations.v1",
    "inputSchema": "science.align-observations.request.v1",
    "outputSchema": "science.align-observations.receipt.v1",
    "entrypoint": "src/scientific/acquisition-science.ts",
    "units": "Every column explicitly binds property, unit, frame, methodId and calibration status; values are never converted or coerced into shared units.",
    "coordinates": "Exact sample/context/column keys and record identity define paired rows. Frame strings are declared context, not verified CRS or measurement calibration.",
    "time": "Observation support is null, an exact point, or a nonempty half-open interval on an explicit clock. Numeric clock units/UTC equivalence are not inferred; within-run support must match exactly.",
    "uncertainty": "Random/systematic standard deviations and their stated/estimated/propagated/absent status remain separate declarations; no total error, independence or zero uncertainty is manufactured.",
    "limits": [
      "1–32 contexts/row keys, 1–8 columns and 1–256 observations; a source contains a value or one of five explicit absence reasons, never both.",
      "Ambiguous rows, reused records, absent methods/calibration, mismatched support and conflicts remain partial.",
      "Alignment is a bounded retained-reference projection; it does not fetch source truth, pool unlike contexts, impute values or admit evidence."
    ],
    "conventionPaths": [
      "/data/contexts",
      "/data/columns",
      "/data/rowKeys",
      "/data/missingPolicy",
      "/data/rankRelativeTolerance",
      "/data/observations/*/sampleId",
      "/data/observations/*/contextId",
      "/data/observations/*/columnId",
      "/data/observations/*/recordId",
      "/data/observations/*/support",
      "/data/observations/*/uncertainty/kind",
      "/data/observations/*/uncertainty/method",
      "/data/observations/*/uncertainty/calibrationId",
      "/data/observations/*/partial",
      "/data/observations/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/acquisition-science.test.ts"
    ]
  },
  {
    "id": "science.replicate-covariance",
    "version": "science.replicate-covariance.v1",
    "inputSchema": "science.replicate-covariance.request.v1",
    "outputSchema": "science.replicate-covariance.receipt.v1",
    "entrypoint": "src/scientific/acquisition-science.ts",
    "units": "Column means retain declared units; sample covariance entries have unit_i*unit_j and correlations are dimensionless. No unit conversion or scientific-column equivalence is inferred.",
    "coordinates": "Paired complete rows share exactly declared subject/conditions, column order, acquisition record and within-run support; same record cannot count as multiple replicate draws.",
    "time": "Per-observation named-clock point/half-open support must match within each run. Numeric clock units, contemporaneity across runs and stationarity are unqualified.",
    "uncertainty": "Empirical n-1 paired replicate dispersion, not measurement-error covariance or covariance of a mean. Rank deficiency/zero-variance correlations remain explicit; source random/systematic components are not subtracted or combined.",
    "limits": [
      "1–32 rows/contexts and 1–8 columns; at least two eligible replicates needed for covariance.",
      "missingPolicy is refuse-ragged or complete-cases-explicit; exclusions, conflicts and original source lineage remain visible.",
      "Centered rank uses declared tolerance in [1e-12,0.01); independent draws, positive definiteness and population probability calibration are not established."
    ],
    "conventionPaths": [
      "/data/contexts",
      "/data/columns",
      "/data/rowKeys",
      "/data/missingPolicy",
      "/data/rankRelativeTolerance",
      "/data/observations/*/sampleId",
      "/data/observations/*/contextId",
      "/data/observations/*/columnId",
      "/data/observations/*/recordId",
      "/data/observations/*/support",
      "/data/observations/*/uncertainty/kind",
      "/data/observations/*/uncertainty/method",
      "/data/observations/*/uncertainty/calibrationId",
      "/data/observations/*/partial",
      "/data/observations/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/acquisition-science.test.ts"
    ]
  },
  {
    "id": "topology.graph-persistence",
    "version": "topology.graph-persistence.v1",
    "inputSchema": "topology.graph-persistence.request.v1",
    "outputSchema": "topology.graph-persistence.receipt.v1",
    "entrypoint": "src/scientific/topology-analysis.ts",
    "units": "Birth, death and persistence use the explicitly declared scalar field unit; lengthUnit is retained but edge lengths do not affect graph H0 filtration.",
    "coordinates": "Supplied undirected scalar graph with named field property/frame; graphCoverage is declared, not independently verified physical connectivity or a continuous manifold.",
    "time": "Field support is explicit named-clock point/half-open interval or null. The contract does not establish clock units or UTC realization.",
    "uncertainty": "Exact lower-star H0 combinatorics for supplied scalar values; no field error propagation or probabilistic topology. Missing scalars are excluded and conflicts remain linked.",
    "limits": [
      "1–256 nodes and 0–1024 unique undirected edges; no self/duplicate endpoint pairs.",
      "Equal-value levels processed simultaneously; elder ties use node identity and zero-length bars are omitted; essential intervals use null death/persistence.",
      "No higher homology, contour tree, continuous Morse inference or hazard/route certification."
    ],
    "conventionPaths": [
      "/data/field",
      "/data/lengthUnit",
      "/data/graphCoverage",
      "/data/nodes/*/partial",
      "/data/nodes/*/conflictsWith",
      "/data/edges/*/partial",
      "/data/edges/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/topology-analysis.test.ts"
    ]
  },
  {
    "id": "topology.descent-basins",
    "version": "topology.descent-basins.v1",
    "inputSchema": "topology.descent-basins.request.v1",
    "outputSchema": "topology.descent-basins.receipt.v1",
    "entrypoint": "src/scientific/topology-analysis.ts",
    "units": "Scalar values use field.unit, positive edge lengths use lengthUnit, and descent slopes are scalar-unit/length-unit. No missing distance is synthesized.",
    "coordinates": "Declared undirected graph and scalar field.frame; connected equal-valued plateaus are collapsed before maximum-drop-per-boundary-edge-length descent.",
    "time": "Field support is a named-clock point or half-open interval, or unknown; no physical evolution, travel duration or inferred UTC epoch.",
    "uncertainty": "Deterministic conditional basin assignment with identity tie breaks; neither continuous gradient uncertainty nor a probability of reaching a physical basin is estimated.",
    "limits": [
      "1–256 nodes and at most 1024 unique undirected edges; lengths required only for strict-descent boundary edges.",
      "Missing scalar nodes and missing strict-descent lengths are explicitly excluded; source partiality/conflicts keep results partial.",
      "No continuous Morse-Smale complex, interior saddle resolution, collision avoidance or executable path."
    ],
    "conventionPaths": [
      "/data/field",
      "/data/lengthUnit",
      "/data/graphCoverage",
      "/data/nodes/*/partial",
      "/data/nodes/*/conflictsWith",
      "/data/edges/*/partial",
      "/data/edges/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/topology-analysis.test.ts"
    ]
  },
  {
    "id": "science.manifold-graph-features",
    "version": "science.manifold-graph-features.v1",
    "inputSchema": "science.manifold-graph-features.request.v1",
    "outputSchema": "science.manifold-graph-features.receipt.v1",
    "entrypoint": "src/scientific/graph-dynamics.ts",
    "units": "coordinateUnit and ordered featureUnits/outputUnits are explicit; origin/offset/positive scales normalize inputs. Fourier frequencies are cycles per normalized coordinate unit; no unit inference.",
    "coordinates": "Declared 2D/3D Euclidean frameId, origin/scales and directed adjacency. Fourier embedding does not establish intrinsic manifold geometry or physical periodicity.",
    "time": "clockId, sampleTime, horizonSeconds and timeOffset/timeScale are explicit encoder context. Horizon is declared seconds; clock calibration and sampleTime physical unit consistency remain unverified.",
    "uncertainty": "Deterministic normalization and geometry features only; missing position/features remain excluded. No geometry covariance, trained model, PDE uncertainty or physical accuracy.",
    "limits": [
      "1–32 nodes, at most 64 edges, 1–8 feature/output channels, at most three positive frequencies <=32 and normalized coordinates/fields bounded to 1e6.",
      "model must be null; boundaryConditionsId may be null but then the receipt remains partial.",
      "No graph reconstruction, missing-value completion, native donor architecture equivalence or field qualification."
    ],
    "conventionPaths": [
      "/data/context/frameId",
      "/data/context/coordinateUnit",
      "/data/context/origin",
      "/data/context/coordinateScale",
      "/data/context/frequencies",
      "/data/context/featureUnits",
      "/data/context/featureOffset",
      "/data/context/featureScale",
      "/data/context/outputUnits",
      "/data/context/outputOffset",
      "/data/context/outputScale",
      "/data/context/clockId",
      "/data/context/sampleTime",
      "/data/context/horizonSeconds",
      "/data/context/timeOffset",
      "/data/context/timeScale",
      "/data/context/boundaryConditionsId",
      "/data/model",
      "/data/nodes/*/partial",
      "/data/nodes/*/conflictsWith",
      "/data/edges/*/partial",
      "/data/edges/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/graph-dynamics.test.ts"
    ]
  },
  {
    "id": "science.graph-attention-project",
    "version": "science.graph-attention-project.v1",
    "inputSchema": "science.graph-attention-project.request.v1",
    "outputSchema": "science.graph-attention-project.receipt.v1",
    "entrypoint": "src/scientific/graph-dynamics.ts",
    "units": "Declared coordinate/feature/output units and explicit normalization offsets/scales bind the numeric model. Latent states and softmax weights are numerical dimensionless intermediates, not physical calibration.",
    "coordinates": "Declared 2D/3D Euclidean frame and directed inbound-mean graph stage followed by global token attention. No intrinsic manifold, reconstructed adjacency or geometry repair.",
    "time": "Named clock and explicit sampleTime/horizonSeconds/time normalization enter the encoder. A declared query horizon is not an independently validated dynamic forecast or wall-clock execution.",
    "uncertainty": "Conditional supplied-weight field projection without trained-weight validation, parameter uncertainty, PDE conservation, stability or probability calibration; missing nodes remain unavailable.",
    "limits": [
      "1–32 nodes, at most 64 edges, latent dimension 1–8 and 1–8 tokens; coefficients bounded to 1e6.",
      "Original orphic.graph-token-projection.v1 architecture: normalized feature/Fourier/time encoding, directed mean+tanh, stable token attention and explicit output scaling.",
      "Model weights are bounded numeric data only; no arbitrary model code, training, external calls, qualified physical control or donor-architecture equivalence."
    ],
    "conventionPaths": [
      "/data/context/frameId",
      "/data/context/coordinateUnit",
      "/data/context/origin",
      "/data/context/coordinateScale",
      "/data/context/frequencies",
      "/data/context/featureUnits",
      "/data/context/featureOffset",
      "/data/context/featureScale",
      "/data/context/outputUnits",
      "/data/context/outputOffset",
      "/data/context/outputScale",
      "/data/context/clockId",
      "/data/context/sampleTime",
      "/data/context/horizonSeconds",
      "/data/context/timeOffset",
      "/data/context/timeScale",
      "/data/context/boundaryConditionsId",
      "/data/model/modelId",
      "/data/model/latentDimension",
      "/data/model/graphGain",
      "/data/nodes/*/partial",
      "/data/nodes/*/conflictsWith",
      "/data/edges/*/partial",
      "/data/edges/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/graph-dynamics.test.ts"
    ]
  },
  {
    "id": "geometry.mesh-differential",
    "version": "geometry.mesh-differential.v1",
    "inputSchema": "geometry.mesh-differential.request.v1",
    "outputSchema": "geometry.mesh-differential.receipt.v1",
    "entrypoint": "src/scientific/manifold-geometry.ts",
    "units": "coordinateUnit is m, mm or normalized_length; scalarUnit is explicit. Area=L^2, gradient=scalar/L, Laplacian=scalar/L^2 and Dirichlet energy=scalar^2.",
    "coordinates": "Named Cartesian 3D frame, supplied triangle meshId/coverage and per-vertex scalar field. No CRS/datum/height conversion, physical terrain or continuous-surface reconstruction.",
    "time": "Static mesh/scalar request; temporal support and coordinate epoch are not supplied or inferred.",
    "uncertainty": "Discrete piecewise-linear face gradients and cotangent Laplacian with barycentric mass; no covariance, interpolation, convergence guarantee or propagated geometry error.",
    "limits": [
      "3–32 vertices and 1–64 faces; edge length >=1e-6 coordinate units and scale-relative area conditioning enforced.",
      "Nonmanifold edges and disconnected vertex links are rejected; self-intersections and global orientation remain unchecked.",
      "Open-boundary rows include weak-form flux, not pointwise continuum Laplacians. Negative cotangent weights and missing stencils remain explicit; no Delaunay repair."
    ],
    "conventionPaths": [
      "/frame",
      "/coordinateUnit",
      "/scalarUnit",
      "/partial",
      "/conflictsWith",
      "/support/meshId",
      "/support/coverage"
    ],
    "referenceTests": [
      "tests/manifold-geometry.test.ts"
    ]
  },
  {
    "id": "sensing.camera-ground",
    "version": "sensing.camera-ground.v1",
    "inputSchema": "sensing.camera-ground.request.v1",
    "outputSchema": "sensing.camera-ground.receipt.v1",
    "entrypoint": "src/scientific/bev-projection.ts",
    "units": "Undistorted pixel coordinates/intrinsics are pixels; world origin, horizontal ground plane, bounds and output hypotheses are metres; pixel covariance is pixel squared and conditional ground covariance is metres squared.",
    "coordinates": "OpenCV camera axes are right/down/forward, mapped by a proper cameraToWorldRotation to a named metric 3D frame. Ground is the supplied horizontal z=groundZM plane; no geographic datum is inferred.",
    "time": "capturedAt is exact UTC milliseconds within calibration [validFrom,validUntil); the digest binds the full retained calibration.",
    "uncertainty": "First-order pixel-only covariance conditional on fixed pose/intrinsics/plane; horizontal calibration error bound is retained separately. Timing, plane-height, pose and distortion uncertainty remain excluded.",
    "limits": [
      "1–512 requested samples; image dimensions <=32768, maximum ground range <=100000m and near-horizon cosine cutoff 0.01.",
      "Occluded/missing/out-of-image/behind-camera/out-of-bounds samples stay unavailable; visibility is supplied, not inferred.",
      "Sparse ground intersections are hypotheses, never obstacle measurements, occupied/free area, complete uncertainty or collision-free motion."
    ],
    "conventionPaths": [
      "/capturedAt",
      "/calibration/id",
      "/calibration/contentDigest",
      "/calibration/validFrom",
      "/calibration/validUntil",
      "/calibration/imageWidth",
      "/calibration/imageHeight",
      "/calibration/frame",
      "/calibration/groundZM",
      "/calibration/horizontalErrorBoundM",
      "/bounds",
      "/samples/*/visibility"
    ],
    "referenceTests": [
      "tests/bev-projection.test.ts"
    ]
  },
  {
    "id": "spatial.frame-transform",
    "version": "spatial.frame-transform.v1",
    "inputSchema": "spatial.frame-transform.request.v1",
    "outputSchema": "spatial.frame-transform.receipt.v1",
    "entrypoint": "src/scientific/frame-transform.ts",
    "units": "Only explicitly declared m/mm length units, with exact declared conversion scale. Translation uses destination units; covariance follows squared destination units.",
    "coordinates": "Ordered forward/inverse calibration steps connect named fromFrame/toFrame and fromUnit/toUnit exactly. Proper rotations act on 3D point/vector axes; only points receive translation.",
    "time": "Exact UTC millisecond capturedAt must lie inside every calibration half-open validity interval. No moving-frame dynamics, velocity correction or epoch propagation.",
    "uncertainty": "Input-coordinate covariance is conditionally propagated through fixed retained calibrations. Calibration, timing, shared-pose and frame-realization uncertainty are not supplied or treated as zero.",
    "limits": [
      "1–16 calibrations and steps, 1–256 samples; calibration canonical digests and source lineage are exact.",
      "m/mm conversion and proper orthonormal rotation only; no arbitrary affine matrix, reflection, CRS or datum transformation.",
      "Missing axes propagate through nonzero dependencies without imputation; a fixed-frame vector is not automatically a velocity in a moving frame."
    ],
    "conventionPaths": [
      "/capturedAt",
      "/calibrations/*/id",
      "/calibrations/*/fromFrame",
      "/calibrations/*/toFrame",
      "/calibrations/*/fromUnit",
      "/calibrations/*/toUnit",
      "/calibrations/*/validFrom",
      "/calibrations/*/validUntil",
      "/calibrations/*/contentDigest",
      "/steps",
      "/samples/*/kind",
      "/samples/*/frame",
      "/samples/*/unit"
    ],
    "referenceTests": [
      "tests/frame-transform.test.ts"
    ]
  },
  {
    "id": "sensing.spectral-indices",
    "version": "sensing.spectral-indices.v1",
    "inputSchema": "sensing.spectral-indices.request.v1",
    "outputSchema": "sensing.spectral-indices.receipt.v1",
    "entrypoint": "src/scientific/spectral-indices.ts",
    "units": "Bands must already be dimensionless reflectance-0-1; wavelength ranges are nanometres. NDVI=(N-R)/(N+R), NDWI=(G-N)/(G+N) and NBR=(N-S2)/(N+S2) are dimensionless.",
    "coordinates": "Explicit frame/supportId and matching band support declare co-registration only; no CRS, raster geolocation, resampling or sensor spectral-response qualification is inferred.",
    "time": "capturedAt and every band observedAt must be identical exact UTC millisecond instants; no temporal interpolation or seasonal normalization.",
    "uncertainty": "Monotone rectangular reflectance bounds project to deterministic index bounds, not confidence intervals, covariance propagation or formally outward-rounded interval arithmetic.",
    "limits": [
      "1–32 samples and 1–3 explicit index names; only G/R/N/S2 channels within frozen wavelength ranges.",
      "minimumDenominator in [1e-12,0.1]; missing/cloud/shadow/saturated bands remain unavailable and partial band support stays partial.",
      "Calibration digests are declared references, not loaded certification; no raw DN conversion, scene classification, vegetation/water safety conclusion or whole-area coverage."
    ],
    "conventionPaths": [
      "/frame",
      "/capturedAt",
      "/indices",
      "/minimumDenominator",
      "/samples/*/supportId",
      "/samples/*/bands/*/bandId",
      "/samples/*/bands/*/wavelengthNm",
      "/samples/*/bands/*/supportId",
      "/samples/*/bands/*/observedAt",
      "/samples/*/bands/*/unit",
      "/samples/*/bands/*/quality",
      "/samples/*/bands/*/partial",
      "/samples/*/bands/*/calibrationDigest"
    ],
    "referenceTests": [
      "tests/spectral-indices.test.ts"
    ]
  },
  {
    "id": "spatial.geodetic-coordinates",
    "version": "spatial.geodetic-coordinates.v1",
    "inputSchema": "spatial.geodetic-coordinates.request.v1",
    "outputSchema": "spatial.geodetic-coordinates.receipt.v1",
    "entrypoint": "src/scientific/geodetic-coordinates.ts",
    "units": "Named latitudeDegrees/longitudeDegrees are degrees and ellipsoidalHeightM is metres; ECEF XYZ and local ENU outputs are metres.",
    "coordinates": "Fixed WGS84 ellipsoid with a=6378137m and inverse flattening 298.257223563; explicit ellipsoidal height, nullable realization/epoch and declared origin. ENU order is east,north,up; pole east orientation uses supplied origin longitude.",
    "time": "Nullable coordinateEpoch is exact UTC milliseconds when supplied; it is retained without plate-motion, datum-epoch propagation or observation-time inference.",
    "uncertainty": "No coordinate covariance is supplied or propagated; uncertainty remains incomplete. Declaring WGS84 does not establish datum realization, survey accuracy or height traceability.",
    "limits": [
      "1–128 samples, latitude +/-90 degrees, longitude +/-180 degrees and height -12000 to 1e8m.",
      "Only LLA to ECEF and optional ENU relative to a supported origin; unknown/conflicting coordinates stay unavailable and partial sources stay partial.",
      "No orthometric/geoid conversion, inverse ECEF, UTM, datum shift or physical positioning qualification."
    ],
    "conventionPaths": [
      "/datum/ellipsoid",
      "/datum/heightReference",
      "/datum/realization",
      "/datum/coordinateEpoch",
      "/origin/id",
      "/origin/latitudeDegrees",
      "/origin/longitudeDegrees",
      "/origin/ellipsoidalHeightM",
      "/origin/partial",
      "/origin/conflictsWith",
      "/samples/*/partial",
      "/samples/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/geodetic-coordinates.test.ts"
    ]
  },
  {
    "id": "spatial.kriging-ordinary",
    "version": "spatial.kriging-ordinary.v1",
    "inputSchema": "spatial.ordinary-kriging.request.v1",
    "outputSchema": "spatial.ordinary-kriging.receipt.v1",
    "entrypoint": "src/scientific/spatial-estimation.ts",
    "units": "local-cartesian-2d coordinates, radius and correlation length are metres; valueUnit is explicit and process/noise/conditional-model variance use valueUnit squared.",
    "coordinates": "One declared 2D Euclidean frame and point-support scalar field; no CRS/datum transformation, anisotropy, block support, trend or multivariate dependence.",
    "time": "snapshotAt is an exact UTC millisecond declaration of contemporaneity; individual observation times are absent and temporal drift is not modeled.",
    "uncertainty": "Latent-field conditional variance under fixed exponential covariance and declared independent observation noise; not empirical error, calibrated confidence, future observation variance or fitted-parameter uncertainty.",
    "limits": [
      "1–128 observations, 1–32 target points and 1<=minNeighbors<=maxNeighbors<=32 inside an explicit radius.",
      "Missing positions/values/noise variance and conflicts are excluded; duplicate positions require upstream reconciliation.",
      "No variogram fitting or hidden jitter; ill-conditioned neighborhoods are held. Only reported roundoff-scale negative variance may be adjusted to zero."
    ],
    "conventionPaths": [
      "/snapshotAt",
      "/frame",
      "/coordinateSystem",
      "/coordinateUnit",
      "/valueUnit",
      "/model/id",
      "/model/covariance",
      "/model/processVariance",
      "/model/correlationLengthM",
      "/neighborhood",
      "/observations/*/partial",
      "/observations/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/spatial-estimation.test.ts"
    ]
  },
  {
    "id": "sensing.gnss-solution",
    "version": "sensing.gnss-solution.v1",
    "inputSchema": "sensing.gnss-solution.request.v1",
    "outputSchema": "sensing.gnss-solution.receipt.v1",
    "entrypoint": "src/scientific/gnss-solution.ts",
    "units": "LLH input order is latitude degrees,longitude degrees,height metres or ECEF XYZ metres. Signed-root covariance terms are metres and reconstructed ENU/XYZ covariance is metres squared; differential-correction age is seconds.",
    "coordinates": "Exact RTKLIB WGS84 header must match declared llh-degrees/ecef-m and ellipsoidal/orthometric/not-applicable height. LLH covariance is reordered to ENU; ECEF remains XYZ. No datum realization or geoid model is verified.",
    "time": "Explicit UTC or GPST calendar timestamps retained up to nine fractional digits. GPST never becomes a UTC instant; leap-second stamps, week/tow and clock conversions are outside this parser.",
    "uncertainty": "Reported solver covariance is checked against a relative 64*epsilon eigenvalue tolerance without matrix repair. Quality code/ratio/covariance remain solver claims, not independent accuracy or spoofing resistance.",
    "limits": [
      "1–4 printable ASCII documents, 1–128 solution rows total, exact supported 15-field calendar-time column layout; malformed rows remain diagnostic.",
      "Policy explicitly bounds qualities, satellites, differential-correction age and optional ratio/axis standard deviation; missing required metrics hold.",
      "Same-time conflicts and duplicates remain retained; no RTK solver, RINEX/RTCM correction, receiver/network acquisition, live integrity guarantee or navigation authorization."
    ],
    "conventionPaths": [
      "/documents/*/coordinateFormat",
      "/documents/*/timeScale",
      "/documents/*/heightReference",
      "/documents/*/partial",
      "/documents/*/conflictsWith",
      "/policy/allowedQualities",
      "/policy/minimumSatellites",
      "/policy/maximumCorrectionAgeSeconds",
      "/policy/minimumRatio",
      "/policy/maximumAxisStdM"
    ],
    "referenceTests": [
      "tests/gnss-solution.test.ts"
    ]
  },
  {
    "id": "spatial.geofence-evidence",
    "version": "spatial.geofence-evidence.v1",
    "inputSchema": "spatial.geofence-evidence.request.v1",
    "outputSchema": "spatial.geofence-evidence.receipt.v1",
    "entrypoint": "src/scientific/geofence-evidence.ts",
    "units": "OGC:CRS84 coordinate order is longitude,latitude in degrees; horizontalUncertaintyM is a separately retained metre bound and observation-age policy is seconds.",
    "coordinates": "Local planar coordinate-space Polygon/MultiPolygon edges on declared CRS84, with inside/boundary/outside distinguished. No geodesic edge, datum shift, height or physical membership is inferred.",
    "time": "asOf, observedAt and geofence validFrom/validUntil are exact UTC milliseconds; both assessment and observation must fall within [validFrom,validUntil), with nonfuture fresh observations.",
    "uncertainty": "Horizontal uncertainty is retained without membership probability or clearance propagation. Binary64 predicates and declared boundaries do not establish actual physical location or legal access.",
    "limits": [
      "1–64 requested points; boundary has at most 128 positions, eight rings and four polygons, latitude within +/-75 degrees and total longitude/latitude span <=10 degrees.",
      "Invalid/touching/self-intersecting rings, overlapping parts, stale/future/missing-time samples and conflicts hold rather than repair geometry.",
      "Pinned Turf 7.4.0 point/intersection kernels only; requested points do not establish a continuous trajectory or authorize entry."
    ],
    "conventionPaths": [
      "/asOf",
      "/frame",
      "/geofence/id",
      "/geofence/contentDigest",
      "/geofence/validFrom",
      "/geofence/validUntil",
      "/geofence/partial",
      "/policy/maxObservationAgeSeconds",
      "/samples/*/observedAt",
      "/samples/*/horizontalUncertaintyM",
      "/samples/*/partial",
      "/samples/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/geofence-evidence.test.ts"
    ]
  },
  {
    "id": "spatial.crs-project",
    "version": "spatial.crs-project.v1",
    "inputSchema": "spatial.crs-project.request.v1",
    "outputSchema": "spatial.crs-project.receipt.v1",
    "entrypoint": "src/scientific/crs-projection.ts",
    "units": "CRS84 uses longitude,latitude degrees; EPSG:3857 and supported WGS84 UTM use easting,northing metres. Only two axes are accepted and no default height is created.",
    "coordinates": "Pinned private proj4 2.22.0 definitions for OGC:CRS84, EPSG:3857 and EPSG:32601–32660/32701–32760. Explicit nominal six-degree UTM zone/hemisphere domains; EPSG:4326 axis ambiguity and arbitrary definitions are refused.",
    "time": "No coordinate epoch or observation clock is provided; no epoch propagation or temporal support is inferred.",
    "uncertainty": "Round-trip tolerances are numerical consistency checks under the same library/model, not independent accuracy. Covariance, datum-realization and calibration uncertainty remain unknown.",
    "limits": [
      "1–128 samples; standard finite Web Mercator square, UTM north 0–84/south -80–0 latitude and nominal strips only, excluding Norway/Svalbard exceptions and UPS.",
      "Inverse-derived domain tolerance is 1e-8 degree and projected boundary tolerance 1mm; no wrapping, clamping, grid download, datum/geoid/vertical transformation.",
      "Missing axes/conflicts remain unavailable; partial inputs remain partial. No qualified geographic access or physical navigation claim."
    ],
    "conventionPaths": [
      "/sourceCrs",
      "/targetCrs",
      "/samples/*/partial",
      "/samples/*/conflictsWith"
    ],
    "referenceTests": [
      "tests/crs-projection.test.ts"
    ]
  }
]
