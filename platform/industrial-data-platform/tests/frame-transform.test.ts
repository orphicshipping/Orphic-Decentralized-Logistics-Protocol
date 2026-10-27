import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { frameCalibrationDigest, transformFrameChain, type FrameCalibration, type FrameTransformRequest } from "../src/scientific/frame-transform"

const at = "2026-10-27T12:00:00.000Z"
const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]

function calibration(overrides: Partial<Omit<FrameCalibration, "contentDigest">> = {}): FrameCalibration {
  const body: Omit<FrameCalibration, "contentDigest"> = {
    id: "cal-sensor-yard", fromFrame: "sensor", toFrame: "yard", fromUnit: "m", toUnit: "m",
    rotation: [[0, -1, 0], [1, 0, 0], [0, 0, 1]], translation: [10, 20, 0],
    validFrom: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z",
    sourceObservationIds: ["obs-calibration"], ...overrides,
  }
  return { ...body, contentDigest: frameCalibrationDigest(body) }
}

function request(): FrameTransformRequest {
  return {
    contract: "spatial.frame-transform.request.v1", tenantId: "tenant-a", transformationId: "frame-test", capturedAt: at,
    inputObservationIds: ["obs-calibration", "obs-points"], calibrations: [calibration()],
    steps: [{ calibrationId: "cal-sensor-yard", direction: "forward" }],
    samples: [{ id: "point-1", kind: "point", frame: "sensor", unit: "m", coordinates: [1, 2, 3], covariance: [[1, 0.2, 0], [0.2, 4, 0], [0, 0, 9]], sourceObservationIds: ["obs-points"] }],
  }
}

function near(actual: readonly number[], expected: readonly number[], tolerance = 1e-10) {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++) assert.ok(Math.abs(actual[i] - expected[i]) <= tolerance, `${actual[i]} differs from ${expected[i]}`)
}

test("frame chain preserves point/vector distinction, exact declared units and correlated covariance", () => {
  const input = request()
  input.samples = [...input.samples, { ...input.samples[0], id: "velocity-1", kind: "vector" }]
  const before = structuredClone(input)
  const result = transformFrameChain(input)
  assert.deepEqual(result.samples[0].coordinates, [8, 21, 3])
  assert.deepEqual(result.samples[1].coordinates, [-2, 1, 3], "A vector must not receive a point-origin translation.")
  near(result.samples[0].covariance![0], [4, -0.2, 0])
  near(result.samples[0].covariance![1], [-0.2, 1, 0])
  near(result.samples[0].covariance![2], [0, 0, 9])
  assert.equal(result.samples[0].uncertaintyComplete, false)
  assert.equal(result.samples[0].covarianceBasis, "input-coordinate-only-conditional-on-fixed-calibration")
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
  assert.deepEqual(input, before)
})

test("composition follows listed application order rather than mathematical notation reversal", () => {
  const input = request()
  const next = calibration({ id: "cal-yard-world", fromFrame: "yard", toFrame: "world", rotation: identity, translation: [-3, 2, 1], sourceObservationIds: ["obs-world-calibration"] })
  input.calibrations = [...input.calibrations, next]
  input.steps = [...input.steps, { calibrationId: next.id, direction: "forward" }]
  input.inputObservationIds = [...input.inputObservationIds, "obs-world-calibration"]
  const result = transformFrameChain(input)
  assert.deepEqual(result.samples[0].coordinates, [5, 23, 4])
  assert.deepEqual(result.composite.translation, [7, 22, 1])
  assert.equal(result.toFrame, "world")
  assert.equal(result.trace[1].calibrationDigest, next.contentDigest)
  assert.deepEqual(result.sourceObservationIds, ["obs-calibration", "obs-points", "obs-world-calibration"])
})

test("inverse chain converts metre/millimetre units and round-trips calibrated coordinates/covariance", () => {
  const forward = request()
  const c = calibration({ toUnit: "mm", translation: [10000, 20000, 0] })
  forward.calibrations = [c]
  const transformed = transformFrameChain(forward)
  near(transformed.samples[0].coordinates as number[], [8000, 21000, 3000], 1e-9)
  near(transformed.samples[0].covariance![0], [4e6, -2e5, 0], 1e-8)
  const backward = request()
  backward.calibrations = [c]
  backward.steps = [{ calibrationId: c.id, direction: "inverse" }]
  backward.samples = [{ ...backward.samples[0], frame: "yard", unit: "mm", coordinates: transformed.samples[0].coordinates, covariance: transformed.samples[0].covariance }]
  const restored = transformFrameChain(backward)
  near(restored.samples[0].coordinates as number[], [1, 2, 3])
  near(restored.samples[0].covariance![0], [1, 0.2, 0])
  near(restored.samples[0].covariance![1], [0.2, 4, 0])
  assert.equal(restored.fromUnit, "mm")
  assert.equal(restored.toUnit, "m")
})

test("partial coordinates preserve only independently known transformed axes and unknown covariance", () => {
  const input = request()
  input.samples = [{ ...input.samples[0], coordinates: [null, 2, 3], covariance: null }]
  const result = transformFrameChain(input)
  assert.deepEqual(result.samples[0].coordinates, [8, null, 3])
  assert.deepEqual(result.samples[0].absentCoordinateIndices, [1])
  assert.equal(result.samples[0].covariance, null)
  assert.equal(result.samples[0].covarianceBasis, "unknown")
  assert.equal(result.partial, true)
  assert.equal(result.samples[0].uncertaintyComplete, false)
})

test("small nonzero dependencies on absent coordinates are not silently ignored", () => {
  const theta = 1e-12, c = Math.cos(theta), s = Math.sin(theta)
  const input = request()
  input.calibrations = [calibration({ rotation: [[c, -s, 0], [s, c, 0], [0, 0, 1]] })]
  input.samples = [{ ...input.samples[0], coordinates: [null, 2, 3], covariance: null }]
  assert.deepEqual(transformFrameChain(input).samples[0].coordinates, [null, null, 3])
})

test("covariance factor pushforward remains symmetric and nonnegative under rank-one correlations", () => {
  const input = request()
  input.samples = [{ ...input.samples[0], covariance: [[1, -2, 3], [-2, 4, -6], [3, -6, 9]] }]
  const matrix = transformFrameChain(input).samples[0].covariance!
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    assert.equal(matrix[i][j], matrix[j][i])
    if (i === j) assert.ok(matrix[i][i] >= 0)
  }
  near(matrix[0], [4, 2, 6])
  near(matrix[1], [2, 1, 3])
  near(matrix[2], [6, 3, 9])
})

test("calibration intervals are half-open and complete digest bindings are mandatory", () => {
  const input = request()
  input.capturedAt = input.calibrations[0].validFrom
  transformFrameChain(input)
  input.capturedAt = input.calibrations[0].validUntil
  assert.throws(() => transformFrameChain(input), /half-open/)
  const changed = request()
  changed.calibrations = [{ ...changed.calibrations[0], translation: [11, 20, 0] }]
  assert.throws(() => transformFrameChain(changed), /canonical digest/)
})

test("frame/unit continuity and sample source frame are enforced without implicit CRS conversion", () => {
  const input = request()
  input.samples = [{ ...input.samples[0], frame: "EPSG:4326" }]
  assert.throws(() => transformFrameChain(input), /source frame and unit/)
  const next = calibration({ id: "wrong-step", fromFrame: "other", toFrame: "world" })
  input.samples = request().samples
  input.calibrations = [...input.calibrations, next]
  input.steps = [...input.steps, { calibrationId: next.id, direction: "forward" }]
  assert.throws(() => transformFrameChain(input), /connect exactly/)
})

test("malformed covariance, reflections, lineage inflation and authority fields fail closed", () => {
  for (const covariance of [[[1, 2, 0], [2, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0.2, 0], [0.3, 1, 0], [0, 0, 1]]]) {
    const input = request(); input.samples = [{ ...input.samples[0], covariance }]
    assert.throws(() => transformFrameChain(input), /Covariance/)
  }
  const reflected = request(); reflected.calibrations = [calibration({ rotation: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]] })]
  assert.throws(() => transformFrameChain(reflected), /proper/)
  const inflated = request(); inflated.inputObservationIds = [...inflated.inputObservationIds, "obs-unrelated"]
  assert.throws(() => transformFrameChain(inflated), /lineage/)
  assert.throws(() => transformFrameChain({ ...request(), authoritative: true } as unknown as FrameTransformRequest), /shape/)
  const partial = request(); partial.samples = [{ ...partial.samples[0], coordinates: [null, 2, 3] }]
  assert.throws(() => transformFrameChain(partial), /Partial coordinates/)
})

test("sparse, decorated, accessor, nonfinite and excessive inputs are rejected before computation", () => {
  const getter = request()
  let touched = false
  Object.defineProperty(getter, "capturedAt", { enumerable: true, get() { touched = true; return at } })
  assert.throws(() => transformFrameChain(getter), /Accessors/)
  assert.equal(touched, false)
  const sparse = request()
  const coordinates = [1, , 3] as number[] & { decorated?: number }
  coordinates.decorated = 2
  sparse.samples = [{ ...sparse.samples[0], coordinates }]
  assert.throws(() => transformFrameChain(sparse), /Sparse or decorated/)
  const nonfinite = request(); nonfinite.samples = [{ ...nonfinite.samples[0], coordinates: [Infinity, 2, 3] }]
  assert.throws(() => transformFrameChain(nonfinite), /Non-finite/)
  const tooMany = request(); tooMany.steps = Array.from({ length: 17 }, () => tooMany.steps[0])
  assert.throws(() => transformFrameChain(tooMany), /sixteen/)
})
