import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { bevCalibrationDigest, projectCameraToGround, validateBevProjectionReceipt, type BevCalibration, type BevProjectionRequest } from "../src/scientific/bev-projection"

function calibration(patch: Partial<Omit<BevCalibration, "contentDigest">> = {}): BevCalibration {
  const payload: Omit<BevCalibration, "contentDigest"> = {
    id: "calibration-yard-1", validFrom: "2026-01-01T00:00:00.000Z", validUntil: "2027-01-01T00:00:00.000Z",
    imageWidth: 100, imageHeight: 100, fx: 100, fy: 100, cx: 50, cy: 50,
    cameraToWorldRotation: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], cameraOriginM: [10, 20, 10],
    groundZM: 0, frame: "yard-local-metric", horizontalErrorBoundM: null, sourceObservationIds: ["obs-calibration"], ...patch,
  }
  return { ...payload, contentDigest: bevCalibrationDigest(payload) }
}

function fixture(): BevProjectionRequest {
  return {
    contract: "sensing.camera-ground.request.v1", tenantId: "tenant-huron", projectionId: "projection-yard-1",
    capturedAt: "2026-10-27T00:00:00.000Z", calibration: calibration(), inputObservationIds: ["obs-camera", "obs-calibration"],
    bounds: { minX: -200, maxX: 200, minY: -200, maxY: 200, maxGroundRangeM: 150 },
    samples: [{ id: "sample-1", pixel: [60, 70], visibility: "observed", pixelCovariance: [[4, 1], [1, 9]], sourceObservationIds: ["obs-camera"] }],
  }
}

function near(actual: number, expected: number): void { assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`) }
function errorCode(code: string) { return (error: unknown) => isFoundationError(error) && error.code === code }

test("calibrated nadir geometry and correlated pixel uncertainty match independent analytic values", () => {
  const request = fixture()
  const before = structuredClone(request)
  const receipt = projectCameraToGround(request)
  assert.deepEqual(receipt.samples[0].groundHypothesisM, [11, 18, 0])
  assert.equal(receipt.samples[0].status, "PROJECTED")
  const covariance = receipt.samples[0].pixelOnlyGroundCovarianceM2!
  near(covariance[0][0], 0.04)
  near(covariance[0][1], -0.01)
  near(covariance[1][0], -0.01)
  near(covariance[1][1], 0.09)
  assert.equal(receipt.samples[0].uncertaintyComplete, false)
  assert.equal(receipt.samples[0].calibrationHorizontalErrorBoundM, null)
  assert.equal(receipt.coverage.areaCoverageFraction, null)
  assert.equal(receipt.coverage.isPartial, true)
  assert.deepEqual(receipt.sourceObservationIds, ["obs-calibration", "obs-camera"])
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.authoritative, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.deepEqual(receipt, projectCameraToGround(request))
  assert.deepEqual(request, before)
  const { contentDigest, ...payload } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(payload)}`)
})

test("occluded, missing, off-image and beyond-range samples preserve lineage without fabricated positions", () => {
  const request = fixture()
  request.bounds.maxGroundRangeM = 1
  request.samples = [
    { ...request.samples[0], id: "occluded", visibility: "occluded" },
    { ...request.samples[0], id: "missing", visibility: "missing", pixel: null, pixelCovariance: null },
    { ...request.samples[0], id: "off-image", pixel: [100, 50] },
    { ...request.samples[0], id: "range" },
  ]
  const receipt = projectCameraToGround(request)
  assert.deepEqual(receipt.samples.map((sample) => sample.reason), ["occluded", "missing", "outside-image", "beyond-range"])
  assert.equal(receipt.coverage.unavailableCount, 4)
  for (const sample of receipt.samples) {
    assert.equal(sample.groundHypothesisM, null)
    assert.equal(sample.pixelOnlyGroundCovarianceM2, null)
    assert.deepEqual(sample.sourceObservationIds, ["obs-calibration", "obs-camera"])
  }
})

test("forward camera refuses the horizon and behind-camera rays and respects ground bounds", () => {
  const request = fixture()
  request.calibration = calibration({ cameraOriginM: [0, 0, 10], cameraToWorldRotation: [[0, 0, 1], [-1, 0, 0], [0, -1, 0]] })
  request.samples = [50, 50.1, 40, 60].map((v, i) => ({ ...request.samples[0], id: `sample-${i}`, pixel: [50, v] }))
  const receipt = projectCameraToGround(request)
  assert.deepEqual(receipt.samples.map((sample) => sample.reason), ["near-horizon", "near-horizon", "behind-camera", null])
  assert.deepEqual(receipt.samples[3].groundHypothesisM, [100, 0, 0])
  request.bounds.maxX = 99
  assert.equal(projectCameraToGround(request).samples[3].reason, "outside-bounds")
})

test("unknown pixel uncertainty remains missing and calibration bounds stay separately declared", () => {
  const request = fixture()
  request.calibration = calibration({ horizontalErrorBoundM: 0.5 })
  request.samples = [{ ...request.samples[0], pixelCovariance: null }]
  const sample = projectCameraToGround(request).samples[0]
  assert.equal(sample.pixelOnlyGroundCovarianceM2, null)
  assert.equal(sample.calibrationHorizontalErrorBoundM, 0.5)
  assert.equal(sample.uncertaintyComplete, false)
})

test("calibration content, clock interval, rotation handedness and input lineage fail closed", () => {
  const stale = fixture()
  stale.calibration.fx = 90
  assert.throws(() => projectCameraToGround(stale), errorCode("bev-calibration-digest"))
  const expired = fixture()
  expired.capturedAt = expired.calibration.validUntil
  assert.throws(() => projectCameraToGround(expired), errorCode("bev-calibration-time"))
  const reflection = fixture()
  reflection.calibration = calibration({ cameraToWorldRotation: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] })
  assert.throws(() => projectCameraToGround(reflection), errorCode("bev-rotation"))
  const malformedRotation = fixture()
  malformedRotation.calibration = calibration({ cameraToWorldRotation: [[1, 0, 0], [0, -1, 0], [0, 0.1, -1]] })
  assert.throws(() => projectCameraToGround(malformedRotation), errorCode("bev-rotation"))
  const missingLineage = fixture()
  missingLineage.inputObservationIds = ["obs-camera"]
  assert.throws(() => projectCameraToGround(missingLineage), errorCode("bev-lineage"))
})

test("malformed covariance, authority fields, sample bounds and getters are rejected", () => {
  const covariance = fixture()
  covariance.samples = [{ ...covariance.samples[0], pixelCovariance: [[1, 2], [2, 1]] }]
  assert.throws(() => projectCameraToGround(covariance), errorCode("bev-covariance"))
  const extra = { ...fixture(), executionAuthorized: true }
  assert.throws(() => projectCameraToGround(extra), errorCode("bev-shape"))
  const large = fixture()
  large.samples = Array.from({ length: 513 }, (_, i) => ({ ...large.samples[0], id: `sample-${i}` }))
  assert.throws(() => projectCameraToGround(large), errorCode("bev-samples"))
  let invoked = false
  const getter = { ...fixture() }
  Object.defineProperty(getter, "tenantId", { enumerable: true, get() { invoked = true; return "tenant-huron" } })
  assert.throws(() => projectCameraToGround(getter), errorCode("bev-receipt"))
  assert.equal(invoked, false)
})

test("retained-request output verification rejects tenant, authority, digest and geometry substitution", () => {
  const request = fixture()
  const receipt = projectCameraToGround(request)
  assert.deepEqual(validateBevProjectionReceipt(receipt, request), receipt)
  for (const patch of [{ tenantId: "tenant-other" }, { authoritative: true }, { contentDigest: `sha256:${"f".repeat(64)}` }, { samples: [] }]) {
    assert.throws(() => validateBevProjectionReceipt({ ...receipt, ...patch }, request), errorCode("bev-receipt"))
  }
})

test("near-singular correlated pixel covariance yields symmetric nonnegative ground variance", () => {
  const a = 79.166359947632
  const b = 66.31862904401221
  const scale = Math.hypot(a, b)
  const cosine = a / scale
  const sine = b / scale
  const request = fixture()
  request.calibration = calibration({
    fx: 10 / scale, fy: 10 / scale, cameraOriginM: [0, 0, 10],
    cameraToWorldRotation: [[cosine, sine, 0], [sine, -cosine, 0], [0, 0, -1]],
  })
  request.samples = [{
    ...request.samples[0], pixel: [50, 50],
    pixelCovariance: [[4398.1605582773, -5250.204458131753], [-5250.204458131753, 6267.312547358033]],
  }]
  const receipt = projectCameraToGround(request)
  const covariance = receipt.samples[0].pixelOnlyGroundCovarianceM2!
  assert.equal(receipt.samples[0].status, "PROJECTED")
  assert.ok(covariance[0][0] >= 0)
  assert.ok(covariance[1][1] >= 0)
  assert.equal(covariance[0][1], covariance[1][0])
  // For any direction, a covariance factor pushforward has nonnegative variance.
  for (const direction of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const variance = direction[0] ** 2 * covariance[0][0] + 2 * direction[0] * direction[1] * covariance[0][1] + direction[1] ** 2 * covariance[1][1]
    assert.ok(variance >= 0)
  }
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.deepEqual(validateBevProjectionReceipt(receipt, request), receipt)
})
