import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { assessEnvironmentalExposure, type EnvironmentalExposureRequest } from "../src/scientific/environmental-exposure"

function fixture(): EnvironmentalExposureRequest {
  return {
    contract: "environmental.corridor-exposure.request.v1", tenantId: "tenant-a", assessmentId: "maritime-window-1",
    inputObservationIds: ["obs-model", "obs-cell-a", "obs-cell-b", "obs-route"],
    grid: {
      contract: "environmental.frozen-grid.v1", modelId: "model-current", producer: "Oceananigans", producerVersion: "0.116.1",
      codeDigest: `sha256:${"1".repeat(64)}`, configDigest: `sha256:${"2".repeat(64)}`, artifactDigest: `sha256:${"3".repeat(64)}`,
      frame: "PORT-LOCAL-METRIC", coordinateUnit: "m", valueUnit: "m/s", calendar: "proleptic-gregorian", support: "declared-cell-interval-bounds",
      xEdges: [0, 100, 200], yEdges: [0, 100],
      timeEdges: ["2026-10-27T12:00:00.000Z", "2026-10-27T13:00:00.000Z"], sourceObservationIds: ["obs-model"],
      members: [
        { id: "member-a", cells: [
          { mask: "valid", range: { lower: 0.5, upper: 1 }, sourceObservationIds: ["obs-cell-a"] },
          { mask: "valid", range: { lower: 2, upper: 3 }, sourceObservationIds: ["obs-cell-b"] },
        ] },
        { id: "member-b", cells: [
          { mask: "valid", range: { lower: 0.25, upper: 0.75 }, sourceObservationIds: ["obs-cell-a"] },
          { mask: "missing", range: null, sourceObservationIds: ["obs-cell-b"] },
        ] },
      ],
    },
    samples: [
      { id: "origin-window", frame: "PORT-LOCAL-METRIC", x: 50, y: 50, startAt: "2026-10-27T12:00:00.000Z", endAt: "2026-10-27T12:10:00.000Z", sourceObservationIds: ["obs-route"] },
      { id: "handoff-window", frame: "PORT-LOCAL-METRIC", x: 150, y: 50, startAt: "2026-10-27T12:10:00.000Z", endAt: "2026-10-27T12:30:00.000Z", sourceObservationIds: ["obs-route"] },
    ],
    bounds: { unit: "m/s", minimum: 0, maximum: 1.5 },
  }
}

test("frozen environmental grid screens explicit station windows and preserves ensemble coverage", () => {
  const input = fixture()
  const before = structuredClone(input)
  const receipt = assessEnvironmentalExposure(input)
  assert.deepEqual(input, before)
  assert.deepEqual(receipt.samples[0]!.supportedMemberEnvelope, { lower: 0.25, upper: 1 })
  assert.equal(receipt.samples[0]!.status, "WITHIN_DECLARED_BOUNDS")
  assert.equal(receipt.samples[1]!.status, "BREACH_IN_MODEL_MEMBER", "A supported model-member breach survives another member's missingness.")
  assert.equal(receipt.samples[1]!.partial, true)
  assert.equal(receipt.samples[1]!.members[1]!.range, null)
  assert.deepEqual(receipt.coverage, {
    basis: "requested-stationary-sample-duration", requestedSeconds: 1800, allMemberSupportedSeconds: 600,
    supportedFraction: 1 / 3, isPartial: true, wholeCorridorCoverageEstablished: false,
  })
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.authoritative, false)
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
})

test("missing, dry and land masks remain unavailable instead of zero or route clearance", () => {
  for (const mask of ["missing", "dry", "land"] as const) {
    const input = fixture()
    input.grid.members[1]!.cells[0] = { mask, range: null, sourceObservationIds: ["obs-cell-a"] }
    const result = assessEnvironmentalExposure(input).samples[0]!
    assert.equal(result.status, "UNKNOWN")
    assert.equal(result.members[1]!.mask, mask)
    assert.equal(result.members[1]!.range, null)
    assert.equal(result.availableMemberCount, 1)
    assert.deepEqual(result.supportedMemberEnvelope, { lower: 0.5, upper: 1 })
  }
})

test("threshold-straddling intervals remain uncertain and equality uses inclusive policy bounds", () => {
  const input = fixture()
  input.bounds = { unit: "m/s", minimum: 0.25, maximum: 1 }
  assert.equal(assessEnvironmentalExposure(input).samples[0]!.status, "WITHIN_DECLARED_BOUNDS")
  input.bounds.maximum = 0.9
  assert.equal(assessEnvironmentalExposure(input).samples[0]!.status, "THRESHOLD_UNCERTAIN")
  input.bounds.minimum = 1.1
  input.bounds.maximum = null
  assert.equal(assessEnvironmentalExposure(input).samples[0]!.status, "BREACH_IN_MODEL_MEMBER")
})

test("cell ownership is x-fastest and half-open with no spatial clamp, wrapping or extrapolation", () => {
  const input = fixture()
  input.samples[0]!.x = 100
  assert.deepEqual(assessEnvironmentalExposure(input).samples[0]!.supportedMemberEnvelope, { lower: 2, upper: 3 })
  for (const x of [-1, 200, 359]) {
    input.samples[0]!.x = x
    const result = assessEnvironmentalExposure(input).samples[0]!
    assert.equal(result.status, "UNKNOWN")
    assert.equal(result.supportedMemberEnvelope, null)
    assert.equal(result.availableMemberCount, 0)
    assert.ok(result.reasons.includes("outside-spatial-support"))
  }
})

test("temporal intervals outside or crossing support stay unavailable, even when endpoint values exist", () => {
  for (const [startAt, endAt, reason] of [
    ["2026-10-27T11:50:00.000Z", "2026-10-27T11:55:00.000Z", "outside-temporal-support"],
    ["2026-10-27T12:55:00.000Z", "2026-10-27T13:05:00.000Z", "time-span-crosses-cell"],
    ["2026-10-27T13:00:00.000Z", "2026-10-27T13:05:00.000Z", "outside-temporal-support"],
  ]) {
    const input = fixture(); input.samples = [{ ...input.samples[0]!, startAt: startAt!, endAt: endAt! }]
    const result = assessEnvironmentalExposure(input).samples[0]!
    assert.equal(result.status, "UNKNOWN")
    assert.equal(result.supportedMemberEnvelope, null)
    assert.ok(result.reasons.includes(reason!))
  }
  const input = fixture(); input.samples = [{ ...input.samples[0]!, endAt: "2026-10-27T13:00:00.000Z" }]
  assert.equal(assessEnvironmentalExposure(input).coverage.supportedFraction, 1, "A half-open interval may end at the final cell edge.")
})

test("time/y/x flattening selects the requested cell without reordering axes or members", () => {
  const input = fixture()
  input.grid.xEdges = [0, 100]; input.grid.yEdges = [0, 100, 200]
  input.grid.timeEdges.push("2026-10-27T14:00:00.000Z")
  for (const member of input.grid.members) member.cells = [0, 1, 2, 3].map((index) => ({ mask: "valid", range: { lower: index, upper: index }, sourceObservationIds: ["obs-cell-a", "obs-cell-b"] }))
  input.samples = [{ ...input.samples[0]!, y: 150, startAt: "2026-10-27T13:15:00.000Z", endAt: "2026-10-27T13:30:00.000Z" }]
  assert.deepEqual(assessEnvironmentalExposure(input).samples[0]!.supportedMemberEnvelope, { lower: 3, upper: 3 })
})

test("changed producer provenance, policy and cells change request and receipt bindings", () => {
  const input = fixture(); const first = assessEnvironmentalExposure(input)
  input.grid.artifactDigest = `sha256:${"4".repeat(64)}`
  assert.notEqual(first.inputDigest, assessEnvironmentalExposure(input).inputDigest)
  assert.notEqual(first.contentDigest, assessEnvironmentalExposure(input).contentDigest)
  input.grid.producer = "ClimateTools"; input.grid.producerVersion = "0.27.0"
  assert.equal(assessEnvironmentalExposure(input).model.producer, "ClimateTools")
  input.grid.producer = "DynamicGrids"; input.grid.producerVersion = "0.21.4"
  assert.equal(assessEnvironmentalExposure(input).model.producer, "DynamicGrids")
})

test("environmental intake refuses malformed provenance, masks, shapes, frames, units and calendars", () => {
  const mutations: ((input: EnvironmentalExposureRequest) => void)[] = [
    (input) => { input.grid.codeDigest = "not-a-digest" },
    (input) => { input.grid.xEdges = [0, 0, 100] },
    (input) => { input.grid.members[1]!.id = input.grid.members[0]!.id },
    (input) => { input.grid.members[0]!.cells.pop() },
    (input) => { input.grid.members[0]!.cells[0]!.range!.lower = 2 },
    (input) => { input.grid.members[1]!.cells[1]!.range = { lower: 0, upper: 0 } },
    (input) => { input.bounds.unit = "knots" },
    (input) => { input.samples[0]!.frame = "OTHER-FRAME" },
    (input) => { input.samples[0]!.x = Number.NaN },
    (input) => { input.samples[0]!.startAt = "2026-10-27T12:00:00" },
    (input) => { input.samples[1]!.startAt = input.samples[0]!.startAt },
    (input) => { input.inputObservationIds.push("unbound-source") },
    (input) => { input.inputObservationIds.pop() },
    (input) => { (input.grid as unknown as { calendar: string }).calendar = "360_day" },
    (input) => { Object.assign(input, { authoritative: true }) },
  ]
  for (const mutate of mutations) {
    const input = fixture(); mutate(input)
    assert.throws(() => assessEnvironmentalExposure(input), (error: unknown) => isFoundationError(error) && error.code === "environmental-exposure-invalid")
  }
})

test("environmental intake refuses accessors, hidden fields and sparse arrays without evaluating them", () => {
  let accesses = 0
  const accessor = fixture()
  Object.defineProperty(accessor.grid, "frame", { enumerable: true, get: () => { accesses += 1; return "PORT-LOCAL-METRIC" } })
  assert.throws(() => assessEnvironmentalExposure(accessor), /Accessors/)
  assert.equal(accesses, 0)
  const hidden = fixture(); Object.defineProperty(hidden.grid, "hidden", { value: 1, enumerable: false })
  assert.throws(() => assessEnvironmentalExposure(hidden), /hidden fields/)
  const sparse = fixture(); delete sparse.grid.xEdges[0]
  assert.throws(() => assessEnvironmentalExposure(sparse), /Sparse/)
})
