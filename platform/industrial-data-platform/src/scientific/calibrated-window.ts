import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { assertExactMeasurementCovariance, exactMeasurementSumProducts as sum, propagateMeasurementCovariance } from "./measurement-instrumentation"

export const CALIBRATED_WINDOW_TRANSFORMATIONS = {
  "measurement.calibrated-window": {
    version: "measurement.calibrated-window.v1", entrypoint: "src/scientific/calibrated-window.ts",
    inputSchema: "measurement.calibrated-window.request.v1", outputSchema: "measurement.calibrated-window.receipt.v1",
  },
} as const

type Matrix = number[][]
export type CalibratedWindowRequest = {
  contract: "measurement.calibrated-window.request.v1"
  tenantId: string; operationId: string; inputObservationIds: string[]
  source: { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
  sensorId: string; quantity: string; frame: string; inputUnit: string; outputUnit: string
  clock: { modelId: string; sourceClock: string; referenceClock: string; deviceOriginS: number; referenceOriginS: number; skew: number; offsetS: number; validDeviceIntervalS: [number, number]; parameterCovariance: Matrix | null }
  calibration: { profileId: string; sensorId: string; quantity: string; inputUnit: string; outputUnit: string; gain: number; offset: number; coefficientCovariance: Matrix | null; validReferenceIntervalS: [number, number]; indicatedRange: [number, number] }
  samples: { id: string; sourceObservationId: string; deviceTimeS: number | null; arrivalReferenceS: number; rawValue: number | null; indicatedValue: number | null }[]
  joint: { order: string[]; units: string[]; matrix: Matrix | null; policy: "DECLARED_FULL_JOINT" | "UNKNOWN"; sourceObservationIds: string[] }
  window: { startS: number; periodS: number; receivedByS: number; decisionTimeS: number; maximumLatencyS: number; timePolicy: "NOMINAL_GRID_STATIONARY_HOLD" }
  features: { id: string; coefficients: number[] }[]
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const LIMIT = 1e20
const declaration = CALIBRATED_WINDOW_TRANSFORMATIONS["measurement.calibrated-window"]
type ObjectValue = Record<string, unknown>

/** One local conditional calculation. All times are declared relative seconds, never an inferred UTC conversion. */
export function executeCalibratedWindow(payload: unknown) {
  inspectJson(payload)
  const r = object(structuredClone(payload))
  exact(r, ["contract", "tenantId", "operationId", "inputObservationIds", "source", "sensorId", "quantity", "frame", "inputUnit", "outputUnit", "clock", "calibration", "samples", "joint", "window", "features"])
  if (r.contract !== declaration.inputSchema || typeof r.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(r.tenantId)) fail("Invalid calibrated-window tenant or contract.")
  for (const key of ["operationId", "sensorId", "quantity", "frame", "inputUnit", "outputUnit"]) identifier(r[key])
  const inputs = identifiers(r.inputObservationIds), source = object(r.source)
  exact(source, ["sourceObservationIds", "partial", "conflictsWith"])
  if (typeof source.partial !== "boolean") fail("Source partiality must be declared.")
  const sourceRefs = identifiers(source.sourceObservationIds), conflicts = identifiers(source.conflictsWith, true)
  const refs = [...new Set([...sourceRefs, ...conflicts])].sort()
  if (!same([...inputs].sort(), refs)) fail("Input references must equal the complete source/conflict union.")
  const reasons: string[] = []
  if (source.partial) reasons.push("source-declared-partial")
  if (conflicts.length) reasons.push("source-declared-conflicts")

  const clock = object(r.clock), calibration = object(r.calibration), window = object(r.window)
  exact(clock, ["modelId", "sourceClock", "referenceClock", "deviceOriginS", "referenceOriginS", "skew", "offsetS", "validDeviceIntervalS", "parameterCovariance"])
  for (const key of ["modelId", "sourceClock", "referenceClock"]) identifier(clock[key])
  const deviceOrigin = number(clock.deviceOriginS), referenceOrigin = number(clock.referenceOriginS), skew = number(clock.skew), clockOffset = number(clock.offsetS)
  if (skew <= 0) fail("Clock skew must be positive.")
  const deviceInterval = interval(clock.validDeviceIntervalS), clockParameters = covariance(clock.parameterCovariance, 2)
  exact(calibration, ["profileId", "sensorId", "quantity", "inputUnit", "outputUnit", "gain", "offset", "coefficientCovariance", "validReferenceIntervalS", "indicatedRange"])
  identifier(calibration.profileId)
  for (const key of ["sensorId", "quantity", "inputUnit", "outputUnit"]) if (calibration[key] !== r[key]) fail("Every sample must share the exact calibration sensor, quantity and unit declarations.")
  const gain = number(calibration.gain), offset = number(calibration.offset), coefficients = covariance(calibration.coefficientCovariance, 2)
  const calibrationInterval = interval(calibration.validReferenceIntervalS), indicatedRange = interval(calibration.indicatedRange)
  exact(window, ["startS", "periodS", "receivedByS", "decisionTimeS", "maximumLatencyS", "timePolicy"])
  const start = number(window.startS), period = number(window.periodS), cutoff = number(window.receivedByS), decision = number(window.decisionTimeS), latency = number(window.maximumLatencyS)
  if (window.timePolicy !== "NOMINAL_GRID_STATIONARY_HOLD" || period <= 0 || latency < 0 || cutoff > decision) fail("Invalid causal window or stationary time policy.")

  const sampleRows = list(r.samples, 1, 16), sampleIds = new Set<string>(), mappedTimes: (number | null)[] = [], values: (number | null)[] = [], rawTimes: (number | null)[] = [], indications: (number | null)[] = []
  const samples = sampleRows.map((raw, index) => {
    const row = object(raw)
    exact(row, ["id", "sourceObservationId", "deviceTimeS", "arrivalReferenceS", "rawValue", "indicatedValue"])
    const id = identifier(row.id), sourceId = identifier(row.sourceObservationId)
    if (sampleIds.has(id) || !sourceRefs.includes(sourceId)) fail("Samples require distinct identities and exact retained source membership.")
    sampleIds.add(id)
    const deviceTime = nullable(row.deviceTimeS), arrival = number(row.arrivalReferenceS), rawValue = nullable(row.rawValue), indication = nullable(row.indicatedValue)
    rawTimes.push(deviceTime); indications.push(indication)
    const expectedTime = sum([[start], [index, period]])
    if (index > 0 && expectedTime <= sum([[start], [index - 1, period]])) fail("Nominal window grid lost its distinct sample spacing.")
    if (arrival > cutoff) fail("Sample arrival exceeds the causal received-by cutoff.")
    let mappedTime: number | null = null, corrected: number | null = null
    if (deviceTime === null) reasons.push(`sample-${index}-device-time-unobserved`)
    else if (deviceTime < deviceInterval[0] || deviceTime > deviceInterval[1]) reasons.push(`sample-${index}-clock-outside-validity`)
    else {
      const delta = sum([[skew, deviceTime], [-skew, deviceOrigin], [clockOffset]])
      mappedTime = sum([[referenceOrigin], [delta]])
      const recovered = mappedTime - referenceOrigin
      if ((referenceOrigin - (mappedTime - recovered)) + (delta - recovered) !== 0) fail("Nominal clock origin addition loses sample time precision.")
      if (mappedTime !== expectedTime) fail("Mapped sample times must match the complete declared nominal window grid.")
      if (arrival < mappedTime || sum([[arrival], [-mappedTime]]) > latency) fail("Sample arrival violates the causal event/latency bound.")
    }
    if (rawValue === null) reasons.push(`sample-${index}-raw-value-unobserved`)
    if (indication === null) reasons.push(`sample-${index}-indicated-value-unobserved`)
    else if (indication < indicatedRange[0] || indication > indicatedRange[1]) reasons.push(`sample-${index}-indication-outside-validity`)
    else if (mappedTime !== null) {
      if (mappedTime < calibrationInterval[0] || mappedTime >= calibrationInterval[1]) reasons.push(`sample-${index}-calibration-outside-half-open-validity`)
      else corrected = sum([[gain, indication], [offset]])
    }
    mappedTimes.push(mappedTime); values.push(corrected)
    return { id, sourceObservationId: sourceId, deviceTimeS: deviceTime, arrivalReferenceS: arrival, rawValue, indicatedValue: indication }
  })
  const n = samples.length, size = 2 * n + 4, end = sum([[start], [n, period]])
  if (end <= sum([[start], [n - 1, period]]) || end > cutoff) fail("Half-open window must end after its final sample and by the causal cutoff.")
  const inputOrder = [...samples.map(s => `device-time:${s.id}`), "clock-skew", "clock-offset", ...samples.map(s => `indicated:${s.id}`), "calibration-gain", "calibration-offset"]
  const inputUnits = [...samples.map(() => "s"), "1", "s", ...samples.map(() => r.inputUnit as string), `${r.outputUnit}/${r.inputUnit}`, r.outputUnit as string]
  const jointValues = [...rawTimes, skew, clockOffset, ...indications, gain, offset]
  const joint = object(r.joint)
  exact(joint, ["order", "units", "matrix", "policy", "sourceObservationIds"])
  if (!same(joint.order, inputOrder) || !same(joint.units, inputUnits)) fail("Joint covariance axes and mixed-unit order must exactly match raw times, clock parameters, indicated values and shared calibration parameters.")
  if (identifiers(joint.sourceObservationIds).some(id => !sourceRefs.includes(id))) fail("Joint covariance evidence lies outside retained source membership.")
  if (joint.policy !== "DECLARED_FULL_JOINT" && joint.policy !== "UNKNOWN") fail("Declare full joint covariance or UNKNOWN; no independence is inferred.")
  if ((joint.policy === "UNKNOWN") !== (joint.matrix === null)) fail("Unknown joint covariance must remain null, and a full joint declaration requires its matrix.")
  const inputCovariance = covariance(joint.matrix, size)
  if (!inputCovariance) reasons.push("joint-covariance-unobserved")
  else {
    if (!clockParameters || !coefficients) fail("Known joint covariance requires both pinned parameter covariance blocks.")
    if (!same(inputCovariance.slice(n, n + 2).map(row => row.slice(n, n + 2)), clockParameters)
      || !same(inputCovariance.slice(-2).map(row => row.slice(-2)), coefficients)) fail("Joint covariance parameter blocks differ from the declared clock or calibration profile.")
  }
  const featureIds = new Set<string>()
  const features = list(r.features, 1, 8).map(raw => {
    const f = object(raw); exact(f, ["id", "coefficients"])
    const id = identifier(f.id)
    if (featureIds.has(id)) fail("Feature identities must be distinct.")
    featureIds.add(id)
    return { id, coefficients: list(f.coefficients, n, n).map(value => { const v = number(value); if (Math.abs(v) > 1e6) fail("Feature coefficient exceeds the bounded linear model."); return v }) }
  })
  const completeNominalSupport = mappedTimes.every(v => v !== null) && values.every(v => v !== null)
  const featureValues = completeNominalSupport ? features.map(f => sum(f.coefficients.map((weight, i) => [weight, values[i]!]))) : null
  let jacobian: Matrix | null = null, outputCovariance: Matrix | null = null
  if (completeNominalSupport) {
    const timeRows = samples.map((_, i) => { const row = Array<number>(size).fill(0); row[i] = skew; row[n] = sum([[rawTimes[i]!], [-deviceOrigin]]); row[n + 1] = 1; return row })
    const valueRows = samples.map((_, i) => { const row = Array<number>(size).fill(0); row[n + 2 + i] = gain; row[2 * n + 2] = indications[i]!; row[2 * n + 3] = 1; return row })
    const featureRows = features.map(f => Array.from({ length: size }, (_, j) => sum(f.coefficients.map((weight, i) => [weight, valueRows[i][j]]))))
    jacobian = [...timeRows, ...valueRows, ...featureRows]
    if (inputCovariance) outputCovariance = propagateMeasurementCovariance(jacobian, inputCovariance)
  }
  const block = (row: number, rows: number, column: number, columns: number): Matrix | null => outputCovariance?.slice(row, row + rows).map(values => values.slice(column, column + columns)) ?? null
  const result = {
    clock, calibration, sensorId: r.sensorId, quantity: r.quantity, frame: r.frame,
    window: { ...window, endS: end, convention: "HALF_OPEN" as const }, samples,
    inputOrder, inputUnits, jointValues, inputJointCovariance: inputCovariance, covarianceDeclaration: joint,
    mappedTimesS: mappedTimes, calibratedValues: values, features, featureValues,
    jointOutputOrder: [...samples.map(s => `mapped-time:${s.id}`), ...samples.map(s => `calibrated:${s.id}`), ...features.map(f => `feature:${f.id}`)],
    jointOutputUnits: [...samples.map(() => "s"), ...samples.map(() => r.outputUnit), ...features.map(() => r.outputUnit)],
    jointJacobian: jacobian, jointOutputCovariance: outputCovariance,
    timeCovariance: block(0, n, 0, n), calibratedCovariance: block(n, n, n, n), featureCovariance: block(2 * n, features.length, 2 * n, features.length),
    timeValueCrossCovariance: block(0, n, n, n), timeFeatureCrossCovariance: block(0, n, 2 * n, features.length),
    approximation: "FIRST_ORDER_JOINT_PARAMETER_PROPAGATION" as const,
    timeUncertaintyPolicy: "RETAINED_NO_TIME_TO_VALUE_COUPLING_UNDER_DECLARED_STATIONARY_HOLD" as const,
    rawJointParameterCovariancePropagated: outputCovariance !== null, missingSamplesImputed: false, stateUpdateApplied: false,
  }
  const body = {
    contract: declaration.outputSchema, tenantId: r.tenantId, operationId: r.operationId as string, methodVersion: declaration.version,
    inputDigest: digest(payload), status: (reasons.length ? "HELD" : "COMPUTED") as "HELD" | "COMPUTED", reasons, partial: reasons.length > 0, result,
    sourceObservationIds: refs, standing: "UNADMITTED" as const, authoritative: false as const, executionAuthorized: false as const,
    sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const,
    limitations: [
      "Full supplied mixed-unit covariance preserves shared clock/calibration and cross-time/time-value terms; no independence or missing contribution is inferred.",
      "Joint affine parameter propagation is first order. It is not an exact nonlinear product distribution or an empirically calibrated uncertainty model.",
      "Applicability and causality are checked on the declared nominal grid only. Uncertain event times do not establish a physical support interval or a dynamic time-to-value error model.",
      "Features assume the explicitly declared stationary hold. This operation makes no prior/state update, interpolation, resampling or implicit unit/frame/clock conversion.",
      "Exact supplied-binary64 dyadic products and PSD checks precede rounded outputs; nonzero underflow, overflow or invalid output covariance refuses instead of manufacturing certainty.",
      "Source references, computed values and matching hashes do not establish measurement authenticity, independent validation, operational admission or equipment authority.",
    ],
  }
  if (Buffer.byteLength(canonical(body)) > 256 * 1024) fail("Calibrated window output exceeds its 256KiB bound.")
  return { ...body, contentDigest: digest(body) }
}

function fail(message: string): never { throw new FoundationError("calibrated-window-invalid", message) }
function object(value: unknown): ObjectValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected a plain JSON object."); return value as ObjectValue }
function exact(value: ObjectValue, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail("Unexpected or absent versioned calibrated-window field.") }
function number(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > LIMIT || Object.is(value, -0)) fail("Expected a finite nonnegative-zero number within +/-1e20."); return value }
function nullable(value: unknown): number | null { return value === null ? null : number(value) }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail(`Array length must be ${min}..${max}.`); return value }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("Invalid bounded identity or unit token."); return value }
function identifiers(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 32).map(identifier); if (new Set(ids).size !== ids.length) fail("Duplicate source identities."); return ids }
function interval(value: unknown): [number, number] { const values = list(value, 2, 2).map(number); if (values[0] >= values[1]) fail("Declared applicability interval must increase."); return values as [number, number] }
function covariance(value: unknown, size: number): Matrix | null { if (value === null) return null; const matrix = list(value, size, size).map(row => list(row, size, size).map(number)); assertExactMeasurementCovariance(matrix); return matrix }
function same(a: unknown, b: unknown): boolean { return canonical(a) === canonical(b) }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function inspectJson(value: unknown): void {
  let nodes = 0
  const seen = new Set<object>()
  const visit = (current: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("Calibrated window exceeds JSON structural bounds.")
    if (current === null || typeof current === "boolean") return
    if (typeof current === "number") { number(current); return }
    if (typeof current === "string") { if (Buffer.byteLength(current) > 60 * 1024) fail("String exceeds JSON byte limit."); return }
    if (!current || typeof current !== "object" || seen.has(current)) fail("Only finite acyclic plain JSON is accepted.")
    if (!Array.isArray(current) && ![Object.prototype, null].includes(Object.getPrototypeOf(current))) fail("Only plain JSON objects are accepted.")
    seen.add(current)
    const keys = Reflect.ownKeys(current), descriptors = Object.getOwnPropertyDescriptors(current)
    if (keys.length > 4097 || keys.some(key => typeof key !== "string")) fail("JSON keys exceed structural bounds.")
    if (Array.isArray(current) && (current.length > 4096 || Object.keys(current).length !== current.length || Object.keys(current).some((key, i) => key !== String(i)))) fail("Sparse or decorated arrays are refused.")
    for (const key of keys as string[]) {
      if (Array.isArray(current) && key === "length") continue
      const descriptor = descriptors[key]
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) fail("JSON accessors and hidden fields are refused.")
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe JSON key.")
      visit(descriptor.value, depth + 1)
    }
    seen.delete(current)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Calibrated window exceeds the retained 60KiB request bound.")
}
