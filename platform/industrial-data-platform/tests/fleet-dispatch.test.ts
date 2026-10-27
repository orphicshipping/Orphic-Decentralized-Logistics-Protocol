import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { adaptFleetbaseOrder, adaptFleetbaseVehicle, assessFleetDispatch, type FleetDispatchRequest } from "../src/logistics/fleet-dispatch"

function fixture(): FleetDispatchRequest {
  return {
    contract: "fleet.dispatch.request.v1", tenantId: "tenant-a", operationId: "dispatch-planning-1", asOf: "2026-10-27T08:00:00Z",
    order: {
      id: "load-1", tenantId: "tenant-a", requiredMassKg: 1_000, requiredVolumeM3: 4,
      requiredCapabilities: ["refrigerated"], sourceObservationIds: ["obs-load"],
      stops: [
        { id: "pickup", earliestAt: "2026-10-27T08:30:00Z", latestAt: "2026-10-27T08:40:00Z", serviceMinutes: 10 },
        { id: "delivery", earliestAt: "2026-10-27T08:00:00Z", latestAt: "2026-10-27T09:10:00Z", serviceMinutes: 10 },
      ],
    },
    candidates: [{
      id: "truck-a", tenantId: "tenant-a", observedAt: "2026-10-27T07:59:00Z", availableAt: "2026-10-27T07:00:00Z",
      driverDutyMinutesRemaining: 70, massCapacityKg: 1_000, volumeCapacityM3: 4, capabilities: ["refrigerated"],
      travelMinutes: [{ min: 10, max: 20 }, { min: 10, max: 15 }], sourceObservationIds: ["obs-truck-a"],
    }],
    policy: { maxTelemetryAgeSeconds: 120 }, inputObservationIds: ["obs-load", "obs-truck-a"],
  }
}

test("dispatch screens capacity and interval time windows, preserving wait and service duty", () => {
  const request = fixture()
  const original = structuredClone(request)
  const result = assessFleetDispatch(request)
  assert.deepEqual(request, original)
  assert.equal(result.assessments[0]?.status, "FEASIBLE")
  assert.deepEqual(result.rankedCandidateIds, ["truck-a"])
  assert.deepEqual(result.assessments[0]?.schedule, [
    { stopId: "pickup", arrivalEarliestAt: "2026-10-27T08:10:00.000Z", arrivalLatestAt: "2026-10-27T08:20:00.000Z", serviceStartEarliestAt: "2026-10-27T08:30:00.000Z", serviceStartLatestAt: "2026-10-27T08:30:00.000Z", completionEarliestAt: "2026-10-27T08:40:00.000Z", completionLatestAt: "2026-10-27T08:40:00.000Z" },
    { stopId: "delivery", arrivalEarliestAt: "2026-10-27T08:50:00.000Z", arrivalLatestAt: "2026-10-27T08:55:00.000Z", serviceStartEarliestAt: "2026-10-27T08:50:00.000Z", serviceStartLatestAt: "2026-10-27T08:55:00.000Z", completionEarliestAt: "2026-10-27T09:00:00.000Z", completionLatestAt: "2026-10-27T09:05:00.000Z" },
  ])
  assert.equal(result.assessments[0]?.worstCaseDutyMinutes, 65)
  assert.deepEqual(result.sourceObservationIds, request.inputObservationIds)
  assert.deepEqual(result.assessments[0]?.sourceObservationIds, request.inputObservationIds)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.humanApprovalRequired, true)
  assert.equal(result.partial, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  assert.match(result.inputDigest, /^sha256:[0-9a-f]{64}$/)
  assert.match(result.contentDigest, /^sha256:[0-9a-f]{64}$/)
  assert.deepEqual(assessFleetDispatch(request), result)
})

test("planning ranks only feasible candidates by worst-case completion with deterministic ID ties", () => {
  const request = fixture()
  const a = request.candidates[0]!
  request.candidates = [
    { ...a, id: "truck-z", travelMinutes: [{ min: 10, max: 10 }, { min: 5, max: 5 }] },
    a,
    { ...a, id: "truck-b", travelMinutes: [{ min: 10, max: 10 }, { min: 5, max: 5 }] },
    { ...a, id: "truck-missing", observedAt: null },
    { ...a, id: "truck-overweight", massCapacityKg: 900 },
  ]
  const result = assessFleetDispatch(request)
  assert.deepEqual(result.rankedCandidateIds, ["truck-b", "truck-z", "truck-a"])
  assert.deepEqual(result.assessments.map((item) => item.candidateId), ["truck-a", "truck-b", "truck-missing", "truck-overweight", "truck-z"])
  assert.equal(result.partial, true)
  assert.equal(result.assessments.find((item) => item.candidateId === "truck-overweight")?.status, "INFEASIBLE")
})

test("missing and stale telemetry, travel, capacity, demand, capabilities and duty never become feasible", () => {
  const request = fixture()
  request.order.requiredMassKg = null
  Object.assign(request.candidates[0]!, {
    observedAt: "2026-10-27T07:57:59Z", availableAt: null, massCapacityKg: null,
    volumeCapacityM3: null, capabilities: null, driverDutyMinutesRemaining: null, travelMinutes: [null, null],
  })
  const result = assessFleetDispatch(request)
  assert.equal(result.assessments[0]?.status, "INCOMPLETE")
  assert.deepEqual(result.assessments[0]?.missing, ["freshTelemetry", "availableAt", "driverDutyMinutesRemaining", "order.massKg", "capacity.massKg", "capacity.volumeM3", "capabilities", "travelMinutes[0]", "travelMinutes[1]"])
  assert.deepEqual(result.assessments[0]?.schedule, [])
  assert.equal(result.assessments[0]?.completionLatestAt, null)
  assert.equal(result.assessments[0]?.worstCaseDutyMinutes, null)
  assert.deepEqual(result.rankedCandidateIds, [])
})

test("a missing middle leg prevents fabricated downstream arrival times", () => {
  const request = fixture()
  request.candidates[0]!.travelMinutes[1] = null
  const result = assessFleetDispatch(request)
  assert.equal(result.assessments[0]?.schedule.length, 1)
  assert.equal(result.assessments[0]?.completionLatestAt, null)
  assert.equal(result.assessments[0]?.status, "INCOMPLETE")
})

test("worst-case late arrival and service/wait duty costs conservatively reject dispatch", () => {
  const request = fixture()
  const a = request.candidates[0]!
  a.travelMinutes[0] = { min: 30, max: 41 }
  a.driverDutyMinutesRemaining = 50
  a.capabilities = []
  a.volumeCapacityM3 = 3
  const result = assessFleetDispatch(request)
  assert.equal(result.assessments[0]?.status, "INFEASIBLE")
  assert.deepEqual(result.assessments[0]?.reasons, ["insufficient-volumeM3-capacity", "capability-missing:refrigerated", "time-window-not-robust:pickup", "driver-duty-budget-exceeded"])
  assert.deepEqual(result.rankedCandidateIds, [])
})

test("zero demand and zero travel are valid measured values while freshness boundary is inclusive", () => {
  const request = fixture()
  request.order.requiredMassKg = 0
  request.order.requiredVolumeM3 = 0
  request.order.requiredCapabilities = []
  request.candidates[0]!.massCapacityKg = 0
  request.candidates[0]!.volumeCapacityM3 = 0
  request.candidates[0]!.capabilities = []
  request.candidates[0]!.travelMinutes = [{ min: 0, max: 0 }, { min: 0, max: 0 }]
  request.candidates[0]!.observedAt = "2026-10-27T07:58:00Z"
  const result = assessFleetDispatch(request)
  assert.equal(result.assessments[0]?.status, "FEASIBLE")
  assert.equal(result.assessments[0]?.worstCaseDutyMinutes, 50)
})

test("an asOf-effective duty budget includes waiting for future availability", () => {
  const request = fixture()
  request.candidates[0]!.availableAt = "2026-10-27T08:20:00Z"
  request.candidates[0]!.travelMinutes[0] = { min: 10, max: 10 }
  request.candidates[0]!.driverDutyMinutesRemaining = 45
  const result = assessFleetDispatch(request)
  // 20 minutes before availability + 45 minutes through worst-case completion.
  assert.equal(result.assessments[0]?.worstCaseDutyMinutes, 65)
  assert.equal(result.assessments[0]?.status, "INFEASIBLE")
  assert.deepEqual(result.assessments[0]?.reasons, ["driver-duty-budget-exceeded"])
})

test("dispatch rejects malformed, cross-tenant, spoofed-authority, unbound and unbounded inputs", () => {
  const variants: ((request: FleetDispatchRequest) => void)[] = [
    (r) => { r.order.tenantId = "tenant-b" },
    (r) => { r.candidates[0]!.tenantId = "tenant-b" },
    (r) => { r.inputObservationIds = ["obs-load"] },
    (r) => { r.inputObservationIds.push("not-used") },
    (r) => { r.candidates[0]!.sourceObservationIds = [] },
    (r) => { r.order.stops[0]!.latestAt = "2026-10-27T08:20:00Z" },
    (r) => { r.order.stops[0]!.earliestAt = "2026-02-30T08:00:00Z" },
    (r) => { r.candidates[0]!.observedAt = "2026-10-27T08:00:01Z" },
    (r) => { r.candidates[0]!.travelMinutes[0] = { min: 20, max: 10 } },
    (r) => { r.candidates[0]!.travelMinutes = [] },
    (r) => { r.candidates[0]!.massCapacityKg = Number.NaN },
    (r) => { r.policy.maxTelemetryAgeSeconds = Number.POSITIVE_INFINITY },
    (r) => { r.candidates.push(structuredClone(r.candidates[0]!)) },
    (r) => { r.candidates = Array.from({ length: 257 }, (_, i) => ({ ...r.candidates[0]!, id: `truck-${i}` })) },
    (r) => { Object.assign(r, { executionAuthorized: true }) },
    (r) => { Object.assign(r.candidates[0]!, { standing: "ACCEPTED" }) },
    (r) => { Object.defineProperty(r.order, "id", { get() { throw new Error("getter executed") }, enumerable: true }) },
  ]
  for (const alter of variants) {
    const request = fixture()
    alter(request)
    assert.throws(() => assessFleetDispatch(request), (error: unknown) => isFoundationError(error) && error.code.startsWith("fleet-dispatch-"))
  }
})

test("a changed travel observation changes receipt input binding", () => {
  const request = fixture()
  const before = assessFleetDispatch(request)
  request.candidates[0]!.travelMinutes[1]!.max = 16
  const after = assessFleetDispatch(request)
  assert.notEqual(before.inputDigest, after.inputDigest)
  assert.equal(after.assessments[0]?.completionLatestAt, "2026-10-27T09:06:00.000Z")
})

const binding = { tenantId: "tenant-a", companyUuid: "company-1", sourceObservationIds: ["obs-export"], requiredMassKg: null, requiredVolumeM3: null }

test("Fleetbase adapters translate retained export records without promoting nominal capacities or online status", () => {
  const result = adaptFleetbaseOrder(
    { uuid: "order-1", company_uuid: "company-1", payload_uuid: "payload-1", required_skills: ["refrigerated"], dispatched: true },
    [
      { uuid: "delivery", company_uuid: "company-1", payload_uuid: "payload-1", order: 2, time_window_start: "2026-10-27T09:00:00Z", time_window_end: "2026-10-27T10:00:00Z", service_time: 600 },
      { uuid: "pickup", company_uuid: "company-1", payload_uuid: "payload-1", order: 1, time_window_start: "2026-10-27T08:00:00Z", time_window_end: "2026-10-27T08:30:00Z", service_time: 90 },
    ], binding,
  )
  assert.deepEqual(result.missing, [])
  assert.equal(result.order?.requiredMassKg, null)
  assert.equal(result.order?.requiredVolumeM3, null)
  assert.deepEqual(result.order?.stops.map((stop) => [stop.id, stop.serviceMinutes]), [["pickup", 1.5], ["delivery", 10]])
  assert.deepEqual(result.order?.requiredCapabilities, ["refrigerated"])
  assert.deepEqual(result.sourceObservationIds, ["obs-export"])
  const candidate = adaptFleetbaseVehicle({ uuid: "vehicle-1", company_uuid: "company-1", payload_capacity: 6_000, cargo_volume: 20, online: true, updated_at: "2026-10-27T08:00:00Z", skills: ["refrigerated"] }, binding, 2)
  assert.equal(candidate.massCapacityKg, null)
  assert.equal(candidate.volumeCapacityM3, null)
  assert.equal(candidate.availableAt, null)
  assert.equal(candidate.observedAt, null)
  assert.equal(candidate.driverDutyMinutesRemaining, null)
  assert.deepEqual(candidate.travelMinutes, [null, null])
  assert.deepEqual(candidate.capabilities, ["refrigerated"])
  assert.deepEqual(candidate.sourceObservationIds, ["obs-export"])
})

test("Fleetbase intake reports missing requirements/windows instead of silently creating dispatch candidates", () => {
  const result = adaptFleetbaseOrder(
    { uuid: "order-1", company_uuid: "company-1", payload_uuid: "payload-1" },
    [{ uuid: "pickup", company_uuid: "company-1", payload_uuid: "payload-1", order: 1 }], binding,
  )
  assert.equal(result.order, null)
  assert.deepEqual(result.missing, ["required_skills", "pickup.time_window_start", "pickup.time_window_end", "pickup.service_time"])
  assert.equal(adaptFleetbaseVehicle({ uuid: "vehicle-1", company_uuid: "company-1" }, binding, 1).capabilities, null)
})

test("Fleetbase adapters refuse cross-company records, mismatched payloads and timezone-free timestamps", () => {
  assert.throws(() => adaptFleetbaseVehicle({ uuid: "vehicle-1", company_uuid: "other" }, binding, 1), /tenant-mismatch/)
  const order = { uuid: "order-1", company_uuid: "company-1", payload_uuid: "payload-1", required_skills: [] }
  const stop = { uuid: "pickup", company_uuid: "company-1", payload_uuid: "payload-1", order: 1, time_window_start: "2026-10-27T08:00:00Z", time_window_end: "2026-10-27T08:30:00Z", service_time: 0 }
  assert.throws(() => adaptFleetbaseOrder(order, [{ ...stop, company_uuid: "other" }], binding), /tenant-mismatch/)
  assert.throws(() => adaptFleetbaseOrder(order, [{ ...stop, payload_uuid: "other" }], binding), /provider-payload-binding/)
  assert.throws(() => adaptFleetbaseOrder(order, [{ ...stop, time_window_start: "2026-10-27 08:00:00" }], binding), /timestamp/)
  assert.throws(() => adaptFleetbaseOrder(order, [stop, { ...stop, uuid: "other" }], binding), /provider-waypoint-duplicate/)
})
