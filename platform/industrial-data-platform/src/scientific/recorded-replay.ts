import { FoundationError, hashCanonical } from "../foundation/canonical"
import { applyRigid, type RigidTransform, type Vec3 } from "./correlated-registration"

export type SensorModality = "CAMERA" | "LIDAR" | "RADAR" | "GNSS" | "IMU" | "WHEEL_ODOMETRY"

export type RecordedReplayInput = {
  id: string
  classification: "SYNTHETIC" | "RECORDED"
  worldFrameId: string
  referenceClockId: string
  sensors: Array<{ id: string; modality: SensorModality; calibrationId: string | null }>
  clocks: Array<{
    id: string
    basis: "UNIX_UTC" | "TAI" | "GPS" | "MONOTONIC" | "UNKNOWN"
    offsetToReferenceNs: string | null
    uncertaintyNs: string | null
    validFromNs: string
    validUntilNs: string
    sourceObservationId: string
  }>
  calibrations: Array<{
    id: string
    sensorId: string
    version: string
    validFromReferenceNs: string
    validUntilReferenceNs: string
    sensorToBody: RigidTransform
    covariance: { convention: "RIGHT_LOCAL_SE3_TX_TY_TZ_RX_RY_RZ"; matrix: number[][] } | null
    intrinsics: { model: "RECTIFIED_PINHOLE"; fx: number; fy: number; cx: number; cy: number } | null
    sourceObservationId: string
  }>
  poses: Array<{
    id: string
    sessionId: string
    referenceTimeNs: string
    bodyToWorld: RigidTransform
    covariance: { convention: "RIGHT_LOCAL_SE3_TX_TY_TZ_RX_RY_RZ"; matrix: number[][] } | null
    velocityWorldMps: Vec3 | null
    sourceObservationId: string
  }>
  observations: Array<{
    id: string
    sessionId: string
    sensorId: string
    clockId: string
    captureTimeNs: string
    poseId: string | null
    sourceObservationId: string
    measurement: { kind: "POINT3D"; pointM: Vec3 } | { kind: "PIXEL"; pixel: [number, number] } | { kind: "CONTEXT" }
    association: { objectId: string | null; status: "ASSUMED_STATIC" | "INDEPENDENT_STATIC_CHECK" | "UNKNOWN"; sourceObservationId: string | null }
    gnss: { solutionStatus: "RTK_FIXED" | "RTK_FLOAT" | "SINGLE" | "POST_PROCESSED" | "UNKNOWN"; correctionSource: string | null; correctionAgeSeconds: number | null } | null
  }>
  comparisons: Array<{ id: string; leftId: string; rightId: string }>
}

export const RECORDED_REPLAY_CONTRACT = {
  id: "replay.recorded-multimodal",
  version: "replay.recorded-multimodal.v1",
  transform: "COLUMN_VECTOR_WORLD_FROM_BODY_FROM_SENSOR",
  timing: "EXACT_DECLARED_CAPTURE_POSE_ONLY",
  uncertainty: "PRESERVED_NOT_FUSED",
  comparison: "DECLARED_STATIC_CORRESPONDENCE",
  outputAdmission: "UNADMITTED",
} as const

export function replayRecordedMultimodal(raw: RecordedReplayInput) {
  const input = validateReplay(raw)
  const readings = input.observations.map((observation) => {
    const sensor = input.sensors.find((candidate) => candidate.id === observation.sensorId)!
    const calibration = input.calibrations.find((candidate) => candidate.id === sensor.calibrationId)
    const clock = input.clocks.find((candidate) => candidate.id === observation.clockId)!
    const pose = input.poses.find((candidate) => candidate.id === observation.poseId)
    const capture = BigInt(observation.captureTimeNs)
    const referenceTime = clock.offsetToReferenceNs === null ? null : capture + BigInt(clock.offsetToReferenceNs)
    const reasons: string[] = []
    if (capture < BigInt(clock.validFromNs) || capture > BigInt(clock.validUntilNs)) reasons.push("CLOCK_CALIBRATION_OUTSIDE_VALIDITY")
    if (referenceTime === null || referenceTime < BigInt(0)) reasons.push("CLOCK_ALIGNMENT_UNKNOWN")
    if (calibration && referenceTime !== null && (referenceTime < BigInt(calibration.validFromReferenceNs) || referenceTime > BigInt(calibration.validUntilReferenceNs))) reasons.push("MOUNT_CALIBRATION_OUTSIDE_VALIDITY")
    if (!calibration) reasons.push("MOUNT_CALIBRATION_UNKNOWN")
    if (!pose) reasons.push("POSE_UNAVAILABLE")
    else if (referenceTime === null || BigInt(pose.referenceTimeNs) !== referenceTime) reasons.push("POSE_NOT_AT_CAPTURE_TIME")
    const aligned = reasons.length === 0
    const pointWorldM = aligned && observation.measurement.kind === "POINT3D"
      ? applyRigid(pose!.bodyToWorld, applyRigid(calibration!.sensorToBody, observation.measurement.pointM))
      : null
    const unknowns = [
      clock.uncertaintyNs === null ? "CLOCK_UNCERTAINTY_UNKNOWN" : null,
      pose?.covariance == null ? "POSE_COVARIANCE_UNKNOWN" : null,
      calibration?.covariance == null ? "MOUNT_COVARIANCE_UNKNOWN" : null,
      "MEASUREMENT_COVARIANCE_NOT_SUPPLIED",
      "CROSS_CORRELATIONS_NOT_MODELED",
    ].filter((value): value is string => value !== null)
    const timingSensitivityM = pose?.velocityWorldMps && clock.uncertaintyNs !== null
      ? Math.hypot(...pose.velocityWorldMps) * Number(BigInt(clock.uncertaintyNs)) / 1e9
      : null
    return {
      id: observation.id,
      sessionId: observation.sessionId,
      sensorId: observation.sensorId,
      modality: sensor.modality,
      sourceObservationId: observation.sourceObservationId,
      calibrationId: calibration?.id ?? null,
      calibrationVersion: calibration?.version ?? null,
      poseId: observation.poseId,
      clockId: observation.clockId,
      referenceTimeNs: referenceTime?.toString() ?? null,
      alignment: aligned ? "DECLARED_POSE_AT_CAPTURE" as const : "UNRESOLVED" as const,
      reasons,
      pointWorldM,
      gnss: observation.gnss,
      association: observation.association,
      uncertainty: {
        unknowns,
        poseCovariance: pose?.covariance ?? null,
        calibrationCovariance: calibration?.covariance ?? null,
        clockUncertaintyNs: clock.uncertaintyNs,
        timingSensitivityM,
        timingInterpretation: "TRANSLATION_ONLY_SENSITIVITY_NOT_ERROR_BOUND" as const,
        propagatedCovariance: null,
      },
    }
  })

  const comparisons = input.comparisons.map((pair) => {
    const leftObservation = input.observations.find((observation) => observation.id === pair.leftId)!
    const rightObservation = input.observations.find((observation) => observation.id === pair.rightId)!
    const left = readings.find((reading) => reading.id === pair.leftId)!
    const right = readings.find((reading) => reading.id === pair.rightId)!
    const reasons: string[] = []
    if (
      leftObservation.association.status === "UNKNOWN"
      || rightObservation.association.status === "UNKNOWN"
      || !leftObservation.association.objectId
      || leftObservation.association.objectId !== rightObservation.association.objectId
    ) reasons.push("STATIC_CORRESPONDENCE_UNRESOLVED")
    if (left.alignment === "UNRESOLVED" || right.alignment === "UNRESOLVED") reasons.push("CAPTURE_POSE_ALIGNMENT_UNRESOLVED")
    let residual: { units: "m" | "px"; components: number[]; magnitude: number } | null = null
    if (reasons.length === 0 && left.pointWorldM && right.pointWorldM) {
      const components = right.pointWorldM.map((value, index) => value - left.pointWorldM![index])
      residual = { units: "m", components, magnitude: Math.hypot(...components) }
    } else if (reasons.length === 0) {
      const point = left.pointWorldM ?? right.pointWorldM
      const image = left.pointWorldM ? rightObservation : leftObservation
      const imageSensor = input.sensors.find((sensor) => sensor.id === image.sensorId)!
      const calibration = input.calibrations.find((candidate) => candidate.id === imageSensor.calibrationId)
      const pose = input.poses.find((candidate) => candidate.id === image.poseId)
      if (!point || image.measurement.kind !== "PIXEL" || !calibration?.intrinsics || !pose) reasons.push("MEASUREMENT_PAIR_UNSUPPORTED")
      else {
        const camera = inverseApply(calibration.sensorToBody, inverseApply(pose.bodyToWorld, point))
        if (camera[2] <= 1e-6) reasons.push("POINT_NOT_IN_FRONT_OF_CAMERA")
        else {
          const intrinsics = calibration.intrinsics
          const components = [
            image.measurement.pixel[0] - (intrinsics.fx * camera[0] / camera[2] + intrinsics.cx),
            image.measurement.pixel[1] - (intrinsics.fy * camera[1] / camera[2] + intrinsics.cy),
          ]
          residual = { units: "px", components, magnitude: Math.hypot(...components) }
        }
      }
    }
    return {
      ...pair,
      objectId: leftObservation.association.objectId,
      crossSession: leftObservation.sessionId !== rightObservation.sessionId,
      status: residual ? "DESCRIPTIVE_RESIDUAL" as const : "UNRESOLVED" as const,
      reasons,
      residual,
      interpretation: "CONDITIONAL_ON_DECLARED_STATIC_ASSOCIATION_AND_CALIBRATION" as const,
      calibratedAccuracyEstablished: false,
    }
  })

  const lineage = [...new Set([
    ...input.clocks.map((item) => item.sourceObservationId),
    ...input.calibrations.map((item) => item.sourceObservationId),
    ...input.poses.map((item) => item.sourceObservationId),
    ...input.observations.flatMap((item) => [item.sourceObservationId, item.association.sourceObservationId].filter((value): value is string => value !== null)),
  ])].sort()
  const payload = {
    contract: RECORDED_REPLAY_CONTRACT.id,
    contractVersion: RECORDED_REPLAY_CONTRACT.version,
    id: input.id,
    inputDigest: hashCanonical(input),
    classification: input.classification,
    method: RECORDED_REPLAY_CONTRACT,
    frame: { id: input.worldFrameId, units: "m" as const, axes: "RIGHT_HANDED" as const },
    referenceClockId: input.referenceClockId,
    readings,
    comparisons,
    coverage: {
      observations: readings.length,
      aligned: readings.filter((reading) => reading.alignment !== "UNRESOLVED").length,
      compared: comparisons.filter((comparison) => comparison.residual !== null).length,
    },
    sourceObservationIds: lineage,
    fieldAccuracyEstablished: false,
    physicalActionAuthorized: false,
    admission: "UNADMITTED" as const,
    authoritative: false,
  }
  return { ...payload, digest: hashCanonical(payload) }
}

function validateReplay(raw: RecordedReplayInput): RecordedReplayInput {
  const input = structuredClone(raw)
  exactKeys(input, ["id", "classification", "worldFrameId", "referenceClockId", "sensors", "clocks", "calibrations", "poses", "observations", "comparisons"])
  if (!identifier(input.id) || !identifier(input.worldFrameId) || !identifier(input.referenceClockId) || !(["SYNTHETIC", "RECORDED"] as const).includes(input.classification)) {
    throw new FoundationError("recorded-replay", "Replay needs bounded identities, a world frame, a reference clock, and a recognized classification.")
  }
  boundedUnique(input.sensors, 16, "sensor")
  boundedUnique(input.clocks, 16, "clock")
  boundedUnique(input.calibrations, 32, "calibration")
  boundedUnique(input.poses, 512, "pose")
  boundedUnique(input.observations, 512, "observation")
  boundedUnique(input.comparisons, 64, "comparison")
  if (input.observations.length < 1) throw new FoundationError("recorded-replay", "Replay requires at least one retained observation.")
  for (const sensor of input.sensors) {
    exactKeys(sensor, ["id", "modality", "calibrationId"])
    if (!(["CAMERA", "LIDAR", "RADAR", "GNSS", "IMU", "WHEEL_ODOMETRY"] as const).includes(sensor.modality)) throw new FoundationError("recorded-replay", "Unsupported sensor modality.")
    if (sensor.calibrationId !== null && !input.calibrations.some((calibration) => calibration.id === sensor.calibrationId && calibration.sensorId === sensor.id)) throw new FoundationError("recorded-replay", "Sensor calibration binding is missing.")
  }
  for (const clock of input.clocks) {
    exactKeys(clock, ["id", "basis", "offsetToReferenceNs", "uncertaintyNs", "validFromNs", "validUntilNs", "sourceObservationId"])
    nanos(clock.validFromNs); nanos(clock.validUntilNs)
    if (!(["UNIX_UTC", "TAI", "GPS", "MONOTONIC", "UNKNOWN"] as const).includes(clock.basis) || BigInt(clock.validUntilNs) < BigInt(clock.validFromNs) || !identifier(clock.sourceObservationId)) throw new FoundationError("recorded-replay", "Clock basis, validity, or lineage is invalid.")
    if (clock.offsetToReferenceNs !== null) nanos(clock.offsetToReferenceNs, true)
    if (clock.uncertaintyNs !== null) nanos(clock.uncertaintyNs)
    if (clock.basis === "UNKNOWN" && (clock.offsetToReferenceNs !== null || clock.uncertaintyNs !== null)) throw new FoundationError("recorded-replay", "Unknown clocks cannot imply calibrated alignment.")
  }
  for (const calibration of input.calibrations) {
    exactKeys(calibration, ["id", "sensorId", "version", "validFromReferenceNs", "validUntilReferenceNs", "sensorToBody", "covariance", "intrinsics", "sourceObservationId"])
    nanos(calibration.validFromReferenceNs); nanos(calibration.validUntilReferenceNs)
    if (BigInt(calibration.validUntilReferenceNs) < BigInt(calibration.validFromReferenceNs) || !identifier(calibration.version) || !identifier(calibration.sourceObservationId) || !input.sensors.some((sensor) => sensor.id === calibration.sensorId)) throw new FoundationError("recorded-replay", "Calibration validity, sensor, version, or lineage is invalid.")
    rigid(calibration.sensorToBody)
    covariance(calibration.covariance)
    if (calibration.intrinsics) {
      exactKeys(calibration.intrinsics, ["model", "fx", "fy", "cx", "cy"])
      finite([calibration.intrinsics.fx, calibration.intrinsics.fy, calibration.intrinsics.cx, calibration.intrinsics.cy], 4)
      if (calibration.intrinsics.model !== "RECTIFIED_PINHOLE" || calibration.intrinsics.fx <= 0 || calibration.intrinsics.fy <= 0) throw new FoundationError("recorded-replay", "Camera intrinsics are invalid.")
    }
  }
  for (const pose of input.poses) {
    exactKeys(pose, ["id", "sessionId", "referenceTimeNs", "bodyToWorld", "covariance", "velocityWorldMps", "sourceObservationId"])
    nanos(pose.referenceTimeNs); rigid(pose.bodyToWorld); covariance(pose.covariance)
    if (!identifier(pose.sessionId) || !identifier(pose.sourceObservationId)) throw new FoundationError("recorded-replay", "Pose identity or lineage is invalid.")
    if (pose.velocityWorldMps) finite(pose.velocityWorldMps, 3)
  }
  for (const observation of input.observations) {
    exactKeys(observation, ["id", "sessionId", "sensorId", "clockId", "captureTimeNs", "poseId", "sourceObservationId", "measurement", "association", "gnss"])
    nanos(observation.captureTimeNs)
    const sensor = input.sensors.find((candidate) => candidate.id === observation.sensorId)
    if (!sensor || !input.clocks.some((clock) => clock.id === observation.clockId) || !identifier(observation.sessionId) || !identifier(observation.sourceObservationId)) throw new FoundationError("recorded-replay", "Observation sensor, clock, session, or lineage is invalid.")
    if (observation.poseId !== null && !input.poses.some((pose) => pose.id === observation.poseId && pose.sessionId === observation.sessionId)) throw new FoundationError("recorded-replay", "Observation pose is missing or belongs to another session.")
    if (observation.measurement.kind === "POINT3D") {
      exactKeys(observation.measurement, ["kind", "pointM"]); finite(observation.measurement.pointM, 3)
      if (sensor.modality !== "LIDAR") throw new FoundationError("recorded-replay", "Only LiDAR point measurements are lifted into the world frame.")
    } else if (observation.measurement.kind === "PIXEL") {
      exactKeys(observation.measurement, ["kind", "pixel"]); finite(observation.measurement.pixel, 2)
      if (sensor.modality !== "CAMERA") throw new FoundationError("recorded-replay", "Pixel measurements require a camera.")
    } else {
      exactKeys(observation.measurement, ["kind"])
      if (observation.measurement.kind !== "CONTEXT") throw new FoundationError("recorded-replay", "Unsupported measurement kind.")
    }
    exactKeys(observation.association, ["objectId", "status", "sourceObservationId"])
    if (!(["ASSUMED_STATIC", "INDEPENDENT_STATIC_CHECK", "UNKNOWN"] as const).includes(observation.association.status)) throw new FoundationError("recorded-replay", "Unsupported association status.")
    if (observation.association.objectId !== null && !identifier(observation.association.objectId)) throw new FoundationError("recorded-replay", "Association object identity is invalid.")
    if (observation.association.sourceObservationId !== null && !identifier(observation.association.sourceObservationId)) throw new FoundationError("recorded-replay", "Association lineage is invalid.")
    if (observation.association.status !== "UNKNOWN" && (!identifier(observation.association.objectId) || !identifier(observation.association.sourceObservationId))) throw new FoundationError("recorded-replay", "A static association requires an object and annotation observation.")
    if (sensor.modality === "GNSS") {
      if (!observation.gnss) throw new FoundationError("recorded-replay", "GNSS context requires an explicit receiver solution status.")
      exactKeys(observation.gnss, ["solutionStatus", "correctionSource", "correctionAgeSeconds"])
      if (!(["RTK_FIXED", "RTK_FLOAT", "SINGLE", "POST_PROCESSED", "UNKNOWN"] as const).includes(observation.gnss.solutionStatus)) throw new FoundationError("recorded-replay", "Unsupported GNSS solution status.")
      if (observation.gnss.correctionSource !== null && !identifier(observation.gnss.correctionSource)) throw new FoundationError("recorded-replay", "GNSS correction source is invalid.")
      if (observation.gnss.correctionAgeSeconds !== null && (!Number.isFinite(observation.gnss.correctionAgeSeconds) || observation.gnss.correctionAgeSeconds < 0)) throw new FoundationError("recorded-replay", "GNSS correction age is invalid.")
    } else if (observation.gnss !== null) throw new FoundationError("recorded-replay", "GNSS status cannot be attached to another modality.")
  }
  for (const pair of input.comparisons) {
    exactKeys(pair, ["id", "leftId", "rightId"])
    if (pair.leftId === pair.rightId || !input.observations.some((observation) => observation.id === pair.leftId) || !input.observations.some((observation) => observation.id === pair.rightId)) throw new FoundationError("recorded-replay", "Comparison references are invalid.")
  }
  for (const key of ["sensors", "clocks", "calibrations", "poses", "observations", "comparisons"] as const) input[key].sort((left, right) => left.id.localeCompare(right.id))
  return input
}

function inverseApply(transform: RigidTransform, point: Vec3): Vec3 {
  return [0, 1, 2].map((axis) => transform.rotation.reduce((sum, row, index) => sum + row[axis] * (point[index] - transform.translationM[index]), 0)) as Vec3
}

function rigid(transform: RigidTransform): void {
  exactKeys(transform, ["rotation", "translationM"])
  finite(transform.translationM, 3)
  if (!Array.isArray(transform.rotation) || transform.rotation.length !== 3) throw new FoundationError("recorded-replay", "Rotation must be 3 by 3.")
  transform.rotation.forEach((row) => finite(row, 3))
  for (let left = 0; left < 3; left += 1) for (let right = 0; right < 3; right += 1) {
    const product = transform.rotation[left].reduce((sum, value, axis) => sum + value * transform.rotation[right][axis], 0)
    if (Math.abs(product - (left === right ? 1 : 0)) > 1e-8) throw new FoundationError("recorded-replay", "Rotation must be orthonormal.")
  }
  const [a, b, c] = transform.rotation
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
  if (Math.abs(determinant - 1) > 1e-8) throw new FoundationError("recorded-replay", "Reflections are not rigid rotations.")
}

function covariance(value: RecordedReplayInput["poses"][number]["covariance"]): void {
  if (value === null) return
  exactKeys(value, ["convention", "matrix"])
  if (value.convention !== "RIGHT_LOCAL_SE3_TX_TY_TZ_RX_RY_RZ" || value.matrix.length !== 6) throw new FoundationError("recorded-replay", "Unsupported pose covariance convention.")
  value.matrix.forEach((row) => finite(row, 6))
  const scale = Math.max(1, ...value.matrix.flat().map(Math.abs))
  const normalized = value.matrix.map((row) => row.map((entry) => entry / scale))
  for (let row = 0; row < 6; row += 1) for (let column = 0; column < 6; column += 1) if (Math.abs(normalized[row][column] - normalized[column][row]) > 1e-12) throw new FoundationError("recorded-replay", "Covariance must be symmetric.")
  for (let pivot = 0; pivot < 6; pivot += 1) {
    if (normalized[pivot][pivot] < -1e-12) throw new FoundationError("recorded-replay", "Covariance must be positive semidefinite.")
    if (normalized[pivot][pivot] <= 1e-12) {
      for (let row = pivot + 1; row < 6; row += 1) if (Math.abs(normalized[row][pivot]) > 1e-12) throw new FoundationError("recorded-replay", "Covariance has an invalid singular pivot.")
    } else {
      for (let row = pivot + 1; row < 6; row += 1) for (let column = pivot + 1; column < 6; column += 1) normalized[row][column] -= normalized[row][pivot] * normalized[pivot][column] / normalized[pivot][pivot]
    }
  }
}

function boundedUnique(values: Array<{ id: string }>, maximum: number, label: string): void {
  if (!Array.isArray(values) || values.length > maximum || values.some((value) => !identifier(value.id)) || new Set(values.map((value) => value.id)).size !== values.length) throw new FoundationError("recorded-replay", `Replay ${label} identities must be unique and bounded.`)
}

function nanos(value: unknown, signed = false): asserts value is string {
  const pattern = signed ? /^-?(0|[1-9][0-9]{0,20})$/ : /^(0|[1-9][0-9]{0,20})$/
  if (typeof value !== "string" || !pattern.test(value) || value === "-0") throw new FoundationError("recorded-replay", "Nanoseconds require a bounded exact decimal string.")
}

function finite(value: unknown, length: number): asserts value is number[] {
  if (!Array.isArray(value) || value.length !== length || value.some((item) => typeof item !== "number" || !Number.isFinite(item) || Math.abs(item) > 1e9)) throw new FoundationError("recorded-replay", "Coordinates must be bounded finite vectors.")
}

function exactKeys(value: object, expected: string[]): void {
  const keys = Object.keys(value).sort()
  const wanted = [...expected].sort()
  if (keys.length !== wanted.length || keys.some((key, index) => key !== wanted[index])) throw new FoundationError("recorded-replay-contract", "Replay input has missing or unexpected fields.")
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value)
}
