import assert from "node:assert/strict"
import test from "node:test"
import { executeShipReplay } from "../src/scientific/ship-replay"
import { shipReplayRehearsalCases } from "../src/pilot/ship-replay-rehearsal"
import { hashCanonical } from "../src/foundation/canonical"

type Obj = Record<string, unknown>
type Cell = { at: string; positionM: number[] | null; speedMps: number | null; headingRad: number | null; usable: boolean; reasons: string[]; mask: { positionM: boolean }; recordIds: string[] }
type History = { vesselId: string; cells: Cell[] }
const at = "2026-10-27T12:00:00.000Z"
function obj(value: unknown): Obj { return value as Obj }
function fixture(step = false): Obj { return structuredClone(shipReplayRehearsalCases()[step ? 1 : 0].payload) as Obj }
function data(req: Obj): Obj { return obj(req.data) }
function records(req: Obj, i = 0): Obj[] { return obj((data(req).vessels as Obj[])[i]).records as Obj[] }
function state(req: Obj): Obj { return obj(obj(data(req).state).record) }
function run(req: Obj): Obj { return obj(executeShipReplay(req.contract === "simulation.ship-step.request.v1" ? "simulation.ship-step" : "maritime.replay-window", req)) }
function result(req: Obj): Obj { return obj(run(req).result) }
function histories(req: Obj): History[] { return result(req).histories as History[] }
function assessment(req: Obj): Obj { return obj(result(req).assessment) }
function near(a: unknown, b: number, eps = 1e-12): void { assert.ok(typeof a === "number" && Math.abs(a - b) <= eps, `${String(a)} versus ${b}`) }

test("ship replay preserves a real zero state and masks an unobserved history cell", () => {
  const fixture = shipReplayRehearsalCases()[0]
  const output = executeShipReplay(fixture.transformationId, fixture.payload) as Record<string, unknown>
  const result = output.result as { histories: { vesselId: string; cells: { positionM: number[] | null; mask: { positionM: boolean } }[] }[] }
  const ego = result.histories.find((row) => row.vesselId === "pilot-ego")!
  assert.equal(ego.cells[0].positionM, null)
  assert.equal(ego.cells[0].mask.positionM, false)
  assert.deepEqual(ego.cells[1].positionM, [0, 0])
  assert.equal(ego.cells[1].mask.positionM, true)
})

test("ego views use the ego pose at each exact target, in forward/right order", () => {
  const req = fixture(), early = "2026-10-27T11:59:50.000Z"
  const old = { ...structuredClone(records(req)[0]), id: "old-ego", observedAt: early, receivedAt: early }
  records(req).push(old); records(req)[0].positionM = [10, 0]; records(req)[0].headingRad = Math.PI / 2
  records(req, 1).push({ ...structuredClone(records(req, 1)[0]), id: "old-neighbor", observedAt: early, receivedAt: early, positionM: [3, 4] })
  records(req, 1)[0].positionM = [13, 4]
  const relative = result(req).relativeHistories as { cells: { relativePositionM: number[] }[] }[]
  assert.deepEqual(relative[0].cells[0].relativePositionM, [4, 3])
  near(relative[0].cells[1].relativePositionM[0], 3); near(relative[0].cells[1].relativePositionM[1], -4)
})

test("an off-grid sample is excluded rather than interpolated or carried forward", () => {
  const req = fixture(); records(req)[0].observedAt = "2026-10-27T11:59:55.000Z"
  const output = result(req)
  assert.ok((output.excluded as Obj[]).some((r) => (r.reasons as string[]).includes("OUTSIDE_TARGET_GRID")))
  assert.equal(histories(req)[0].cells[1].positionM, null)
  assert.equal(output.interpolationApplied, false)
})

test("future duplicate and conflict metadata cannot change the known-at-asOf history", () => {
  const req = fixture(), expected = histories(req)
  records(req).push({ ...structuredClone(records(req)[0]), id: "future-copy", receivedAt: "2026-10-27T12:00:01.000Z", sourceObservationIds: ["obs-pilot-future"], conflictsWith: ["obs-pilot-ship-records"] })
  const inputs = req.inputObservationIds as string[]; inputs.push("obs-pilot-future")
  assert.deepEqual(histories(req), expected)
  const output = run(req); assert.ok((output.sourceObservationIds as string[]).includes("obs-pilot-future"))
  assert.ok((obj(output.result).excluded as Obj[]).some((r) => r.recordId === "future-copy"))
})

test("multiple known records at an exact time remain ambiguous without last-write-wins", () => {
  const req = fixture(); records(req).push({ ...structuredClone(records(req)[0]), id: "competing", positionM: [100, 100] })
  const cell = histories(req)[0].cells[1]
  assert.equal(cell.positionM, null); assert.equal(cell.usable, false)
  assert.deepEqual(cell.recordIds, ["competing", "pilot-ego-record"])
  assert.ok(cell.reasons.includes("MULTIPLE_RECORDS_AT_TARGET"))
})

test("partial source values remain visible but do not supply a confident relative view", () => {
  const req = fixture(); records(req)[0].partial = true
  const h = histories(req)[0].cells[1]
  assert.deepEqual(h.positionM, [0, 0]); assert.equal(h.mask.positionM, true); assert.equal(h.usable, false)
  const relative = result(req).relativeHistories as { cells: { relativePositionM: number[] | null }[] }[]
  assert.equal(relative[0].cells[1].relativePositionM, null)
})

test("absence of an entire neighbor history stays null, not a vessel at the origin", () => {
  const req = fixture(); (data(req).vessels as Obj[])[1].records = []
  const neighbor = histories(req).find((h) => h.vesselId === "pilot-neighbor")!
  assert.ok(neighbor.cells.every((cell) => cell.positionM === null && !cell.mask.positionM))
  assert.equal(result(req).zeroStatesTreatedAsMissing, false)
})

test("3-4-5 displacement produces independently expected speed, acceleration and reward terms", () => {
  const req = fixture(true), value = assessment(req), projected = obj(value.projectedState), components = obj(obj(value.reward).components)
  assert.deepEqual(projected.positionM, [3, 4]); assert.equal(projected.at, "2026-10-27T12:00:10.000Z")
  near(projected.speedMps, 0.5); near(projected.headingRad, Math.PI / 2); near(value.accelerationMps2, 0.05)
  near(value.progressM, 5); near(value.distanceToGoalM, 5)
  near(components.progress, 5); near(components.acceleration, -0.1); near(components.heading, -Math.PI / 2)
  near(obj(value.reward).total, 4.9 - Math.PI / 2)
  assert.equal(value.neighborAssessment, "NOT_COMPUTED")
})

test("signed heading increments wrap while world displacement determines course independently", () => {
  const req = fixture(true); state(req).headingRad = 7 * Math.PI / 4
  const output = assessment(req)
  near(obj(output.projectedState).headingRad, Math.PI / 4); near(output.courseRad, Math.atan2(3, 4))
})

test("a real stationary action has zero speed and undefined course rather than fabricated bearing", () => {
  const req = fixture(true), action = obj(data(req).action); action.deltaPositionM = [0, 0]; action.deltaHeadingRad = 0
  const output = assessment(req)
  assert.equal(obj(output.projectedState).speedMps, 0); assert.equal(output.courseRad, null)
  assert.equal(output.accelerationMps2, 0); near(output.progressM, 0)
})

test("unknown prior speed keeps the simulated position but prevents a complete reward", () => {
  const req = fixture(true); state(req).speedMps = null
  const output = run(req), value = obj(obj(output.result).assessment)
  assert.deepEqual(obj(value.projectedState).positionM, [3, 4]); assert.equal(value.accelerationMps2, null)
  assert.equal(obj(value.reward).total, null); assert.equal(output.status, "PARTIAL")
})

test("absent goal and region remain unknown in terminal and reward assessments", () => {
  const req = fixture(true); data(req).goal = null; data(req).region = null
  const value = assessment(req)
  assert.equal(value.goalReached, null); assert.equal(value.outsideRegion, null); assert.equal(obj(value.reward).total, null)
})

test("future, stale, partial, conflicting or absent required inputs hold the step", () => {
  const changes: ((r: Obj) => void)[] = [
    (r) => { state(r).receivedAt = "2026-10-27T12:00:01.000Z" },
    (r) => { state(r).observedAt = "2026-10-27T11:00:00.000Z" },
    (r) => { state(r).partial = true },
    (r) => { state(r).positionM = null },
    (r) => { obj(data(r).action).deltaHeadingRad = null },
    (r) => { obj(data(r).action).partial = true },
    (r) => { state(r).conflictsWith = ["obs-pilot-ship-model"] },
  ]
  for (const change of changes) { const r = fixture(true); change(r); assert.equal(result(r).assessment, null); assert.ok((result(r).holds as string[]).length > 0) }
})

test("model limits and exhausted horizon refuse a step without clipping an action", () => {
  for (const change of [(r: Obj) => { obj(data(r).model).maxDisplacementM = 4 }, (r: Obj) => { obj(data(r).model).maxHeadingChangeRad = 0.1 }, (r: Obj) => { obj(data(r).episode).elapsedSteps = 10 }]) {
    const req = fixture(true); change(req); assert.equal(result(req).assessment, null)
  }
  const fast = fixture(true); obj(data(fast).model).dtSeconds = 1; obj(data(fast).model).maxDisplacementM = 1000; obj(data(fast).action).deltaPositionM = [300, 0]
  assert.equal(result(fast).assessment, null)
})

test("goal boundary and horizon are separate explicit assessments", () => {
  const req = fixture(true); obj(data(req).goal).positionM = [3, 4]; obj(data(req).goal).radiusM = 0; obj(data(req).episode).elapsedSteps = 9
  const value = assessment(req)
  assert.equal(value.goalReached, true); assert.equal(value.horizonExhausted, true); assert.equal(value.outsideRegion, false)
  assert.equal(obj(obj(value.reward).components).goal, 10)
})

test("a projection beyond the supported state coordinate profile is held symmetrically", () => {
  for (const sign of [1, -1]) {
    const req = fixture(true); state(req).positionM = [sign * 1e7, 0]; obj(data(req).action).deltaPositionM = [sign * 3, 0]
    assert.equal(result(req).assessment, null)
    assert.ok((result(req).holds as string[]).includes("PROJECTED_POSITION_OUTSIDE_STATE_PROFILE"))
  }
})

test("timestamp and explicit context conventions are validated rather than coerced", () => {
  for (const change of [(r: Obj) => { data(r).asOf = "2026-02-30T12:00:00.000Z" }, (r: Obj) => { obj(data(r).context).headingConvention = "ccw-from-east" }, (r: Obj) => { obj(data(r).context).coordinateUnit = "degree" }, (r: Obj) => { data(r).sampleTimes = [at, at] }, (r: Obj) => { records(r)[0].speedMps = "1" }]) {
    const req = fixture(); change(req); assert.throws(() => run(req))
  }
})

test("strict JSON refuses authority grants, mismatched tenant, accessors and exotic arrays", () => {
  const cases: ((r: Obj) => void)[] = [
    (r) => { obj(data(r).context).tenantId = "foreign-tenant" },
    (r) => { records(r)[0].authoritative = true },
    (r) => { records(r)[0].positionM = [NaN, 0] },
    (r) => { (records(r)[0].positionM as number[])[0] = Infinity },
    (r) => { const a = [0, 0]; Object.setPrototypeOf(a, null); records(r)[0].positionM = a },
    (r) => { records(r)[0].positionM = Array(2) },
    (r) => { Object.defineProperty(data(r), "hidden", { value: 1, enumerable: false }) },
    (r) => { Object.defineProperty(data(r), "asOf", { get: () => { throw new Error("accessor executed") }, enumerable: true }) },
    (r) => { data(r).cycle = data(r) },
    (r) => { (data(r) as Obj)["constructor"] = { executionAuthorized: true } },
  ]
  for (const change of cases) { const req = fixture(); change(req); assert.throws(() => run(req), (e: unknown) => obj(e).code === "ship-replay-invalid") }
})

test("tiny positive angular differences are retained without adding a full-turn offset", () => {
  const req = fixture(); records(req, 1)[0].headingRad = Number.MIN_VALUE
  const relative = result(req).relativeHistories as { cells: { relativeHeadingRad: number | null }[] }[]
  assert.equal(relative[0].cells[1].relativeHeadingRad, Number.MIN_VALUE)
})

test("unrepresentable state increments and numerical underflow are explicitly refused", () => {
  const req = fixture(true); state(req).positionM = [1e7, 0]; obj(data(req).action).deltaPositionM = [1e-12, 0]
  assert.throws(() => run(req))
  const tiny = fixture(true); obj(data(tiny).action).deltaPositionM = [Number.MIN_VALUE, 0]; obj(data(tiny).action).deltaHeadingRad = 0
  assert.throws(() => run(tiny))
})

test("exact lineage includes exclusions and cannot omit or add unrelated source claims", () => {
  for (const change of [(r: Obj) => { r.inputObservationIds = ["obs-pilot-ship-records"] }, (r: Obj) => { (r.inputObservationIds as string[]).push("obs-pilot-unrelated") }, (r: Obj) => { records(r)[0].conflictsWith = ["obs-pilot-missing-conflict"] }]) {
    const req = fixture(); change(req); assert.throws(() => run(req))
  }
})

test("receipts are deterministic, input-bound and non-authoritative without mutating callers", () => {
  for (const step of [false, true]) {
    const req = fixture(step), original = structuredClone(req), output = run(req)
    assert.deepEqual(req, original); assert.deepEqual(run(req), output)
    assert.equal(output.inputDigest, `sha256:${hashCanonical(req)}`)
    const { contentDigest, ...body } = output; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(output.standing, "UNADMITTED"); assert.equal(output.authoritative, false); assert.equal(output.executionAuthorized, false)
    assert.equal(output.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(output.measurementSupportEstablished, false)
  }
})
