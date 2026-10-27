import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const DYNAMICS_REFERENCE_TRANSFORMATIONS = {
  "simulation.oscillator": { version: "simulation.oscillator.v1", entrypoint: "src/scientific/dynamics-reference.ts", inputSchema: "simulation.oscillator.request.v1", outputSchema: "simulation.oscillator.receipt.v1" },
  "geometry.curvature-transfer": { version: "geometry.curvature-transfer.v1", entrypoint: "src/scientific/dynamics-reference.ts", inputSchema: "geometry.curvature-transfer.request.v1", outputSchema: "geometry.curvature-transfer.receipt.v1" },
} as const

type Matrix = number[][]
type Covariance = { matrix: Matrix; basis: "assumed"; note: string; factor: Matrix }
const IDENTITY = [[1, 0], [0, 1]]

/** Original bounded local mathematics; no native provider, plugin, hardware or external runtime is invoked. */
export function executeDynamicsReference(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(DYNAMICS_REFERENCE_TRANSFORMATIONS, id)) fail("Unknown local dynamics reference.")
  finiteJson(payload)
  const request = object(payload)
  exact(request, ["contract", "tenantId", "operationId", "frame", "partial", "inputObservationIds", "sourceObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unsupported dynamics request contract.")
  label(request.tenantId); label(request.operationId); label(request.frame)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(request.tenantId as string) || typeof request.partial !== "boolean") fail("Tenant and explicit source partiality are required.")
  const input = sources(request.inputObservationIds), declared = sources(request.sourceObservationIds)
  if (canonical(input) !== canonical(declared)) fail("Input observations must exactly equal the declared source union.")
  const result = id === "simulation.oscillator" ? oscillator(object(request.data)) : curvature(object(request.data))
  const body = {
    contract: `${id}.receipt.v1`, tenantId: request.tenantId, operationId: request.operationId, frame: request.frame,
    inputDigest: `sha256:${hashCanonical(request)}`, sourceObservationIds: declared, sourcePartial: request.partial, result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["Declared synthetic or mathematical models only; source references are not physical measurement support, calibration, evidence admission or hardware execution authority.", "Binary64 numerical execution is distinct from an exact symbolic solution. Numerical agreement does not establish model adequacy or independent verification.", "Conditional covariance propagates the supplied full starting matrix under a fixed deterministic model. Missing covariance remains unknown; no process-noise or parameter-uncertainty model is inferred."],
  }
  finiteJson(body)
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function oscillator(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["massKg", "omega0RadPerSecond", "gammaPerSecond", "initialState", "durationSeconds", "sampleCount", "initialCovariance"])
  const mass = bounded(data.massKg, 1e-6, 1e6), omega = bounded(data.omega0RadPerSecond, 1e-6, 100), gamma = bounded(data.gammaPerSecond, 0, 100)
  if (gamma >= omega) fail("This analytic oscillator is underdamped: require 0≤gamma<omega0.")
  const duration = bounded(data.durationSeconds, 1e-6, 16), count = integer(data.sampleCount, 2, 16), initial = nullablePair(data.initialState, 1e6)
  if (product(gamma, duration) > 300) fail("Damping horizon exceeds the finite covariance/energy reference profile.")
  const covariance = covariance2(data.initialCovariance, 1e6), omegaSquared = product(omega, omega)
  // Factoring the difference avoids cancellation in omega0²-gamma² near critical damping.
  const damped = Math.sqrt(product(omega - gamma, omega + gamma))
  const time = Array.from({ length: count }, (_, i) => duration * i / count)
  const transfers = time.map((t) => {
    if (t === 0) return IDENTITY.map((row) => [...row])
    const phase = product(damped, t), envelope = Math.exp(-product(gamma, t)), sineOverFrequency = product(t, sinc(phase))
    if (envelope === 0) fail("Oscillator envelope underflow; no zero-state substitute.")
    const a = product(envelope, Math.cos(phase) + product(gamma, sineOverFrequency)), b = product(envelope, sineOverFrequency)
    const c = -product(omegaSquared, b), d = product(envelope, Math.cos(phase) - product(gamma, sineOverFrequency))
    return [[a, b], [c, d]]
  })
  const state = transfers.map((matrix) => applyPartial(matrix, initial))
  const energy = state.map(([q, v]) => q === null || v === null ? null : product(0.5 * mass, product(v, v) + product(omegaSquared, product(q, q))))
  const energyRate = state.map(([, v]) => v === null ? null : -product(product(product(2 * mass, gamma), v), v))
  const factors = covariance === null ? null : transfers.map((matrix) => multiply(matrix, covariance.factor))
  const stacked = factors?.flat() ?? null
  const joint = stacked === null ? null : stacked.map((left) => stacked.map((right) => sumProducts(left, right)))
  const determinants = transfers.map(determinant), expectedDeterminants = time.map((t) => Math.exp(-2 * gamma * t))
  return {
    method: "analytic-underdamped-supplied-model", status: initial.some((x) => x === null) ? "PARTIAL" : "COMPUTED", evidenceKind: "SYNTHETIC_MODEL_OUTPUT",
    equation: "q'' + 2*gamma*q' + omega0^2*q = 0", parameters: { massKg: mass, omega0RadPerSecond: omega, gammaPerSecond: gamma }, initialState: initial,
    quantityOrder: ["q", "v"], units: { time: "s", state: ["m", "m/s"], energy: "J", energyRate: "J/s" },
    timeSeconds: time, supportIntervalSeconds: [0, duration], supportConvention: "half-open", samplePhase: "state-at-time", endpointIncluded: false,
    q: state.map((point) => point[0]), v: state.map((point) => point[1]), energy, energyRate,
    transferMatrices: transfers, transferDeterminants: determinants, determinantReference: expectedDeterminants,
    determinantResiduals: determinants.map((d, i) => d - expectedDeterminants[i]),
    startingCovariance: covarianceDeclaration(covariance), jointStateCovariance: joint, jointCovarianceOrder: time.flatMap((_, i) => [`q@${i}`, `v@${i}`]),
    covarianceStatus: covariance === null ? "UNKNOWN" : "CONDITIONAL_ON_DECLARED_INITIAL_COVARIANCE", crossTimeIndependenceAssumed: false,
    processNoiseModel: "declared-none-in-this-deterministic-synthetic-model", parameterUncertaintyPropagated: false, energyUncertaintyPropagated: false,
    playback: { mode: "retained-series", advancesHardware: false, checkpointContinuationEstablished: false }, calibrationBound: false, physicalValidationEstablished: false,
  }
}

function curvature(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["arclength", "gaussianCurvature", "units", "initialPerturbation", "startingCovariance", "relativeTolerance"])
  const arclength = list(data.arclength, 2, 64).map((s) => bounded(s, 0, 8)), k = bounded(data.gaussianCurvature, -1, 1)
  if (arclength[0] !== 0 || arclength.some((s, i) => i > 0 && s <= arclength[i - 1])) fail("Arclength must start at zero and strictly increase.")
  const steps = arclength.slice(1).map((s, i) => s - arclength[i])
  if (steps.some((h) => product(Math.abs(k), product(h, h)) > 0.01000000000001)) fail("Refine the grid: |K|*step² must be at most0.01 with the native boundary allowance.")
  const units = object(data.units); exact(units, ["length", "angle"])
  if (!["m", "mm", "normalized_length"].includes(units.length as string) || units.angle !== "radian") fail("Declare m, mm or normalized_length and radian; no implicit unit conversion.")
  const initial = nullablePair(data.initialPerturbation, 0.1), covariance = covariance2(data.startingCovariance, 1), tolerance = bounded(data.relativeTolerance, Number.MIN_VALUE, 0.01)
  const coefficient = [[0, 1], [-k, 0]], transfer: Matrix[] = [IDENTITY.map((row) => [...row])]
  for (const h of steps) {
    const previous = transfer[transfer.length - 1], k1 = multiply(coefficient, previous), k2 = multiply(coefficient, addScaled(previous, k1, h / 2)), k3 = multiply(coefficient, addScaled(previous, k2, h / 2)), k4 = multiply(coefficient, addScaled(previous, k3, h))
    transfer.push(previous.map((row, i) => row.map((v, j) => v + product(h / 6, k1[i][j] + 2 * k2[i][j] + 2 * k3[i][j] + k4[i][j]))))
  }
  const analytic = arclength.map((s) => constantTransfer(k, s)), state = transfer.map((matrix) => applyPartial(matrix, initial))
  const propagated = covariance === null ? null : transfer.map((matrix) => gram(multiply(matrix, covariance.factor)))
  const errors = transfer.map((matrix, i) => Math.max(...matrix.flatMap((row, j) => row.map((v, m) => Math.abs(v - analytic[i][j][m])))))
  const root = Math.sqrt(Math.abs(k)), firstConjugate = k > 0 ? Math.PI / root : null
  const maxCosine = k < 0 ? Math.cosh(root * arclength[arclength.length - 1]) : 1
  const headingScale = quotient(Math.sqrt(product(24, tolerance)), maxCosine)
  const headingWithinScale = initial[1] === null ? null : Math.abs(initial[1]) <= headingScale
  return {
    method: "fixed-output-grid-rk4-jacobi-with-constant-curvature-analytic-reference", status: initial.some((x) => x === null) || headingWithinScale === false ? "PARTIAL" : "COMPUTED",
    equation: "j''(s) + K*j(s) = 0", quantityOrder: ["lateral", "heading"], frameBasis: "transverse-to-declared-geodesic-parallel-transported", units,
    curvatureUnit: `1/(${units.length})^2`, gaussianCurvature: k, arclength, initialPerturbation: initial,
    transferMatrices: transfer, analyticReferenceMatrices: analytic, maximumAbsoluteReferenceErrors: errors,
    wronskians: transfer.map(determinant), analyticWronskians: analytic.map(determinant),
    separation: state.map((point) => point[0]), headingChange: state.map((point) => point[1]),
    startingCovariance: covarianceDeclaration(covariance), propagatedCovariance: propagated, covarianceStatus: covariance === null ? "UNKNOWN" : "CONDITIONAL_ON_DECLARED_STARTING_COVARIANCE",
    covarianceUnits: [[`${units.length}^2`, `${units.length}*radian`], [`${units.length}*radian`, "radian^2"]], crossTimeIndependenceAssumed: false,
    crossTimeCovarianceRule: "Phi(s)*C0*transpose(Phi(t)); marginal matrices do not imply independence", processNoiseModel: "declared-none-in-this-reference",
    resolution: { method: "rk4", samples: arclength.length, minStep: Math.min(...steps), maxStep: Math.max(...steps), stepRefinementConvergenceEstablished: false },
    linearizationReference: { basis: "heading-only-leading-relative-deviation-coefficient-cn_K(s)^2/24", relativeTolerance: tolerance, headingLeadingOrderScale: headingScale, suppliedHeadingWithinScale: headingWithinScale, lateralValidityEstablished: false, higherOrderRemainderBoundEstablished: false, physicalValidityEstablished: false },
    focusingReference: { firstPositiveConjugateArclength: firstConjugate, firstConjugateInInterval: firstConjugate !== null && firstConjugate <= arclength[arclength.length - 1], sampleHeadingInversionStatus: arclength.map((s) => s === 0 || firstConjugate !== null && Math.abs(Math.sin(root * s)) <= 1e-8 ? "HELD_INITIAL_OR_NEAR_CONJUGATE" : "NOT_COMPUTED"), cutLocusEstablished: false, globalMinimizingPathEstablished: false },
    embeddedGeometry: null, chart: null, calibrationBound: false, physicalGeometryInferred: false, nativeProviderExecuted: false,
  }
}

function constantTransfer(k: number, s: number): Matrix {
  if (s === 0) return IDENTITY.map((row) => [...row])
  if (k === 0) return [[1, s], [0, 1]]
  const phase = product(Math.sqrt(Math.abs(k)), s)
  const a = k > 0 ? Math.cos(phase) : Math.cosh(phase), b = product(s, k > 0 ? sinc(phase) : sinhc(phase))
  return [[a, b], [-product(k, b), a]]
}
function sinc(x: number): number { return Math.abs(x) < 1e-4 ? 1 - x * x / 6 + x ** 4 / 120 : Math.sin(x) / x }
function sinhc(x: number): number { return Math.abs(x) < 1e-4 ? 1 + x * x / 6 + x ** 4 / 120 : Math.sinh(x) / x }
function applyPartial(matrix: Matrix, value: (number | null)[]): (number | null)[] { return matrix.map((row) => row.some((v, i) => v !== 0 && value[i] === null) ? null : sumProducts(row, value.map((v) => v ?? 0))) }
function covarianceDeclaration(value: Covariance | null): unknown { return value === null ? null : { matrix: value.matrix, basis: value.basis, note: value.note } }
function covariance2(value: unknown, maximum: number): Covariance | null {
  if (value === null) return null
  const input = object(value); exact(input, ["matrix", "basis", "note"])
  if (input.basis !== "assumed" || typeof input.note !== "string" || input.note.trim().length === 0 || input.note.length > 512) fail("Covariance requires explicit assumed basis and a bounded note.")
  const matrix = list(input.matrix, 2, 2).map((row) => list(row, 2, 2).map((x) => bounded(x, -maximum, maximum)))
  if (matrix[0][1] !== matrix[1][0]) fail("Covariance requires exact symmetry.")
  const factor = [[0, 0], [0, 0]]
  for (let i = 0; i < 2; i++) for (let j = 0; j <= i; j++) {
    const residual = matrix[i][j] - sumProducts(factor[i].slice(0, j), factor[j].slice(0, j))
    if (i === j) { if (residual < 0) fail("Covariance is not numerically established PSD; no clipping or jitter."); factor[i][j] = Math.sqrt(residual) }
    else if (factor[j][j] === 0) { if (residual !== 0) fail("Covariance is not PSD.") }
    else factor[i][j] = quotient(residual, factor[j][j])
  }
  return { matrix, factor, basis: "assumed", note: input.note as string }
}
function gram(a: Matrix): Matrix { return a.map((row) => a.map((other) => sumProducts(row, other))) }
function multiply(a: Matrix, b: Matrix): Matrix { return a.map((row) => b[0].map((_, j) => sumProducts(row, b.map((r) => r[j])))) }
function addScaled(a: Matrix, b: Matrix, scale: number): Matrix { return a.map((row, i) => row.map((x, j) => x + product(scale, b[i][j]))) }
function determinant(a: Matrix): number { return product(a[0][0], a[1][1]) - product(a[0][1], a[1][0]) }
function sumProducts(a: number[], b: number[]): number { const value = a.reduce((sum, n, i) => sum + product(n, b[i]), 0); if (!Number.isFinite(value)) fail("Nonfinite arithmetic sum."); return value }
function product(a: number, b: number): number { const value = a * b; if (!Number.isFinite(value) || a !== 0 && b !== 0 && value === 0) fail("Nonzero arithmetic product overflow/underflow; no zero substitute."); return value }
function quotient(a: number, b: number): number { const value = a / b; if (!Number.isFinite(value) || a !== 0 && value === 0) fail("Arithmetic quotient overflow/underflow."); return value }
function nullablePair(value: unknown, maximum: number): (number | null)[] { return list(value, 2, 2).map((x) => x === null ? null : bounded(x, -maximum, maximum)) }
function bounded(value: unknown, minimum: number, maximum: number): number { if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) fail("Require a finite number within the declared model bounds."); return value as number }
function integer(value: unknown, minimum: number, maximum: number): number { const n = bounded(value, minimum, maximum); if (!Number.isInteger(n)) fail("Require a bounded integer."); return n }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Require a plain JSON object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing contract fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array exceeds bounded dimension."); return value }
function label(value: unknown): void { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Require a bounded identity.") }
function sources(value: unknown): string[] { const items = list(value, 1, 64); items.forEach(label); if (new Set(items).size !== items.length) fail("Source references must be unique."); return [...items as string[]].sort() }
function fail(message: string): never { throw new FoundationError("dynamics-reference-invalid", message) }
function finiteJson(value: unknown): void {
  let nodes = 0; const path = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++nodes > 4096 || depth > 32) fail("JSON structure exceeds node/depth bounds.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON number."); return }
    if (typeof item === "string") { if (item.length > 2048) fail("Oversized text."); return }
    if (!item || typeof item !== "object" || path.has(item)) fail("Require finite acyclic JSON.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("JSON accessors/symbols prohibited.")
    if (Array.isArray(item)) { if (Object.keys(item).length !== item.length || Object.getOwnPropertyNames(item).length !== item.length + 1) fail("Require dense plain arrays.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.keys(item).length !== Object.getOwnPropertyNames(item).length) fail("Require plain enumerable JSON objects.")
    path.add(item); for (const child of Object.values(item)) visit(child, depth + 1); path.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("JSON exceeds58KiB retained envelope.")
}
