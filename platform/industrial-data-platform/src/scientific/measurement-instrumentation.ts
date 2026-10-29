import { FoundationError, hashCanonical } from "../foundation/canonical"

export const MEASUREMENT_TRANSFORMATIONS = {
  "measurement.clock-affine": { version: "measurement.clock-affine.v1", entrypoint: "src/scientific/measurement-instrumentation.ts", inputSchema: "measurement.clock-affine.request.v1", outputSchema: "measurement.clock-affine.receipt.v1" },
  "measurement.calibration-affine": { version: "measurement.calibration-affine.v1", entrypoint: "src/scientific/measurement-instrumentation.ts", inputSchema: "measurement.calibration-affine.request.v1", outputSchema: "measurement.calibration-affine.receipt.v1" },
  "measurement.streaming-linear": { version: "measurement.streaming-linear.v1", entrypoint: "src/scientific/measurement-instrumentation.ts", inputSchema: "measurement.streaming-linear.request.v1", outputSchema: "measurement.streaming-linear.receipt.v1" },
  "measurement.reservoir-linear": { version: "measurement.reservoir-linear.v1", entrypoint: "src/scientific/measurement-instrumentation.ts", inputSchema: "measurement.reservoir-linear.request.v1", outputSchema: "measurement.reservoir-linear.receipt.v1" },
} as const

type RecordValue = Record<string, unknown>
type Matrix = number[][]
type Source = { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Base = { tenantId: string; operationId: string; inputObservationIds: string[]; source: Source }
export type ClockAffineRequest = Base & {
  contract: "measurement.clock-affine.request.v1"
  model: { sourceClock: string; referenceClock: string; deviceOriginS: number; referenceOriginS: number; validDeviceIntervalS: [number, number] }
  /** Ordered [device_time_s, skew_1, offset_s]; covariance uses the same mixed-unit order. */
  jointValues: [number | null, number | null, number | null]; jointCovariance: Matrix | null
}
export type CalibrationAffineRequest = Base & {
  contract: "measurement.calibration-affine.request.v1"
  profile: { profileId: string; sensorId: string; quantity: string; inputUnit: string; outputUnit: string; validAcquisitionIntervalS: [number, number]; indicatedRange: [number, number]; gain: number; offset: number; coefficientCovariance: Matrix | null }
  acquisitionTimeS: number; sensorId: string; quantity: string; inputUnit: string; outputUnit: string
  rawValue: number | null
  /** Ordered [indicated_value, gain, offset]; coefficient covariance is [gain,offset]. */
  jointValues: [number | null, number | null, number | null]; jointCovariance: Matrix | null
}
export type StreamingLinearRequest = Base & {
  contract: "measurement.streaming-linear.request.v1"; clock: string; frame: string; unit: string
  startS: number; periodS: number; receivedByS: number; decisionTimeS: number; maximumLatencyS: number
  samples: { timeS: number; arrivalS: number; value: number | null }[]
  jointCovariance: Matrix | null
  features: { id: string; coefficients: number[] }[]
}
export type ReservoirLinearRequest = Base & {
  contract: "measurement.reservoir-linear.request.v1"; clock: string; sampleTimeS: number; arrivalTimeS: number
  unit: "kg"; reservoirIds: [string, string]; priorValues: [number | null, number | null]; measurementValues: [number | null, number | null]
  /** Full covariance of [prior_error_0,prior_error_1,measurement_error_0,measurement_error_1]. No independence is inferred. */
  jointCovariance: Matrix | null
}
export type MeasurementInstrumentationRequest = ClockAffineRequest | CalibrationAffineRequest | StreamingLinearRequest | ReservoirLinearRequest
export type MeasurementInstrumentationReceipt = {
  contract: string; tenantId: string; operationId: string; methodVersion: string; inputDigest: string
  status: "COMPUTED" | "HELD"; reasons: string[]; partial: boolean; result: RecordValue
  sourceObservationIds: string[]; standing: "UNADMITTED"; authoritative: false; sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false; executionAuthorized: false; limitations: string[]; contentDigest: string
}
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
function fail(message: string): never { throw new FoundationError("measurement-instrumentation-invalid", message) }

/** Original bounded, synchronous numerical operators. No donor library, sensor, network or controller is invoked. */
export function executeMeasurementInstrumentation(payload: unknown): MeasurementInstrumentationReceipt {
  inspect(payload)
  const request = object(structuredClone(payload))
  const declaration = Object.values(MEASUREMENT_TRANSFORMATIONS).find((entry) => entry.inputSchema === request.contract)
  if (!declaration) fail("Unsupported measurement contract.")
  const common = ["contract", "tenantId", "operationId", "inputObservationIds", "source"]
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenantId.")
  id(request.operationId); const inputs = ids(request.inputObservationIds)
  const source = object(request.source); exact(source, ["sourceObservationIds", "partial", "conflictsWith"])
  const refs = ids(source.sourceObservationIds), conflicts = ids(source.conflictsWith, true)
  if (typeof source.partial !== "boolean") fail("source.partial must be explicit.")
  const sourceUnion = [...new Set([...refs, ...conflicts])].sort()
  if (JSON.stringify([...inputs].sort()) !== JSON.stringify(sourceUnion)) fail("inputObservationIds must exactly equal the declared source union.")
  const reasons: string[] = []
  if (source.partial) reasons.push("source-declared-partial")
  if (conflicts.length) reasons.push("source-declared-conflicts")
  let result: RecordValue
  switch (request.contract) {
    case "measurement.clock-affine.request.v1": {
      exact(request, [...common, "model", "jointValues", "jointCovariance"])
      const model = object(request.model); exact(model, ["sourceClock", "referenceClock", "deviceOriginS", "referenceOriginS", "validDeviceIntervalS"])
      id(model.sourceClock); id(model.referenceClock); const origin = num(model.deviceOriginS), reference = num(model.referenceOriginS), interval = range(model.validDeviceIntervalS)
      const values = nullableVector(request.jointValues, 3), covariance = matrix(request.jointCovariance, 3)
      const [time, skew, offset] = values
      if (skew !== null && skew <= 0) fail("Clock skew must be positive.")
      if (time !== null && (time < interval[0] || time > interval[1])) reasons.push("device-time-outside-model-validity")
      if (values.includes(null)) reasons.push("joint-value-unobserved")
      if (!covariance) reasons.push("joint-covariance-unobserved")
      const available = !values.includes(null) && !reasons.includes("device-time-outside-model-validity")
      const delta = available ? sumProducts([[skew!, sumProducts([[time!], [-origin]])], [offset!]]) : null
      const jacobian = available ? [[skew!, sumProducts([[time!], [-origin]]), 1]] : null
      result = { model, inputOrder: ["device_time_s", "skew_1", "offset_s"], jointValues: values, jointCovariance: covariance, referenceClock: model.referenceClock, time: { referenceOriginS: reference, deltaS: delta, convenienceSumS: delta === null ? null : sumProducts([[reference], [delta]]) }, jacobian, covarianceS2: jacobian && covariance ? propagate(jacobian, covariance) : null, approximation: "FIRST_ORDER_JOINT_PARAMETER_PROPAGATION", utcConversionApplied: false }
      break
    }
    case "measurement.calibration-affine.request.v1": {
      exact(request, [...common, "profile", "acquisitionTimeS", "sensorId", "quantity", "inputUnit", "outputUnit", "rawValue", "jointValues", "jointCovariance"])
      const profile = object(request.profile); exact(profile, ["profileId", "sensorId", "quantity", "inputUnit", "outputUnit", "validAcquisitionIntervalS", "indicatedRange", "gain", "offset", "coefficientCovariance"])
      for (const key of ["profileId", "sensorId", "quantity", "inputUnit", "outputUnit"]) id(profile[key])
      for (const key of ["sensorId", "quantity", "inputUnit", "outputUnit"]) { id(request[key]); if (profile[key] !== request[key]) reasons.push(`profile-${key}-mismatch`) }
      const acquisition = num(request.acquisitionTimeS), interval = range(profile.validAcquisitionIntervalS), indicationRange = range(profile.indicatedRange)
      if (acquisition < interval[0] || acquisition >= interval[1]) reasons.push("acquisition-outside-profile-half-open-validity")
      if (nullable(request.rawValue) === null) reasons.push("raw-value-unobserved")
      const values = nullableVector(request.jointValues, 3), covariance = matrix(request.jointCovariance, 3), coefficients = matrix(profile.coefficientCovariance, 2)
      if (covariance && !coefficients) fail("Known joint covariance requires pinned coefficient covariance.")
      if (covariance && coefficients && coefficients.some((row, i) => row.some((value, j) => value !== covariance[i + 1][j + 1]))) fail("Joint coefficient block differs from pinned profile covariance.")
      const [indicated, gain, offset] = values
      const profileGain = num(profile.gain), profileOffset = num(profile.offset)
      if ((gain !== null && gain !== profileGain) || (offset !== null && offset !== profileOffset)) fail("Joint parameter values differ from pinned calibration profile.")
      if (indicated !== null && (indicated < indicationRange[0] || indicated > indicationRange[1])) reasons.push("indication-outside-profile-range")
      if (values.includes(null)) reasons.push("joint-value-unobserved")
      if (!covariance) reasons.push("joint-covariance-unobserved")
      const applicable = !values.includes(null) && !reasons.some((reason) => reason.startsWith("profile-") || reason.includes("outside-"))
      const jacobian = applicable ? [[gain!, indicated!, 1]] : null
      result = { profile, rawValue: request.rawValue, inputOrder: ["indicated_value", "gain", "offset"], jointValues: values, jointCovariance: covariance, correctedValue: applicable ? sumProducts([[gain!, indicated!], [offset!]]) : null, outputUnit: request.outputUnit, inputUnits: [request.inputUnit, `${request.outputUnit}/${request.inputUnit}`, request.outputUnit], jacobian, correctedCovariance: jacobian && covariance ? propagate(jacobian, covariance) : null, approximation: "FIRST_ORDER_JOINT_PARAMETER_PROPAGATION", traceabilityVerified: false }
      break
    }
    case "measurement.streaming-linear.request.v1": {
      exact(request, [...common, "clock", "frame", "unit", "startS", "periodS", "receivedByS", "decisionTimeS", "maximumLatencyS", "samples", "jointCovariance", "features"])
      id(request.clock); id(request.frame); id(request.unit)
      const start = num(request.startS), period = num(request.periodS), cutoff = num(request.receivedByS), decision = num(request.decisionTimeS), latency = num(request.maximumLatencyS)
      if (period <= 0 || latency < 0 || cutoff > decision) fail("Invalid causal window bounds.")
      const samples = array(request.samples, 1, 16).map((entry, index) => {
        const sample = object(entry); exact(sample, ["timeS", "arrivalS", "value"])
        const time = num(sample.timeS), arrival = num(sample.arrivalS), value = nullable(sample.value)
        if (index > 0 && time <= sumProducts([[start], [index - 1, period]])) fail("Regular grid precision collapsed or duplicated event times.")
        if (time !== sumProducts([[start], [index, period]])) fail("Samples must exactly match the declared regular grid in order.")
        if (arrival < time || arrival > cutoff || sumProducts([[arrival], [-time]]) > latency) fail("Samples violate the declared event/arrival/latency cutoff.")
        return { timeS: time, arrivalS: arrival, value }
      })
      const end = sumProducts([[start], [samples.length, period]])
      if (end <= start || end > cutoff) fail("Half-open support must end by receivedByS without collapsed grid precision.")
      const featureIds = new Set<string>()
      const features = array(request.features, 1, 8).map((entry) => {
        const feature = object(entry); exact(feature, ["id", "coefficients"]); const name = id(feature.id)
        if (featureIds.has(name)) fail("Duplicate feature id."); featureIds.add(name)
        return { id: name, coefficients: vector(feature.coefficients, samples.length) }
      })
      const covariance = matrix(request.jointCovariance, samples.length), missing = samples.some((sample) => sample.value === null)
      if (missing) reasons.push("sample-value-unobserved")
      if (!covariance) reasons.push("joint-covariance-unobserved")
      const jacobian = features.map((feature) => feature.coefficients)
      result = { clock: request.clock, frame: request.frame, unit: request.unit, support: { startS: start, endS: end, convention: "HALF_OPEN" }, receivedByS: cutoff, decisionTimeS: decision, samples, features, jointCovariance: covariance, featureValues: missing ? null : jacobian.map((row) => sumProducts(row.map((weight, index) => [weight, samples[index].value!]))), featureCovariance: !missing && covariance ? propagate(jacobian, covariance) : null, approximation: "EXACT_LINEAR_MODEL_WITH_BINARY64_OUTPUT", missingSamplesImputed: false }
      break
    }
    case "measurement.reservoir-linear.request.v1": {
      exact(request, [...common, "clock", "sampleTimeS", "arrivalTimeS", "unit", "reservoirIds", "priorValues", "measurementValues", "jointCovariance"])
      id(request.clock); const sample = num(request.sampleTimeS), arrival = num(request.arrivalTimeS)
      if (arrival < sample || request.unit !== "kg") fail("Reservoir snapshot requires causal calibrated kg observations.")
      const reservoirs = ids(request.reservoirIds); if (reservoirs.length !== 2) fail("Exactly two distinct reservoir IDs required.")
      const prior = nullableVector(request.priorValues, 2), measured = nullableVector(request.measurementValues, 2), covariance = matrix(request.jointCovariance, 4)
      if ([...prior, ...measured].some((value) => value !== null && value < 0)) fail("Reservoir masses must be nonnegative.")
      if (prior.includes(null)) reasons.push("prior-state-unobserved")
      if (measured.includes(null)) reasons.push("measurement-channel-unobserved")
      if (!covariance) reasons.push("joint-covariance-unobserved")
      const observed = measured.flatMap((value, i) => value === null ? [] : [i])
      let posterior: number[] | null = null, posteriorCovariance: Matrix | null = null, gain: Matrix | null = null, innovation: number[] | null = null, innovationCovariance: Matrix | null = null
      if (!prior.includes(null) && covariance && observed.length) {
        const h = observed.map((i) => Array.from({ length: 4 }, (_, j) => j === i ? -1 : j === i + 2 ? 1 : 0))
        const s = propagate(h, covariance); innovationCovariance = s
        const inverse = invertPositive(s)
        if (!inverse) reasons.push("innovation-covariance-singular-no-pseudoinverse")
        else {
          const pMinusC = [0, 1].map((i) => observed.map((j) => sumProducts([[covariance[i][j]], [-covariance[i][j + 2]]])))
          gain = pMinusC.map((row) => inverse[0].map((_, j) => sumProducts(row.map((value, k) => [value, inverse[k][j]]))))
          innovation = observed.map((j) => sumProducts([[measured[j]!], [-prior[j]!]]))
          posterior = prior.map((value, i) => sumProducts([[value!], ...gain![i].map((weight, j) => [weight, innovation![j]])]))
          const linear = gain.map((row, i) => Array.from({ length: 4 }, (_, j) => j < 2 ? sumProducts([[i === j ? 1 : 0], ...observed.flatMap((o, k) => o === j ? [[-row[k]]] : [])]) : (observed.includes(j - 2) ? row[observed.indexOf(j - 2)] : 0)))
          posteriorCovariance = propagate(linear, covariance)
          if (posterior.some((value) => value < 0)) { reasons.push("linear-estimate-outside-nonnegative-domain"); posterior = null; posteriorCovariance = null }
        }
      } else if (!observed.length) reasons.push("no-measurement-channel-observed")
      result = { clock: request.clock, sampleTimeS: sample, arrivalTimeS: arrival, unit: "kg", reservoirIds: reservoirs, inputOrder: ["prior_error_0", "prior_error_1", "measurement_error_0", "measurement_error_1"], priorValues: prior, measurementValues: measured, jointCovariance: covariance, observedChannels: observed, innovation, innovationCovariance, gain, posteriorValues: posterior, posteriorCovariance, totalConstraintApplied: false, temporalPredictionApplied: false, faultAttribution: "NOT_ESTABLISHED" }
      break
    }
    default: return fail("Unsupported measurement contract.")
  }
  const body = { contract: declaration!.outputSchema, tenantId: request.tenantId as string, operationId: request.operationId as string, methodVersion: declaration!.version, inputDigest: `sha256:${hashCanonical(payload)}`, status: (reasons.length ? "HELD" : "COMPUTED") as "HELD" | "COMPUTED", reasons, partial: reasons.length > 0, result, sourceObservationIds: sourceUnion, standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const, limitations: ["Declared source references are not verified measurement support or calibrated traceability.", "Clock and calibration parameter propagation is first order; no probability distribution or independence is inferred.", "All covariance is supplied full joint covariance. Unknown covariance stays null; no sample-scatter estimate, jitter, clipping or pseudoinverse is applied.", "Binary64 covariance inputs are tested for positive semidefiniteness by exact dyadic fraction-free elimination; numerical outputs may be refused rather than repaired.", "A partial or conflicting source holds the receipt even when a conditional numerical result is available.", "One bounded local calculation; no physical action, live sensor, clock setting, temporal estimator, general CFD or external runtime."] }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function object(value: unknown): RecordValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected object."); return value as RecordValue }
function exact(value: RecordValue, keys: string[]): void { const actual = Object.keys(value); if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) fail("Object keys differ from versioned contract.") }
function num(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e100 || Object.is(value, -0)) fail("Expected finite number within +/-1e100; negative zero is unsupported."); return value }
function nullable(value: unknown): number | null { return value === null ? null : num(value) }
function array(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail(`Expected array length ${min}..${max}.`); return value as unknown[] }
function vector(value: unknown, n: number): number[] { return array(value, n, n).map(num) }
function nullableVector(value: unknown, n: number): (number | null)[] { return array(value, n, n).map(nullable) }
function range(value: unknown): [number, number] { const v = vector(value, 2); if (v[0] >= v[1]) fail("Range must be increasing."); return v as [number, number] }
function id(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("Invalid bounded identifier or unit token."); return value as string }
function ids(value: unknown, empty = false): string[] { const values = array(value, empty ? 0 : 1, 32).map(id); if (new Set(values).size !== values.length) fail("Duplicate identifiers."); return values }
function inspect(value: unknown): void {
  const tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  let nodes = 0, bytes = 0
  const seen = new Set<object>()
  const walk = (current: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("Request exceeds structural bounds.")
    if (current === null || typeof current === "boolean") { bytes += 5; return }
    if (typeof current === "number") { num(current); bytes += 32; return }
    if (typeof current === "string") { bytes += Buffer.byteLength(current, "utf8") + 2; if (bytes > 60 * 1024) fail("Request exceeds 60KiB."); return }
    if (typeof current !== "object" || seen.has(current)) fail("Only acyclic plain JSON is accepted.")
    seen.add(current)
    if (Array.isArray(current) && current.length > 4096) fail("Array exceeds structural bounds.")
    const ownKeys = Reflect.ownKeys(current)
    if (ownKeys.length > 4097) fail("Object exceeds structural bounds.")
    const descriptors = Object.getOwnPropertyDescriptors(current)
    if (ownKeys.some((key) => typeof key !== "string")) fail("Symbol keys unsupported.")
    if (Array.isArray(current)) {
      if (current.length > 4096 || Object.keys(current).length !== current.length || Object.keys(current).some((key, i) => key !== String(i))) fail("Sparse or decorated arrays unsupported.")
      for (let i = 0; i < current.length; i++) { if (!descriptors[String(i)] || !("value" in descriptors[String(i)])) fail("Accessors unsupported."); walk(descriptors[String(i)].value, depth + 1) }
    } else {
      if (Object.getPrototypeOf(current) !== Object.prototype && Object.getPrototypeOf(current) !== null) fail("Plain JSON object required.")
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (!("value" in descriptor) || !descriptor.enumerable) fail("Accessors/nonenumerable properties unsupported.")
        bytes += Buffer.byteLength(key, "utf8") + 3
        if (key === "tenantId" && descriptor.value !== tenant) fail("Nested tenant differs from request tenant.")
        if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Reserved authority field.")
        if (key === "authoritative" && descriptor.value !== false) fail("Reserved authority field.")
        walk(descriptor.value, depth + 1)
      }
    }
    seen.delete(current)
  }
  walk(value, 0)
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 60 * 1024 || bytes > 60 * 1024) fail("Request exceeds 60KiB.")
}

// Standard binary64 decomposition, exact integer arithmetic and fraction-free PSD test.
// No tolerance floor can admit a tiny but indefinite covariance.
type Dyad = { n: bigint; e: number }
function dyad(value: number): Dyad {
  if (value === 0) return { n: BigInt(0), e: 0 }
  const data = new DataView(new ArrayBuffer(8)); data.setFloat64(0, value)
  const bits = data.getBigUint64(0), exponent = Number((bits >> BigInt(52)) & BigInt(2047)), fraction = bits & ((BigInt(1) << BigInt(52)) - BigInt(1))
  return { n: (bits >> BigInt(63) ? -BigInt(1) : BigInt(1)) * (exponent ? fraction + (BigInt(1) << BigInt(52)) : fraction), e: exponent ? exponent - 1075 : -1074 }
}
function rounded(value: Dyad): number {
  if (value.n === BigInt(0)) return 0
  const sign = value.n < BigInt(0) ? -1 : 1, magnitude = value.n < BigInt(0) ? -value.n : value.n
  const bits = magnitude.toString(2).length, shift = Math.max(bits - 53, -1074 - value.e, 0)
  let significand = magnitude >> BigInt(shift)
  if (shift) { const remainder = magnitude - (significand << BigInt(shift)), half = BigInt(1) << BigInt(shift - 1); if (remainder > half || (remainder === half && (significand & BigInt(1)) === BigInt(1))) significand++ }
  const answer = sign * Number(significand) * 2 ** (value.e + shift)
  if (!Number.isFinite(answer) || answer === 0) fail("Nonzero numerical result underflowed or overflowed binary64.")
  return answer
}
function sumProducts(terms: number[][]): number {
  const products = terms.map((term) => term.reduce<Dyad>((acc, value) => { const d = dyad(value); return { n: acc.n * d.n, e: acc.e + d.e } }, { n: BigInt(1), e: 0 })).filter((value) => value.n !== BigInt(0))
  if (!products.length) return 0
  const e = Math.min(...products.map((value) => value.e))
  return rounded({ n: products.reduce((sum, value) => sum + (value.n << BigInt(value.e - e)), BigInt(0)), e })
}
function matrix(value: unknown, n: number): Matrix | null {
  if (value === null) return null
  const rows = array(value, n, n).map((row) => vector(row, n)); checkPsd(rows); return rows
}
function checkPsd(rows: Matrix): void {
  const n = rows.length
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (rows[i][j] !== rows[j][i]) fail("Covariance must be exactly symmetric.")
  const entries = rows.flat().map(dyad), nonzero = entries.filter((value) => value.n !== BigInt(0))
  if (!nonzero.length) return
  const exponent = Math.min(...nonzero.map((value) => value.e))
  const a = rows.map((row) => row.map((value) => { const d = dyad(value); return d.n === BigInt(0) ? BigInt(0) : d.n << BigInt(d.e - exponent) }))
  let previous = BigInt(1)
  for (let k = 0; k < n; k++) {
    const pivot = a[k][k]
    if (pivot < BigInt(0)) fail("Covariance is indefinite.")
    if (!pivot) { if (a[k].slice(k + 1).some((entry) => entry !== BigInt(0))) fail("Zero-variance covariance coordinate has nonzero cross terms."); continue }
    for (let i = k + 1; i < n; i++) for (let j = i; j < n; j++) {
      const numerator = pivot * a[i][j] - a[i][k] * a[k][j]
      if (numerator % previous !== BigInt(0)) fail("Exact covariance elimination failed.")
      a[i][j] = numerator / previous; a[j][i] = a[i][j]
    }
    for (let i = k + 1; i < n; i++) { a[i][k] = BigInt(0); a[k][i] = BigInt(0) }
    previous = pivot
  }
}
function propagate(jacobian: Matrix, covariance: Matrix): Matrix {
  const result = jacobian.map((left) => jacobian.map((right) => sumProducts(left.flatMap((l, i) => right.map((r, j) => [l, covariance[i][j], r])))))
  checkPsd(result); return result
}
function invertPositive(s: Matrix): Matrix | null {
  if (s.length === 1) { if (s[0][0] <= 0) return null; const v = quotient(1, s[0][0]); if (!Number.isFinite(v) || v === 0) fail("Innovation inversion overflow/underflow."); return [[v]] }
  const determinant = sumProducts([[s[0][0], s[1][1]], [-s[0][1], s[1][0]]])
  if (determinant <= 0) return null
  const out = [[quotient(s[1][1], determinant), quotient(-s[0][1], determinant)], [quotient(-s[1][0], determinant), quotient(s[0][0], determinant)]]
  if (out.flat().some((value) => !Number.isFinite(value))) fail("Innovation inversion overflow.")
  return out.map((row) => row.map((value) => value === 0 ? 0 : value))
}

function quotient(numerator: number, denominator: number): number {
  const result = numerator / denominator
  if (!Number.isFinite(result) || (numerator !== 0 && result === 0)) fail("Nonzero innovation inverse division underflowed or overflowed binary64.")
  return result === 0 ? 0 : result
}

// Shared bounded measurement math; callers validate their own versioned shapes.
export { checkPsd as assertExactMeasurementCovariance, propagate as propagateMeasurementCovariance, sumProducts as exactMeasurementSumProducts }
