import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeCooperativeFleet, type CooperativeAllocationRequest, type FleetSeparationRequest } from "../src/logistics/cooperative-fleet"
import { cooperativeFleetRehearsalCases } from "../src/pilot/cooperative-fleet-rehearsal"

type Receipt = { contentDigest: string; inputDigest: string; sourceObservationIds: string[]; partial: boolean; standing: string; authoritative: boolean; executionAuthorized: boolean; commandsEmitted: boolean; result: { status: string; globallyOptimal: boolean; assessments: { taskId: string; proposedVehicleId: string | null; candidates: { vehicleId: string; reasons: string[]; status: string; score: number | null; durationSeconds: number | null }[] }[]; pairs: { status: string; reasons: string[]; sourceObservationIds: string[]; vehicleIds: string[]; closestAtSeconds: number | null; closestDistanceM: number | null; lowerSeparationBoundM: number | null; worstCaseErrorRadiusM: number | null }[] } }
function allocation() { return structuredClone(cooperativeFleetRehearsalCases()[0]!.payload) as CooperativeAllocationRequest }
function separation() { return structuredClone(cooperativeFleetRehearsalCases()[1]!.payload) as FleetSeparationRequest }
function run(request: CooperativeAllocationRequest | FleetSeparationRequest): Receipt { return executeCooperativeFleet(request.contract.replace(".request.v1", ""), request) as Receipt }
function close(actual: number | null, expected: number) { assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`) }

test("cooperative allocation computes declared direct-travel score and preserves custody without mutating input", () => {
  const request = allocation(), original = structuredClone(request), result = run(request)
  assert.deepEqual(request, original); assert.deepEqual(result, run(request))
  assert.equal(result.result.assessments[0]!.proposedVehicleId, "inspection-vehicle-a")
  close(result.result.assessments[0]!.candidates[0]!.score, 0.18)
  close(result.result.assessments[0]!.candidates[0]!.durationSeconds, 35)
  assert.equal(result.partial, false); assert.equal(result.result.globallyOptimal, false)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false); assert.equal(result.commandsEmitted, false)
  assert.deepEqual(result.sourceObservationIds, [...request.inputObservationIds].sort())
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})

test("one-task-per-vehicle pass honors task priority and deterministic identity ties independent of array order", () => {
  const r = allocation(), first = r.tasks[0]!
  r.tasks = [{ ...first, id: "task-low", priority: 1 }, { ...first, id: "task-high", priority: 99 }, { ...first, id: "task-overflow", priority: 0 }]
  const result = run(r).result.assessments
  assert.deepEqual(result.map((x) => [x.taskId, x.proposedVehicleId]), [["task-high", "inspection-vehicle-a"], ["task-low", "inspection-vehicle-b"], ["task-overflow", null]])
  r.tasks.reverse(); r.vehicles.reverse()
  assert.deepEqual(run(r).result.assessments, result)
})

test("unknown and stale or future telemetry never earns an allocation and remains partial", () => {
  for (const change of [{ positionM: null }, { cruiseSpeedMps: null }, { availablePayloadKg: null }, { enduranceSeconds: null }, { batteryPct: null }, { linkQuality: null }, { capabilities: null }, { observedAt: null }, { observedAt: "2026-10-27T11:59:00.000Z" }, { observedAt: "2026-10-27T12:00:01.000Z" }]) {
    const r = allocation(); r.vehicles = [Object.assign(r.vehicles[0]!, change)]; r.inputObservationIds = [...r.vehicles[0]!.sourceObservationIds, ...r.tasks[0]!.sourceObservationIds]
    const result = run(r); assert.equal(result.result.assessments[0]!.proposedVehicleId, null); assert.equal(result.partial, true)
  }
})

test("resource, capability, link, battery and deadline refusals remain explicit", () => {
  for (const [change, reason] of [[{ availablePayloadKg: 0 }, "VEHICLE_PAYLOAD_EXCEEDED"], [{ enduranceSeconds: 34 }, "VEHICLE_ENDURANCE_EXCEEDED"], [{ batteryPct: 29 }, "VEHICLE_BATTERY_BELOW_POLICY"], [{ linkQuality: 0.4 }, "VEHICLE_LINK_BELOW_POLICY"], [{ capabilities: [] }, "VEHICLE_CAPABILITY_MISSING"]] as const) {
    const r = allocation(); Object.assign(r.vehicles[0]!, change)
    const candidate = run(r).result.assessments[0]!.candidates[0]!; assert.ok(candidate.reasons.includes(reason)); assert.equal(candidate.status, "HELD")
  }
  const r = allocation(); r.tasks[0]!.deadlineAt = "2026-10-27T12:00:34.000Z"
  assert.ok(run(r).result.assessments[0]!.candidates.every((c) => c.reasons.includes("TASK_DEADLINE_EXCEEDED")))
})

test("partial and conflicting sources stay retained and prevent proposed work", () => {
  const r = allocation(); r.tasks[0]!.partial = true; r.tasks[0]!.conflictsWith = ["obs-competing-inspection"]
  r.inputObservationIds.push("obs-competing-inspection")
  const result = run(r); assert.equal(result.result.assessments[0]!.proposedVehicleId, null); assert.equal(result.partial, true)
  assert.ok(result.sourceObservationIds.includes("obs-competing-inspection"))
})

test("conflict links hold both referenced and declaring records rather than leaving a false winner", () => {
  const r = allocation(); r.vehicles[0]!.conflictsWith = [...r.vehicles[1]!.sourceObservationIds]
  const result = run(r); assert.equal(result.result.assessments[0]!.proposedVehicleId, null)
  assert.ok(result.result.assessments[0]!.candidates.every((c) => c.reasons.includes("VEHICLE_SOURCE_CONFLICTS")))
  const s = separation(); s.vehicles[0]!.conflictsWith = [...s.vehicles[1]!.sourceObservationIds]
  assert.equal(run(s).result.pairs[0]!.status, "INCOMPLETE")
})

test("empty supplied fleets and unknown task fields remain incomplete", () => {
  const r = allocation(); r.vehicles = []; r.inputObservationIds = [...r.tasks[0]!.sourceObservationIds]
  let result = run(r); assert.equal(result.partial, true); assert.equal(result.result.assessments[0]!.proposedVehicleId, null)
  for (const key of ["targetM", "requiredPayloadKg", "serviceSeconds", "deadlineAt"] as const) {
    const r = allocation(); r.tasks[0]![key] = null
    result = run(r); assert.equal(result.partial, true); assert.equal(result.result.assessments[0]!.proposedVehicleId, null)
  }
})

test("head-on closest approach matches analytic relative motion and ball error envelope", () => {
  const r = separation(), result = run(r), pair = result.result.pairs[0]!
  close(pair.closestAtSeconds, 10); close(pair.closestDistanceM, 0); close(pair.worstCaseErrorRadiusM, 6); close(pair.lowerSeparationBoundM, 0)
  assert.equal(pair.status, "POTENTIAL_CONFLICT"); assert.equal(result.partial, false)
  assert.equal(result.result.status, "POTENTIAL_CONFLICTS")
})

test("closest approach clamps to horizon or initial time and handles equal velocities", () => {
  const r = separation(); r.policy.horizonSeconds = 5; r.vehicles.forEach((v) => { v.velocityErrorBoundMps = 0 })
  let pair = run(r).result.pairs[0]!; close(pair.closestAtSeconds, 5); close(pair.closestDistanceM, 10); close(pair.lowerSeparationBoundM, 8); assert.equal(pair.status, "DECLARED_MODEL_CLEAR")
  r.vehicles[1]!.velocityMps = [1, 0, 0]
  pair = run(r).result.pairs[0]!; close(pair.closestAtSeconds, 0); close(pair.closestDistanceM, 20)
  r.vehicles[0]!.velocityMps = [-1, 0, 0]
  pair = run(r).result.pairs[0]!; close(pair.closestAtSeconds, 0); close(pair.closestDistanceM, 20)
})

test("separation projects old observations to asOf and conservatively grows error over the entire horizon", () => {
  const r = separation(); r.vehicles.forEach((v) => { v.observedAt = "2026-10-27T11:59:58.000Z" })
  const pair = run(r).result.pairs[0]!
  close(pair.closestAtSeconds, 8); close(pair.closestDistanceM, 0); close(pair.worstCaseErrorRadiusM, 6.4)
})

test("unknown uncertainty or motion does not become zero error or model-clear", () => {
  for (const change of [{ positionErrorBoundM: null }, { velocityErrorBoundMps: null }, { velocityMps: null }, { positionM: null }, { observedAt: null }, { partial: true }]) {
    const r = separation(); Object.assign(r.vehicles[0]!, change)
    const result = run(r); assert.equal(result.result.pairs[0]!.status, "INCOMPLETE"); assert.equal(result.partial, true)
  }
})

test("separation ordering and pair lineage are invariant under input permutation", () => {
  const r = separation(), result = run(r); r.vehicles.reverse(); r.inputObservationIds.reverse()
  assert.deepEqual(run(r).result, result.result)
  assert.deepEqual(result.result.pairs[0]!.sourceObservationIds, [...r.inputObservationIds].sort())
})

test("Cartesian rigid translations and axis rotations preserve projected pair distances", () => {
  const r = separation(), expected = run(r).result.pairs[0]!
  for (const v of r.vehicles) {
    const p = v.positionM!, velocity = v.velocityMps!
    v.positionM = [-p[1] + 100, p[0] - 500, p[2] + 20]
    v.velocityMps = [-velocity[1], velocity[0], velocity[2]]
  }
  const actual = run(r).result.pairs[0]!
  close(actual.closestAtSeconds, expected.closestAtSeconds!); close(actual.closestDistanceM, expected.closestDistanceM!); close(actual.lowerSeparationBoundM, expected.lowerSeparationBoundM!)
})

test("coincident equal-velocity members remain a potential conflict rather than a skipped neighbour", () => {
  const r = separation(); r.vehicles[1]!.positionM = [...r.vehicles[0]!.positionM!]; r.vehicles[1]!.velocityMps = [...r.vehicles[0]!.velocityMps!]
  const pair = run(r).result.pairs[0]!
  close(pair.closestAtSeconds, 0); close(pair.closestDistanceM, 0); assert.equal(pair.status, "POTENTIAL_CONFLICT")
})

test("strict contracts reject bad lineage, duplicate IDs, nonfinite and out-of-profile declarations", () => {
  const changes: ((r: CooperativeAllocationRequest) => void)[] = [
    (r) => { r.inputObservationIds.pop() }, (r) => { r.inputObservationIds.push("obs-unrelated") }, (r) => { r.vehicles[1]!.id = r.vehicles[0]!.id },
    (r) => { r.policy.distanceScaleM = 0 }, (r) => { r.vehicles[0]!.batteryPct = NaN }, (r) => { r.vehicles[0]!.batteryPct = 101 },
    (r) => { r.vehicles[0]!.cruiseSpeedMps = -1 }, (r) => { r.tasks[0]!.deadlineAt = "2026-02-30T12:00:00.000Z" },
    (r) => { r.frame.unit = "km" as "m" }, (r) => { r.asOf = "2026-10-27T12:00:00Z" }, (r) => { (r as unknown as Record<string, unknown>).executionAuthorized = true },
  ]
  for (const change of changes) { const r = allocation(); change(r); assert.throws(() => run(r)) }
  assert.throws(() => executeCooperativeFleet("unknown", allocation()))
})

test("non-JSON objects, accessors, sparse/decorated arrays and serialization hooks are refused without executing hooks", () => {
  let calls = 0
  const getter = allocation(); Object.defineProperty(getter.vehicles[0], "batteryPct", { enumerable: true, get() { calls++; return 80 } })
  assert.throws(() => run(getter)); assert.equal(calls, 0)
  const hooked = allocation(); Object.assign(hooked.vehicles[0]!, { toJSON() { calls++; return {} } }); assert.throws(() => run(hooked)); assert.equal(calls, 0)
  const sparse = allocation(); delete sparse.vehicles[0]; assert.throws(() => run(sparse))
  const decorated = allocation(); Object.assign(decorated.vehicles, { extra: true }); assert.throws(() => run(decorated))
  const inherited = allocation(); Object.setPrototypeOf(inherited.vehicles[0], { sourceObservationIds: ["obs-inherited"] }); assert.throws(() => run(inherited))
  const customArray = allocation(); Object.setPrototypeOf(customArray.vehicles, Object.create(Array.prototype)); assert.throws(() => run(customArray))
  const undefinedValue = allocation(); (undefinedValue.vehicles[0] as unknown as Record<string, unknown>).batteryPct = undefined; assert.throws(() => run(undefinedValue))
})
