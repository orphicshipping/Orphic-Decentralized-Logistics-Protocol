import { FoundationError, hashCanonical } from "../foundation/canonical"

/** Original bounded metadata selection. This does not decode video or run an AV model. */
export const PHYSICAL_AI_CUSTODY_TRANSFORMATION = {
  id: "physical-ai.clip-custody", version: "physical-ai.clip-custody.v1",
  entrypoint: "src/scientific/physical-ai-custody.ts",
  inputSchema: "physical-ai.clip-custody.request.v1", outputSchema: "physical-ai.clip-custody.receipt.v1",
} as const

const CAMERA_INDEX = {
  camera_cross_left_120fov: 0, camera_front_wide_120fov: 1, camera_cross_right_120fov: 2,
  camera_rear_left_70fov: 3, camera_rear_tele_30fov: 4, camera_rear_right_70fov: 5,
  camera_front_tele_30fov: 6,
} as const
type Camera = keyof typeof CAMERA_INDEX
type Reference = { tenantId: string; observationId: string; observationDigest: string }
type Calibration = { id: string; cameraId: Camera; validFromUs: string; validUntilUs: string; source: Reference }
type Frame = {
  id: string; cameraId: Camera; sampledAtUs: string; availableAtUs: string;
  source: Reference; artifactDigest: string; origin: "OBSERVED" | "DERIVED" | "GENERATED";
  calibration: Calibration | null; partial: boolean; conflictsWith: string[]
}
export type PhysicalAiClipRequest = {
  contract: "physical-ai.clip-custody.request.v1"; tenantId: string; operationId: string;
  profile: "alpamayo-1-camera-metadata.v1"; clipId: string; inputObservationIds: string[];
  clipEvidence: Reference; clockBasis: "clip-relative-microseconds"; timeUncertaintyUs: string | null;
  decisionTimeUs: string; maxFrameAgeUs: string; requestedOffsetsUs: string[];
  cameras: Camera[]; frames: Frame[]; partial: boolean; conflictsWith: string[]
}
const DIGEST = /^sha256:[a-f0-9]{64}$/
const INTEGER = /^(?:0|[1-9][0-9]{0,18})$/
const OFFSET = /^(?:0|-[1-9][0-9]{0,18})$/
const MAX_TIME = BigInt("9223372036854775807")
type Row = {
  cameraId: Camera; cameraIndex: number; requestedTimeUs: string; selected: Frame | null;
  ageUs: string | null; reasons: string[]; conflictingFrameIds: string[]; reusedFrame: boolean
}

export function selectPhysicalAiClip(input: unknown) {
  finiteJson(input)
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > 65_536) fail("Clip metadata exceeds 64 KiB.")
  const request = object(input)
  exact(request, ["contract", "tenantId", "operationId", "profile", "clipId", "inputObservationIds", "clipEvidence", "clockBasis", "timeUncertaintyUs", "decisionTimeUs", "maxFrameAgeUs", "requestedOffsetsUs", "cameras", "frames", "partial", "conflictsWith"])
  if (request.contract !== PHYSICAL_AI_CUSTODY_TRANSFORMATION.inputSchema || request.profile !== "alpamayo-1-camera-metadata.v1" || request.clockBasis !== "clip-relative-microseconds") fail("An explicit supported clip profile and clock basis are required.")
  const tenantId = id(request.tenantId); id(request.operationId); id(request.clipId)
  const allRefs = new Map<string, string>()
  const reference = (value: unknown): Reference => {
    const r = object(value); exact(r, ["tenantId", "observationId", "observationDigest"])
    if (r.tenantId !== tenantId) fail("Every reference must use the request tenant.")
    const key = id(r.observationId), digest = hash(r.observationDigest)
    if (allRefs.has(key) && allRefs.get(key) !== digest) fail("One observation cannot carry conflicting digests.")
    allRefs.set(key, digest)
    return r as Reference
  }
  reference(request.clipEvidence)
  const decision = time(request.decisionTimeUs), maximumAge = time(request.maxFrameAgeUs)
  if (maximumAge > BigInt("60000000")) fail("The declared maximum frame age is limited to 60 seconds.")
  if (request.timeUncertaintyUs !== null) time(request.timeUncertaintyUs)
  boolean(request.partial); const conflicts = ids(request.conflictsWith, 256)
  const cameras = array(request.cameras, 1, 7).map(camera)
  if (new Set(cameras).size !== cameras.length) fail("Requested cameras must be unique.")
  const offsets = array(request.requestedOffsetsUs, 1, 16).map((value) => {
    if (typeof value !== "string" || !OFFSET.test(value)) fail("Requested offsets must be canonical nonpositive integer microsecond strings.")
    const parsed = BigInt(value)
    if (parsed < -BigInt("60000000")) fail("Requested history is limited to 60 seconds.")
    return parsed
  })
  if (offsets.some((value, i) => i > 0 && value <= offsets[i - 1])) fail("Requested offsets must be strictly increasing.")
  const frames = array(request.frames, 0, 256).map((value) => {
    const f = object(value)
    exact(f, ["id", "cameraId", "sampledAtUs", "availableAtUs", "source", "artifactDigest", "origin", "calibration", "partial", "conflictsWith"])
    id(f.id); camera(f.cameraId); reference(f.source); hash(f.artifactDigest); boolean(f.partial); ids(f.conflictsWith, 256)
    if (time(f.availableAtUs) < time(f.sampledAtUs)) fail("Frame availability cannot precede its sample in the declared clock.")
    if (!["OBSERVED", "DERIVED", "GENERATED"].includes(f.origin as string)) fail("Frame origin must distinguish observed, derived and generated artifacts.")
    if (f.calibration !== null) {
      const c = object(f.calibration); exact(c, ["id", "cameraId", "validFromUs", "validUntilUs", "source"])
      id(c.id); camera(c.cameraId); reference(c.source)
      if (time(c.validUntilUs) <= time(c.validFromUs)) fail("Calibration has an empty or reversed half-open validity interval.")
    }
    return f as Frame
  })
  if (new Set(frames.map((f) => f.id)).size !== frames.length) fail("Frame identities must be unique.")
  const inputIds = ids(request.inputObservationIds, 512)
  if (inputIds.length !== allRefs.size || inputIds.some((key) => !allRefs.has(key))) fail("Input observation identities must equal the complete source-reference union.")
  const globalReasons = [
    ...(request.partial ? ["clip-declared-partial"] : []), ...(conflicts.length ? ["clip-declared-conflicts"] : []),
    ...(request.timeUncertaintyUs === null ? ["clock-bound-unknown"] : request.timeUncertaintyUs !== "0" ? ["clock-bound-not-propagated-into-selection"] : []),
  ]
  const rows: Row[] = []
  for (const cameraId of cameras.sort((a, b) => CAMERA_INDEX[a] - CAMERA_INDEX[b])) {
    for (const offset of offsets) {
      const target = decision + offset
      const row: Row = { cameraId, cameraIndex: CAMERA_INDEX[cameraId], requestedTimeUs: String(target), selected: null, ageUs: null, reasons: [...globalReasons], conflictingFrameIds: [], reusedFrame: false }
      rows.push(row)
      if (target < BigInt("0")) { row.reasons.push("requested-time-before-clip-origin"); continue }
      // Availability and sampling are separate: a late-arriving prior frame is
      // unavailable to this decision, even if it exists in the retained clip.
      const candidates = frames.filter((f) => f.cameraId === cameraId && BigInt(f.sampledAtUs) <= target && BigInt(f.availableAtUs) <= decision)
      if (!candidates.length) { row.reasons.push("no-causal-frame"); continue }
      let latest = BigInt(candidates[0].sampledAtUs)
      for (const f of candidates) if (BigInt(f.sampledAtUs) > latest) latest = BigInt(f.sampledAtUs)
      const tied = candidates.filter((f) => BigInt(f.sampledAtUs) === latest)
      if (tied.length !== 1) { row.conflictingFrameIds = tied.map((f) => f.id).sort(); row.reasons.push("ambiguous-equal-time-frames"); continue }
      const selected = tied[0]
      row.selected = structuredClone(selected); row.ageUs = String(target - latest)
      if (target - latest > maximumAge) row.reasons.push("frame-older-than-declared-bound")
      if (selected.origin !== "OBSERVED") row.reasons.push("frame-is-not-observed-evidence")
      if (selected.partial) row.reasons.push("frame-declared-partial")
      if (selected.conflictsWith.length) row.reasons.push("frame-declared-conflicts")
      const c = selected.calibration
      if (c === null) row.reasons.push("calibration-unknown")
      else {
        if (c.cameraId !== cameraId) row.reasons.push("calibration-camera-mismatch")
        if (latest < BigInt(c.validFromUs) || latest >= BigInt(c.validUntilUs)) row.reasons.push("sample-outside-declared-calibration-validity")
      }
    }
  }
  const reuseCounts = new Map<string, number>()
  for (const row of rows) if (row.selected) reuseCounts.set(row.selected.id, (reuseCounts.get(row.selected.id) ?? 0) + 1)
  for (const row of rows) if (row.selected && reuseCounts.get(row.selected.id)! > 1) { row.reusedFrame = true; row.reasons.push("one-frame-reused-across-requested-slots") }
  const result = {
    contract: PHYSICAL_AI_CUSTODY_TRANSFORMATION.outputSchema, tenantId, operationId: request.operationId as string,
    clipId: request.clipId as string, profile: request.profile as string, inputDigest: `sha256:${hashCanonical(input)}`,
    clockBasis: request.clockBasis as string, decisionTimeUs: request.decisionTimeUs as string,
    timeUncertaintyUs: request.timeUncertaintyUs as string | null, timeUncertaintyInterpretation: "CALLER_DECLARED_BOUND",
    selectionMethod: "latest-sampled-not-after-requested-and-available-by-decision", rows,
    requestedSlotCount: rows.length, uniqueSelectedFrameCount: reuseCounts.size,
    sourceObservationIds: [...allRefs.keys()].sort(), sourceEvidence: [...allRefs].sort(([a], [b]) => a.localeCompare(b)).map(([observationId, observationDigest]) => ({ observationId, observationDigest })),
    partial: rows.some((row) => row.reasons.length > 0), status: rows.some((row) => row.reasons.length > 0) ? "HELD" : "METADATA_SELECTED",
    modelExecuted: false, imagesDecoded: false, calibrationVerified: false, futureLabelsUsed: false, independenceEstablished: false,
    standing: "UNADMITTED", authoritative: false, executionAuthorized: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    limitations: ["This selects supplied metadata, not image bytes. Retained observations and artifact bytes require independent validation through the existing intake and worker path.", "Camera indices follow the explicitly named Alpamayo 1 profile. No unknown camera alias, time conversion, geometric calibration, covariance or frame interpolation is invented.", "Generated and derived frames remain distinct from observed evidence. Repeated exposure is not an additional independent observation.", "Clock and calibration applicability are declarations. Selection does not establish sensor accuracy, model availability, neural inference, rights, dataset quality or autonomous execution authority."],
  }
  return { ...result, contentDigest: `sha256:${hashCanonical(result)}` }
}

function fail(message: string): never { throw new FoundationError("physical-ai-clip-custody", message) }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail("Expected a plain JSON record."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]) { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing clip metadata field.") }
function array(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array length exceeds the bounded clip profile."); return value }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("A bounded metadata identity is required."); return value }
function ids(value: unknown, maximum: number): string[] { const result = array(value, 0, maximum).map(id); if (new Set(result).size !== result.length) fail("Reference identities must be unique."); return result }
function hash(value: unknown): string { if (typeof value !== "string" || !DIGEST.test(value)) fail("An exact sha256 content address is required."); return value }
function time(value: unknown): bigint { if (typeof value !== "string" || !INTEGER.test(value) || BigInt(value) > MAX_TIME) fail("Time must be a canonical nonnegative signed-int64 microsecond string."); return BigInt(value) }
function camera(value: unknown): Camera { if (typeof value !== "string" || !Object.hasOwn(CAMERA_INDEX, value)) fail("Unknown camera identity; no fallback camera index is permitted."); return value as Camera }
function boolean(value: unknown) { if (typeof value !== "boolean") fail("Partiality must be an explicit boolean.") }
function finiteJson(value: unknown, ancestors = new Set<object>(), depth = 0, count = { value: 0 }): void {
  if (++count.value > 32_768 || depth > 16) fail("Clip metadata exceeds the bounded JSON profile.")
  if (typeof value === "string") { if (value.length > 65_536) fail("Clip metadata string exceeds its byte-budget upper bound."); return }
  if (value === null || typeof value === "boolean") return
  if (typeof value === "number") { if (!Number.isFinite(value)) fail("Nonfinite metadata is prohibited."); return }
  if (typeof value !== "object") fail("Non-JSON metadata is prohibited.")
  if (ancestors.has(value)) fail("Circular metadata is prohibited.")
  ancestors.add(value)
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertyNames(value).length !== value.length + 1 || Reflect.ownKeys(value).length !== value.length + 1) fail("Sparse or decorated metadata arrays are prohibited.")
    for (let i = 0; i < value.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i))
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) fail("Hidden or accessor metadata is prohibited.")
      finiteJson(descriptor.value, ancestors, depth + 1, count)
    }
  } else {
    object(value)
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") fail("Symbol metadata is prohibited.")
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) fail("Hidden or accessor metadata is prohibited.")
      finiteJson(descriptor.value, ancestors, depth + 1, count)
    }
  }
  ancestors.delete(value)
}
