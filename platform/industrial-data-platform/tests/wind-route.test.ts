import assert from "node:assert/strict"
import test from "node:test"
import { executeWindRoute, type WindRouteRequest } from "../src/logistics/wind-route"
import { windRouteRehearsalCases } from "../src/pilot/wind-route-rehearsal"

function fixture(): WindRouteRequest { return structuredClone(windRouteRehearsalCases()[0]!.payload) as WindRouteRequest }
function run(payload = fixture()) { return executeWindRoute("logistics.wind-route", payload) }
function close(actual: number, expected: number, tolerance = 1e-9) { assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`) }
const degreeArcMetres = 6_371_008.8 * Math.PI / 180

test("wind route operation is available through a deterministic native fixture", () => {
  const fixture = windRouteRehearsalCases()[0]!
  const result = executeWindRoute(fixture.transformationId, fixture.payload)
  assert.equal(result.contract, "logistics.wind-route.receipt.v1")
  assert.equal(result.authoritative, false)
  assert.equal(result.executionAuthorized, false)
  assert.deepEqual(result, executeWindRoute(fixture.transformationId, fixture.payload))
})

test("no-wind equatorial route has analytic arc length and time in SI units", () => {
  const result = run(), candidate = result.result.assessments[0]!, leg = candidate.legs[0]!
  assert.equal(result.status, "COMPUTED"); assert.equal(candidate.status, "COMPUTED")
  close(leg.distanceMetres, degreeArcMetres); close(candidate.durationSeconds!, degreeArcMetres / 50)
  close(leg.trackEastNorthUnit[0], 1); close(leg.trackEastNorthUnit[1], 0)
  close(leg.crabAngleRadians!, 0); assert.equal(leg.groundSpeedMps, 50)
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, candidate.candidateId)
  assert.match(leg.geometryReceiptDigest, /^sha256:[a-f0-9]{64}$/)
  assert.equal(result.result.ellipsoidalEarthModelApplied, false)
  assert.equal(result.result.comparison.continuousRouteOptimumEstablished, false)
})

test("tailwind and headwind retain direction instead of subtracting scalar wind magnitude", () => {
  for (const [eastMps, speed] of [[20, 70], [-20, 30], [100, 150]]) {
    const request = fixture(); request.data.candidates[0]!.winds[0]!.eastMps = eastMps
    const leg = run(request).result.assessments[0]!.legs[0]!
    close(leg.groundSpeedMps!, speed); close(leg.durationSeconds!, degreeArcMetres / speed)
  }
})

test("crosswind solves the wind triangle and exposes the signed crab angle", () => {
  const request = fixture(); request.data.candidates[0]!.winds[0]!.northMps = 30
  const leg = run(request).result.assessments[0]!.legs[0]!
  close(leg.groundSpeedMps!, 40); close(leg.durationSeconds!, degreeArcMetres / 40)
  close(leg.crabAngleRadians!, -Math.atan2(30, 40)); assert.equal(leg.numericStatus, "COMPUTED")
})

test("crosswind above airspeed and opposing wind at airspeed remain conditional infeasibilities", () => {
  for (const [east, north, reason] of [[0, 51, "CROSSWIND_EXCEEDS_AIRSPEED"], [-50, 0, "NO_POSITIVE_ALONG_TRACK_SPEED"]] as const) {
    const request = fixture(), wind = request.data.candidates[0]!.winds[0]!
    wind.eastMps = east; wind.northMps = north
    const result = run(request), candidate = result.result.assessments[0]!
    assert.equal(candidate.status, "INFEASIBLE"); assert.equal(candidate.durationSeconds, null)
    assert.equal(candidate.legs[0]!.reason, reason)
    assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, null)
    assert.equal(result.executionAuthorized, false)
  }
})

test("crosswind equality with a tailwind computes its limiting time but holds complete comparison", () => {
  const request = fixture(), wind = request.data.candidates[0]!.winds[0]!
  wind.northMps = 50; wind.eastMps = 10
  const result = run(request), candidate = result.result.assessments[0]!
  close(candidate.durationSeconds!, degreeArcMetres / 10)
  assert.equal(candidate.status, "PARTIAL"); assert.ok(candidate.reasons.includes("leg-0:ZERO_FORWARD_AIRSPEED_COMPONENT"))
  assert.equal(result.result.comparison.completeForDeclaredCandidateSet, false)
})

test("an absent component stays unknown and is never filled with calm wind", () => {
  const request = fixture(); request.data.candidates[0]!.winds[0]!.northMps = null
  const result = run(request), candidate = result.result.assessments[0]!
  assert.equal(candidate.status, "UNKNOWN"); assert.equal(candidate.durationSeconds, null)
  assert.equal(candidate.legs[0]!.reason, "WIND_COMPONENT_UNOBSERVED")
  assert.equal(candidate.legs[0]!.groundSpeedMps, null)
  assert.equal(result.result.comparison.provisionalFastestCandidateId, null)
  assert.equal(result.partial, true)
})

test("partial and conflict-rich sources remain in lineage and cannot grant complete comparison", () => {
  const request = fixture(), wind = request.data.candidates[0]!.winds[0]!
  wind.partial = true; wind.conflictsWith = ["obs-conflicting-wind"]; request.inputObservationIds.push("obs-conflicting-wind")
  const result = run(request), candidate = result.result.assessments[0]!
  assert.equal(candidate.status, "PARTIAL"); close(candidate.durationSeconds!, degreeArcMetres / 50)
  assert.ok(candidate.reasons.includes("leg-0:WIND_DECLARED_PARTIAL")); assert.ok(candidate.reasons.includes("leg-0:WIND_DECLARED_CONFLICT"))
  assert.ok(result.sourceObservationIds.includes("obs-conflicting-wind"))
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, null)
  assert.equal(result.result.comparison.provisionalFastestCandidateId, candidate.candidateId)
})

test("incoming conflict references also mark the contradicted source", () => {
  const request = fixture(); request.data.model.conflictsWith = ["obs-pilot-wind"]
  const candidate = run(request).result.assessments[0]!
  assert.ok(candidate.reasons.includes("MODEL_DECLARED_CONFLICT")); assert.ok(candidate.reasons.includes("leg-0:WIND_DECLARED_CONFLICT"))
})

test("unknown, mismatched altitude and expired wind support retain provisional values with explicit reasons", () => {
  const requests = [fixture(), fixture(), fixture()]
  requests[0]!.data.candidates[0]!.winds[0]!.support = null
  requests[1]!.data.candidates[0]!.winds[0]!.support!.altitudeMetres = 121
  requests[2]!.data.candidates[0]!.winds[0]!.support!.to = "2026-10-27T12:01:00.000Z"
  for (const [index, request] of requests.entries()) {
    const result = run(request), candidate = result.result.assessments[0]!
    assert.equal(candidate.status, "PARTIAL"); assert.notEqual(candidate.durationSeconds, null)
    assert.ok(candidate.reasons.includes(`leg-0:${["WIND_SUPPORT_UNKNOWN", "WIND_ALTITUDE_SUPPORT_MISMATCH", "WIND_INTERVAL_DOES_NOT_COVER_TRAVERSAL"][index]}`))
    assert.equal(result.result.comparison.completeForDeclaredCandidateSet, false)
  }
})

test("multi-leg timing is continuous with outward millisecond display bounds", () => {
  const request = fixture(), candidate = request.data.candidates[0]!
  candidate.waypoints = [[0, 0], [0.5, 0], [1, 0]]; candidate.winds.push(structuredClone(candidate.winds[0]!))
  const result = run(request).result.assessments[0]!, [first, second] = result.legs
  close(result.durationSeconds!, degreeArcMetres / 50)
  const displayOverlap = Date.parse(first!.projectedTo!) - Date.parse(second!.projectedFrom!)
  assert.ok(displayOverlap >= 0 && displayOverlap <= 1)
  const actualArrival = Date.parse(result.projectedArrivalAt!), idealArrival = Date.parse(request.data.departureAt) + degreeArcMetres / 50 * 1000
  assert.ok(actualArrival >= idealArrival && actualArrival - idealArrival < 1)
})

test("rounding an earlier arrival cannot establish support for a later wind interval", () => {
  const request = fixture(), candidate = request.data.candidates[0]!
  candidate.waypoints = [[0, 0], [0.5, 0], [1, 0]]; candidate.winds.push(structuredClone(candidate.winds[0]!))
  const first = run(request).result.assessments[0]!.legs[0]!
  const exactArrival = Date.parse(request.data.departureAt) + degreeArcMetres / 2 / 50 * 1000
  assert.ok(Date.parse(first.projectedTo!) > exactArrival)
  candidate.winds[1]!.support!.from = first.projectedTo!
  const result = run(request)
  assert.equal(result.result.assessments[0]!.status, "PARTIAL")
  assert.ok(result.result.assessments[0]!.legs[1]!.supportReasons.includes("WIND_INTERVAL_DOES_NOT_COVER_TRAVERSAL"))
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, null)
})

test("unknown early traversal does not manufacture later support times or sum an incomplete route", () => {
  const request = fixture(), candidate = request.data.candidates[0]!
  candidate.waypoints = [[0, 0], [0.5, 0], [1, 0]]; candidate.winds.push(structuredClone(candidate.winds[0]!)); candidate.winds[0]!.eastMps = null
  const result = run(request).result.assessments[0]!
  assert.equal(result.durationSeconds, null); assert.equal(result.projectedArrivalAt, null)
  assert.equal(result.legs[1]!.numericStatus, "COMPUTED"); assert.equal(result.legs[1]!.projectedFrom, null)
  assert.ok(result.legs[1]!.supportReasons.includes("TRAVERSAL_START_UNKNOWN"))
})

test("fixed candidates can rank a longer calm-air detour ahead of a headwind route", () => {
  const request = fixture(), direct = request.data.candidates[0]!, via = structuredClone(direct)
  direct.id = "direct"; direct.winds[0]!.eastMps = -20
  via.id = "via"; via.waypoints = [[0, 0], [0.5, 0.5], [1, 0]]; via.winds.push(structuredClone(via.winds[0]!))
  request.data.candidates.push(via)
  const result = run(request), [directAssessment, viaAssessment] = result.result.assessments
  assert.ok(viaAssessment!.totalDistanceMetres > directAssessment!.totalDistanceMetres)
  assert.ok(viaAssessment!.durationSeconds! < directAssessment!.durationSeconds!)
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, "via")
  assert.equal(result.result.comparison.otherRoutesSearched, false)
})

test("a partial rival prevents claiming a winner across the complete supplied candidate set", () => {
  const request = fixture(), rival = structuredClone(request.data.candidates[0]!)
  rival.id = "rival"; rival.partial = true; request.data.candidates.push(rival)
  const result = run(request)
  assert.equal(result.result.comparison.fastestFullySupportedCandidateId, "pilot-east-corridor")
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, null)
  assert.equal(result.result.comparison.completeForDeclaredCandidateSet, false)
})

test("deterministic exact ties are exposed and do not become continuous optimality", () => {
  const request = fixture(), tied = structuredClone(request.data.candidates[0]!)
  tied.id = "a-tie"; request.data.candidates.push(tied)
  const result = run(request)
  assert.deepEqual(result.result.comparison.exactDurationTieCandidateIds, ["a-tie", "pilot-east-corridor"])
  assert.equal(result.result.comparison.fastestAcrossDeclaredCandidateSetId, "a-tie")
})

test("dateline arcs use the short geodesic rather than a358degree longitude difference", () => {
  const request = fixture(); request.data.candidates[0]!.waypoints = [[179, 0], [-179, 0]]
  const leg = run(request).result.assessments[0]!.legs[0]!
  close(leg.distanceMetres, degreeArcMetres * 2); close(leg.trackEastNorthUnit[0], 1)
})

test("near-stalled durations stay explicitly unknown instead of overflowing or inventing a finite ETA", () => {
  const request = fixture(); request.data.candidates[0]!.winds[0]!.eastMps = -49.99999999999999
  const candidate = run(request).result.assessments[0]!
  assert.equal(candidate.status, "UNKNOWN"); assert.equal(candidate.durationSeconds, null)
  assert.equal(candidate.legs[0]!.reason, "LEG_DURATION_OUTSIDE_ONE_YEAR_PROFILE")
  assert.doesNotThrow(() => JSON.stringify(run(request)))
})

test("invalid dimensions, conventions, geometry, lineage and timestamps are refused", () => {
  const changes: ((request: WindRouteRequest) => void)[] = [
    (request) => { request.contract = "other" as WindRouteRequest["contract"] },
    (request) => { request.tenantId = "x" },
    (request) => { request.data.model.surface = "WGS84" as "DECLARED_SPHERE" },
    (request) => { request.data.model.trueAirspeedMps = 0 },
    (request) => { request.data.model.radiusMetres = 1 },
    (request) => { request.data.model.trueAirspeedMps = Number.NaN },
    (request) => { request.data.candidates[0]!.waypoints = [[0, 0], [21, 0]] },
    (request) => { request.data.candidates[0]!.waypoints = [[0, 0], [0, 0]] },
    (request) => { request.data.candidates[0]!.waypoints = [[0, 0], [180, 0]] },
    (request) => { request.data.candidates[0]!.waypoints = [[0, 85], [180, 85]] },
    (request) => { request.data.candidates[0]!.winds = [] },
    (request) => { request.data.departureAt = "2026-02-30T12:00:00.000Z" },
    (request) => { request.data.candidates[0]!.winds[0]!.support!.to = "2026-10-26T12:00:00.000Z" },
    (request) => { request.data.candidates[0]!.winds[0]!.eastMps = Number.POSITIVE_INFINITY },
    (request) => { request.inputObservationIds.push("obs-unrelated") },
    (request) => { request.inputObservationIds.pop() },
    (request) => { request.inputObservationIds.push(request.inputObservationIds[0]!) },
    (request) => { request.data.candidates.push(structuredClone(request.data.candidates[0]!)) },
    (request) => { const different = structuredClone(request.data.candidates[0]!); different.id = "different"; different.waypoints[1] = [2, 0]; request.data.candidates.push(different) },
    (request) => { (request.data.model as unknown as Record<string, unknown>).executionAuthorized = true },
  ]
  for (const change of changes) { const request = fixture(); change(request); assert.throws(() => run(request)) }
  assert.throws(() => executeWindRoute("not-an-operation", fixture()))
})

test("non-JSON sentinels, getters, cycles and sparse or custom arrays cannot cross the method boundary", () => {
  for (const value of [undefined, BigInt(1), () => 1, new Date(), { ...fixture(), extra: undefined }]) assert.throws(() => executeWindRoute("logistics.wind-route", value))
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic; assert.throws(() => executeWindRoute("logistics.wind-route", cyclic))
  let accessed = false
  const getter = fixture(); Object.defineProperty(getter, "data", { enumerable: true, get() { accessed = true; return {} } })
  assert.throws(() => run(getter)); assert.equal(accessed, false)
  const sparse = fixture(); sparse.data.candidates[0]!.winds = new Array(1); assert.throws(() => run(sparse))
  const custom = fixture(); Object.setPrototypeOf(custom.data.candidates, Object.create(Array.prototype)); assert.throws(() => run(custom))
  const symbol = fixture(); Object.defineProperty(symbol, Symbol("hidden"), { value: true }); assert.throws(() => run(symbol))
})

test("long source labels remain bounded through hashed internal geometry labels and input stays unchanged", () => {
  const request = fixture(); request.operationId = "o".repeat(128); request.data.candidates[0]!.id = "r".repeat(128)
  const before = structuredClone(request), first = run(request)
  assert.deepEqual(request, before); assert.deepEqual(first, run(request))
  request.data.candidates[0]!.winds[0]!.eastMps = 1
  assert.notEqual(run(request).inputDigest, first.inputDigest)
})
