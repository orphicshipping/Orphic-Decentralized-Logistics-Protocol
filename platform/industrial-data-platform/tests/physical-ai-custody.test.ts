import test from "node:test"
import assert from "node:assert/strict"
import { hashCanonical } from "../src/foundation/canonical"
import { selectPhysicalAiClip, type PhysicalAiClipRequest } from "../src/scientific/physical-ai-custody"

const digest = `sha256:${"a".repeat(64)}`
const reference = (observationId: string) => ({ tenantId: "pilot-tenant", observationId, observationDigest: digest })
function request(): PhysicalAiClipRequest {
  return {
    contract: "physical-ai.clip-custody.request.v1", tenantId: "pilot-tenant", operationId: "clip-1", profile: "alpamayo-1-camera-metadata.v1",
    clipId: "yard-clip", inputObservationIds: ["clip-source", "frame-source", "calibration-source"], clipEvidence: reference("clip-source"),
    clockBasis: "clip-relative-microseconds", timeUncertaintyUs: "0", decisionTimeUs: "1000000", maxFrameAgeUs: "50000", requestedOffsetsUs: ["0"],
    cameras: ["camera_front_wide_120fov"], partial: false, conflictsWith: [],
    frames: [{ id: "frame-a", cameraId: "camera_front_wide_120fov", sampledAtUs: "970000", availableAtUs: "980000", source: reference("frame-source"), artifactDigest: digest, origin: "OBSERVED", calibration: { id: "camera-calibration", cameraId: "camera_front_wide_120fov", validFromUs: "0", validUntilUs: "2000000", source: reference("calibration-source") }, partial: false, conflictsWith: [] }],
  }
}

test("clip custody selects the actual preceding sample, preserves source addresses and never executes a model", () => {
  const input = request(), original = structuredClone(input), result = selectPhysicalAiClip(input)
  assert.equal(result.status, "METADATA_SELECTED"); assert.equal(result.partial, false)
  assert.equal(result.rows[0].cameraIndex, 1); assert.equal(result.rows[0].requestedTimeUs, "1000000")
  assert.equal(result.rows[0].selected?.sampledAtUs, "970000"); assert.equal(result.rows[0].ageUs, "30000")
  assert.equal(result.modelExecuted, false); assert.equal(result.imagesDecoded, false); assert.equal(result.authoritative, false)
  assert.equal(result.futureLabelsUsed, false); assert.equal(result.independenceEstablished, false); assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(input, original); assert.deepEqual(selectPhysicalAiClip(input), result)
})

test("future samples and late-arriving history cannot leak into the decision; repeated exposure is explicit", () => {
  const input = request(), future = structuredClone(input.frames[0]); future.id = "future"; future.sampledAtUs = "1001000"; future.availableAtUs = "1001000"
  const late = structuredClone(input.frames[0]); late.id = "late"; late.sampledAtUs = "999000"; late.availableAtUs = "1100000"
  input.frames.push(future, late)
  assert.equal(selectPhysicalAiClip(input).rows[0].selected?.id, "frame-a")
  input.requestedOffsetsUs = ["-10000", "0"]
  const result = selectPhysicalAiClip(input)
  assert.equal(result.requestedSlotCount, 2); assert.equal(result.uniqueSelectedFrameCount, 1); assert.equal(result.partial, true)
  assert.ok(result.rows.every((row) => row.reusedFrame && row.reasons.includes("one-frame-reused-across-requested-slots")))
})

test("missing, stale, generated and calibration-invalid support remains held without interpolating or defaulting", () => {
  const input = request(); input.requestedOffsetsUs = ["-100000", "0"]; input.maxFrameAgeUs = "1"
  let result = selectPhysicalAiClip(input)
  assert.equal(result.rows[0].selected, null); assert.deepEqual(result.rows[0].reasons, ["no-causal-frame"])
  assert.ok(result.rows[1].reasons.includes("frame-older-than-declared-bound"))
  input.frames[0].origin = "GENERATED"; input.frames[0].calibration!.validUntilUs = "970000"
  result = selectPhysicalAiClip(input)
  assert.equal(result.rows[1].selected?.origin, "GENERATED")
  assert.ok(result.rows[1].reasons.includes("frame-is-not-observed-evidence"))
  assert.ok(result.rows[1].reasons.includes("sample-outside-declared-calibration-validity"))
  input.frames[0].calibration = null; input.inputObservationIds.pop()
  assert.ok(selectPhysicalAiClip(input).rows[1].reasons.includes("calibration-unknown"))
})

test("equal-time conflicting frames are preserved without an arbitrary winner, and clock bounds remain declared", () => {
  const input = request(), duplicate = structuredClone(input.frames[0]); duplicate.id = "conflicting-frame"
  input.frames.push(duplicate); input.timeUncertaintyUs = null; input.partial = true; input.conflictsWith = ["other-clip"]
  let result = selectPhysicalAiClip(input)
  assert.equal(result.rows[0].selected, null); assert.deepEqual(result.rows[0].conflictingFrameIds, ["conflicting-frame", "frame-a"])
  assert.ok(result.rows[0].reasons.includes("clock-bound-unknown")); assert.ok(result.rows[0].reasons.includes("clip-declared-partial"))
  input.timeUncertaintyUs = "1"
  result = selectPhysicalAiClip(input)
  assert.ok(result.rows[0].reasons.includes("clock-bound-not-propagated-into-selection"))
})

test("integer microsecond custody preserves times above binary64's exact-integer range", () => {
  const input = request(); input.decisionTimeUs = "9007199254740993"; input.frames[0].sampledAtUs = "9007199254740992"; input.frames[0].availableAtUs = "9007199254740993"
  input.frames[0].calibration!.validFromUs = "9007199254740900"; input.frames[0].calibration!.validUntilUs = "9007199254741000"
  const result = selectPhysicalAiClip(input)
  assert.equal(result.rows[0].ageUs, "1"); assert.equal(result.rows[0].requestedTimeUs, "9007199254740993")
})

test("unknown cameras, reference substitution, cross-tenant metadata and malformed JSON fail before selection", () => {
  const unknown = request() as unknown as { cameras: string[] }; unknown.cameras = ["new-camera"]
  assert.throws(() => selectPhysicalAiClip(unknown), /Unknown camera/)
  const tenant = request(); tenant.frames[0].source.tenantId = "other-tenant"
  assert.throws(() => selectPhysicalAiClip(tenant), /tenant/)
  const changed = request(); changed.frames[0].calibration!.source.observationId = "frame-source"; changed.frames[0].calibration!.source.observationDigest = `sha256:${"b".repeat(64)}`
  assert.throws(() => selectPhysicalAiClip(changed), /conflicting digests/)
  const extra = request(); extra.inputObservationIds.push("future-labels")
  assert.throws(() => selectPhysicalAiClip(extra), /source-reference union/)
  const bad = request(); bad.frames[0].sampledAtUs = "01"
  assert.throws(() => selectPhysicalAiClip(bad), /microsecond/)
  const hidden = request(); Object.defineProperty(hidden, "hidden", { value: "x" })
  assert.throws(() => selectPhysicalAiClip(hidden), /Hidden/)
  const accessor = request(); Object.defineProperty(accessor, "operationId", { enumerable: true, get() { throw new Error("getter executed") } })
  assert.throws(() => selectPhysicalAiClip(accessor), /accessor/)
  const sparse = request(); delete sparse.requestedOffsetsUs[0]
  assert.throws(() => selectPhysicalAiClip(sparse), /Sparse/)
})

test("resource and time profiles reject oversized metadata and preserve explicit empty-clip support", () => {
  const huge = request(); huge.clipId = "x".repeat(65_537)
  assert.throws(() => selectPhysicalAiClip(huge), /budget/)
  const history = request(); history.requestedOffsetsUs = ["-60000001"]
  assert.throws(() => selectPhysicalAiClip(history), /60 seconds/)
  const range = request(); range.decisionTimeUs = "9223372036854775808"
  assert.throws(() => selectPhysicalAiClip(range), /int64/)
  const empty = request(); empty.frames = []; empty.inputObservationIds = ["clip-source"]
  const result = selectPhysicalAiClip(empty)
  assert.equal(result.status, "HELD"); assert.equal(result.uniqueSelectedFrameCount, 0)
  assert.equal(result.rows[0].selected, null); assert.ok(result.rows[0].reasons.includes("no-causal-frame"))
})
