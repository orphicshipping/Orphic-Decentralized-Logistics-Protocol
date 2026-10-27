import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeFreightEta } from "../src/logistics/freight-eta"
import { freightEtaRehearsalCases } from "../src/pilot/freight-eta-rehearsal"

type Obj = Record<string, unknown>
type Request = { contract: string; tenantId: string; operationId: string; inputObservationIds: string[]; data: Obj }
function obj(value: unknown): Obj { assert.ok(value !== null && typeof value === "object" && !Array.isArray(value)); return value as Obj }
function fixture(index = 0): Request { return structuredClone(freightEtaRehearsalCases()[index].payload) as Request }
function run(request: Request): Obj { return obj(executeFreightEta(request.contract.replace(".request.v1", ""), request)) }
function result(request: Request): Obj { return obj(run(request).result) }
function samples(request: Request): Obj[] { return request.data.samples as Obj[] }

test("ETA computes independent distance/speed/dwell interval bounds with outward calendar rounding", () => {
  const request = fixture(), original = structuredClone(request), output = run(request), data = obj(output.result)
  const duration = obj(data.durationSeconds), arrival = obj(data.arrivalWindow)
  assert.ok((duration.lower as number) <= 2100 && (duration.lower as number) > 2099.99)
  assert.ok((duration.upper as number) >= 7800 && (duration.upper as number) < 7800.01)
  assert.ok(Date.parse(arrival.earliest as string) <= Date.parse("2026-10-27T12:35:00.000Z"))
  assert.ok(Date.parse(arrival.latest as string) >= Date.parse("2026-10-27T14:10:00.000Z"))
  assert.equal(output.status, "COMPUTED"); assert.equal(obj(data.comparison).status, "WITHIN")
  assert.deepEqual(request, original); assert.deepEqual(run(request), output)
})

test("exact requests, result digests and full declared source lineage remain non-authoritative", () => {
  for (const request of [fixture(), fixture(1)]) {
    const output = run(request), { contentDigest, ...body } = output
    assert.equal(output.inputDigest, `sha256:${hashCanonical(request)}`); assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(output.sourceObservationIds, [...request.inputObservationIds].sort())
    for (const key of ["authoritative", "executionAuthorized", "measurementSupportEstablished"]) assert.equal(output[key], false)
    assert.equal(output.standing, "UNADMITTED"); assert.equal(output.tenantId, request.tenantId)
  }
})

test("missing ETA fields and zero lower speed never manufacture a finite forecast", () => {
  for (const key of ["positionAt", "remainingDistanceM", "speedMps", "dwellSeconds", "modelValidity"]) {
    const request = fixture(); request.data[key] = null
    assert.equal(run(request).status, "HELD"); assert.equal(result(request).arrivalWindow, null)
  }
  const request = fixture(); request.data.speedMps = { lower: 0, upper: 10 }
  assert.equal(result(request).arrivalWindow, null); assert.match(JSON.stringify(run(request)), /NO_FINITE_LATEST/)
})

test("zero remaining distance permits zero speed without inventing a movement segment", () => {
  const request = fixture(); request.data.remainingDistanceM = { lower: 0, upper: 0 }; request.data.speedMps = { lower: 0, upper: 0 }; request.data.dwellSeconds = { lower: 0, upper: 0 }
  assert.equal(run(request).status, "COMPUTED")
  assert.deepEqual(result(request).arrivalWindow, { earliest: request.data.positionAt, latest: request.data.positionAt })
})

test("ETA anchors at actual position time without silent asOf extrapolation", () => {
  const request = fixture(); request.data.asOf = "2026-10-27T12:03:00.000Z"
  const shifted = obj(result(request).arrivalWindow), initial = obj(result(fixture()).arrivalWindow)
  assert.deepEqual(shifted, initial)
  request.data.asOf = "2026-10-27T12:05:00.001Z"; assert.equal(run(request).status, "HELD")
  request.data.asOf = "2026-10-27T11:59:59.999Z"; assert.equal(run(request).status, "HELD")
})

test("partial, conflicting, forecast-horizon and validity support stay explicit", () => {
  const request = fixture(); request.data.partial = true
  assert.equal(run(request).status, "PARTIAL"); assert.notEqual(result(request).arrivalWindow, null)
  request.data.conflictsWith = ["obs-pilot-conflict"]; request.inputObservationIds.push("obs-pilot-conflict")
  assert.equal(run(request).status, "HELD"); assert.equal(result(request).arrivalWindow, null)
  for (const change of [(r: Request) => { obj(r.data.policy).maxForecastSeconds = 1000 }, (r: Request) => { obj(r.data.modelValidity).to = "2026-10-27T13:00:00.000Z" }]) {
    const value = fixture(); change(value); assert.equal(run(value).status, "HELD")
  }
})

test("deadline comparison distinguishes early, late, overlaps and absent expectations", () => {
  const request = fixture()
  for (const [from, to, expected] of [["15:00", "16:00", "EARLY"], ["10:00", "11:00", "LATE"], ["13:00", "14:00", "OVERLAPS"]]) {
    request.data.expectedArrival = { from: `2026-10-27T${from}:00.000Z`, to: `2026-10-27T${to}:00.000Z` }
    assert.equal(obj(result(request).comparison).status, expected)
  }
  request.data.expectedArrival = null; assert.equal(obj(result(request).comparison).status, "UNAVAILABLE")
})

test("geofence comparisons emit enter/exit intervals, not exact arrival/loading or EDI events", () => {
  const data = result(fixture(1)), events = data.events as Obj[]
  assert.equal(events.length, 2)
  assert.equal(events[0].kind, "ENTER_INTERVAL"); assert.equal(events[1].kind, "EXIT_INTERVAL")
  assert.equal(events[0].after, "2026-10-27T12:00:00.000Z"); assert.equal(events[0].atOrBefore, "2026-10-27T12:01:00.000Z")
  assert.equal(events[0].exactCrossingAt, null); assert.equal(events[0].physicalCrossingEstablished, false)
  assert.equal(data.edi214Emitted, false); assert.equal(data.notificationIntentsEmitted, false)
})

test("first inside point is initialization, repeated state is not another transition", () => {
  const request = fixture(1); samples(request).forEach((s) => { s.coordinates = [0, 0] })
  assert.deepEqual(result(request).events, [])
})

test("missing, partial, boundary or uncertain middle fixes break transition continuity", () => {
  for (const change of [(s: Obj) => { s.coordinates = null }, (s: Obj) => { s.partial = true }, (s: Obj) => { s.coordinates = [0.01, 0] }, (s: Obj) => { s.horizontalUncertaintyM = null }, (s: Obj) => { s.horizontalUncertaintyM = 1 }, (s: Obj) => { s.observedAt = null }, (s: Obj) => { s.receivedAt = null }]) {
    const request = fixture(1); change(samples(request)[1]); assert.deepEqual(result(request).events, []); assert.equal(run(request).partial, true)
  }
})

test("large poll gaps and stale fixes cannot yield candidate events", () => {
  const request = fixture(1); obj(request.data.policy).maxPollGapSeconds = 59
  assert.deepEqual(result(request).events, []); assert.equal((result(request).gaps as unknown[]).length, 2)
  obj(request.data.policy).maxObservationAgeSeconds = 1; assert.deepEqual(result(request).events, [])
})

test("future receipts cannot contaminate the earlier known timeline with conflicts or duplicate timestamps", () => {
  const request = fixture(1), future = structuredClone(samples(request)[1]); future.id = "future-fix"; future.receivedAt = "2026-10-27T12:03:00.000Z"; future.conflictsWith = ["obs-pilot-truck-a"]; future.coordinates = null
  samples(request).splice(1, 0, future)
  assert.equal((result(request).events as unknown[]).length, 2)
  const rows = result(request).samples as Obj[]; assert.equal(rows[1].relation, null); assert.match(JSON.stringify(rows[1].reasons), /RECEIVED_AFTER_AS_OF/)
})

test("future-clock observations cannot contaminate earlier known membership with conflict metadata", () => {
  const request = fixture(1), future = structuredClone(samples(request)[2]); future.id = "future-clock-fix"; future.observedAt = "2026-10-27T12:03:00.000Z"; future.conflictsWith = ["obs-pilot-truck-a"]
  samples(request).push(future)
  assert.equal((result(request).events as unknown[]).length, 2)
  const rows = result(request).samples as Obj[]; assert.equal(rows[0].relation, "OUTSIDE"); assert.equal(rows[3].relation, null)
})

test("known conflict declarations hold all affected samples with their lineage", () => {
  const request = fixture(1); samples(request)[1].conflictsWith = ["obs-pilot-truck-a"]
  const rows = result(request).samples as Obj[]
  assert.equal(rows[0].relation, null); assert.equal(rows[1].relation, null); assert.deepEqual(result(request).events, [])
})

test("a point observed after its claimed receipt cannot contribute a crossing interval", () => {
  const request = fixture(1); samples(request)[1].receivedAt = "2026-10-27T12:00:30.000Z"
  assert.deepEqual(result(request).events, [])
  assert.match(JSON.stringify(result(request).samples), /OBSERVATION_AFTER_RECEIPT/)
})

test("geofence lineage, boundary digest and strict timeline ordering are verified", () => {
  const request = fixture(1); request.inputObservationIds.push("obs-pilot-extra"); assert.throws(() => run(request))
  const digest = fixture(1); obj(digest.data.geofence).contentDigest = `sha256:${"0".repeat(64)}`; assert.throws(() => run(digest))
  const order = fixture(1); samples(order)[1].observedAt = samples(order)[0].observedAt; assert.throws(() => run(order))
})

test("strict JSON, tenant metadata, intervals and nonfinite/underflow inputs are refused", () => {
  const mutations = [
    (r: Request) => { r.data.authoritative = true }, (r: Request) => { r.data.tenantId = r.tenantId },
    (r: Request) => { r.data.remainingDistanceM = { lower: 2, upper: 1 } },
    (r: Request) => { r.data.speedMps = { lower: 1, upper: Infinity } },
    (r: Request) => { r.data.remainingDistanceM = { lower: Number.MIN_VALUE, upper: Number.MIN_VALUE } },
    (r: Request) => { r.inputObservationIds.push("unlinked") },
    (r: Request) => { r.data.positionAt = "2026-02-30T12:00:00.000Z" },
    (r: Request) => { Object.defineProperty(r.data, "hidden", { value: 1 }) },
    (r: Request) => { Object.defineProperty(r.data, "hidden", { get: () => { throw Error("accessor must not run") }, enumerable: true }) },
    (r: Request) => { r.data[Symbol.iterator as unknown as string] = 1 },
    (r: Request) => { Object.setPrototypeOf(r.inputObservationIds, {}) },
    (r: Request) => { delete r.inputObservationIds[0] },
    (r: Request) => { r.data.policy = r },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => run(request)) }
})
