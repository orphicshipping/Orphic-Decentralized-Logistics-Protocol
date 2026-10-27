import { FoundationError, hashCanonical } from "../foundation/canonical"

export type BevCalibration = {
  id: string
  contentDigest: string
  validFrom: string
  validUntil: string
  imageWidth: number
  imageHeight: number
  fx: number
  fy: number
  cx: number
  cy: number
  /** Maps OpenCV camera axes (right, down, forward) to the declared world frame. */
  cameraToWorldRotation: readonly (readonly number[])[]
  cameraOriginM: readonly number[]
  groundZM: number
  frame: string
  /** Independent horizontal calibration error bound; null means unknown, not zero. */
  horizontalErrorBoundM: number | null
  sourceObservationIds: readonly string[]
}

export type BevProjectionRequest = {
  contract: "sensing.camera-ground.request.v1"
  tenantId: string
  projectionId: string
  capturedAt: string
  inputObservationIds: readonly string[]
  calibration: BevCalibration
  bounds: { minX: number; maxX: number; minY: number; maxY: number; maxGroundRangeM: number }
  samples: readonly {
    id: string
    pixel: readonly number[] | null
    visibility: "observed" | "occluded" | "missing"
    pixelCovariance: readonly (readonly number[])[] | null
    sourceObservationIds: readonly string[]
  }[]
}

type UnavailableReason = "occluded" | "missing" | "outside-image" | "near-horizon" | "behind-camera" | "beyond-range" | "outside-bounds"
export type BevProjectedSample = {
  id: string
  status: "PROJECTED" | "UNAVAILABLE"
  reason: UnavailableReason | null
  groundHypothesisM: [number, number, number] | null
  pixelOnlyGroundCovarianceM2: number[][] | null
  calibrationHorizontalErrorBoundM: number | null
  uncertaintyComplete: false
  sourceObservationIds: string[]
}

export type BevProjectionReceipt = {
  contract: "sensing.camera-ground.receipt.v1"
  tenantId: string
  projectionId: string
  capturedAt: string
  inputDigest: string
  calibrationDigest: string
  contentDigest: string
  frame: string
  samples: BevProjectedSample[]
  sourceObservationIds: string[]
  coverage: { isPartial: true; basis: "requested-samples-only"; projectedCount: number; unavailableCount: number; areaCoverageFraction: null }
  assumptions: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const MAX_SAMPLES = 512
const MIN_GROUND_COSINE = 0.01
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const CALIBRATION_KEYS = ["id", "contentDigest", "validFrom", "validUntil", "imageWidth", "imageHeight", "fx", "fy", "cx", "cy", "cameraToWorldRotation", "cameraOriginM", "groundZM", "frame", "horizontalErrorBoundM", "sourceObservationIds"]

/** Canonical digest of the entire calibration payload except contentDigest itself. */
export function bevCalibrationDigest(calibration: Omit<BevCalibration, "contentDigest">): string {
  return `sha256:${hashCanonical(calibration)}`
}

export function projectCameraToGround(request: BevProjectionRequest): BevProjectionReceipt {
  validateRequest(request)
  const calibration = request.calibration
  const samples = request.samples.map((sample): BevProjectedSample => {
    const result: BevProjectedSample = {
      id: sample.id, status: "UNAVAILABLE", reason: null, groundHypothesisM: null,
      pixelOnlyGroundCovarianceM2: null, calibrationHorizontalErrorBoundM: calibration.horizontalErrorBoundM,
      uncertaintyComplete: false, sourceObservationIds: [...new Set([...calibration.sourceObservationIds, ...sample.sourceObservationIds])].sort(),
    }
    if (sample.visibility !== "observed") return { ...result, reason: sample.visibility }
    const [u, v] = sample.pixel!
    if (u < 0 || v < 0 || u >= calibration.imageWidth || v >= calibration.imageHeight) return { ...result, reason: "outside-image" }
    const cameraRay = [(u - calibration.cx) / calibration.fx, (v - calibration.cy) / calibration.fy, 1]
    const ray = calibration.cameraToWorldRotation.map((row) => dot(row, cameraRay))
    if (Math.abs(ray[2]) / Math.hypot(...ray) < MIN_GROUND_COSINE) return { ...result, reason: "near-horizon" }
    const deltaZ = calibration.groundZM - calibration.cameraOriginM[2]
    const distance = deltaZ / ray[2]
    if (distance <= 0) return { ...result, reason: "behind-camera" }
    const point: [number, number, number] = [calibration.cameraOriginM[0] + distance * ray[0], calibration.cameraOriginM[1] + distance * ray[1], calibration.groundZM]
    if (Math.hypot(point[0] - calibration.cameraOriginM[0], point[1] - calibration.cameraOriginM[1]) > request.bounds.maxGroundRangeM) return { ...result, reason: "beyond-range" }
    if (point[0] < request.bounds.minX || point[0] > request.bounds.maxX || point[1] < request.bounds.minY || point[1] > request.bounds.maxY) return { ...result, reason: "outside-bounds" }
    // Differentiate C_xy + deltaZ * ray_xy / ray_z with respect to u,v.
    const jacobian = [0, 1].map((axis) => [0, 1].map((pixelAxis) => {
      const focal = pixelAxis === 0 ? calibration.fx : calibration.fy
      const derivativeAxis = calibration.cameraToWorldRotation[axis][pixelAxis] / focal
      const derivativeZ = calibration.cameraToWorldRotation[2][pixelAxis] / focal
      return deltaZ * (derivativeAxis * ray[2] - ray[axis] * derivativeZ) / (ray[2] * ray[2])
    }))
    const covariance = sample.pixelCovariance === null ? null : factorPushforward(jacobian, sample.pixelCovariance)
    if (!point.every(Number.isFinite) || covariance?.some((row) => row.some((value) => !Number.isFinite(value)))) fail("bev-numerics", "Projection produced non-finite geometry or uncertainty.")
    return { ...result, status: "PROJECTED", groundHypothesisM: point, pixelOnlyGroundCovarianceM2: covariance }
  })
  const payload = {
    contract: "sensing.camera-ground.receipt.v1" as const, tenantId: request.tenantId, projectionId: request.projectionId,
    capturedAt: request.capturedAt, inputDigest: `sha256:${hashCanonical(request)}`, calibrationDigest: calibration.contentDigest,
    frame: calibration.frame, samples,
    sourceObservationIds: [...new Set(samples.flatMap((sample) => sample.sourceObservationIds))].sort(),
    coverage: { isPartial: true as const, basis: "requested-samples-only" as const, projectedCount: samples.filter((sample) => sample.status === "PROJECTED").length, unavailableCount: samples.filter((sample) => sample.status === "UNAVAILABLE").length, areaCoverageFraction: null },
    assumptions: [
      "Input pixels are already undistorted in the calibration resolution; pixel coordinates use u right and v down.",
      "Ray intersections assume a horizontal ground plane in a metric world frame and are hypotheses, not measured obstacle positions.",
      "Visibility is supplied evidence; this method does not detect occlusions, infer occupancy, or fill missing samples.",
      "Covariance is a first-order pixel-only pushforward conditional on fixed calibration and plane; pose, timing, plane-height, and distortion uncertainty are excluded.",
      "Covariance uses a pivoted factor pushforward in IEEE-754 binary64; roundoff remains and first-order covariance is not a total accuracy guarantee.",
      "Calibration horizontal error is retained separately and is not converted into a covariance or a total accuracy claim.",
      "Sparse successful projections do not establish visible area, collision-free space, or permission to execute.",
    ],
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const,
  }
  return { ...payload, contentDigest: `sha256:${hashCanonical(payload)}` }
}

/** Recompute against the retained request so a forged executor receipt cannot gain authority or change geometry. */
export function validateBevProjectionReceipt(receipt: unknown, request: BevProjectionRequest): BevProjectionReceipt {
  const expected = projectCameraToGround(request)
  // Only JSON data can reach this comparison; descriptor validation avoids evaluating accessors.
  assertJson(receipt, 0, { count: 0 })
  if (hashCanonical(receipt) !== hashCanonical(expected)) fail("bev-receipt", "Projection receipt differs from the retained request computation.")
  return receipt as BevProjectionReceipt
}

function validateRequest(request: BevProjectionRequest): void {
  assertJson(request, 0, { count: 0 })
  exact(request, ["contract", "tenantId", "projectionId", "capturedAt", "inputObservationIds", "calibration", "bounds", "samples"])
  if (request.contract !== "sensing.camera-ground.request.v1" || !identifier(request.tenantId) || !identifier(request.projectionId)) fail("bev-request", "A tenant-bound projection identity and v1 contract are required.")
  const capturedAt = timestamp(request.capturedAt)
  const calibration = request.calibration
  exact(calibration, CALIBRATION_KEYS)
  if (!identifier(calibration.id) || !identifier(calibration.frame)) fail("bev-calibration", "Calibration identity and metric frame are required.")
  const validFrom = timestamp(calibration.validFrom)
  const validUntil = timestamp(calibration.validUntil)
  if (validUntil <= validFrom || capturedAt < validFrom || capturedAt >= validUntil) fail("bev-calibration-time", "Capture time must fall within the calibration's half-open validity interval.")
  if (!Number.isInteger(calibration.imageWidth) || !Number.isInteger(calibration.imageHeight) || calibration.imageWidth < 1 || calibration.imageHeight < 1 || calibration.imageWidth > 32768 || calibration.imageHeight > 32768) fail("bev-calibration", "Image dimensions must be bounded positive integers.")
  for (const value of [calibration.fx, calibration.fy]) if (!finite(value) || value < 1e-6 || value > 1e7) fail("bev-calibration", "Focal lengths must be finite positive pixel values.")
  for (const value of [calibration.cx, calibration.cy]) if (!finite(value) || Math.abs(value) > 65536) fail("bev-calibration", "Principal point must be bounded pixel coordinates.")
  vector(calibration.cameraOriginM, 3, 1e7)
  if (!finite(calibration.groundZM) || Math.abs(calibration.groundZM) > 1e7 || calibration.cameraOriginM[2] <= calibration.groundZM) fail("bev-calibration", "The camera must be above the declared horizontal ground plane.")
  if (calibration.horizontalErrorBoundM !== null && (!finite(calibration.horizontalErrorBoundM) || calibration.horizontalErrorBoundM < 0 || calibration.horizontalErrorBoundM > 10000)) fail("bev-calibration", "Calibration error must be an explicit non-negative bound or null.")
  const rotation = calibration.cameraToWorldRotation
  if (!Array.isArray(rotation) || rotation.length !== 3) fail("bev-rotation", "A proper 3x3 camera-to-world rotation is required.")
  rotation.forEach((row) => vector(row, 3, 1))
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) if (Math.abs(dot(rotation[i], rotation[j]) - (i === j ? 1 : 0)) > 1e-8) fail("bev-rotation", "Camera-to-world rotation must be orthonormal.")
  const determinant = rotation[0][0] * (rotation[1][1] * rotation[2][2] - rotation[1][2] * rotation[2][1]) - rotation[0][1] * (rotation[1][0] * rotation[2][2] - rotation[1][2] * rotation[2][0]) + rotation[0][2] * (rotation[1][0] * rotation[2][1] - rotation[1][1] * rotation[2][0])
  if (Math.abs(determinant - 1) > 1e-8) fail("bev-rotation", "A reflection is not a camera rotation.")
  lineage(calibration.sourceObservationIds)
  const { contentDigest, ...calibrationPayload } = calibration
  if (contentDigest !== bevCalibrationDigest(calibrationPayload)) fail("bev-calibration-digest", "Calibration content digest must match its complete canonical payload.")
  exact(request.bounds, ["minX", "maxX", "minY", "maxY", "maxGroundRangeM"])
  for (const value of Object.values(request.bounds)) if (!finite(value) || Math.abs(value) > 1e7) fail("bev-bounds", "Projection bounds must be finite metric coordinates.")
  if (request.bounds.maxX <= request.bounds.minX || request.bounds.maxY <= request.bounds.minY || request.bounds.maxGroundRangeM <= 0 || request.bounds.maxGroundRangeM > 100000) fail("bev-bounds", "Projection bounds and range must be positive and ordered.")
  if (!Array.isArray(request.samples) || request.samples.length < 1 || request.samples.length > MAX_SAMPLES) fail("bev-samples", `Supply 1 through ${MAX_SAMPLES} requested samples.`)
  lineage(request.inputObservationIds)
  const ids = new Set<string>()
  for (const sample of request.samples) {
    exact(sample, ["id", "pixel", "visibility", "pixelCovariance", "sourceObservationIds"])
    if (!identifier(sample.id) || ids.has(sample.id)) fail("bev-samples", "Sample identities must be unique and bounded.")
    ids.add(sample.id)
    if (typeof sample.visibility !== "string" || !["observed", "occluded", "missing"].includes(sample.visibility)) fail("bev-samples", "Visibility must explicitly be observed, occluded, or missing.")
    if (sample.pixel !== null) vector(sample.pixel, 2, 1e7)
    if (sample.visibility === "observed" && sample.pixel === null) fail("bev-samples", "An observed sample needs an actual pixel.")
    if (sample.pixel === null && sample.pixelCovariance !== null) fail("bev-samples", "A missing pixel cannot carry pixel covariance.")
    lineage(sample.sourceObservationIds)
    if (sample.pixelCovariance !== null) {
      const covariance = sample.pixelCovariance
      if (!Array.isArray(covariance) || covariance.length !== 2) fail("bev-covariance", "Pixel covariance must be a 2x2 matrix or null.")
      covariance.forEach((row) => vector(row, 2, 1e8))
      if (covariance[0][0] < 0 || covariance[1][1] < 0 || covariance[0][1] !== covariance[1][0] || covariance[0][1] * covariance[0][1] > covariance[0][0] * covariance[1][1]) fail("bev-covariance", "Pixel covariance must be symmetric positive semidefinite.")
    }
  }
  const union = [...new Set([...calibration.sourceObservationIds, ...request.samples.flatMap((sample) => sample.sourceObservationIds)])].sort()
  if (hashCanonical([...request.inputObservationIds].sort()) !== hashCanonical(union)) fail("bev-lineage", "Declared inputs must equal the complete calibration and sample source union.")
}

/** Pivoted covariance factorization avoids subtracting large terms in J Sigma J^T. */
function factorPushforward(jacobian: number[][], covariance: readonly (readonly number[])[]): number[][] {
  const pivot = covariance[0][0] >= covariance[1][1] ? 0 : 1
  const other = 1 - pivot
  const first = Math.sqrt(covariance[pivot][pivot])
  const cross = first === 0 ? 0 : covariance[other][pivot] / first
  // Request validation establishes PSD. A tiny negative Schur complement can only
  // be roundoff at the semidefinite boundary, not permission to repair invalid input.
  const second = Math.sqrt(Math.max(0, covariance[other][other] - cross * cross))
  const transformed = jacobian.map((row) => [row[pivot] * first + row[other] * cross, row[other] * second])
  const xx = transformed[0][0] ** 2 + transformed[0][1] ** 2
  const yy = transformed[1][0] ** 2 + transformed[1][1] ** 2
  const xy = transformed[0][0] * transformed[1][0] + transformed[0][1] * transformed[1][1]
  return [[xx, xy], [xy, yy]]
}

function fail(code: string, message: string): never { throw new FoundationError(code, message) }
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) }
function identifier(value: unknown): value is string { return typeof value === "string" && ID.test(value) }
function dot(a: readonly number[], b: readonly number[]): number { return a.reduce((sum, value, index) => sum + value * b[index], 0) }
function vector(value: unknown, length: number, bound: number): asserts value is number[] {
  if (!Array.isArray(value) || value.length !== length || value.some((entry) => !finite(entry) || Math.abs(entry) > bound)) fail("bev-vector", "Vector shape or finite numeric bounds are invalid.")
}
function timestamp(value: unknown): number {
  if (typeof value !== "string" || !TIME.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("bev-time", "Times must be canonical UTC timestamps with millisecond precision.")
  return Date.parse(value)
}
function lineage(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 256 || value.some((id) => !identifier(id)) || new Set(value).size !== value.length) fail("bev-lineage", "Source observation identities must be unique, nonempty, and bounded.")
}
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail("bev-shape", "Expected a plain data object.")
  const names = Reflect.ownKeys(value)
  if (names.length !== keys.length || names.some((key) => typeof key !== "string" || !keys.includes(key) || !("value" in Object.getOwnPropertyDescriptor(value, key)!))) fail("bev-shape", "Unexpected, absent, or accessor fields are forbidden.")
}
function assertJson(value: unknown, depth: number, budget: { count: number }): void {
  budget.count += 1
  if (depth > 20 || budget.count > 300000) fail("bev-receipt", "Receipt exceeds JSON bounds.")
  if (typeof value === "string" && value.length > 4096) fail("bev-receipt", "JSON strings must be bounded.")
  if (value === null || typeof value === "string" || typeof value === "boolean" || finite(value)) return
  if (Array.isArray(value)) {
    if (value.length > 10000 || Reflect.ownKeys(value).some((key) => key !== "length" && (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key)))) fail("bev-receipt", "Receipt arrays must be bounded plain lists.")
    for (let i = 0; i < value.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i))
      if (!descriptor || !("value" in descriptor)) fail("bev-receipt", "Receipt arrays must contain plain data.")
      assertJson(descriptor.value, depth + 1, budget)
    }
    return
  }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) fail("bev-receipt", "Receipt must contain JSON data only.")
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== "string" || !("value" in descriptor)) fail("bev-receipt", "Receipt must contain plain fields only.")
    assertJson(descriptor.value, depth + 1, budget)
  }
}
