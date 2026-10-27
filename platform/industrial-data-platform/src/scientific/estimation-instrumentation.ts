import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

/** Original, bounded local numerical instruments; no donor package or external executor is loaded. */
export const ESTIMATION_TRANSFORMATIONS = {
  "estimation.linear-gaussian": { version: "estimation.linear-gaussian.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "estimation.linear-gaussian.request.v1", outputSchema: "estimation.linear-gaussian.receipt.v1" },
  "estimation.residual-replay": { version: "estimation.residual-replay.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "estimation.residual-replay.request.v1", outputSchema: "estimation.residual-replay.receipt.v1" },
  "estimation.observability": { version: "estimation.observability.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "estimation.observability.request.v1", outputSchema: "estimation.observability.receipt.v1" },
  "estimation.linear-fit": { version: "estimation.linear-fit.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "estimation.linear-fit.request.v1", outputSchema: "estimation.linear-fit.receipt.v1" },
  "instrumentation.innovation-monitor": { version: "instrumentation.innovation-monitor.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "instrumentation.innovation-monitor.request.v1", outputSchema: "instrumentation.innovation-monitor.receipt.v1" },
  "instrumentation.sensor-information": { version: "instrumentation.sensor-information.v1", entrypoint: "src/scientific/estimation-instrumentation.ts", inputSchema: "instrumentation.sensor-information.request.v1", outputSchema: "instrumentation.sensor-information.receipt.v1" },
} as const

type RecordValue = Record<string, unknown>
type Matrix = number[][]
type Coordinates = { frame: string; names: string[]; units: string[] }
const BASE = ["contract", "tenantId", "inputObservationIds", "modelId", "coordinates"]
const MAX_DIM = 8
const RELATIVE_PIVOT = 1e-12
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

export function executeEstimationInstrumentation(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(ESTIMATION_TRANSFORMATIONS, id)) fail("operation", "Unknown local estimation operation.")
  strictJson(payload)
  const request = record(payload)
  const metadata = ESTIMATION_TRANSFORMATIONS[id as keyof typeof ESTIMATION_TRANSFORMATIONS]
  if (request.contract !== metadata.inputSchema) fail("contract", `Expected ${metadata.inputSchema}.`)
  identifier(request.tenantId); identifier(request.modelId)
  const sourceObservationIds = identifiers(request.inputObservationIds)
  const coordinates = coordinateSpace(request.coordinates)
  let result: RecordValue
  if (id === "estimation.linear-gaussian") result = gaussian(request, coordinates)
  else if (id === "estimation.residual-replay") result = residualReplay(request, coordinates)
  else if (id === "estimation.observability") result = observability(request, coordinates)
  else if (id === "estimation.linear-fit") result = linearFit(request, coordinates)
  else if (id === "instrumentation.innovation-monitor") result = monitor(request, coordinates)
  else result = sensorInformation(request, coordinates)
  // A nonfinite derived number must never be canonically serialized as null.
  strictJson(result)
  const body = {
    contract: metadata.outputSchema, requestContract: metadata.inputSchema, operationVersion: metadata.version,
    tenantId: request.tenantId, modelId: request.modelId, coordinates: structuredClone(coordinates),
    inputDigest: digest(request), sourceObservationIds, result,
    numericalPolicy: { maxDimension: MAX_DIM, minimumRelativeCovariancePivot: RELATIVE_PIVOT, inputSymmetry: "exact", negativeComputedCovarianceEigenvalue: "refuse", diagonalJitterApplied: false, pseudoinverseApplied: false },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES",
    measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Finite declared Euclidean linear models only; coordinate labels and references are declarations, not authenticated physical evidence.",
      "Full within-vector covariance is retained. Independent-noise assumptions are declared; unknown cross-covariance, bias, parameter uncertainty and model error are not inferred.",
      "Computational diagnostics and deterministic replay are internal checks, not independent verification, calibrated confidence, safety clearance, source admission or execution authority.",
    ],
  }
  return { ...body, contentDigest: digest(body) }
}

function gaussian(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "prior", "transition", "processCovariance", "predictionTime", "measurement", "observationMatrix", "noisePolicy"])
  if (r.noisePolicy !== "declared-independent") fail("independence", "Independent process, measurement and prior errors must be explicitly declared.")
  const n = c.names.length, prior = record(r.prior), measurement = record(r.measurement)
  exact(prior, ["mean", "covariance", "time", "clockFrame"])
  exact(measurement, ["values", "covariance", "time", "clockFrame", "coordinates"])
  const mean = vector(prior.mean, n), covariance = covarianceMatrix(prior.covariance, n, false)
  const f = matrix(r.transition, n, n), q = covarianceMatrix(r.processCovariance, n, false)
  const before = finite(prior.time), at = finite(r.predictionTime)
  label(prior.clockFrame)
  if (at <= before || finite(measurement.time) !== at || measurement.clockFrame !== prior.clockFrame) fail("time", "Prediction must advance the declared clock and measurement time must equal prediction time in that clock.")
  const mc = coordinateSpace(measurement.coordinates), m = mc.names.length
  const y = vector(measurement.values, m), h = matrix(r.observationMatrix, m, n), noise = covarianceMatrix(measurement.covariance, m, true)
  const predictedMean = mv(f, mean), predictedCovariance = sandwich(f, covariance, q)
  const innovation = subtract(y, mv(h, predictedMean)), s = sandwich(h, predictedCovariance, noise)
  const factor = factorSpd(s), cross = multiply(predictedCovariance, transpose(h))
  const gain = cross.map((row) => solve(factor, row))
  const posteriorMean = addVector(predictedMean, mv(gain, innovation))
  const remainder = subtractMatrix(identity(n), multiply(gain, h))
  const posteriorCovariance = sandwich(remainder, predictedCovariance, sandwich(gain, noise))
  covarianceMatrix(posteriorCovariance, n, false)
  return {
    status: "COMPUTED", method: "linear-gaussian-predict-joseph-update", clockFrame: prior.clockFrame, time: at,
    measurementCoordinates: mc, predictedMean, predictedCovariance, innovation, innovationCovariance: s,
    gain, posteriorMean, posteriorCovariance, residual: subtract(y, mv(h, posteriorMean)),
    nis: normSquared(forward(factor, innovation)), noisePolicy: r.noisePolicy,
    interpretation: "Conditional state covariance under fixed supplied dynamics and independent declared noise; parameter/model uncertainty unavailable.",
  }
}

function residualReplay(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "scope", "samples", "absoluteTolerance", "relativeTolerance"])
  if (r.scope !== "declared-reference-residuals-only") fail("scope", "Replay is scoped to retained residual arithmetic against declared references.")
  const absoluteTolerance = nonnegative(r.absoluteTolerance), relativeTolerance = nonnegative(r.relativeTolerance)
  if (absoluteTolerance > 1 || relativeTolerance > 1e-3) fail("tolerance", "Replay tolerances exceed bounded policy.")
  const samples = array(r.samples, 1, 128), seen = new Set<string>()
  let lastTime = -Infinity
  const rows = samples.map((raw) => {
    const row = record(raw); exact(row, ["id", "time", "estimate", "reference", "covariance", "claimedResidual"])
    unique(row.id, seen)
    const time = finite(row.time); if (time <= lastTime) fail("time", "Replay sample times must strictly increase."); lastTime = time
    const estimate = vector(row.estimate, c.names.length)
    const reference = row.reference === null ? null : vector(row.reference, c.names.length)
    const claimed = row.claimedResidual === null ? null : vector(row.claimedResidual, c.names.length)
    const covariance = row.covariance === null ? null : covarianceMatrix(row.covariance, c.names.length, false)
    if (reference === null) return { id: row.id, time, status: "UNAVAILABLE", residual: null, normalizedSquaredError: null, comparison: "UNAVAILABLE", reasons: ["reference-unobserved"] }
    const residual = subtract(estimate, reference)
    const comparison = claimed === null ? "UNAVAILABLE" : residual.every((value, i) => Math.abs(value - claimed[i]) <= absoluteTolerance + relativeTolerance * Math.max(Math.abs(value), Math.abs(claimed[i]))) ? "MATCH" : "MISMATCH"
    let normalizedSquaredError: number | null = null
    if (covariance !== null) {
      try { normalizedSquaredError = normSquared(forward(factorSpd(covariance), residual)) }
      catch (error) { if (!(error instanceof FoundationError) || error.code !== "estimation-conditioning") throw error }
    }
    return { id: row.id, time, status: "COMPUTED", residual, normalizedSquaredError, comparison, reasons: covariance === null ? ["covariance-unobserved"] : normalizedSquaredError === null ? ["covariance-singular-or-ill-conditioned"] : [] }
  })
  const usable = rows.filter((row) => row.residual !== null)
  const bias = usable.length ? c.names.map((_, i) => quotient(sum(usable.map((row) => row.residual![i])), usable.length)) : null
  const rmse = usable.length ? c.names.map((_, i) => quotient(Math.hypot(...usable.map((row) => row.residual![i])), Math.sqrt(usable.length))) : null
  return { status: rows.some((row) => row.comparison === "MISMATCH") ? "MISMATCH" : rows.some((row) => row.comparison === "UNAVAILABLE") ? "INDETERMINATE" : "MATCH", scope: r.scope, absoluteTolerance, relativeTolerance, rows, bias, rmse, referenceSupport: "declared-only", independent: false }
}

function observability(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "transition", "observationMatrix", "horizon", "stateScales", "rankRelativeTolerance"])
  const n = c.names.length, f = matrix(r.transition, n, n), h = matrix(r.observationMatrix, undefined, n)
  const horizon = integer(r.horizon, 1, 16), scales = vector(r.stateScales, n)
  scales.forEach((value) => { if (value <= 0) fail("scale", "State scales must be positive.") })
  const tolerance = positive(r.rankRelativeTolerance)
  if (tolerance < 1e-12 || tolerance > 1e-2) fail("tolerance", "Rank relative tolerance must be between 1e-12 and 1e-2.")
  let block = h
  const stacked: Matrix = []
  for (let k = 0; k < horizon; k++) { stacked.push(...block.map((row) => row.map((value, j) => product(value, scales[j])))); if (k + 1 < horizon) block = multiply(block, f) }
  const diagnostics = rankNullspace(stacked, tolerance)
  return {
    status: diagnostics.rank === n ? "FULL_NUMERICAL_COLUMN_RANK" : "RANK_DEFICIENT", method: "finite-horizon-lti-scaled-rref",
    horizon, stateScales: scales, rankRelativeTolerance: tolerance, stackedScaledObservability: stacked, ...diagnostics,
    nullspaceStateDirections: diagnostics.nullspace.map((direction) => direction.map((value, i) => product(value, scales[i]))),
    interpretation: "Numerical nullspace at an explicit elimination threshold; no nonlinear, global, noise-weighted or physical observability certificate.",
  }
}

type Partition = { states: Matrix; inputs: Matrix; times: number[]; sampleIds: string[]; sourceObservationIds: string[] }
function linearFit(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "inputCoordinates", "clockFrame", "sampleInterval", "training", "holdout", "conditionLimit"])
  const n = c.names.length, ic = coordinateSpace(r.inputCoordinates, true), u = ic.names.length
  label(r.clockFrame)
  const dt = positive(r.sampleInterval), limit = positive(r.conditionLimit)
  if (limit < 1 || limit > 1e8) fail("conditioning", "Condition limit must be between 1 and 1e8.")
  const training = partition(r.training, n, u, dt), holdout = r.holdout === null ? null : partition(r.holdout, n, u, dt)
  const refs = new Set(training.sourceObservationIds)
  if (holdout) {
    if (holdout.sampleIds.some((id) => training.sampleIds.includes(id)) || holdout.sourceObservationIds.some((id) => refs.has(id))) fail("holdout", "Training and holdout must retain disjoint sample and evidence references.")
    if (!(training.times.at(-1)! < holdout.times[0] || holdout.times.at(-1)! < training.times[0])) fail("holdout", "Declared training and holdout intervals must be disjoint.")
    holdout.sourceObservationIds.forEach((id) => refs.add(id))
  }
  if (canonical([...refs].sort()) !== canonical(identifiers(r.inputObservationIds))) fail("lineage", "Input lineage must exactly match training and holdout evidence references.")
  const design = training.inputs.map((input, i) => [...training.states[i], ...input]), target = training.states.slice(1)
  const qr = leastSquares(design, target, limit)
  if (qr.coefficients === null) return { status: qr.status, coefficients: null, diagnostics: qr.diagnostics, training: null, holdout: null }
  const coefficients = qr.coefficients
  const a = transpose(coefficients.slice(0, n)), b = transpose(coefficients.slice(n))
  const evaluate = (p: Partition) => {
    const predicted = p.inputs.map((input, i) => mv(transpose(coefficients), [...p.states[i], ...input]))
    const residuals = p.states.slice(1).map((state, i) => subtract(state, predicted[i]))
    return { predicted, residuals, rmseByState: c.names.map((_, i) => quotient(Math.hypot(...residuals.map((row) => row[i])), Math.sqrt(residuals.length))), sampleIds: p.sampleIds, oneStepOnly: true }
  }
  return { status: "IDENTIFIED", method: "fully-observed-discrete-linear-no-intercept-qr", a, b: u === 0 ? a.map(() => []) : b,
    diagnostics: qr.diagnostics, inputCoordinates: ic, clockFrame: r.clockFrame, sampleInterval: dt,
    training: evaluate(training), holdout: holdout ? evaluate(holdout) : null, parameterCovariance: null,
    interpretation: "One-step conditional fit only; full observed states and uniform declared sampling required. Holdout disjointness is declared and checked, not proof of physical independence. Stability, latent realization and parameter uncertainty unavailable." }
}

function partition(value: unknown, n: number, u: number, dt: number): Partition {
  const p = record(value); exact(p, ["states", "inputs", "times", "sampleIds", "sourceObservationIds"])
  const rawStates = array(p.states, 2, 128), states = rawStates.map((row) => vector(row, n))
  const inputs = array(p.inputs, states.length - 1, states.length - 1).map((row) => vector(row, u))
  const times = array(p.times, states.length, states.length).map((time) => finite(time))
  const sampleIds = identifiers(p.sampleIds)
  if (sampleIds.length !== states.length) fail("samples", "Each state row requires a unique sample ID.")
  for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1] || Math.abs((times[i] - times[i - 1]) - dt) > dt * 1e-9) fail("time", "Fully observed dynamics require strictly increasing uniformly spaced sample times; no resampling is inferred.")
  // Keep sample order for evaluation; identifiers() sorts only the evidence set.
  return { states, inputs, times, sampleIds: p.sampleIds as string[], sourceObservationIds: identifiers(p.sourceObservationIds) }
}

function monitor(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "residual", "covariance", "nisThreshold", "cusum"])
  const residual = vector(r.residual, c.names.length), covariance = covarianceMatrix(r.covariance, c.names.length, true)
  const whitened = forward(factorSpd(covariance), residual), nis = normSquared(whitened), threshold = positive(r.nisThreshold)
  const cusum = record(r.cusum); exact(cusum, ["value", "drift", "threshold", "positive", "negative", "sampleCount", "resetOnAlarm"])
  const value = finite(cusum.value), drift = nonnegative(cusum.drift), h = positive(cusum.threshold)
  const plus = Math.max(0, nonnegative(cusum.positive) + value - drift), minus = Math.max(0, nonnegative(cusum.negative) - value - drift)
  const sampleCount = integer(cusum.sampleCount, 0, 1_000_000) + 1
  if (typeof cusum.resetOnAlarm !== "boolean") fail("cusum", "CUSUM reset policy must be explicit.")
  const alarmSides = [...(plus >= h ? ["positive"] : []), ...(minus >= h ? ["negative"] : [])]
  const observedState = { positive: plus, negative: minus, sampleCount }
  const nextState = alarmSides.length && cusum.resetOnAlarm ? { positive: 0, negative: 0, sampleCount } : observedState
  return { status: nis >= threshold || alarmSides.length ? "DECLARED_THRESHOLD_CROSSING" : "BELOW_DECLARED_THRESHOLDS", whitened, nis, nisThreshold: threshold,
    marginalZ: residual.map((value, i) => value / Math.sqrt(covariance[i][i])), cusum: { observedState, nextState, alarmSides, value, drift, threshold: h, resetOnAlarm: cusum.resetOnAlarm },
    interpretation: "Two-sided CUSUM consumes the explicit scalar stream, separately from joint NIS. Thresholds and stream centering are declared, with no calibrated false alarm probability, fault cause or automatic control action." }
}

function sensorInformation(r: RecordValue, c: Coordinates): RecordValue {
  exact(r, [...BASE, "priorCovariance", "candidates", "noisePolicy", "criterion"])
  if (r.noisePolicy !== "declared-independent-of-prior" || r.criterion !== "logdet-information-gain") fail("sensor", "Finite sensor ranking requires explicit independent-of-prior noise and the supported criterion.")
  const n = c.names.length, prior = covarianceMatrix(r.priorCovariance, n, true), priorFactor = factorSpd(prior)
  const seen = new Set<string>()
  const scores = array(r.candidates, 1, 32).map((raw) => {
    const candidate = record(raw); exact(candidate, ["id", "observationMatrix", "noiseCovariance"]); unique(candidate.id, seen)
    const h = matrix(candidate.observationMatrix, undefined, n), noise = covarianceMatrix(candidate.noiseCovariance, h.length, true)
    const factor = factorSpd(noise), innovation = sandwich(h, prior, noise), innovationFactor = factorSpd(innovation)
    const gain = logdet(innovationFactor) - logdet(factor)
    if (!Number.isFinite(gain) || gain < -1e-10) fail("numerics", "Information-gain calculation is not representable or contradicts nonnegative information.")
    const cross = multiply(prior, transpose(h)), k = cross.map((row) => solve(innovationFactor, row))
    const remainder = subtractMatrix(identity(n), multiply(k, h)), posteriorCovariance = sandwich(remainder, prior, sandwich(k, noise))
    covarianceMatrix(posteriorCovariance, n, false)
    return { id: candidate.id as string, logdetInformationGain: Math.max(0, gain), rawLogdetInformationGain: gain,
      numericalGainAdjustment: gain < 0 ? -gain : 0, posteriorCovariance }
  }).sort((a, b) => b.logdetInformationGain - a.logdetInformationGain || compare(a.id, b.id))
  return { status: "RANKED_FINITE_SET", criterion: r.criterion, noisePolicy: r.noisePolicy, priorLogdet: logdet(priorFactor), scores, selectedCandidateId: scores[0].id,
    interpretation: "Each supplied candidate is evaluated separately, conditional on the same fixed prior. Information gain is logdet(S)-logdet(R), twice Gaussian entropy reduction. No joint subset, physical sensor adequacy, cost optimization, procurement or execution is established." }
}

function rankNullspace(input: Matrix, tolerance: number): { rank: number; pivotColumns: number[]; nullspace: Matrix; normalizedNullResiduals: number[] } {
  const scale = Math.max(...input.flat().map(Math.abs)), a = input.map((row) => row.map((value) => scale === 0 ? 0 : quotient(value, scale)))
  const pivots: number[] = [], n = a[0].length
  let pivotRow = 0
  for (let col = 0; col < n && pivotRow < a.length; col++) {
    let best = pivotRow
    for (let i = pivotRow + 1; i < a.length; i++) if (Math.abs(a[i][col]) > Math.abs(a[best][col])) best = i
    if (Math.abs(a[best][col]) <= tolerance) continue
    ;[a[pivotRow], a[best]] = [a[best], a[pivotRow]]
    const divisor = a[pivotRow][col]
    a[pivotRow] = a[pivotRow].map((value) => quotient(value, divisor))
    for (let i = 0; i < a.length; i++) if (i !== pivotRow) {
      const multiplier = a[i][col]; a[i] = a[i].map((value, j) => checked(value - product(multiplier, a[pivotRow][j])))
    }
    pivots.push(col); pivotRow++
  }
  const nullspace: Matrix = []
  for (let col = 0; col < n; col++) if (!pivots.includes(col)) {
    const direction = Array<number>(n).fill(0); direction[col] = 1
    pivots.forEach((p, i) => { direction[p] = -a[i][col] })
    const norm = Math.hypot(...direction); nullspace.push(direction.map((value) => quotient(value, norm)))
  }
  const normalizedNullResiduals = nullspace.map((direction) => Math.hypot(...input.map((row) => scale === 0 ? 0 : dot(row.map((value) => quotient(value, scale)), direction))))
  return { rank: pivots.length, pivotColumns: pivots, nullspace, normalizedNullResiduals }
}

/** Modified Gram-Schmidt with reorthogonalization and an explicit infinity-norm R condition gate. */
function leastSquares(x: Matrix, y: Matrix, conditionLimit: number): { status: string; coefficients: Matrix | null; diagnostics: RecordValue } {
  const p = x[0].length, rows = x.length, scale = Math.max(...x.flat().map(Math.abs))
  const q: Matrix = [], r = Array.from({ length: p }, () => Array<number>(p).fill(0)), rhs = transpose(y)
  const normalized = x.map((row) => row.map((value) => scale === 0 ? 0 : quotient(value, scale)))
  let rank = 0
  for (let j = 0; j < p; j++) {
    let v = normalized.map((row) => row[j])
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < j; k++) {
      const coefficient = dot(q[k], v); r[k][j] += coefficient; v = v.map((value, i) => checked(value - product(coefficient, q[k][i])))
    }
    const norm = Math.hypot(...v)
    if (norm <= 1e-12 || j >= rows) return { status: "NONIDENTIFIABLE", coefficients: null, diagnostics: { rank: rankNullspace(normalized, 1e-12).rank, columns: p, sampleCount: rows, conditionInfinityR: null, conditionLimit, rankRelativeTolerance: 1e-12 } }
    r[j][j] = norm; q.push(v.map((value) => quotient(value, norm))); rank++
  }
  const inverseColumns = identity(p).map((column) => back(r, column)), inverse = transpose(inverseColumns)
  const norm = (m: Matrix) => Math.max(...m.map((row) => sum(row.map(Math.abs))))
  const condition = norm(r) * norm(inverse)
  const diagnostics = { rank, columns: p, sampleCount: rows, conditionInfinityR: condition, conditionLimit, rankRelativeTolerance: 1e-12, residualDegreesOfFreedom: rows - p }
  if (!Number.isFinite(condition) || condition > conditionLimit) return { status: "ILL_CONDITIONED", coefficients: null, diagnostics }
  const coefficients = transpose(rhs.map((target) => back(r, q.map((column) => quotient(dot(column, target), scale)))))
  return { status: "IDENTIFIED", coefficients, diagnostics }
}

function covarianceMatrix(value: unknown, n: number, positiveDefinite: boolean): Matrix {
  const a = matrix(value, n, n)
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (a[i][j] !== a[j][i]) fail("covariance", "Covariance must be exactly symmetric; no averaging is performed.")
    if (a[i][i] < 0 || (a[i][i] === 0 && a[i][j] !== 0)) fail("covariance", "Negative variance or covariance with a zero-variance coordinate is invalid.")
  }
  const active = a.map((row, i) => row[i] > 0 ? i : -1).filter((i) => i >= 0)
  const correlation = active.map((i) => active.map((j) => quotient(quotient(a[i][j], Math.max(Math.sqrt(a[i][i]), Math.sqrt(a[j][j]))), Math.min(Math.sqrt(a[i][i]), Math.sqrt(a[j][j])))))
  const eigenvalues = symmetricEigenvalues(correlation)
  if (eigenvalues.some((x) => !Number.isFinite(x) || x < 0)) fail("covariance", "Positive semidefinite covariance is not established in normalized correlation coordinates; negative computed eigenvalues are refused without clipping.")
  if (positiveDefinite) factorSpd(a)
  return a
}

function symmetricEigenvalues(input: Matrix): number[] {
  if (!input.length) return []
  const a = input.map((row) => [...row]), n = a.length
  for (let step = 0; step < 128 * n * n; step++) {
    let p = 0, q = 0, largest = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(a[i][j]) > largest) { largest = Math.abs(a[i][j]); p = i; q = j }
    if (largest <= 16 * Number.EPSILON) return a.map((row, i) => row[i])
    const angle = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), s = Math.sin(angle), c = Math.cos(angle)
    const app = a[p][p], aqq = a[q][q], apq = a[p][q]
    for (let k = 0; k < n; k++) if (k !== p && k !== q) {
      const kp = a[k][p], kq = a[k][q]; a[k][p] = a[p][k] = c * kp - s * kq; a[k][q] = a[q][k] = s * kp + c * kq
    }
    a[p][p] = c * c * app - 2 * c * s * apq + s * s * aqq
    a[q][q] = s * s * app + 2 * c * s * apq + c * c * aqq; a[p][q] = a[q][p] = 0
  }
  fail("numerics", "Covariance eigenvalue iteration did not converge.")
}

/** Correlation-normalized Cholesky supports mixed units without an absolute variance floor. */
function factorSpd(a: Matrix): Matrix {
  const n = a.length, roots = a.map((row, i) => Math.sqrt(row[i]))
  if (roots.some((value) => !Number.isFinite(value) || value <= 0)) fail("conditioning", "A nonsingular, well-conditioned covariance is required for this calculation.")
  const l = a.map((row) => row.map(() => 0))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    const correlation = quotient(quotient(a[i][j], Math.max(roots[i], roots[j])), Math.min(roots[i], roots[j]))
    const value = correlation - dot(l[i].slice(0, j), l[j].slice(0, j))
    if (i === j) { if (!Number.isFinite(value) || value <= RELATIVE_PIVOT) fail("conditioning", "Covariance is singular, indefinite or ill-conditioned; no regularization is applied."); l[i][j] = Math.sqrt(value) }
    else l[i][j] = value / l[j][j]
  }
  return l.map((row, i) => row.map((value) => product(value, roots[i])))
}

function strictJson(value: unknown): void {
  let nodes = 0
  const ancestors = new Set<object>()
  function visit(item: unknown, depth: number): void {
    if (++nodes > 4096 || depth > 32) fail("budget", "Request exceeds the bounded JSON node/depth policy.")
    if (item === null || typeof item === "boolean" || typeof item === "string") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("number", "Nonfinite numbers are forbidden."); return }
    if (typeof item !== "object" || ancestors.has(item)) fail("json", "Only acyclic plain finite JSON data is accepted.")
    const proto = Object.getPrototypeOf(item)
    if (proto !== (Array.isArray(item) ? Array.prototype : Object.prototype) && proto !== null) fail("json", "Custom object prototypes are forbidden.")
    ancestors.add(item)
    const keys = Reflect.ownKeys(item)
    if (keys.some((key) => typeof key !== "string")) fail("json", "Symbol properties are forbidden.")
    if (Array.isArray(item)) {
      if (keys.length !== item.length + 1) fail("json", "Sparse or extended arrays are forbidden.")
      for (let i = 0; i < item.length; i++) if (!Object.hasOwn(item, i)) fail("json", "Sparse arrays are forbidden.")
    }
    for (const key of keys) {
      if (Array.isArray(item) && key === "length") continue
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!
      if (!descriptor.enumerable || !("value" in descriptor)) fail("json", "Hidden fields and accessors are forbidden.")
      visit(descriptor.value, depth + 1)
    }
    ancestors.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value), "utf8") > 60 * 1024) fail("budget", "Request exceeds the 60 KiB retained JSON budget.")
}
function record(value: unknown): RecordValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("shape", "Expected an explicit JSON object."); return value as RecordValue }
function exact(value: RecordValue, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("shape", `Expected exactly: ${keys.join(", ")}.`) }
function array(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("shape", `Expected ${min}..${max} explicit array elements.`); return value }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12) fail("number", "Finite declared numbers of magnitude at most 1e12 are required; missing values are never imputed."); return value }
function nonnegative(value: unknown): number { const n = finite(value); if (n < 0) fail("number", "A nonnegative value is required."); return n }
function positive(value: unknown): number { const n = finite(value); if (n <= 0) fail("number", "A positive value is required."); return n }
function integer(value: unknown, min: number, max: number): number { const n = finite(value); if (!Number.isSafeInteger(n) || n < min || n > max) fail("number", `Expected an integer ${min}..${max}.`); return n }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("identifier", "An explicit bounded identifier is required."); return value }
function label(value: unknown): string { if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\u0000-\u001f]/.test(value)) fail("coordinates", "Explicit bounded frame/unit labels are required."); return value }
function identifiers(value: unknown): string[] { const items = array(value, 1, 256).map(identifier); if (new Set(items).size !== items.length) fail("lineage", "Duplicate source/sample identifiers are forbidden."); return [...items].sort(compare) }
function unique(value: unknown, seen: Set<string>): void { const id = identifier(value); if (seen.has(id)) fail("identifier", "Duplicate identities are forbidden."); seen.add(id) }
function coordinateSpace(value: unknown, empty = false): Coordinates { const c = record(value); exact(c, ["frame", "names", "units"]); const names = array(c.names, empty ? 0 : 1, MAX_DIM).map(identifier), units = array(c.units, names.length, names.length).map(label); if (new Set(names).size !== names.length) fail("coordinates", "Coordinate names must be unique and ordered."); return { frame: label(c.frame), names, units } }
function vector(value: unknown, n: number): number[] { return array(value, n, n).map(finite) }
function matrix(value: unknown, rows?: number, cols?: number): Matrix { const items = array(value, rows ?? 1, rows ?? MAX_DIM); const width = cols ?? array(items[0], 1, MAX_DIM).length; if (width > 2 * MAX_DIM) fail("shape", "Matrix width exceeds local bounds."); return items.map((row) => vector(row, width)) }
function checked(value: number): number { if (!Number.isFinite(value)) fail("numerics", "Derived calculation is not representable as a finite binary64 number."); return value }
function product(a: number, b: number): number { const value = checked(a * b); if (value === 0 && a !== 0 && b !== 0) fail("numerics", "A nonzero numerical product underflows to false zero."); return value }
function quotient(a: number, b: number): number { const value = checked(a / b); if (value === 0 && a !== 0) fail("numerics", "A nonzero numerical quotient underflows to false zero."); return value }
function sum(values: number[]): number { let total = 0, correction = 0; for (const value of values) { const y = value - correction, next = total + y; correction = (next - total) - y; total = next } return checked(total) }
function dot(a: number[], b: number[]): number { return sum(a.map((value, i) => product(value, b[i]))) }
function mv(a: Matrix, x: number[]): number[] { return a.map((row) => dot(row, x)) }
function multiply(a: Matrix, b: Matrix): Matrix { const columns = transpose(b); return a.map((row) => columns.map((column) => dot(row, column))) }
function transpose(a: Matrix): Matrix { return a.length ? a[0].map((_, i) => a.map((row) => row[i])) : [] }
function identity(n: number): Matrix { return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i === j ? 1 : 0)) }
function subtract(a: number[], b: number[]): number[] { return a.map((value, i) => checked(value - b[i])) }
function addVector(a: number[], b: number[]): number[] { return a.map((value, i) => checked(value + b[i])) }
function subtractMatrix(a: Matrix, b: Matrix): Matrix { return a.map((row, i) => subtract(row, b[i])) }
/** Construct both triangles from the same scalar, avoiding asymmetric floating-point dot products. */
function sandwich(a: Matrix, p: Matrix, addition?: Matrix): Matrix { const ap = multiply(a, p), result = a.map(() => Array<number>(a.length).fill(0)); for (let i = 0; i < a.length; i++) for (let j = i; j < a.length; j++) result[i][j] = result[j][i] = checked(dot(ap[i], a[j]) + (addition?.[i][j] ?? 0)); return result }
function forward(l: Matrix, b: number[]): number[] { const x: number[] = []; for (let i = 0; i < b.length; i++) x.push(quotient(checked(b[i] - dot(l[i].slice(0, i), x)), l[i][i])); return x }
function back(r: Matrix, b: number[]): number[] { const x = [...b]; for (let i = b.length - 1; i >= 0; i--) x[i] = quotient(checked(b[i] - dot(r[i].slice(i + 1), x.slice(i + 1))), r[i][i]); return x }
function solve(l: Matrix, b: number[]): number[] { return back(transpose(l), forward(l, b)) }
function normSquared(x: number[]): number { const norm = Math.hypot(...x), squared = checked(norm * norm); if (squared === 0 && x.some((value) => value !== 0)) fail("numerics", "Squared metric underflows a nonzero residual to false zero."); return squared }
function logdet(l: Matrix): number { return checked(2 * sum(l.map((row, i) => Math.log(row[i])))) }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function fail(code: string, message: string): never { throw new FoundationError(`estimation-${code}`, message) }
