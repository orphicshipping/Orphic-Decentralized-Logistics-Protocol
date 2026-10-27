import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type MovementRecord = {
  receiptId: string
  receivedAt: string
  /** Collector order is not a device sequence or provider event identity. */
  collectorSequence: number | null
  sourceObservationIds: string[]
  format: "vehicle-update" | "websocket" | "canonical-telemetry-v1"
  message: unknown
}

export type MovementEvidenceRequest = {
  contract: "logistics.movement-evidence.request.v1"
  tenantId: string
  assessmentId: string
  feedId: string
  vehicleId: string
  asOf: string
  evidenceMode: "recorded" | "simulated"
  inputObservationIds: string[]
  /** Optional retained identity claims for Moveet fan-out devices; no device is mapped implicitly. */
  deviceBindings?: { deviceId: string; vehicleId: string; sourceObservationIds: string[] }[]
  plan: { expectedWaypointIndices: number[]; sourceObservationIds: string[] }
  policy: { maxDeviceAgeSeconds: number; maxClockSkewSeconds: number; maxGapSeconds: number }
  records: MovementRecord[]
}

export type NormalizedMovementEvent = {
  receiptId: string
  receivedAt: string
  collectorSequence: number | null
  providerEventId: string | null
  providerPublishedAt: string | null
  deviceAt: string | null
  vehicleId: string
  deviceId: string | null
  kind: "telemetry" | "waypoint-claim" | "route-completed-claim"
  position: { longitude: number; latitude: number; frame: "OGC:CRS84"; heightM: null } | null
  speedMps: number | null
  headingDegrees: number | null
  horizontalAccuracyM: number | null
  waypointIndex: number | null
  remainingWaypoints: number | null
  declaredDeviceFaults: string[]
  duplicateOfReceiptId: string | null
  conflictsWithReceiptIds: string[]
  reasons: string[]
  sourceObservationIds: string[]
}

export type MovementEvidenceReceipt = {
  contract: "logistics.movement-evidence.receipt.v1"
  tenantId: string
  assessmentId: string
  feedId: string
  vehicleId: string
  asOf: string
  evidenceMode: MovementEvidenceRequest["evidenceMode"]
  inputDigest: string
  events: NormalizedMovementEvent[]
  latestUsableTelemetryReceiptId: string | null
  handoff: {
    status: "NO_CLAIMS" | "PARTIAL_CLAIMS" | "EXPECTED_CLAIMS_SEEN"
    expectedWaypointIndices: number[]
    claimedWaypointIndices: number[]
    missingWaypointIndices: number[]
    routeCompletionClaimSeen: boolean
    deliveryEstablished: false
  }
  temporalGaps: { fromReceiptId: string; toReceiptId: string; deviceId: string | null; seconds: number; exceedsPolicy: boolean; sourceObservationIds: string[] }[]
  partial: boolean
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const faultKinds = ["frozen_gps", "clock_skew", "duplicate", "out_of_order", "battery_dead", "teleport"]

/** Read-only interoperability with documented Moveet JSON exports. No simulator or sink is run. */
export function assessMovementEvidence(request: MovementEvidenceRequest): MovementEvidenceReceipt {
  validate(request)
  const asOf = instant(request.asOf)
  const events = request.records.map((record) => normalize(record, request.vehicleId, request.deviceBindings ?? []))
  const byProvider = new Map<string, { fingerprint: string; index: number }[]>()
  const byDeviceClock = new Map<string, number[]>()
  const lastClockByDevice = new Map<string, number>()
  let lastSequence: number | null = null
  let lastReceiptTime: number | null = null
  const conflict = (left: number, right: number, reason: string) => {
    for (const [index, other] of [[left, right], [right, left]]) {
      events[index].reasons.push(reason)
      events[index].conflictsWithReceiptIds.push(events[other].receiptId)
    }
  }
  events.forEach((event, index) => {
    const received = instant(event.receivedAt)
    if (lastReceiptTime !== null && received < lastReceiptTime) event.reasons.push("collector-receipt-time-regression")
    lastReceiptTime = received
    if (event.collectorSequence === null) event.reasons.push("collector-sequence-unavailable")
    else {
      if (lastSequence !== null && event.collectorSequence <= lastSequence) event.reasons.push("collector-sequence-not-increasing")
      lastSequence = event.collectorSequence
    }
    if (event.providerEventId !== null) {
      const fingerprint = hashCanonical(request.records[index].message)
      const priorVersions = byProvider.get(event.providerEventId) ?? []
      for (const prior of priorVersions) {
        if (prior.fingerprint === fingerprint) {
          event.duplicateOfReceiptId ??= events[prior.index].receiptId
          event.reasons.push("duplicate-provider-event")
        } else conflict(prior.index, index, "provider-event-identity-conflict")
      }
      byProvider.set(event.providerEventId, [...priorVersions, { fingerprint, index }])
    }
    if (event.kind !== "telemetry") { event.reasons.push("provider-event-clock-unavailable"); return }
    if (event.deviceAt === null) event.reasons.push("device-clock-unavailable")
    else {
      const clock = instant(event.deviceAt)
      if (clock > asOf) event.reasons.push("device-clock-after-assessment")
      if (Math.abs(clock - received) > request.policy.maxClockSkewSeconds * 1000) event.reasons.push("device-receipt-clock-difference")
      if (asOf - clock > request.policy.maxDeviceAgeSeconds * 1000) event.reasons.push("stale-device-fix")
      const device = effectiveDevice(event)
      const lastClock = lastClockByDevice.get(device)
      if (lastClock !== undefined && clock < lastClock) event.reasons.push("device-clock-arrival-regression")
      lastClockByDevice.set(device, clock)
      const key = canonical([device, event.deviceAt])
      for (const priorIndex of byDeviceClock.get(key) ?? []) {
        const prior = events[priorIndex]
        if (canonical(telemetryClaim(prior)) !== canonical(telemetryClaim(event))) conflict(priorIndex, index, "same-device-clock-conflict")
      }
      byDeviceClock.set(key, [...byDeviceClock.get(key) ?? [], index])
    }
    if (event.speedMps === null) event.reasons.push("speed-unobserved")
    if (event.horizontalAccuracyM === null) event.reasons.push("horizontal-accuracy-unobserved")
    if (event.declaredDeviceFaults.length > 0) event.reasons.push("provider-declared-device-fault")
    if (event.providerPublishedAt !== null && instant(event.providerPublishedAt) > received + request.policy.maxClockSkewSeconds * 1000) event.reasons.push("publication-clock-after-receipt")
    if (event.providerPublishedAt !== null && event.deviceAt !== null && instant(event.providerPublishedAt) < instant(event.deviceAt) - request.policy.maxClockSkewSeconds * 1000) event.reasons.push("publication-clock-before-device-fix")
  })
  const claimed = new Set<number>()
  const expected = request.plan.expectedWaypointIndices
  for (const event of events) {
    if (event.kind !== "waypoint-claim") continue
    const waypoint = event.waypointIndex!
    if (!expected.includes(waypoint)) event.reasons.push("unexpected-waypoint-claim")
    if (claimed.has(waypoint)) event.reasons.push("repeated-waypoint-claim")
    const firstMissing = expected.find((index) => !claimed.has(index))
    if (expected.includes(waypoint) && firstMissing !== waypoint && !claimed.has(waypoint)) event.reasons.push("waypoint-order-incomplete")
    claimed.add(waypoint)
  }
  const timed = events.filter((event) => event.kind === "telemetry" && event.deviceAt !== null)
    .sort((a, b) => instant(a.deviceAt!) - instant(b.deviceAt!) || a.receiptId.localeCompare(b.receiptId))
  const temporalGaps: MovementEvidenceReceipt["temporalGaps"] = []
  const priorByDevice = new Map<string, NormalizedMovementEvent>()
  for (const event of timed) {
    const device = effectiveDevice(event)
    const prior = priorByDevice.get(device)
    const seconds = prior ? (instant(event.deviceAt!) - instant(prior.deviceAt!)) / 1000 : 0
    if (seconds > 0) temporalGaps.push({ fromReceiptId: prior!.receiptId, toReceiptId: event.receiptId, deviceId: event.deviceId, seconds, exceedsPolicy: seconds > request.policy.maxGapSeconds, sourceObservationIds: union([...prior!.sourceObservationIds, ...event.sourceObservationIds]) })
    priorByDevice.set(device, event)
  }
  const unusable = new Set(["device-clock-unavailable", "device-clock-after-assessment", "device-receipt-clock-difference", "stale-device-fix", "provider-event-identity-conflict", "same-device-clock-conflict", "provider-declared-device-fault", "publication-clock-after-receipt", "publication-clock-before-device-fix"])
  const latest = [...timed].reverse().find((event) => !event.reasons.some((reason) => unusable.has(reason)))
  const missing = expected.filter((index) => !claimed.has(index))
  for (const event of events) { event.reasons = union(event.reasons); event.conflictsWithReceiptIds = union(event.conflictsWithReceiptIds) }
  const body: Omit<MovementEvidenceReceipt, "contentDigest"> = {
    contract: "logistics.movement-evidence.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId,
    feedId: request.feedId, vehicleId: request.vehicleId, asOf: request.asOf, evidenceMode: request.evidenceMode,
    inputDigest: `sha256:${hashCanonical(request)}`, events, latestUsableTelemetryReceiptId: latest?.receiptId ?? null,
    handoff: { status: claimed.size === 0 ? "NO_CLAIMS" : missing.length === 0 ? "EXPECTED_CLAIMS_SEEN" : "PARTIAL_CLAIMS", expectedWaypointIndices: [...expected], claimedWaypointIndices: [...claimed].sort((a, b) => a - b), missingWaypointIndices: missing, routeCompletionClaimSeen: events.some((event) => event.kind === "route-completed-claim"), deliveryEstablished: false },
    temporalGaps, partial: events.some((event) => event.reasons.length > 0) || missing.length > 0 || temporalGaps.length > 0,
    sourceObservationIds: [...request.inputObservationIds].sort(), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Collector receipt identity/order, provider event identity, device fix time and provider publication time are distinct. Missing clocks and sequence values are not synthesized.",
      "Moveet VehicleUpdate speed is km/h; canonical telemetry speed is m/s. Native Position is latitude/longitude; normalized OGC:CRS84 coordinates explicitly name longitude and latitude.",
      "OGC:CRS84 is the adapter's documented geographic convention, not verification of the provider's physical datum or epoch. No horizontal or vertical datum conversion occurred.",
      "A provider event or waypoint claim is not independently verified delivery, physical presence, vehicle availability, driver eligibility, payment, settlement or permission to dispatch.",
      "Latest usable means only a non-refused timed claim in this supplied batch. It is not an admitted current vehicle state, a complete trip or a continuous trajectory.",
      "Provider-declared simulated faults remain declarations. Repeated provider event IDs are linked; native updates without provider IDs cannot establish globally idempotent identity.",
      "Canonical device_id can identify a fan-out tracker rather than the vehicle. Distinct devices require explicit retained device-to-vehicle bindings; those mappings remain claims, not admitted identity.",
      "The donor canonical emitter may already have filled missing source speed, heading, time or accuracy. This adapter cannot reconstruct lost upstream missingness; canonical values remain declared claims.",
      "The feed contains no qualified vertical datum or complete position covariance. Ground speed is never inferred from positions or defaulted to zero.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function normalize(record: MovementRecord, vehicleId: string, bindings: NonNullable<MovementEvidenceRequest["deviceBindings"]>): NormalizedMovementEvent {
  const event: NormalizedMovementEvent = { receiptId: record.receiptId, receivedAt: record.receivedAt, collectorSequence: record.collectorSequence, providerEventId: null, providerPublishedAt: null, deviceAt: null, vehicleId, deviceId: null, kind: "telemetry", position: null, speedMps: null, headingDegrees: null, horizontalAccuracyM: null, waypointIndex: null, remainingWaypoints: null, declaredDeviceFaults: [], duplicateOfReceiptId: null, conflictsWithReceiptIds: [], reasons: [], sourceObservationIds: [...record.sourceObservationIds] }
  const raw = object(record.message)
  if (record.format === "canonical-telemetry-v1") {
    exact(raw, ["event_id", "event_type", "event_version", "occurred_at", "source", "metadata", "data"])
    id(raw.event_id); instant(raw.occurred_at)
    if (raw.event_type !== "telemetry.location.reported" || raw.event_version !== 1) fail("Unsupported canonical telemetry contract.")
    const source = object(raw.source); exact(source, ["service", "environment"]); text(source.service); text(source.environment)
    const metadata = object(raw.metadata); exact(metadata, ["correlation_id", "causation_id", "trace_id"]); Object.values(metadata).forEach((value) => { if (value !== null) text(value) })
    const data = object(raw.data)
    allowed(data, ["device_id", "source", "recorded_at", "latitude", "longitude", "accuracy_meters", "speed_mps", "heading_degrees", "altitude_meters", "satellites", "ignition_on", "moving", "battery_level", "battery_charging", "network", "position_origin", "sensor_readings"], ["device_id", "source", "recorded_at", "latitude", "longitude"])
    id(data.device_id)
    const binding = bindings.find((item) => item.deviceId === data.device_id)
    if ((data.device_id !== vehicleId && !binding) || (binding && binding.vehicleId !== vehicleId) || !["GPS", "MOBILE"].includes(data.source as string)) fail("Canonical device binding or source is invalid.")
    event.deviceId = data.device_id as string
    if (binding) event.sourceObservationIds = union([...event.sourceObservationIds, ...binding.sourceObservationIds])
    instant(data.recorded_at)
    event.providerEventId = raw.event_id as string; event.providerPublishedAt = raw.occurred_at as string; event.deviceAt = data.recorded_at as string
    event.position = position(data.latitude, data.longitude); event.speedMps = optionalNumber(data.speed_mps, 0, 400)
    event.headingDegrees = heading(data.heading_degrees); event.horizontalAccuracyM = optionalNumber(data.accuracy_meters, 0, 1e7)
    optionalNumber(data.altitude_meters, -12_000, 1e8)
    if (data.satellites != null) integer(data.satellites, 0, 1_000_000)
    optionalNumber(data.battery_level, 0, 100)
    for (const field of ["ignition_on", "moving", "battery_charging"]) if (data[field] != null && typeof data[field] !== "boolean") fail("Canonical boolean field is malformed.")
    if (data.network != null) text(data.network)
    if (data.position_origin != null && !["GPS", "NETWORK", "PASSIVE", "UNKNOWN"].includes(data.position_origin as string)) fail("Canonical position origin is malformed.")
    if (data.sensor_readings !== undefined) { const readings = object(data.sensor_readings); if (Object.keys(readings).length > 128) fail("Too many sensor readings."); Object.values(readings).forEach(text) }
    return event
  }
  let update = raw
  let websocket = false
  if (record.format === "websocket") {
    exact(raw, ["type", "data"]); update = object(raw.data)
    if (raw.type === "waypoint:reached") {
      allowed(update, ["vehicleId", "waypointIndex", "waypointLabel", "remaining"], ["vehicleId", "waypointIndex", "remaining"])
      if (update.vehicleId !== vehicleId) fail("Waypoint vehicle binding mismatch.")
      integer(update.waypointIndex, 0, 1024); integer(update.remaining, 0, 1024)
      if (update.waypointLabel !== undefined) text(update.waypointLabel)
      event.kind = "waypoint-claim"; event.waypointIndex = update.waypointIndex as number; event.remainingWaypoints = update.remaining as number
      return event
    }
    if (raw.type === "route:completed") {
      exact(update, ["vehicleId"]); if (update.vehicleId !== vehicleId) fail("Completion vehicle binding mismatch.")
      event.kind = "route-completed-claim"; return event
    }
    if (raw.type !== "vehicle") fail("Unsupported Moveet WebSocket event; no generic completion inference is permitted.")
    websocket = true
    allowed(update, ["id", "name", "type", "position", "speed", "heading", "fleetId", "etaSeconds", "timestamp", "faults"], ["id", "name", "type", "position", "speed", "heading"])
    dense(update.position, 2, 2); event.position = position((update.position as unknown[])[0], (update.position as unknown[])[1])
  } else {
    allowed(update, ["id", "name", "latitude", "longitude", "type", "speed", "heading", "accuracy", "timestamp", "connected", "metadata"], ["id", "latitude", "longitude"])
    event.position = position(update.latitude, update.longitude)
  }
  if (update.id !== vehicleId) fail("Moveet vehicle binding mismatch.")
  if (update.name !== undefined) text(update.name)
  if (update.type !== undefined && !["car", "truck", "motorcycle", "ambulance", "bus"].includes(update.type as string)) fail("Unknown vehicle type.")
  const speed = optionalNumber(update.speed, 0, 1440)
  event.speedMps = speed === null ? null : speed / 3.6
  event.headingDegrees = heading(update.heading); event.horizontalAccuracyM = websocket ? null : optionalNumber(update.accuracy, 0, 1e7)
  if (update.timestamp !== undefined) { integer(update.timestamp, 0, 8.64e15); event.deviceAt = new Date(update.timestamp as number).toISOString() }
  if (update.connected !== undefined && typeof update.connected !== "boolean") fail("Connectivity must be boolean when present.")
  const faults = websocket ? update.faults : update.metadata === undefined ? undefined : object(update.metadata).faults
  if (faults !== undefined) {
    const info = object(faults); allowed(info, ["active", "battery", "skewMs"], ["active"]); dense(info.active, 0, 6)
    if ((info.active as unknown[]).some((kind) => typeof kind !== "string" || !faultKinds.includes(kind)) || new Set(info.active as string[]).size !== (info.active as string[]).length) fail("Invalid declared device faults.")
    if (info.battery !== undefined) number(info.battery, 0, 100)
    if (info.skewMs !== undefined) number(info.skewMs, -8.64e15, 8.64e15)
    event.declaredDeviceFaults = [...info.active as string[]]
  }
  return event
}

function validate(request: MovementEvidenceRequest): void {
  json(request)
  allowed(object(request), ["contract", "tenantId", "assessmentId", "feedId", "vehicleId", "asOf", "evidenceMode", "inputObservationIds", "plan", "policy", "records", "deviceBindings"], ["contract", "tenantId", "assessmentId", "feedId", "vehicleId", "asOf", "evidenceMode", "inputObservationIds", "plan", "policy", "records"])
  if (request.contract !== "logistics.movement-evidence.request.v1" || !["recorded", "simulated"].includes(request.evidenceMode)) fail("Unsupported movement contract or evidence mode.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant.")
  tenantBindings(request, request.tenantId)
  id(request.assessmentId); id(request.feedId); id(request.vehicleId); const asOf = instant(request.asOf)
  ids(request.inputObservationIds); exact(object(request.plan), ["expectedWaypointIndices", "sourceObservationIds"])
  dense(request.plan.expectedWaypointIndices, 1, 128); request.plan.expectedWaypointIndices.forEach((value) => integer(value, 0, 1024))
  if (new Set(request.plan.expectedWaypointIndices).size !== request.plan.expectedWaypointIndices.length) fail("Duplicate planned waypoint index.")
  ids(request.plan.sourceObservationIds); exact(object(request.policy), ["maxDeviceAgeSeconds", "maxClockSkewSeconds", "maxGapSeconds"])
  number(request.policy.maxDeviceAgeSeconds, 0, 31_536_000); number(request.policy.maxClockSkewSeconds, 0, 86_400); number(request.policy.maxGapSeconds, 0, 31_536_000)
  dense(request.records, 1, 128)
  const receipts = new Set<string>(); const sources = [...request.plan.sourceObservationIds]
  if (request.deviceBindings !== undefined) {
    dense(request.deviceBindings, 0, 128)
    const devices = new Set<string>()
    for (const binding of request.deviceBindings) {
      exact(object(binding), ["deviceId", "vehicleId", "sourceObservationIds"])
      id(binding.deviceId); id(binding.vehicleId); ids(binding.sourceObservationIds)
      if (devices.has(binding.deviceId) || binding.vehicleId !== request.vehicleId) fail("Device bindings must uniquely map each device to this request's vehicle.")
      devices.add(binding.deviceId); sources.push(...binding.sourceObservationIds)
    }
  }
  for (const record of request.records) {
    exact(object(record), ["receiptId", "receivedAt", "collectorSequence", "sourceObservationIds", "format", "message"])
    id(record.receiptId); if (receipts.has(record.receiptId)) fail("Collector receipt IDs must be unique."); receipts.add(record.receiptId)
    if (instant(record.receivedAt) > asOf) fail("A collector receipt cannot follow the assessment time.")
    if (record.collectorSequence !== null) integer(record.collectorSequence, 0, Number.MAX_SAFE_INTEGER)
    if (!["vehicle-update", "websocket", "canonical-telemetry-v1"].includes(record.format)) fail("Unsupported Moveet record format.")
    ids(record.sourceObservationIds); sources.push(...record.sourceObservationIds)
  }
  if (canonical([...request.inputObservationIds].sort()) !== canonical(union(sources))) fail("Input lineage must be the exact nested source union.")
  if (Buffer.byteLength(canonical(request)) > 48 * 1024) fail("Movement evidence exceeds 48 KiB.")
}

function telemetryClaim(event: NormalizedMovementEvent): unknown { return { position: event.position, speedMps: event.speedMps, headingDegrees: event.headingDegrees, horizontalAccuracyM: event.horizontalAccuracyM } }
function effectiveDevice(event: NormalizedMovementEvent): string { return event.deviceId ?? event.vehicleId }
function position(lat: unknown, lon: unknown): NonNullable<NormalizedMovementEvent["position"]> { number(lat, -90, 90); number(lon, -180, 180); return { longitude: lon as number, latitude: lat as number, frame: "OGC:CRS84", heightM: null } }
function heading(value: unknown): number | null { const result = optionalNumber(value, 0, 360); if (result === 360) fail("Heading must be less than 360 degrees."); return result }
function optionalNumber(value: unknown, min: number, max: number): number | null { if (value == null) return null; number(value, min, max); return value as number }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Expected an exact ISO UTC instant."); return Date.parse(value) }
function id(value: unknown): void { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity.") }
function text(value: unknown): void { if (typeof value !== "string" || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) fail("Expected bounded text.") }
function number(value: unknown, min: number, max: number): void { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Number is outside its declared finite bounds.") }
function integer(value: unknown, min: number, max: number): void { number(value, min, max); if (!Number.isSafeInteger(value)) fail("Expected a safe integer.") }
function ids(value: unknown): asserts value is string[] { dense(value, 1, 256); (value as unknown[]).forEach(id); if (new Set(value as string[]).size !== (value as string[]).length) fail("Duplicate source identities.") }
function union(values: string[]): string[] { return [...new Set(values)].sort() }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected a plain object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { allowed(value, keys, keys) }
function allowed(value: Record<string, unknown>, keys: string[], required: string[]): void { if (Object.keys(value).some((key) => !keys.includes(key)) || required.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function dense(value: unknown, min: number, max: number): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max || Object.keys(value).length !== value.length || Array.from({ length: value.length }, (_, index) => index).some((index) => !Object.hasOwn(value, index)) || Object.getOwnPropertyNames(value).length !== value.length + 1) fail("Expected a bounded dense array.") }
function fail(message: string): never { throw new FoundationError("movement-evidence-invalid", message) }
function tenantBindings(value: unknown, tenantId: string): void {
  if (value === null || typeof value !== "object") return
  if (Object.hasOwn(value, "tenantId") && (value as Record<string, unknown>).tenantId !== tenantId) fail("Nested tenant binding mismatch.")
  Object.values(value).forEach((item) => tenantBindings(item, tenantId))
}
function json(value: unknown, depth = 0, seen = new Set<object>(), budget = { nodes: 0 }): void {
  if (++budget.nodes > 12_000 || depth > 20) fail("Movement input structural bounds exceeded.")
  if (value === null || typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") { if (!Number.isFinite(value)) fail("Nonfinite JSON input."); return }
  if (typeof value !== "object" || value === null || seen.has(value)) fail("Expected finite acyclic JSON data.")
  seen.add(value)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.getOwnPropertySymbols(value).length || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value") || !descriptor.enumerable && !Array.isArray(value))) fail("JSON accessors/symbols/nonenumerable fields are refused.")
  if (Array.isArray(value)) dense(value, 0, 2048); else object(value)
  for (const [key, descriptor] of Object.entries(descriptors)) if (!(Array.isArray(value) && key === "length")) json(descriptor.value, depth + 1, seen, budget)
  seen.delete(value)
}
