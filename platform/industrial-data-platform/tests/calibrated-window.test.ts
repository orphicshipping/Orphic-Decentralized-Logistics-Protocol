import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeCalibratedWindow, type CalibratedWindowRequest } from "../src/scientific/calibrated-window"
import { calibratedWindowRehearsalCases } from "../src/pilot/calibrated-window-rehearsal"

const request = () => structuredClone(calibratedWindowRehearsalCases()[0]!.payload) as CalibratedWindowRequest

test("shared calibration offset survives the window mean instead of treating repeated samples as independent", () => {
  const input = request(), before = structuredClone(input), receipt = executeCalibratedWindow(input)
  assert.equal(receipt.status, "COMPUTED")
  assert.deepEqual(receipt.result.calibratedValues, [2, 4])
  assert.deepEqual(receipt.result.calibratedCovariance, [[10, 9], [9, 10]])
  assert.deepEqual(receipt.result.featureValues, [3])
  assert.deepEqual(receipt.result.featureCovariance, [[9.5]])
  assert.notEqual(receipt.result.featureCovariance![0][0], 5)
  assert.deepEqual(input, before)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.measurementSupportEstablished, false)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  receipt.result.calibratedValues[0] = 999
  assert.deepEqual(executeCalibratedWindow(input).result.calibratedValues, [2, 4])
})

test("cross-time and time-value covariance remains joined under shared clock/calibration parameters", () => {
  const input = request()
  input.clock.parameterCovariance = [[0, 0], [0, 4]]
  input.joint.matrix![3][3] = 4
  input.joint.matrix![3][7] = input.joint.matrix![7][3] = 6
  const result = executeCalibratedWindow(input).result
  assert.deepEqual(result.timeCovariance, [[4, 4], [4, 4]])
  assert.deepEqual(result.timeValueCrossCovariance, [[6, 6], [6, 6]])
  assert.deepEqual(result.timeFeatureCrossCovariance, [[6], [6]])
  assert.deepEqual(result.featureCovariance, [[9.5]])
  assert.equal(result.approximation, "FIRST_ORDER_JOINT_PARAMETER_PROPAGATION")
})

test("exact binary64 cancellation retains the nonzero residual variance of two highly correlated samples", () => {
  const input = request()
  input.calibration.coefficientCovariance = [[0, 0], [0, 0]]
  input.joint.matrix![7][7] = 0
  input.joint.matrix![4][4] = input.joint.matrix![4][5] = input.joint.matrix![5][4] = 1e16
  input.joint.matrix![5][5] = 1e16 + 2
  input.features = [{ id: "difference", coefficients: [-1, 1] }]
  const result = executeCalibratedWindow(input).result
  assert.deepEqual(result.featureValues, [2])
  assert.deepEqual(result.featureCovariance, [[2]])
})

test("missing values, unknown covariance and partial/conflicting source support stay explicit", () => {
  const unknown = request()
  unknown.joint.policy = "UNKNOWN"; unknown.joint.matrix = null
  assert.equal(executeCalibratedWindow(unknown).status, "HELD")
  assert.equal(executeCalibratedWindow(unknown).result.featureCovariance, null)
  assert.deepEqual(executeCalibratedWindow(unknown).result.featureValues, [3])
  const missing = request(); missing.samples[1].indicatedValue = null
  const held = executeCalibratedWindow(missing)
  assert.equal(held.status, "HELD"); assert.deepEqual(held.result.calibratedValues, [2, null])
  assert.equal(held.result.featureValues, null); assert.equal(held.result.jointOutputCovariance, null)
  const partial = request(); partial.source.partial = true; partial.source.conflictsWith = ["obs-conflict"]
  partial.inputObservationIds.push("obs-conflict")
  const supported = executeCalibratedWindow(partial)
  assert.equal(supported.status, "HELD"); assert.deepEqual(supported.result.featureCovariance, [[9.5]])
  assert.ok(supported.reasons.includes("source-declared-conflicts"))
})

test("sample support, arrival and calibration applicability cannot be promoted into causal support", () => {
  for (const change of [
    (r: CalibratedWindowRequest) => { r.samples[0].arrivalReferenceS = 4 },
    (r: CalibratedWindowRequest) => { r.samples[1].arrivalReferenceS = 0 },
    (r: CalibratedWindowRequest) => { r.window.decisionTimeS = 2 },
    (r: CalibratedWindowRequest) => { r.samples[1].deviceTimeS = 1.5 },
  ]) { const input = request(); change(input); assert.throws(() => executeCalibratedWindow(input), /causal|grid|arrival|window/i) }
  const expired = request(); expired.calibration.validReferenceIntervalS = [-1, 1]
  const receipt = executeCalibratedWindow(expired)
  assert.equal(receipt.status, "HELD"); assert.equal(receipt.result.calibratedValues[1], null)
  const unknownTime = request(); unknownTime.samples[0].deviceTimeS = null
  assert.equal(executeCalibratedWindow(unknownTime).result.mappedTimesS[0], null)
  assert.equal(executeCalibratedWindow(unknownTime).result.jointOutputCovariance, null)
})

test("matrix axes, mixed units and profile covariance blocks are exact contracts", () => {
  for (const change of [
    (r: CalibratedWindowRequest) => { r.joint.order.reverse() },
    (r: CalibratedWindowRequest) => { r.joint.units[0] = "ms" },
    (r: CalibratedWindowRequest) => { r.joint.matrix![7][7] = 8 },
    (r: CalibratedWindowRequest) => { r.clock.parameterCovariance = null },
    (r: CalibratedWindowRequest) => { r.samples[0].sourceObservationId = "obs-unretained" },
    (r: CalibratedWindowRequest) => { r.calibration.sensorId = "another-sensor" },
  ]) { const input = request(); change(input); assert.throws(() => executeCalibratedWindow(input)) }
})

test("tiny indefinite covariance, subnormal underflow and unbounded requests are refused", () => {
  const indefinite = request()
  indefinite.joint.matrix![4][4] = indefinite.joint.matrix![5][5] = 1e-20
  indefinite.joint.matrix![4][5] = indefinite.joint.matrix![5][4] = 2e-20
  assert.throws(() => executeCalibratedWindow(indefinite), /indefinite|covariance/i)
  const underflow = request(); underflow.calibration.coefficientCovariance = [[0, 0], [0, 0]]
  underflow.joint.matrix![7][7] = 0
  underflow.joint.matrix![4][4] = underflow.joint.matrix![5][5] = Number.MIN_VALUE
  assert.throws(() => executeCalibratedWindow(underflow), /underflow|binary64/i)
  const huge = request(); huge.samples = Array.from({ length: 17 }, (_, i) => ({ ...huge.samples[0], id: `sample-${i}` }))
  assert.throws(() => executeCalibratedWindow(huge), /16|sample|length/i)
  let called = false
  const accessor = request(); Object.defineProperty(accessor, "operationId", { enumerable: true, get() { called = true; return "unsafe" } })
  assert.throws(() => executeCalibratedWindow(accessor), /accessor|JSON/i); assert.equal(called, false)
})

test("first-order product covariance is explicitly distinguished from an exact nonlinear product distribution", () => {
  const input = request(), indexes = [0, 2, 3, 4, 6, 7]
  input.samples = [{ ...input.samples[0], rawValue: 1, indicatedValue: 1 }]
  input.joint.order = indexes.map(i => input.joint.order[i]); input.joint.units = indexes.map(i => input.joint.units[i])
  input.joint.matrix = Array.from({ length: 6 }, () => Array<number>(6).fill(0))
  input.joint.matrix[3][3] = input.joint.matrix[4][4] = 1
  input.calibration.coefficientCovariance = [[1, 0], [0, 0]]
  input.features = [{ id: "sample", coefficients: [1] }]
  const result = executeCalibratedWindow(input).result
  assert.deepEqual(result.featureCovariance, [[2]])
  const products = [0, 0, 0, 4], mean = 1
  assert.equal(products.reduce((total, value) => total + (value - mean) ** 2, 0) / 4, 3)
  assert.equal(result.approximation, "FIRST_ORDER_JOINT_PARAMETER_PROPAGATION")
})

test("sixteen-sample shared uncertainty remains computationally bounded and does not shrink shared error", () => {
  const input = request(), n = 16, size = 2 * n + 4
  input.samples = Array.from({ length: n }, (_, i) => ({ ...input.samples[0], id: `sample-${i}`, deviceTimeS: i, arrivalReferenceS: i + 1, rawValue: i, indicatedValue: i }))
  input.clock.validDeviceIntervalS = [-1, 20]; input.calibration.validReferenceIntervalS = [-1, 20]; input.calibration.indicatedRange = [0, 20]
  input.window.receivedByS = 17; input.window.decisionTimeS = 18
  input.joint.order = [...input.samples.map(s => `device-time:${s.id}`), "clock-skew", "clock-offset", ...input.samples.map(s => `indicated:${s.id}`), "calibration-gain", "calibration-offset"]
  input.joint.units = [...input.samples.map(() => "s"), "1", "s", ...input.samples.map(() => "count"), "kg/count", "kg"]
  input.joint.matrix = Array.from({ length: size }, () => Array<number>(size).fill(0))
  for (let i = 0; i < n; i++) input.joint.matrix[n + 2 + i][n + 2 + i] = 1
  input.joint.matrix[size - 1][size - 1] = 9
  input.features = [{ id: "mean", coefficients: Array<number>(n).fill(1 / n) }]
  const result = executeCalibratedWindow(input).result
  assert.deepEqual(result.featureValues, [7.5]); assert.deepEqual(result.featureCovariance, [[9.0625]])
  assert.equal(result.jointOutputCovariance!.length, 33)
})
