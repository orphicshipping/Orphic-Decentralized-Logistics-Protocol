import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessMovementEvidence, type MovementEvidenceRequest, type MovementRecord } from "../src/logistics/movement-evidence"

const at = "2026-10-27T12:01:00.000Z"
const fixAt = "2026-10-27T12:00:00.000Z"
function fixture(): MovementEvidenceRequest {
  return {
    contract: "logistics.movement-evidence.request.v1", tenantId: "pilot-huron-south", assessmentId: "pilot-movement",
    feedId: "pilot-moveet", vehicleId: "pilot-truck", asOf: at, evidenceMode: "simulated",
    inputObservationIds: ["obs-pilot-plan", "obs-pilot-feed"], plan: { expectedWaypointIndices: [0, 1], sourceObservationIds: ["obs-pilot-plan"] },
    policy: { maxDeviceAgeSeconds: 120, maxClockSkewSeconds: 5, maxGapSeconds: 30 },
    records: [{ receiptId: "receipt-1", receivedAt: "2026-10-27T12:00:01.000Z", collectorSequence: 1, sourceObservationIds: ["obs-pilot-feed"], format: "vehicle-update", message: { id: "pilot-truck", latitude: 45, longitude: 9, speed: 36, heading: 90, accuracy: 5, timestamp: Date.parse(fixAt) } }],
  }
}
function canonicalMessage(latitude = 45) {
  return {
    event_id: "provider-event-1", event_type: "telemetry.location.reported", event_version: 1, occurred_at: "2026-10-27T12:00:00.500Z",
    source: { service: "moveet-adapter", environment: "test" }, metadata: { correlation_id: "request-1", causation_id: null, trace_id: "request-1" },
    data: { device_id: "pilot-truck", source: "GPS", recorded_at: fixAt, latitude, longitude: 9, accuracy_meters: 5, speed_mps: 36, heading_degrees: 90, altitude_meters: null, satellites: null, ignition_on: null, moving: true, battery_level: null, battery_charging: null, network: null, position_origin: "GPS", sensor_readings: {} },
  }
}
function event(type: "waypoint:reached" | "route:completed", index = 0): MovementRecord {
  return { receiptId: `receipt-${type}-${index}`, receivedAt: "2026-10-27T12:00:10.000Z", collectorSequence: index + 2, sourceObservationIds: ["obs-pilot-feed"], format: "websocket", message: { type, data: type === "waypoint:reached" ? { vehicleId: "pilot-truck", waypointIndex: index, remaining: 1 - index } : { vehicleId: "pilot-truck" } } }
}

test("Moveet native update normalizes named coordinates and km/h while preserving distinct source clocks", () => {
  const request = fixture(); const original = structuredClone(request)
  const receipt = assessMovementEvidence(request)
  assert.deepEqual(receipt.events[0]!.position, { longitude: 9, latitude: 45, frame: "OGC:CRS84", heightM: null })
  assert.equal(receipt.events[0]!.speedMps, 10)
  assert.equal(receipt.events[0]!.deviceAt, fixAt)
  assert.equal(receipt.events[0]!.receivedAt, "2026-10-27T12:00:01.000Z")
  assert.equal(receipt.events[0]!.providerEventId, null)
  assert.equal(receipt.latestUsableTelemetryReceiptId, "receipt-1")
  assert.equal(receipt.handoff.deliveryEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.measurementSupportEstablished, false)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(assessMovementEvidence(request), receipt)
  assert.deepEqual(request, original)
})

test("canonical JSON telemetry retains provider identity and publication time without double converting m/s", () => {
  const request = fixture()
  request.records[0]!.format = "canonical-telemetry-v1"; request.records[0]!.message = canonicalMessage()
  request.records.push({ ...structuredClone(request.records[0]!), receiptId: "receipt-copy", collectorSequence: 2, receivedAt: "2026-10-27T12:00:02.000Z" })
  const result = assessMovementEvidence(request)
  assert.equal(result.events[0]!.speedMps, 36)
  assert.equal(result.events[0]!.providerPublishedAt, "2026-10-27T12:00:00.500Z")
  assert.equal(result.events[1]!.providerEventId, "provider-event-1")
  assert.equal(result.events[1]!.duplicateOfReceiptId, "receipt-1")
  assert.ok(result.events[1]!.reasons.includes("duplicate-provider-event"))
  assert.equal(result.events.length, 2, "Duplicates are retained with links, never overwritten.")
})

test("all conflicting versions of one provider event remain linked, including a repeat of the first version", () => {
  const request = fixture()
  request.records = [45, 46, 45].map((latitude, index) => ({ ...structuredClone(request.records[0]!), receiptId: `receipt-${index}`, collectorSequence: index, format: "canonical-telemetry-v1", message: canonicalMessage(latitude) }))
  const result = assessMovementEvidence(request)
  assert.equal(result.events.length, 3)
  for (const item of result.events) {
    assert.ok(item.reasons.includes("provider-event-identity-conflict"))
    assert.ok(item.conflictsWithReceiptIds.length > 0)
  }
  assert.equal(result.latestUsableTelemetryReceiptId, null)
})

test("canonical publication before device capture is refused as usable while exact skew equality is accepted", () => {
  const request = fixture()
  const message = canonicalMessage(); message.occurred_at = "2000-01-01T00:00:00.000Z"
  request.records[0]!.format = "canonical-telemetry-v1"; request.records[0]!.message = message
  const impossible = assessMovementEvidence(request)
  assert.ok(impossible.events[0]!.reasons.includes("publication-clock-before-device-fix"))
  assert.equal(impossible.latestUsableTelemetryReceiptId, null)
  message.occurred_at = "2026-10-27T11:59:55.000Z"
  assert.equal(assessMovementEvidence(request).latestUsableTelemetryReceiptId, "receipt-1")
  message.occurred_at = "2026-10-27T11:59:54.999Z"
  assert.equal(assessMovementEvidence(request).latestUsableTelemetryReceiptId, null)
})

test("fan-out devices require explicit retained bindings and keep original device identities and source references", () => {
  const request = fixture()
  const message = canonicalMessage(); message.data.device_id = "tracker-a"
  request.records[0]!.format = "canonical-telemetry-v1"; request.records[0]!.message = message
  assert.throws(() => assessMovementEvidence(request), /device binding/)
  request.deviceBindings = [{ deviceId: "tracker-a", vehicleId: request.vehicleId, sourceObservationIds: ["obs-pilot-binding"] }]
  assert.throws(() => assessMovementEvidence(request), /exact nested source union/)
  request.inputObservationIds.push("obs-pilot-binding")
  const bound = assessMovementEvidence(request)
  assert.equal(bound.events[0]!.vehicleId, "pilot-truck")
  assert.equal(bound.events[0]!.deviceId, "tracker-a")
  assert.deepEqual(bound.events[0]!.sourceObservationIds, ["obs-pilot-binding", "obs-pilot-feed"])
  assert.equal(bound.latestUsableTelemetryReceiptId, "receipt-1")
  const foreign = structuredClone(request); foreign.deviceBindings![0]!.vehicleId = "different-vehicle"
  assert.throws(() => assessMovementEvidence(foreign), /uniquely map/)
  const duplicate = structuredClone(request); duplicate.deviceBindings!.push(structuredClone(duplicate.deviceBindings![0]!))
  assert.throws(() => assessMovementEvidence(duplicate), /uniquely map/)
  const bad = structuredClone(request); Object.assign(bad.deviceBindings![0]!, { deviceId: null })
  assert.throws(() => assessMovementEvidence(bad), /identity/)
})

test("mapped devices have independent clock/conflict/gap streams even within one vehicle", () => {
  const request = fixture()
  request.deviceBindings = ["tracker-a", "tracker-b"].map((deviceId) => ({ deviceId, vehicleId: request.vehicleId, sourceObservationIds: ["obs-pilot-binding"] }))
  request.inputObservationIds.push("obs-pilot-binding")
  const a = canonicalMessage(45); a.data.device_id = "tracker-a"; a.event_id = "event-a"
  const b = canonicalMessage(46); b.data.device_id = "tracker-b"; b.event_id = "event-b"
  request.records = [a, b].map((message, index) => ({ ...structuredClone(request.records[0]!), receiptId: `receipt-${index}`, collectorSequence: index, format: "canonical-telemetry-v1", message }))
  let result = assessMovementEvidence(request)
  assert.ok(result.events.every((item) => !item.reasons.includes("same-device-clock-conflict")))
  assert.ok(result.events.every((item) => item.conflictsWithReceiptIds.length === 0))
  assert.equal(result.temporalGaps.length, 0)
  b.data.recorded_at = "2026-10-27T11:59:59.000Z"
  result = assessMovementEvidence(request)
  assert.ok(result.events.every((item) => !item.reasons.includes("device-clock-arrival-regression")))
  assert.equal(result.temporalGaps.length, 0, "Different devices do not manufacture a continuous movement gap.")
  const aLater = structuredClone(a); aLater.event_id = "event-a-later"; aLater.data.recorded_at = "2026-10-27T12:00:10.000Z"; aLater.occurred_at = "2026-10-27T12:00:10.500Z"
  request.records.push({ ...structuredClone(request.records[0]!), receiptId: "receipt-a-later", collectorSequence: 3, receivedAt: "2026-10-27T12:00:11.000Z", message: aLater })
  result = assessMovementEvidence(request)
  assert.equal(result.temporalGaps.length, 1)
  assert.equal(result.temporalGaps[0]!.deviceId, "tracker-a")
  assert.equal(result.temporalGaps[0]!.seconds, 10)
  assert.deepEqual(result.temporalGaps[0]!.sourceObservationIds, ["obs-pilot-binding", "obs-pilot-feed"])
})

test("same device clock with conflicting native fixes does not become an unquestioned latest state", () => {
  const request = fixture()
  const second = structuredClone(request.records[0]!); second.receiptId = "receipt-conflict"; second.collectorSequence = 2
  ;(second.message as Record<string, unknown>).latitude = 46
  request.records.push(second)
  const result = assessMovementEvidence(request)
  assert.equal(result.latestUsableTelemetryReceiptId, null)
  assert.ok(result.events.every((item) => item.reasons.includes("same-device-clock-conflict")))
  assert.deepEqual(result.events[0]!.conflictsWithReceiptIds, ["receipt-conflict"])
})

test("missing device time, speed and accuracy remain absent; measured zero is preserved", () => {
  const request = fixture()
  request.records[0]!.message = { id: "pilot-truck", latitude: 0, longitude: 0 }
  const unknown = assessMovementEvidence(request)
  assert.equal(unknown.events[0]!.deviceAt, null)
  assert.equal(unknown.events[0]!.speedMps, null)
  assert.equal(unknown.events[0]!.horizontalAccuracyM, null)
  assert.equal(unknown.latestUsableTelemetryReceiptId, null)
  request.records[0]!.message = { id: "pilot-truck", latitude: 0, longitude: 0, speed: 0, accuracy: 0, heading: 0, timestamp: Date.parse(fixAt) }
  const zero = assessMovementEvidence(request).events[0]!
  assert.equal(zero.speedMps, 0); assert.equal(zero.horizontalAccuracyM, 0); assert.equal(zero.headingDegrees, 0)
})

test("arrival order and collector sequence regressions are recorded while chronological device gaps stay explicit", () => {
  const request = fixture()
  const earlier = structuredClone(request.records[0]!); earlier.receiptId = "receipt-earlier"; earlier.collectorSequence = 0
  earlier.receivedAt = "2026-10-27T12:00:00.000Z"
  ;(earlier.message as Record<string, unknown>).timestamp = Date.parse("2026-10-27T11:59:20.000Z")
  request.records.push(earlier)
  const result = assessMovementEvidence(request)
  assert.deepEqual(result.events.map((item) => item.receiptId), ["receipt-1", "receipt-earlier"])
  assert.ok(result.events[1]!.reasons.includes("collector-receipt-time-regression"))
  assert.ok(result.events[1]!.reasons.includes("collector-sequence-not-increasing"))
  assert.ok(result.events[1]!.reasons.includes("device-clock-arrival-regression"))
  assert.equal(result.temporalGaps[0]!.seconds, 40)
  assert.equal(result.temporalGaps[0]!.exceedsPolicy, true)
  assert.equal(result.partial, true)
})

test("freshness/skew boundaries are explicit and provider faults/future clocks never become usable fixes", () => {
  const request = fixture(); request.policy.maxDeviceAgeSeconds = 60; request.policy.maxClockSkewSeconds = 1
  assert.equal(assessMovementEvidence(request).latestUsableTelemetryReceiptId, "receipt-1")
  request.asOf = "2026-10-27T12:01:00.001Z"
  assert.equal(assessMovementEvidence(request).latestUsableTelemetryReceiptId, null)
  request.asOf = at
  ;(request.records[0]!.message as Record<string, unknown>).timestamp = Date.parse("2026-10-27T12:01:01.000Z")
  assert.ok(assessMovementEvidence(request).events[0]!.reasons.includes("device-clock-after-assessment"))
  ;(request.records[0]!.message as Record<string, unknown>).timestamp = Date.parse(fixAt)
  ;(request.records[0]!.message as Record<string, unknown>).metadata = { faults: { active: ["frozen_gps"], battery: 80 } }
  assert.equal(assessMovementEvidence(request).latestUsableTelemetryReceiptId, null)
})

test("waypoint and route-completed messages remain untimed provider claims, not proof of delivery", () => {
  const request = fixture(); request.records.push(event("route:completed"), event("waypoint:reached", 1))
  const partial = assessMovementEvidence(request)
  assert.equal(partial.handoff.routeCompletionClaimSeen, true)
  assert.equal(partial.handoff.status, "PARTIAL_CLAIMS")
  assert.deepEqual(partial.handoff.missingWaypointIndices, [0])
  assert.ok(partial.events[2]!.reasons.includes("waypoint-order-incomplete"))
  assert.equal(partial.events[2]!.deviceAt, null)
  request.records.push(event("waypoint:reached", 0))
  const all = assessMovementEvidence(request)
  assert.equal(all.handoff.status, "EXPECTED_CLAIMS_SEEN")
  assert.equal(all.handoff.deliveryEstablished, false)
  assert.equal(all.authoritative, false)
  assert.equal(all.executionAuthorized, false)
})

test("WebSocket VehicleDTO uses latitude/longitude order and preserves fault/time annotations", () => {
  const request = fixture(); request.records[0]!.format = "websocket"
  request.records[0]!.message = { type: "vehicle", data: { id: "pilot-truck", name: "Truck", type: "truck", position: [45, 9], speed: 36, heading: 90, timestamp: Date.parse(fixAt), faults: { active: ["out_of_order"] } } }
  const result = assessMovementEvidence(request)
  assert.equal(result.events[0]!.position!.longitude, 9)
  assert.equal(result.events[0]!.speedMps, 10)
  assert.deepEqual(result.events[0]!.declaredDeviceFaults, ["out_of_order"])
  assert.equal(result.latestUsableTelemetryReceiptId, null)
  request.records[0]!.message = { type: "job:updated", data: { status: "completed" } }
  assert.throws(() => assessMovementEvidence(request), /Unsupported Moveet WebSocket/)
})

test("movement input refuses malformed units, identity, tenant, lineage, shape and publication claims", () => {
  const mutations: ((value: MovementEvidenceRequest) => void)[] = [
    (value) => { Object.assign(value, { tenantId: null }) },
    (value) => { value.records[0]!.sourceObservationIds = ["unbound-source"] },
    (value) => { value.records.push(structuredClone(value.records[0]!)) },
    (value) => { value.records[0]!.receivedAt = "2026-10-27T12:02:00.000Z" },
    (value) => { Object.assign(value, { authoritative: true }) },
    (value) => { Object.assign(value.records[0]!.message as object, { latitude: 91 }) },
    (value) => { Object.assign(value.records[0]!.message as object, { heading: 360 }) },
    (value) => { Object.assign(value.records[0]!.message as object, { timestamp: 0.1 }) },
    (value) => { Object.assign(value.records[0]!.message as object, { metadata: { tenantId: "foreign-tenant" } }) },
    (value) => { Object.assign(value.records[0]!.message as object, { connected: "yes" }) },
    (value) => { value.records[0]!.format = "canonical-telemetry-v1"; const message = canonicalMessage(); Object.assign(message.data, { moving: "yes" }); value.records[0]!.message = message },
  ]
  for (const mutate of mutations) { const value = fixture(); mutate(value); assert.throws(() => assessMovementEvidence(value)) }
})

test("movement input refuses accessors, sparse or extended arrays and cycles without invoking code", () => {
  let calls = 0
  const getter = fixture(); Object.defineProperty(getter, "tenantId", { enumerable: true, get() { calls++; return "pilot-huron-south" } })
  assert.throws(() => assessMovementEvidence(getter), /accessors/); assert.equal(calls, 0)
  const sparse = fixture(); sparse.records = new Array(2)
  assert.throws(() => assessMovementEvidence(sparse), /dense/)
  const extended = fixture(); Object.defineProperty(extended.records, "metadata", { value: "unexpected" })
  assert.throws(() => assessMovementEvidence(extended), /dense/)
  const cycle = fixture(); (cycle.records[0]!.message as Record<string, unknown>).metadata = cycle
  assert.throws(() => assessMovementEvidence(cycle), /acyclic/)
})
