import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { applyRigid, registerCorrelatedRigid, type CorrelatedRegistrationInput, type RigidTransform, type Vec3 } from "../src/scientific/correlated-registration"
import { replayRecordedMultimodal, type RecordedReplayInput } from "../src/scientific/recorded-replay"

const identity: RigidTransform = { rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], translationM: [0, 0, 0] }

function registration(): { input: CorrelatedRegistrationInput; truth: RigidTransform } {
  const truth: RigidTransform = {
    rotation: [[Math.cos(0.2), -Math.sin(0.2), 0], [Math.sin(0.2), Math.cos(0.2), 0], [0, 0, 1]],
    translationM: [2, 3, 0.5],
  }
  const points: Vec3[] = [[0, 0, 0], [2, 0, 0], [0, 3, 0], [0, 0, 2], [2, 2, 2]]
  const fit = points.map((sourceM, index) => ({ id: `control-${index}`, sourceM, observedReferenceM: applyRigid(truth, sourceM), sourceObservationId: `obs-control-${index}` }))
  return {
    truth,
    input: {
      id: "registration-1",
      sourceFrameId: "scan",
      referenceFrameId: "yard",
      classification: "SYNTHETIC",
      sourceTreatment: "FIXED_CONDITIONAL",
      initial: identity,
      fit,
      heldOut: [{ id: "held-1", sourceM: [1, 1, 1], observedReferenceM: applyRigid(truth, [1, 1, 1]), sourceObservationId: "obs-held-1" }],
      noise: {
        convention: "REFERENCE_XYZ_RESIDUAL_M2",
        controlOrder: fit.map((control) => control.id),
        covariance: Array.from({ length: 15 }, (_, row) => Array.from({ length: 15 }, (_, column) => row === column ? 0.0001 : 0)),
        sourceObservationId: "obs-covariance",
      },
      heldOutIndependence: "SYNTHETIC",
    },
  }
}

test("correlated registration preserves dense covariance and held-out controls as a distinct unadmitted method", () => {
  const { input, truth } = registration()
  const result = registerCorrelatedRigid(input)
  assert.equal(result.status, "LOCAL_STATIONARY")
  assert.equal(result.admission, "UNADMITTED")
  assert.equal(result.fieldAccuracyEstablished, false)
  assert.ok(result.fit.rmsM! < 1e-9)
  assert.ok(result.heldOut.rmsM! < 1e-9)
  result.transform!.translationM.forEach((value, index) => assert.ok(Math.abs(value - truth.translationM[index]) < 1e-9))

  const reordered = structuredClone(input)
  reordered.fit.reverse()
  reordered.noise.controlOrder.reverse()
  const permutation = reordered.noise.controlOrder.flatMap((id) => [0, 1, 2].map((axis) => input.noise.controlOrder.indexOf(id) * 3 + axis))
  reordered.noise.covariance = permutation.map((row) => permutation.map((column) => input.noise.covariance[row][column]))
  assert.deepEqual(registerCorrelatedRigid(reordered), result)

  const collinear = structuredClone(input)
  collinear.fit.forEach((control, index) => {
    control.sourceM = [index, 0, 0]
    control.observedReferenceM = [index + 1, 0, 0]
  })
  assert.equal(registerCorrelatedRigid(collinear).status, "UNOBSERVABLE_OR_ILL_CONDITIONED")
})

test("correlated registration rejects invalid covariance and never manufactures source lineage", () => {
  const { input } = registration()
  input.noise.covariance[0][0] = -1
  assert.throws(() => registerCorrelatedRigid(input), (error: unknown) => isFoundationError(error) && error.code === "registration-covariance")
  const duplicate = registration().input
  duplicate.heldOut[0].id = duplicate.fit[0].id
  assert.throws(() => registerCorrelatedRigid(duplicate), (error: unknown) => isFoundationError(error) && error.code === "registration")
})

function replayInput(): RecordedReplayInput {
  const zeroCovariance = { convention: "RIGHT_LOCAL_SE3_TX_TY_TZ_RX_RY_RZ" as const, matrix: Array.from({ length: 6 }, () => Array(6).fill(0) as number[]) }
  return {
    id: "replay-1",
    classification: "RECORDED",
    worldFrameId: "yard",
    referenceClockId: "utc",
    sensors: [
      { id: "camera", modality: "CAMERA", calibrationId: "cal-camera" },
      { id: "gnss", modality: "GNSS", calibrationId: null },
      { id: "lidar", modality: "LIDAR", calibrationId: "cal-lidar" },
    ],
    clocks: [{ id: "clock", basis: "UNIX_UTC", offsetToReferenceNs: "0", uncertaintyNs: "10000000", validFromNs: "0", validUntilNs: "2000", sourceObservationId: "obs-clock" }],
    calibrations: [
      { id: "cal-camera", sensorId: "camera", version: "1", validFromReferenceNs: "0", validUntilReferenceNs: "2000", sensorToBody: identity, covariance: zeroCovariance, intrinsics: { model: "RECTIFIED_PINHOLE", fx: 100, fy: 100, cx: 0, cy: 0 }, sourceObservationId: "obs-cal-camera" },
      { id: "cal-lidar", sensorId: "lidar", version: "1", validFromReferenceNs: "0", validUntilReferenceNs: "2000", sensorToBody: identity, covariance: zeroCovariance, intrinsics: null, sourceObservationId: "obs-cal-lidar" },
    ],
    poses: [
      { id: "pose-camera", sessionId: "session-a", referenceTimeNs: "1000", bodyToWorld: identity, covariance: zeroCovariance, velocityWorldMps: [20, 0, 0], sourceObservationId: "obs-pose-camera" },
      { id: "pose-lidar", sessionId: "session-a", referenceTimeNs: "1000", bodyToWorld: identity, covariance: zeroCovariance, velocityWorldMps: [20, 0, 0], sourceObservationId: "obs-pose-lidar" },
    ],
    observations: [
      { id: "camera-frame", sessionId: "session-a", sensorId: "camera", clockId: "clock", captureTimeNs: "1000", poseId: "pose-camera", sourceObservationId: "obs-camera", measurement: { kind: "PIXEL", pixel: [0, 0] }, association: { objectId: "target", status: "ASSUMED_STATIC", sourceObservationId: "obs-annotation" }, gnss: null },
      { id: "gnss-context", sessionId: "session-a", sensorId: "gnss", clockId: "clock", captureTimeNs: "1000", poseId: null, sourceObservationId: "obs-gnss", measurement: { kind: "CONTEXT" }, association: { objectId: null, status: "UNKNOWN", sourceObservationId: null }, gnss: { solutionStatus: "POST_PROCESSED", correctionSource: "RTX", correctionAgeSeconds: null } },
      { id: "lidar-point", sessionId: "session-a", sensorId: "lidar", clockId: "clock", captureTimeNs: "1000", poseId: "pose-lidar", sourceObservationId: "obs-lidar", measurement: { kind: "POINT3D", pointM: [0, 0, 10] }, association: { objectId: "target", status: "ASSUMED_STATIC", sourceObservationId: "obs-annotation" }, gnss: null },
      { id: "lidar-point-early", sessionId: "session-a", sensorId: "lidar", clockId: "clock", captureTimeNs: "900", poseId: "pose-lidar", sourceObservationId: "obs-lidar-early", measurement: { kind: "POINT3D", pointM: [0, 0, 10] }, association: { objectId: null, status: "UNKNOWN", sourceObservationId: null }, gnss: null },
    ],
    comparisons: [{ id: "pixel-check", leftId: "lidar-point", rightId: "camera-frame" }],
  }
}

test("recorded multimodal replay uses exact integer time and refuses a nonmatching point pose", () => {
  const result = replayRecordedMultimodal(replayInput())
  assert.equal(result.classification, "RECORDED")
  assert.equal(result.coverage.aligned, 2)
  assert.equal(result.coverage.compared, 1)
  assert.equal(result.comparisons[0].residual?.units, "px")
  assert.equal(result.comparisons[0].residual?.magnitude, 0)
  const early = result.readings.find((reading) => reading.id === "lidar-point-early")!
  assert.deepEqual(early.reasons, ["POSE_NOT_AT_CAPTURE_TIME"])
  assert.equal(early.pointWorldM, null)
  assert.equal(result.readings.find((reading) => reading.id === "gnss-context")?.gnss?.solutionStatus, "POST_PROCESSED")
  assert.equal(result.fieldAccuracyEstablished, false)
  assert.equal(result.physicalActionAuthorized, false)
  assert.equal(result.admission, "UNADMITTED")
})

test("recorded replay rejects ambiguous nanosecond and modality bindings", () => {
  const input = replayInput()
  input.observations[0].captureTimeNs = "01"
  assert.throws(() => replayRecordedMultimodal(input), (error: unknown) => isFoundationError(error) && error.code === "recorded-replay")
  const wrongModality = replayInput()
  wrongModality.observations[0].sensorId = "lidar"
  assert.throws(() => replayRecordedMultimodal(wrongModality), (error: unknown) => isFoundationError(error) && error.code === "recorded-replay")
})
