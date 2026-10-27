import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessTruckReplay, type TruckReplayRequest } from "../src/logistics/truck-replay"

function fixture(): TruckReplayRequest {
  return {
    contract: "simulation.truck-replay.request.v1", tenantId: "pilot-huron-south", replayId: "synthetic-truck-replay",
    evidenceMode: "simulated", frame: "synthetic-truck-longitudinal-metric",
    inputObservationIds: ["obs-truck-model", "obs-truck-state"],
    model: {
      reactionTimeSeconds: { lower: 1, upper: 2 }, brakingDecelerationMps2: { lower: 2, upper: 4 },
      clearanceM: { lower: 2, upper: 3 }, sourceObservationIds: ["obs-truck-model"],
    },
    samples: [{
      id: "state-1", interval: { start: "2026-10-27T12:00:00.000Z", end: "2026-10-27T12:00:00.100Z" },
      egoSpeedMps: { lower: 10, upper: 12 }, leadingSpeedMps: { lower: 4, upper: 6 },
      bumperGapM: { lower: 70, upper: 80 }, partial: false, conflictsWith: [], sourceObservationIds: ["obs-truck-state"],
    }],
    policy: { maxUnsupportedGapSeconds: 1 },
  }
}

test("truck replay evaluates declared stopping and constant-velocity TTC intervals with explicit units", () => {
  const input = fixture()
  const before = structuredClone(input)
  const result = assessTruckReplay(input)
  const sample = result.samples[0]!
  assert.deepEqual(sample.requiredGapM, { lower: 24.5, upper: 63 })
  assert.deepEqual(sample.gapMarginM, { lower: 7, upper: 55.5 })
  assert.deepEqual(sample.constantVelocityTtcSeconds, { lower: 8.75, upper: 20 })
  assert.equal(sample.status, "WITHIN_DECLARED_MODEL")
  assert.equal(result.evidenceMode, "simulated")
  assert.equal(result.frame, input.frame)
  assert.equal(result.coverage.continuousSafetyEstablished, false)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.fieldSafetyEstablished, false)
  assert.equal(result.authoritative, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(input, before)
})

test("truck replay distinguishes definite model breach, threshold straddling, equality and partial support", () => {
  const input = fixture()
  input.samples[0]!.bumperGapM = { lower: 20, upper: 24 }
  assert.equal(assessTruckReplay(input).samples[0]!.status, "MODEL_BREACH")
  input.samples[0]!.bumperGapM = { lower: 30, upper: 80 }
  assert.equal(assessTruckReplay(input).samples[0]!.status, "WATCH")
  input.samples[0]!.bumperGapM = { lower: 63, upper: 63 }
  assert.equal(assessTruckReplay(input).samples[0]!.status, "WITHIN_DECLARED_MODEL")
  input.samples[0]!.bumperGapM = { lower: 1, upper: 2 }
  input.samples[0]!.partial = true
  const partial = assessTruckReplay(input)
  assert.equal(partial.samples[0]!.status, "WATCH")
  assert.equal(partial.coverage.partial, true)
})

test("missing state and braking stay unknown while valid zero measurements remain zero", () => {
  const input = fixture()
  input.samples[0]!.egoSpeedMps = null
  const missing = assessTruckReplay(input)
  assert.equal(missing.samples[0]!.status, "UNKNOWN")
  assert.equal(missing.samples[0]!.requiredGapM, null)
  assert.equal(missing.samples[0]!.constantVelocityTtcSeconds, null)
  assert.deepEqual(missing.samples[0]!.missing, ["egoSpeedMps"])
  input.samples[0]!.egoSpeedMps = { lower: 0, upper: 0 }
  const zero = assessTruckReplay(input)
  assert.deepEqual(zero.samples[0]!.requiredGapM, { lower: 2, upper: 3 })
  assert.equal(zero.samples[0]!.constantVelocityTtcSeconds, null)
  input.model.brakingDecelerationMps2 = null
  const unknownBrake = assessTruckReplay(input)
  assert.equal(unknownBrake.samples[0]!.requiredGapM, null)
  assert.ok(unknownBrake.samples[0]!.missing.includes("model.brakingDecelerationMps2"))
})

test("uncertain closing speed retains an open upper TTC bound without infinity or a fabricated collision prediction", () => {
  const input = fixture()
  input.samples[0]!.leadingSpeedMps = { lower: 9, upper: 11 }
  assert.deepEqual(assessTruckReplay(input).samples[0]!.constantVelocityTtcSeconds, { lower: 70 / 3, upper: null })
  input.samples[0]!.leadingSpeedMps = { lower: 15, upper: 20 }
  assert.equal(assessTruckReplay(input).samples[0]!.constantVelocityTtcSeconds, null)
  input.samples[0]!.leadingSpeedMps = null
  assert.ok(assessTruckReplay(input).samples[0]!.missing.includes("leadingSpeedMps"))
})

test("conflicting states and unsupported temporal gaps remain visible and are not interpolated", () => {
  const input = fixture()
  input.inputObservationIds.push("obs-conflicting-state")
  input.samples[0]!.conflictsWith = ["obs-conflicting-state"]
  const conflict = assessTruckReplay(input)
  assert.equal(conflict.samples[0]!.status, "UNKNOWN")
  assert.equal(conflict.samples[0]!.requiredGapM, null)
  assert.equal(conflict.samples[0]!.constantVelocityTtcSeconds, null)
  assert.deepEqual(conflict.samples[0]!.conflictsWith, ["obs-conflicting-state"])
  input.samples.push({ ...structuredClone(input.samples[0]!), id: "state-2", interval: { start: "2026-10-27T12:00:02.100Z", end: "2026-10-27T12:00:02.200Z" } })
  const gaps = assessTruckReplay(input)
  assert.deepEqual(gaps.unsupportedGaps, [{ afterSampleId: "state-1", beforeSampleId: "state-2", seconds: 2 }])
  assert.equal(gaps.samples.length, 2)
  assert.equal(gaps.coverage.partial, true)
})

test("recorded and simulated evidence stay distinct and digest-bound", () => {
  const input = fixture()
  const simulated = assessTruckReplay(input)
  input.evidenceMode = "recorded"
  const recorded = assessTruckReplay(input)
  assert.equal(recorded.evidenceMode, "recorded")
  assert.notEqual(recorded.inputDigest, simulated.inputDigest)
  assert.notEqual(recorded.contentDigest, simulated.contentDigest)
  assert.deepEqual(recorded.samples, simulated.samples)
})

test("sub-policy temporal gaps still count as partial observation support", () => {
  const input = fixture()
  input.samples.push({ ...structuredClone(input.samples[0]!), id: "state-2", interval: { start: "2026-10-27T12:00:00.600Z", end: "2026-10-27T12:00:00.700Z" } })
  const result = assessTruckReplay(input)
  assert.deepEqual(result.unsupportedGaps, [])
  assert.deepEqual(result.temporalGaps, [{ afterSampleId: "state-1", beforeSampleId: "state-2", seconds: 0.5, exceedsPolicy: false }])
  assert.equal(result.coverage.partial, true)
  assert.equal(result.coverage.continuousSafetyEstablished, false)
})

test("truck replay rejects malformed bounds, authority, identity, lineage, time, frame and model inputs", () => {
  const mutations: ((input: TruckReplayRequest) => void)[] = [
    (input) => { input.samples[0]!.egoSpeedMps = { lower: NaN, upper: 12 } },
    (input) => { input.samples[0]!.egoSpeedMps = { lower: 12, upper: 10 } },
    (input) => { input.samples[0]!.bumperGapM = { lower: -1, upper: 20 } },
    (input) => { input.model.brakingDecelerationMps2 = { lower: 0, upper: 4 } },
    (input) => { input.inputObservationIds.push("extra") },
    (input) => { input.inputObservationIds.pop() },
    (input) => { input.model.sourceObservationIds.push("obs-truck-model") },
    (input) => { input.frame = "" },
    (input) => { input.samples[0]!.interval.end = "2026-10-27T11:59:59.000Z" },
    (input) => { input.samples[0]!.interval.start = "2026-02-30T12:00:00.000Z" },
    (input) => { input.samples[0]!.interval.start = "2026-10-27 12:00:00" },
    (input) => { input.samples.push(structuredClone(input.samples[0]!)) },
    (input) => { input.samples.push({ ...structuredClone(input.samples[0]!), id: "new-sample" }) },
    (input) => { Object.assign(input, { executionAuthorized: true }) },
    (input) => { Object.assign(input.model, { unit: "mph" }) },
  ]
  for (const mutate of mutations) {
    const input = fixture()
    mutate(input)
    assert.throws(() => assessTruckReplay(input), /./)
  }
})

test("truck replay refuses getters and sparse/extended arrays without executing accessors", () => {
  const input = fixture()
  let accessed = false
  Object.defineProperty(input.samples[0]!, "egoSpeedMps", { enumerable: true, get() { accessed = true; return null } })
  assert.throws(() => assessTruckReplay(input), /accessor/)
  assert.equal(accessed, false)
  const sparse = fixture()
  delete sparse.samples[0]
  assert.throws(() => assessTruckReplay(sparse), /array/)
  const extended = fixture()
  Object.assign(extended.inputObservationIds, { ignored: true })
  assert.throws(() => assessTruckReplay(extended), /array/)
})
