import assert from "node:assert/strict"
import test from "node:test"
import { canonical, hashCanonical } from "../src/foundation/canonical"
import { executeVesselDomain, type VesselDomainRequest } from "../src/logistics/vessel-domain"
import { vesselDomainRehearsalCases } from "../src/pilot/vessel-domain-rehearsal"

function fixture(id = "maritime.domain-encounters"): VesselDomainRequest {
  return structuredClone(vesselDomainRehearsalCases().find((row) => row.transformationId === id)!.payload) as VesselDomainRequest
}
function run(request = fixture()): Record<string, unknown> { return executeVesselDomain(request.contract.replace(".request.v1", ""), request) as Record<string, unknown> }
function close(actual: number, expected: number, tolerance = 1e-8) { assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`) }

test("anisotropic domain distinguishes bow, stern and transverse point support", () => {
  const r = fixture("maritime.ship-domain"), output = run(r) as ReturnType<typeof executeVesselDomain>
  assert.deepEqual(output.domain?.axesM, { forward: 40, aft: 20, starboard: 10, port: 10 })
  assert.equal(output.assessments[0].status, "MODEL_OUTSIDE")
  close(output.assessments[0].normalizedSquaredDistance!, 2.25)
})

test("piecewise-linear crossing has independently known fore entry and aft exit", () => {
  const output = run() as ReturnType<typeof executeVesselDomain>, interval = output.assessments[0].contactWindows[0]
  close(interval.startSeconds, 20, 1e-7); close(interval.endSeconds, 80, 1e-7)
  assert.equal(output.assessments[0].status, "MODEL_CONTACT")
})

test("heading convention rotates bow toward east and port/starboard factors stay distinct", () => {
  const r = fixture("maritime.ship-domain"); r.targets[0].waypoints[0].positionM = [30, 0]
  assert.equal((run(r) as ReturnType<typeof executeVesselDomain>).assessments[0].status, "MODEL_OUTSIDE")
  r.ownVessel.headingRad = Math.PI / 2
  close((run(r) as ReturnType<typeof executeVesselDomain>).assessments[0].normalizedSquaredDistance!, (30 / 40) ** 2)
  r.ownVessel.headingRad = 0; r.domainPolicy.portBeamFactor = 4; r.targets[0].waypoints[0].positionM = [-15, 0]
  assert.equal((run(r) as ReturnType<typeof executeVesselDomain>).assessments[0].status, "MODEL_INSIDE")
  r.targets[0].waypoints[0].positionM = [15, 0]
  assert.equal((run(r) as ReturnType<typeof executeVesselDomain>).assessments[0].status, "MODEL_OUTSIDE")
})

test("numerical boundary is explicitly indeterminate and is never silently outside", () => {
  const r = fixture("maritime.ship-domain"); r.targets[0].waypoints[0].positionM = [0, 40]
  const result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.equal(result.assessments[0].status, "PARTIAL"); assert.equal(result.partial, true)
  assert.ok(result.assessments[0].reasons.includes("NUMERICAL_BOUNDARY_BAND"))
})

test("speed-lookahead and age projection use supplied constant own motion", () => {
  const r = fixture("maritime.ship-domain"); r.ownVessel.velocityMps = [0, 2]; r.ownVessel.observedAt = "2026-10-27T11:59:58.000Z"
  const result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.deepEqual(result.domain!.ownPositionAtAsOfM, [0, 4]); assert.equal(result.domain!.axesM.forward, 50)
  close(result.assessments[0].normalizedSquaredDistance!, (56 / 50) ** 2)
})

test("relative-motion encounter agrees with an equivalent moving target", () => {
  const r = fixture(); r.ownVessel.velocityMps = [0, 1]; r.domainPolicy.forwardLookaheadSeconds = 0
  r.targets[0].waypoints[1].positionM = [0, 60]
  const result = run(r) as ReturnType<typeof executeVesselDomain>
  close(result.assessments[0].contactWindows[0].startSeconds, 20, 1e-7); close(result.assessments[0].contactWindows[0].endSeconds, 80, 1e-7)
})

test("stationary trajectories inside or outside retain the full supported horizon", () => {
  const r = fixture(); r.targets[0].waypoints.forEach((wp) => { wp.positionM = [0, 0] })
  let result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.deepEqual(result.assessments[0].contactWindows, [{ startSeconds: 0, endSeconds: 100 }])
  assert.equal(result.assessments[0].minimumNormalizedSquaredDistance, 0)
  r.targets[0].waypoints.forEach((wp) => { wp.positionM = [100, 0] }); result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.equal(result.assessments[0].status, "MODEL_NO_CONTACT"); assert.deepEqual(result.assessments[0].contactWindows, [])
})

test("transverse crossings and tangent boundary bands have independent ellipse solutions", () => {
  const r = fixture(); r.targets[0].waypoints[0].positionM = [-20, 0]; r.targets[0].waypoints[1].positionM = [20, 0]
  let result = run(r) as ReturnType<typeof executeVesselDomain>
  close(result.assessments[0].contactWindows[0].startSeconds, 25, 1e-7); close(result.assessments[0].contactWindows[0].endSeconds, 75, 1e-7)
  r.targets[0].waypoints[0].positionM = [-20, 40]; r.targets[0].waypoints[1].positionM = [20, 40]
  result = run(r) as ReturnType<typeof executeVesselDomain>
  close(result.assessments[0].minimumNormalizedSquaredDistance!, 1)
  assert.ok(result.assessments[0].contactWindows[0].startSeconds < 50 && result.assessments[0].contactWindows[0].endSeconds > 50)
})

test("multiple disjoint contacts are not bridged into invented continuous occupancy", () => {
  const r = fixture(); r.targets[0].waypoints[0].positionM = [-20, 0]; r.targets[0].waypoints[1].positionM = [20, 0]; r.targets[0].waypoints[1].offsetSeconds = 50
  r.targets[0].waypoints.push({ ...structuredClone(r.targets[0].waypoints[0]), offsetSeconds: 100 })
  const result = run(r) as ReturnType<typeof executeVesselDomain>, windows = result.assessments[0].contactWindows
  assert.equal(windows.length, 2); close(windows[0].startSeconds, 12.5, 1e-7); close(windows[0].endSeconds, 37.5, 1e-7)
  close(windows[1].startSeconds, 62.5, 1e-7); close(windows[1].endSeconds, 87.5, 1e-7)
})

test("missing geometry and incomplete paths stay partial without interpolation across gaps", () => {
  const r = fixture(); r.targets[0].waypoints.splice(1, 0, { ...structuredClone(r.targets[0].waypoints[0]), offsetSeconds: 50, positionM: null })
  let result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.equal(result.partial, true); assert.equal(result.assessments[0].heldSegments, 2); assert.equal(result.assessments[0].assessedSegments, 0)
  assert.deepEqual(result.assessments[0].contactWindows, []); assert.equal(result.assessments[0].minimumNormalizedSquaredDistance, null)
  r.targets[0].waypoints.splice(1, 1); r.targets[0].waypoints[0].offsetSeconds = 10
  result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.ok(result.assessments[0].reasons.includes("TRAJECTORY_DOES_NOT_COVER_HORIZON")); assert.equal(result.assessments[0].status, "PARTIAL")
  r.contract = "maritime.ship-domain.request.v1"; result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.ok(result.assessments[0].reasons.includes("INITIAL_TARGET_POSITION_NOT_SUPPLIED"))
})

test("partiality and reciprocal source conflicts retain all declared lineage", () => {
  const r = fixture(); r.targets[0].waypoints[0].partial = true
  let result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.equal(result.partial, true); assert.ok(result.assessments[0].contactWindows.length)
  r.targets[0].waypoints[0].partial = false; r.targets[0].conflictsWith = ["obs-pilot-domain-own"]
  result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.equal(result.partial, true); assert.ok(result.assessments[0].reasons.includes("SOURCE_CONFLICTS"))
  assert.deepEqual(result.sourceObservationIds, [...r.inputObservationIds].sort())
})

test("stale, future and unknown own states hold domain projection", () => {
  for (const change of [(r: VesselDomainRequest) => { r.ownVessel.observedAt = "2026-10-27T11:59:00.000Z" }, (r: VesselDomainRequest) => { r.ownVessel.observedAt = "2026-10-27T12:00:01.000Z" }, (r: VesselDomainRequest) => { r.ownVessel.beamM = null }, (r: VesselDomainRequest) => { r.ownVessel.positionM = null }]) {
    const r = fixture(); change(r); const result = run(r) as ReturnType<typeof executeVesselDomain>
    assert.equal(result.partial, true); assert.equal(result.domain, null); assert.equal(result.assessments[0].status, "PARTIAL")
  }
})

test("empty target lists establish no sensing coverage and exact receipts grant no authority", () => {
  const r = fixture(); r.targets = []; r.inputObservationIds = [...r.ownVessel.sourceObservationIds]
  const before = structuredClone(r), result = run(r) as ReturnType<typeof executeVesselDomain>
  assert.deepEqual(result.assessments, []); assert.equal(result.targetCoverageEstablished, false)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false); assert.equal(result.commandsEmitted, false)
  assert.equal(result.measurementSupportEstablished, false); assert.equal(result.sourceAuthenticityEstablished, false)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(r)}`)
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(canonical(run(r)), canonical(result)); assert.deepEqual(r, before)
})

test("closed schemas, explicit frame/time conventions and complete source references are mandatory", () => {
  const changes: ((r: VesselDomainRequest) => void)[] = [
    (r) => { Object.assign(r, { executionAuthorized: true }) }, (r) => { Object.assign(r.targets[0].waypoints[0], { authoritative: true }) },
    (r) => { Object.assign(r.ownVessel, { tenantId: "foreign-tenant" }) }, (r) => { Object.assign(r.frame, { unit: "degrees" }) },
    (r) => { r.inputObservationIds.pop() }, (r) => { r.inputObservationIds.push("obs-pilot-extra") }, (r) => { r.targets[0].id = r.ownVessel.id },
    (r) => { r.targets.push(structuredClone(r.targets[0])) }, (r) => { r.ownVessel.headingRad = NaN }, (r) => { r.domainPolicy.forwardLengthFactor = 0 },
    (r) => { r.targets[0].waypoints[1].offsetSeconds = 0 }, (r) => { r.targets[0].waypoints[1].offsetSeconds = 101 }, (r) => { r.asOf = "2026-02-30T00:00:00.000Z" },
    (r) => { r.ownVessel.observedAt = "2026-10-27T12:00:00+00:00" }, (r) => { r.targets[0].waypoints[0].positionM = [Infinity, 0] },
  ]
  for (const change of changes) { const r = fixture(); change(r); assert.throws(() => run(r)) }
  assert.throws(() => executeVesselDomain("maritime.unknown", fixture()))
})

test("non-JSON values, accessors, custom/sparse arrays and arithmetic underflow are refused", () => {
  const cases: unknown[] = []
  let r = fixture(); Object.setPrototypeOf(r.targets, {}); cases.push(r)
  r = fixture(); delete (r.targets[0].waypoints as unknown[])[0]; cases.push(r)
  r = fixture(); Object.defineProperty(r.targets[0], "hidden", { value: 3 }); cases.push(r)
  r = fixture(); Object.defineProperty(r.ownVessel, "lengthM", { get: () => { throw new Error("Accessor executed") }, enumerable: true }); cases.push(r)
  r = fixture(); Object.assign(r, { arbitrary: BigInt(1) }); cases.push(r)
  r = fixture(); Object.assign(r, { [Symbol("extra")]: true }); cases.push(r)
  r = fixture(); Object.assign(r, { cycle: r }); cases.push(r)
  r = fixture("maritime.ship-domain"); r.targets[0].waypoints[0].positionM = [Number.MIN_VALUE, 0]; cases.push(r)
  for (const value of cases) assert.throws(() => executeVesselDomain((value as VesselDomainRequest).contract.replace(".request.v1", ""), value))
})
