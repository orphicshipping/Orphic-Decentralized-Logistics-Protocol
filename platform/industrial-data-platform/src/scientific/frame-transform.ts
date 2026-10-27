import { FoundationError, hashCanonical } from "../foundation/canonical"

export type FrameUnit = "m" | "mm"
export type FrameCalibration = {
  id: string
  fromFrame: string
  toFrame: string
  fromUnit: FrameUnit
  toUnit: FrameUnit
  /** Proper rotation between Cartesian axes; unit conversion is applied separately. */
  rotation: readonly (readonly number[])[]
  /** Translation in destination coordinate units. */
  translation: readonly number[]
  validFrom: string
  validUntil: string
  sourceObservationIds: readonly string[]
  contentDigest: string
}

export type FrameTransformSample = {
  id: string
  kind: "point" | "vector"
  frame: string
  unit: FrameUnit
  coordinates: readonly (number | null)[]
  /** Coordinate covariance in squared input units; null is unknown, never zero. */
  covariance: readonly (readonly number[])[] | null
  sourceObservationIds: readonly string[]
}

export type FrameTransformRequest = {
  contract: "spatial.frame-transform.request.v1"
  tenantId: string
  transformationId: string
  capturedAt: string
  inputObservationIds: readonly string[]
  calibrations: readonly FrameCalibration[]
  /** Listed in application order: step 0 is applied first. */
  steps: readonly { calibrationId: string; direction: "forward" | "inverse" }[]
  samples: readonly FrameTransformSample[]
}

export type FrameTransformReceipt = {
  contract: "spatial.frame-transform.receipt.v1"
  tenantId: string
  transformationId: string
  capturedAt: string
  inputDigest: string
  method: "scaled-rigid-affine-composition"
  fromFrame: string
  toFrame: string
  fromUnit: FrameUnit
  toUnit: FrameUnit
  composite: { linear: number[][]; translation: number[] }
  trace: { calibrationId: string; calibrationDigest: string; direction: "forward" | "inverse"; fromFrame: string; toFrame: string; fromUnit: FrameUnit; toUnit: FrameUnit }[]
  samples: {
    id: string
    kind: "point" | "vector"
    frame: string
    unit: FrameUnit
    coordinates: (number | null)[]
    covariance: number[][] | null
    covarianceBasis: "input-coordinate-only-conditional-on-fixed-calibration" | "unknown"
    absentCoordinateIndices: number[]
    partial: boolean
    uncertaintyComplete: false
    sourceObservationIds: string[]
  }[]
  sourceObservationIds: string[]
  partial: boolean
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^sha256:[0-9a-f]{64}$/
const CALIBRATION_FIELDS = ["id", "fromFrame", "toFrame", "fromUnit", "toUnit", "rotation", "translation", "validFrom", "validUntil", "sourceObservationIds", "contentDigest"]
const metersPerUnit: Record<FrameUnit, number> = { m: 1, mm: 0.001 }

export function frameCalibrationDigest(calibration: Omit<FrameCalibration, "contentDigest">): string {
  json(calibration)
  return `sha256:${hashCanonical(calibration)}`
}

/** Applies declared affine calibrations; it performs neither calibration estimation nor CRS conversion. */
export function transformFrameChain(request: FrameTransformRequest): FrameTransformReceipt {
  validateRequest(request)
  const byId = new Map(request.calibrations.map((item) => [item.id, item]))
  let linear = identity()
  let translation = [0, 0, 0]
  let fromFrame = ""
  let fromUnit: FrameUnit = "m"
  let toFrame = ""
  let toUnit: FrameUnit = "m"
  const trace: FrameTransformReceipt["trace"] = []
  const calibrationSources = union(request.calibrations.flatMap((item) => [...item.sourceObservationIds]))
  for (const [index, step] of request.steps.entries()) {
    const calibration = byId.get(step.calibrationId)!
    const scale = metersPerUnit[calibration.fromUnit] / metersPerUnit[calibration.toUnit]
    let nextLinear = calibration.rotation.map((row) => row.map((value) => value * scale))
    let nextTranslation = [...calibration.translation]
    const reverse = step.direction === "inverse"
    const stepFrom = reverse ? calibration.toFrame : calibration.fromFrame
    const stepTo = reverse ? calibration.fromFrame : calibration.toFrame
    const unitFrom = reverse ? calibration.toUnit : calibration.fromUnit
    const unitTo = reverse ? calibration.fromUnit : calibration.toUnit
    if (reverse) {
      nextLinear = inverse(nextLinear)
      nextTranslation = matvec(nextLinear, nextTranslation).map((value) => -value)
    }
    if (index === 0) { fromFrame = stepFrom; fromUnit = unitFrom }
    else if (toFrame !== stepFrom || toUnit !== unitFrom) fail("Calibration steps must connect exactly by frame and coordinate unit.")
    linear = multiply(nextLinear, linear)
    translation = matvec(nextLinear, translation).map((value, axis) => value + nextTranslation[axis])
    toFrame = stepTo; toUnit = unitTo
    trace.push({ calibrationId: calibration.id, calibrationDigest: calibration.contentDigest, direction: step.direction, fromFrame: stepFrom, toFrame: stepTo, fromUnit: unitFrom, toUnit: unitTo })
  }
  finiteMatrix(linear, 1e18)
  finiteVector(translation, 1e18)
  const samples = request.samples.map((sample): FrameTransformReceipt["samples"][number] => {
    if (sample.frame !== fromFrame || sample.unit !== fromUnit) fail("Every sample must match the chain's source frame and unit.")
    const coordinates = linear.map((row, axis) => {
      // A missing value stays unknown whenever its coefficient is nonzero. Tiny coefficients are not silently dropped.
      if (sample.coordinates.some((value, column) => value === null && row[column] !== 0)) return null
      const value = row.reduce((sum, coefficient, column) => sum + (sample.coordinates[column] === null ? 0 : coefficient * sample.coordinates[column]!), 0)
        + (sample.kind === "point" ? translation[axis] : 0)
      if (!Number.isFinite(value) || Math.abs(value) > 1e18) fail("Transformed coordinates exceed their finite numerical bound.")
      return value
    })
    const covariance = sample.covariance === null ? null : pushCovariance(linear, sample.covariance)
    const absentCoordinateIndices = coordinates.flatMap((value, index) => value === null ? [index] : [])
    return {
      id: sample.id, kind: sample.kind, frame: toFrame, unit: toUnit, coordinates, covariance,
      covarianceBasis: covariance === null ? "unknown" : "input-coordinate-only-conditional-on-fixed-calibration",
      absentCoordinateIndices, partial: absentCoordinateIndices.length > 0, uncertaintyComplete: false,
      sourceObservationIds: union([...calibrationSources, ...sample.sourceObservationIds]),
    }
  })
  const body: Omit<FrameTransformReceipt, "contentDigest"> = {
    contract: "spatial.frame-transform.receipt.v1", tenantId: request.tenantId, transformationId: request.transformationId,
    capturedAt: request.capturedAt, inputDigest: `sha256:${hashCanonical(request)}`, method: "scaled-rigid-affine-composition",
    fromFrame, toFrame, fromUnit, toUnit, composite: { linear, translation }, trace, samples,
    sourceObservationIds: union([...calibrationSources, ...request.samples.flatMap((item) => [...item.sourceObservationIds])]),
    partial: samples.some((sample) => sample.partial), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Cartesian scaled-rigid calibrations only; frame labels are not geodetic CRS definitions, datum transformations, or registration accuracy evidence.",
      "Steps are applied in listed order using IEEE-754 binary64 affine composition and numerical inverse; roundoff and cancellation remain.",
      "Point translation is in destination units. Vectors receive the linear map only; no time derivative, moving-frame velocity, or inertial compensation is inferred.",
      "Covariance is conditional on fixed calibration. Calibration, timing, inter-sample, and shared pose uncertainty are not estimated or silently zero-filled.",
      "Null coordinates remain unknown for every nonzero composite dependency. Known axes do not establish a complete point or full spatial coverage.",
      "Declared source references and calibration digests establish request identity and custody, not physical calibration validity, measurement support, or permission to act.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validateRequest(request: FrameTransformRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "transformationId", "capturedAt", "inputObservationIds", "calibrations", "steps", "samples"])
  if (request.contract !== "spatial.frame-transform.request.v1" || !id(request.tenantId) || !id(request.transformationId)) fail("A tenant-bound v1 frame transformation identity is required.")
  const captured = timestamp(request.capturedAt)
  sources(request.inputObservationIds)
  if (!Array.isArray(request.calibrations) || request.calibrations.length < 1 || request.calibrations.length > 16) fail("Supply one through sixteen calibrations.")
  const calibrationIds = new Set<string>()
  for (const calibration of request.calibrations) {
    exact(calibration, CALIBRATION_FIELDS)
    if (!id(calibration.id) || calibrationIds.has(calibration.id) || !id(calibration.fromFrame) || !id(calibration.toFrame) || calibration.fromFrame === calibration.toFrame) fail("Calibration identities and distinct source/destination frames are required.")
    calibrationIds.add(calibration.id)
    unit(calibration.fromUnit); unit(calibration.toUnit)
    finiteMatrix(calibration.rotation, 1)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      if (Math.abs(dot(calibration.rotation[i], calibration.rotation[j]) - (i === j ? 1 : 0)) > 1e-10) fail("Calibration rotation must be orthonormal.")
    }
    if (Math.abs(determinant(calibration.rotation) - 1) > 1e-10) fail("Calibration rotation must be proper; reflections are refused.")
    finiteVector(calibration.translation, 1e12)
    const start = timestamp(calibration.validFrom), end = timestamp(calibration.validUntil)
    if (start >= end || captured < start || captured >= end) fail("Capture time must lie in every calibration's half-open validity interval.")
    sources(calibration.sourceObservationIds)
    const { contentDigest, ...body } = calibration
    if (!DIGEST.test(contentDigest) || frameCalibrationDigest(body) !== contentDigest) fail("Calibration content does not match its complete canonical digest.")
  }
  if (!Array.isArray(request.steps) || request.steps.length < 1 || request.steps.length > 16) fail("Supply one through sixteen ordered calibration steps.")
  const usedIds = new Set<string>()
  for (const step of request.steps) {
    exact(step, ["calibrationId", "direction"])
    if (!calibrationIds.has(step.calibrationId) || (step.direction !== "forward" && step.direction !== "inverse")) fail("Steps must select a supplied calibration and explicit direction.")
    usedIds.add(step.calibrationId)
  }
  if (usedIds.size !== calibrationIds.size) fail("Unused calibrations cannot inflate input lineage.")
  if (!Array.isArray(request.samples) || request.samples.length < 1 || request.samples.length > 256) fail("Supply one through 256 coordinate samples.")
  const sampleIds = new Set<string>()
  for (const sample of request.samples) {
    exact(sample, ["id", "kind", "frame", "unit", "coordinates", "covariance", "sourceObservationIds"])
    if (!id(sample.id) || sampleIds.has(sample.id) || !id(sample.frame) || (sample.kind !== "point" && sample.kind !== "vector")) fail("Samples need unique identities, an explicit frame and point/vector kind.")
    sampleIds.add(sample.id); unit(sample.unit); sources(sample.sourceObservationIds)
    if (!Array.isArray(sample.coordinates) || sample.coordinates.length !== 3 || sample.coordinates.some((value: unknown) => value !== null && (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12))) fail("Coordinates must be three bounded numbers or explicit nulls.")
    if (sample.covariance !== null) {
      if (sample.coordinates.includes(null)) fail("Partial coordinates require unknown covariance; no complete covariance can be asserted for an absent input coordinate.")
      covarianceFactor(sample.covariance)
    }
  }
  const used = union([...request.calibrations.flatMap((item) => [...item.sourceObservationIds]), ...request.samples.flatMap((item) => [...item.sourceObservationIds])])
  if (hashCanonical(used) !== hashCanonical([...request.inputObservationIds].sort())) fail("Input lineage must exactly equal all calibration and sample source references.")
  if (Buffer.byteLength(JSON.stringify(request), "utf8") > 55 * 1024) fail("Frame transform requests are limited to 55 KiB for retained request custody.")
}

function covarianceFactor(matrix: readonly (readonly number[])[]): number[][] {
  finiteMatrix(matrix, 1e18)
  const scale = Math.max(...matrix.flatMap((row) => row.map(Math.abs)))
  if (matrix.some((row, i) => row[i] < 0)) fail("Covariance variances cannot be negative.")
  if (scale === 0) return [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const a = matrix.map((row) => row.map((value) => value / scale))
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
    if (Math.abs(a[i][j] - a[j][i]) > 1e-12) fail("Covariance must be symmetric.")
    a[i][j] = a[j][i] = (a[i][j] + a[j][i]) / 2
  }
  const order = [0, 1, 2]
  const l = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let k = 0; k < 3; k++) {
    let pivot = k
    for (let row = k + 1; row < 3; row++) if (a[row][row] > a[pivot][pivot]) pivot = row
    if (pivot !== k) {
      ;[a[k], a[pivot]] = [a[pivot], a[k]]
      for (let row = 0; row < 3; row++) [a[row][k], a[row][pivot]] = [a[row][pivot], a[row][k]]
      ;[l[k], l[pivot]] = [l[pivot], l[k]]
      ;[order[k], order[pivot]] = [order[pivot], order[k]]
    }
    if (a[k][k] < -1e-12) fail("Covariance must be positive semidefinite.")
    if (a[k][k] <= 0) {
      if (a.slice(k).some((row) => row.slice(k).some((value) => Math.abs(value) > 1e-12))) fail("Covariance has a nonzero residual on a null variance axis.")
      break
    }
    l[k][k] = Math.sqrt(a[k][k])
    for (let row = k + 1; row < 3; row++) l[row][k] = a[row][k] / l[k][k]
    for (let row = k + 1; row < 3; row++) for (let column = row; column < 3; column++) {
      a[row][column] -= l[row][k] * l[column][k]
      a[column][row] = a[row][column]
    }
  }
  const factor = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) factor[order[row]][column] = l[row][column] * Math.sqrt(scale)
  return factor
}

function pushCovariance(linear: readonly (readonly number[])[], matrix: readonly (readonly number[])[]): number[][] {
  const b = multiply(linear, covarianceFactor(matrix))
  const out = identity().map((row) => row.map(() => 0))
  for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) out[i][j] = out[j][i] = dot(b[i], b[j])
  finiteMatrix(out, 1e30)
  return out
}

function inverse(matrix: readonly (readonly number[])[]): number[][] {
  const a = matrix.map((row, i) => [...row, ...identity()[i]])
  for (let column = 0; column < 3; column++) {
    let pivot = column
    for (let row = column + 1; row < 3; row++) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row
    if (a[pivot][column] === 0) fail("Calibration inverse is singular.")
    ;[a[column], a[pivot]] = [a[pivot], a[column]]
    const divisor = a[column][column]
    a[column] = a[column].map((value) => value / divisor)
    for (let row = 0; row < 3; row++) if (row !== column) {
      const coefficient = a[row][column]
      a[row] = a[row].map((value, i) => value - coefficient * a[column][i])
    }
  }
  const result = a.map((row) => row.slice(3))
  finiteMatrix(result, 1e6)
  return result
}

function identity(): number[][] { return [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }
function matvec(matrix: readonly (readonly number[])[], vector: readonly number[]): number[] { return matrix.map((row) => dot(row, vector)) }
function multiply(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): number[][] { return a.map((row) => [0, 1, 2].map((column) => dot(row, b.map((other) => other[column])))) }
function dot(a: readonly number[], b: readonly number[]): number { return a.reduce((sum, value, i) => sum + value * b[i], 0) }
function determinant(m: readonly (readonly number[])[]): number { return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]) }
function finiteVector(value: readonly number[], maximum: number): void { if (!Array.isArray(value) || value.length !== 3 || value.some((number) => typeof number !== "number" || !Number.isFinite(number) || Math.abs(number) > maximum)) fail("A bounded finite 3-vector is required.") }
function finiteMatrix(value: readonly (readonly number[])[], maximum: number): void { if (!Array.isArray(value) || value.length !== 3) fail("A 3x3 matrix is required."); value.forEach((row) => finiteVector(row, maximum)) }
function sources(value: readonly string[]): void { if (!Array.isArray(value) || value.length < 1 || value.length > 1_000 || value.some((item) => !id(item)) || new Set(value).size !== value.length) fail("Source identities must be unique, nonempty and bounded.") }
function id(value: unknown): value is string { return typeof value === "string" && ID.test(value) }
function union(value: readonly string[]): string[] { return [...new Set(value)].sort() }
function unit(value: unknown): asserts value is FrameUnit { if (value !== "m" && value !== "mm") fail("Only explicitly labelled metre or millimetre Cartesian coordinates are supported.") }
function timestamp(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("An exact ISO UTC timestamp with milliseconds is required."); return Date.parse(value as string) }
function exact(value: unknown, keys: readonly string[]): void { if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Object shape has missing or unexpected fields.") }
function fail(message: string): never { throw new FoundationError("frame-transform-invalid", message) }

function json(value: unknown, depth = 0, budget = { count: 0 }): void {
  if (++budget.count > 20_000 || depth > 16) fail("Request exceeds bounded structural complexity.")
  if (value === null || typeof value === "boolean" || typeof value === "string") return
  if (typeof value === "number") { if (!Number.isFinite(value)) fail("Non-finite JSON value refused."); return }
  if (typeof value !== "object" || Object.getOwnPropertySymbols(value).length) fail("Only JSON-shaped values are accepted.")
  const prototype = Object.getPrototypeOf(value)
  if (Array.isArray(value) ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail("Only plain JSON objects and arrays are accepted.")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("Accessors are not JSON input.")
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) fail("Sparse or decorated arrays are refused.")
    value.forEach((item) => json(item, depth + 1, budget))
  } else {
    if (Object.values(descriptors).some((descriptor) => !descriptor.enumerable)) fail("Non-enumerable object properties are not JSON input.")
    Object.values(value).forEach((item) => json(item, depth + 1, budget))
  }
}
