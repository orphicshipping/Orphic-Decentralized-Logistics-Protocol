import assert from "node:assert/strict"
import test from "node:test"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { hashCanonical } from "../src/foundation/canonical"
import { measurementInstrumentationRehearsalCases } from "../src/pilot/measurement-instrumentation-rehearsal"
import { executeMeasurementInstrumentation, type MeasurementInstrumentationRequest, type ClockAffineRequest, type CalibrationAffineRequest, type StreamingLinearRequest, type ReservoirLinearRequest } from "../src/scientific/measurement-instrumentation"
function request<T extends MeasurementInstrumentationRequest>(index: number): T { return structuredClone(measurementInstrumentationRehearsalCases()[index].payload) as T }
function near(actual: unknown, expected: number) { assert.equal(typeof actual, "number"); assert.ok(Math.abs(actual as number - expected) < 1e-12, `${actual} != ${expected}`) }

test("affine clock retains split origin/delta and all correlated parameter contributions", () => {
  const input = request<ClockAffineRequest>(0), copy = structuredClone(input), receipt = executeMeasurementInstrumentation(input)
  assert.deepEqual(receipt.result.time, { referenceOriginS: 1000, deltaS: 5, convenienceSumS: 1005 })
  assert.deepEqual(receipt.result.jacobian, [[2, 2, 1]])
  near((receipt.result.covarianceS2 as number[][])[0][0], 19.8)
  assert.equal(receipt.result.utcConversionApplied, false)
  assert.equal(receipt.status, "COMPUTED"); assert.deepEqual(input, copy)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false)
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.measurementSupportEstablished, false)
})

test("calibration preserves raw indication and correlated coefficient block, refusing profile mismatch", () => {
  const input = request<CalibrationAffineRequest>(1), output = executeMeasurementInstrumentation(input)
  assert.equal(output.result.correctedValue, 7)
  assert.equal(output.result.rawValue, 3)
  near((output.result.correctedCovariance as number[][])[0][0], 21.55)
  input.profile.coefficientCovariance![0][0] = 0.5
  assert.throws(() => executeMeasurementInstrumentation(input), /coefficient block/)
  input.profile.coefficientCovariance![0][0] = 0.25
  input.acquisitionTimeS = 100
  const held = executeMeasurementInstrumentation(input)
  assert.equal(held.status, "HELD"); assert.equal(held.result.correctedValue, null)
  assert.ok(held.reasons.includes("acquisition-outside-profile-half-open-validity"))
})

test("causal linear features propagate full common-mode covariance, not independent-sample variance", () => {
  const input = request<StreamingLinearRequest>(2), output = executeMeasurementInstrumentation(input)
  assert.deepEqual(output.result.featureValues, [5, 6])
  assert.deepEqual(output.result.featureCovariance, [[0.625, 0], [0, 1]])
  assert.deepEqual(output.result.support, { startS: 0, endS: 4, convention: "HALF_OPEN" })
  input.samples[1].arrivalS = 7
  assert.throws(() => executeMeasurementInstrumentation(input), /cutoff/)
  input.samples[1].arrivalS = 2; input.samples[1].timeS = 2
  assert.throws(() => executeMeasurementInstrumentation(input), /regular grid/)
})

test("two reservoir snapshot uses prior/measurement cross covariance without prediction or balance projection", () => {
  const input = request<ReservoirLinearRequest>(3), output = executeMeasurementInstrumentation(input)
  assert.deepEqual(output.result.posteriorValues, [42, 59])
  assert.deepEqual(output.result.posteriorCovariance, [[3, 0], [0, 6]])
  assert.deepEqual(output.result.gain, [[0.5, 0], [0, 0.5]])
  assert.deepEqual(output.result.innovationCovariance, [[4, 0], [0, 12]])
  assert.equal(output.result.totalConstraintApplied, false)
  assert.equal(output.result.temporalPredictionApplied, false)
  input.measurementValues[1] = null
  const partial = executeMeasurementInstrumentation(input)
  assert.equal(partial.status, "HELD")
  assert.deepEqual(partial.result.posteriorValues, [42, 60])
  assert.deepEqual(partial.result.posteriorCovariance, [[3, 0], [0, 9]])
  assert.deepEqual(partial.result.observedChannels, [0])
})

test("unknown values/covariance and conflicts stay explicit and hold outputs without imputation", () => {
  const clock = request<ClockAffineRequest>(0); clock.jointValues[0] = null
  const held = executeMeasurementInstrumentation(clock)
  assert.equal(held.status, "HELD"); assert.deepEqual(held.result.time, { referenceOriginS: 1000, deltaS: null, convenienceSumS: null })
  assert.equal(held.result.covarianceS2, null)
  const stream = request<StreamingLinearRequest>(2); stream.jointCovariance = null; stream.source.partial = true; stream.source.conflictsWith = ["obs-pilot-conflict"]; stream.inputObservationIds.push("obs-pilot-conflict")
  const partial = executeMeasurementInstrumentation(stream)
  assert.deepEqual(partial.result.featureValues, [5, 6]); assert.equal(partial.result.featureCovariance, null)
  assert.equal(partial.partial, true); assert.equal(partial.status, "HELD")
  stream.samples[0].value = null
  assert.equal(executeMeasurementInstrumentation(stream).result.featureValues, null)
})

test("exact PSD checks reject tiny correlated indefiniteness, accept singular PSD and zero coordinates", () => {
  for (const scale of [1e-12, 1e-100]) {
    const input = request<ClockAffineRequest>(0)
    input.jointCovariance = [[scale, 2 * scale, 0], [2 * scale, scale, 0], [0, 0, scale]]
    assert.throws(() => executeMeasurementInstrumentation(input), /indefinite/)
  }
  const input = request<ClockAffineRequest>(0)
  input.jointCovariance = [[0, 0, 0], [0, 1, 1], [0, 1, 1]]
  assert.deepEqual(executeMeasurementInstrumentation(input).result.covarianceS2, [[9]])
  input.jointCovariance[0][1] = 1e-100; input.jointCovariance[1][0] = 1e-100
  assert.throws(() => executeMeasurementInstrumentation(input), /Zero-variance/)
})

test("singular reservoir innovation is explicitly held without a pseudoinverse", () => {
  const input = request<ReservoirLinearRequest>(3)
  input.jointCovariance = [[1, 0, 1, 0], [0, 1, 0, 1], [1, 0, 1, 0], [0, 1, 0, 1]]
  const held = executeMeasurementInstrumentation(input)
  assert.equal(held.status, "HELD"); assert.equal(held.result.posteriorValues, null)
  assert.ok(held.reasons.includes("innovation-covariance-singular-no-pseudoinverse"))
})

test("bounded JSON, exact lineage, sparse arrays/accessors and authority escalation are refused", () => {
  const input = request<ClockAffineRequest>(0)
  assert.throws(() => executeMeasurementInstrumentation({ ...input, inputObservationIds: ["obs-other"] }), /source union/)
  assert.throws(() => executeMeasurementInstrumentation({ ...input, source: { ...input.source, authoritative: true } }), /authority/)
  assert.throws(() => executeMeasurementInstrumentation({ ...input, operationId: "x".repeat(70000) }), /60KiB/)
  const sparse = request<ClockAffineRequest>(0); delete (sparse.jointValues as (number | null | undefined)[])[0]
  assert.throws(() => executeMeasurementInstrumentation(sparse), /Sparse/)
  const getter = Object.defineProperty({}, "contract", { enumerable: true, get() { throw new Error("getter executed") } })
  assert.throws(() => executeMeasurementInstrumentation(getter), /Accessors/)
  const wrong = request<ClockAffineRequest>(0); wrong.jointCovariance![0][1] += 1e-10
  assert.throws(() => executeMeasurementInstrumentation(wrong), /symmetric/)
})

test("nonzero arithmetic underflow is refused rather than manufacturing exact zero uncertainty", () => {
  const input = request<ClockAffineRequest>(0)
  input.jointValues = [12, 1e-100, 0]
  input.jointCovariance = [[Number.MIN_VALUE, 0, 0], [0, 0, 0], [0, 0, 0]]
  assert.throws(() => executeMeasurementInstrumentation(input), /underflowed/)
})


test("maximum 16-sample/eight-feature covariance passes the actual retained request envelope", () => {
  const input = request<StreamingLinearRequest>(2)
  input.samples = Array.from({ length: 16 }, (_, i) => ({ timeS: i, arrivalS: i + 1, value: i }))
  input.jointCovariance = Array.from({ length: 16 }, (_, i) => Array.from({ length: 16 }, (_, j) => i === j ? 2 : 1))
  input.features = Array.from({ length: 8 }, (_, i) => ({ id: `feature-${i}`, coefficients: Array.from({ length: 16 }, (_, j) => i === j ? 1 : 0) }))
  input.receivedByS = 17; input.decisionTimeS = 18
  const output = executeMeasurementInstrumentation(input)
  assert.equal(output.status, "COMPUTED")
  const observation = createOperationsRequestObservation("obs-pilot-measurement-max-request", input.tenantId, input)
  const envelope = createRetainedObservationEnvelope(input.tenantId, observation)
  assert.equal(envelope.standing, "UNADMITTED")
  assert.ok(Buffer.byteLength(JSON.stringify(envelope)) < 60 * 1024)
  input.samples.push({ timeS: 16, arrivalS: 17, value: 16 })
  assert.throws(() => executeMeasurementInstrumentation(input), /array length/)
})

test("conflict references cannot evade exact retained lineage and calibration parameters bind profile", () => {
  const clock = request<ClockAffineRequest>(0)
  clock.source.conflictsWith = ["obs-pilot-clock-conflict"]
  assert.throws(() => executeMeasurementInstrumentation(clock), /source union/)
  clock.inputObservationIds.push("obs-pilot-clock-conflict")
  const held = executeMeasurementInstrumentation(clock)
  assert.deepEqual(held.sourceObservationIds, ["obs-pilot-clock-conflict", "obs-pilot-measurement-chain"])
  assert.equal(held.status, "HELD")
  const calibration = request<CalibrationAffineRequest>(1)
  calibration.jointValues[1] = 3
  assert.throws(() => executeMeasurementInstrumentation(calibration), /pinned calibration profile/)
})


test("profile parameters validate even for missing joint values; inverse cross terms cannot silently underflow", () => {
  const calibration = request<CalibrationAffineRequest>(1)
  calibration.jointValues[1] = null
  const malformed = calibration as unknown as { profile: { gain: unknown } }
  malformed.profile.gain = "garbage"
  assert.throws(() => executeMeasurementInstrumentation(calibration), /finite number/)
  const reservoir = request<ReservoirLinearRequest>(3)
  reservoir.jointCovariance = [[1e100, 1e-200, 0, 0], [1e-200, 1e100, 0, 0], [0, 0, 1e100, 1e-200], [0, 0, 1e-200, 1e100]]
  assert.throws(() => executeMeasurementInstrumentation(reservoir), /inverse division underflowed/)
})


test("reservoir gain retains asymmetric prior/measurement cross-block and receipts own their snapshots", () => {
  const input = request<ReservoirLinearRequest>(3)
  input.jointCovariance = [[4, 2, 2, 0], [2, 5, 3, 2], [2, 3, 6, 3], [0, 2, 3, 6]]
  const output = executeMeasurementInstrumentation(input), gain = output.result.gain as number[][]
  near(gain[0][0], 5 / 19); near(gain[0][1], 4 / 19); near(gain[1][0], -13 / 38); near(gain[1][1], 10 / 19)
  const posterior = output.result.posteriorValues as number[], covariance = output.result.posteriorCovariance as number[][]
  near(posterior[0], 40 + 12 / 19); near(posterior[1], 60 - 46 / 19)
  near(covariance[0][0], 58 / 19); near(covariance[0][1], 31 / 19); near(covariance[1][1], 117 / 38)
  const clock = request<ClockAffineRequest>(0), receipt = executeMeasurementInstrumentation(clock), originalDigest = receipt.contentDigest
  clock.model.referenceOriginS = 9000
  assert.equal((receipt.result.model as ClockAffineRequest["model"]).referenceOriginS, 1000)
  assert.equal(receipt.contentDigest, originalDigest)
})


test("rehearsal fixtures have independent mutable input and nested source snapshots", () => {
  const fixtures = measurementInstrumentationRehearsalCases()
  const first = fixtures[0].payload as MeasurementInstrumentationRequest
  first.inputObservationIds.push("obs-pilot-mutated")
  first.source.sourceObservationIds.push("obs-pilot-mutated")
  first.source.partial = true
  for (const fixture of fixtures.slice(1)) {
    const input = fixture.payload as MeasurementInstrumentationRequest
    assert.deepEqual(input.inputObservationIds, ["obs-pilot-measurement-chain"])
    assert.deepEqual(input.source.sourceObservationIds, ["obs-pilot-measurement-chain"])
    assert.equal(input.source.partial, false)
  }
})
