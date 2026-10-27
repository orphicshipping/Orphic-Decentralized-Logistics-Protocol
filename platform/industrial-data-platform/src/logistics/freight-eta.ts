import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { assessGeofenceEvidence, type GeofenceEvidenceRequest, type RetainedGeofence } from "../scientific/geofence-evidence"

export const FREIGHT_ETA_TRANSFORMATIONS = {
  "logistics.eta-window": { version: "logistics.eta-window.v1", entrypoint: "src/logistics/freight-eta.ts", inputSchema: "logistics.eta-window.request.v1", outputSchema: "logistics.eta-window.receipt.v1" },
  "logistics.geofence-transitions": { version: "logistics.geofence-transitions.v1", entrypoint: "src/logistics/freight-eta.ts", inputSchema: "logistics.geofence-transitions.request.v1", outputSchema: "logistics.geofence-transitions.receipt.v1" },
} as const

type Obj = Record<string, unknown>
type Bound = { lower: number; upper: number }
type Window = { from: string; to: string }
type Sample = GeofenceEvidenceRequest["samples"][number] & { receivedAt: string | null }

/** Native advisory interval/transition projections; no provider, notification or state mutation. */
export function executeFreightEta(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(FREIGHT_ETA_TRANSFORMATIONS, id)) fail("Unknown freight ETA operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Wrong freight ETA contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant.")
  const input = identities(request.inputObservationIds), data = object(request.data)
  const result = id === "logistics.eta-window" ? eta(data, input) : transitions(data, input, tenantId, operationId)
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), ...result,
    sourceObservationIds: input, standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Declared source references and conditional numerical projections do not establish source authenticity, measured arrival, legal access, loading status, EDI compliance, carrier permission or execution authority.",
      "No provider request, geofence state installation, SMS, notification, booking, EDI emission or external service call occurs. Repeated requests are independent projections, not an exactly-once event stream.",
    ],
  }
  return JSON.parse(canonical({ ...body, contentDigest: digest(body) })) as unknown
}

function eta(data: Obj, input: string[]): Obj {
  exact(data, ["loadId", "asOf", "positionAt", "remainingDistanceM", "speedMps", "dwellSeconds", "modelValidity", "expectedArrival", "sourceObservationIds", "partial", "conflictsWith", "policy"])
  const loadId = identity(data.loadId), asOf = instant(data.asOf), position = data.positionAt === null ? null : instant(data.positionAt)
  const distance = interval(data.remainingDistanceM, 40_100_000), speed = interval(data.speedMps, 200), dwell = interval(data.dwellSeconds, 31_536_000)
  const model = window(data.modelValidity, true), expected = window(data.expectedArrival, false)
  const sources = identities(data.sourceObservationIds), conflicts = identities(data.conflictsWith, true), partial = boolean(data.partial)
  lineage(input, [...sources, ...conflicts])
  const policy = object(data.policy); exact(policy, ["maxPositionAgeSeconds", "maxForecastSeconds"])
  const maxAge = finite(policy.maxPositionAgeSeconds, 0, 31_536_000), horizon = finite(policy.maxForecastSeconds, 0, 31_536_000)
  const reasons: string[] = []
  if (position === null) reasons.push("POSITION_TIME_UNOBSERVED")
  else if (position > asOf) reasons.push("POSITION_AFTER_AS_OF")
  else if (asOf - position > maxAge * 1000) reasons.push("POSITION_STALE")
  if (distance === null) reasons.push("REMAINING_DISTANCE_UNOBSERVED")
  if (speed === null) reasons.push("SPEED_INTERVAL_UNOBSERVED")
  if (dwell === null) reasons.push("DWELL_INTERVAL_UNOBSERVED")
  if (model === null) reasons.push("MODEL_VALIDITY_UNOBSERVED")
  if (conflicts.length) reasons.push("CONFLICTING_SOURCE_SUPPORT")
  if (speed !== null && distance !== null && distance.upper > 0 && speed.lower === 0) reasons.push("NO_FINITE_LATEST_ARRIVAL_WITH_ZERO_LOWER_SPEED")
  let durationSeconds: Bound | null = null, arrivalWindow: { earliest: string; latest: string } | null = null
  if (!reasons.length && distance && speed && dwell && position !== null && model) {
    const lowerTravel = distance.lower === 0 ? 0 : down(divide(distance.lower, speed.upper))
    const upperTravel = distance.upper === 0 ? 0 : up(divide(distance.upper, speed.lower))
    const lower = lowerTravel === 0 && dwell.lower === 0 ? 0 : Math.max(0, down(lowerTravel + dwell.lower))
    const upper = upperTravel === 0 && dwell.upper === 0 ? 0 : up(upperTravel + dwell.upper)
    if (!Number.isFinite(lower) || !Number.isFinite(upper)) fail("Arrival interval arithmetic overflow.")
    if (upper > horizon) reasons.push("FORECAST_EXCEEDS_DECLARED_HORIZON")
    // Millisecond endpoints are rounded outwards relative to an integer epoch,
    // so adding a tiny duration cannot round inward through a large epoch value.
    const earliest = position + Math.floor(lower === 0 ? 0 : down(lower * 1000))
    const latest = position + Math.ceil(upper === 0 ? 0 : up(upper * 1000))
    if (!Number.isSafeInteger(earliest) || !Number.isSafeInteger(latest)) fail("Arrival instant exceeds integer precision.")
    if (position < instant(model.from) || latest >= instant(model.to)) reasons.push("MODEL_VALIDITY_DOES_NOT_COVER_FORECAST")
    if (!reasons.length) { durationSeconds = { lower, upper }; arrivalWindow = { earliest: iso(earliest), latest: iso(latest) } }
  }
  const comparison = arrivalWindow && expected ? (() => {
    const low = instant(arrivalWindow.earliest), high = instant(arrivalWindow.latest), from = instant(expected.from), to = instant(expected.to)
    return { status: high < from ? "EARLY" : low > to ? "LATE" : low >= from && high <= to ? "WITHIN" : "OVERLAPS", deadlineDeltaSeconds: { lower: (low - to) / 1000, upper: (high - to) / 1000 } }
  })() : { status: "UNAVAILABLE", deadlineDeltaSeconds: null }
  return {
    status: reasons.length ? "HELD" : partial ? "PARTIAL" : "COMPUTED", partial: partial || reasons.length > 0,
    reasons: [...reasons, ...(partial ? ["SOURCE_DECLARED_PARTIAL"] : [])],
    result: { loadId, asOf: data.asOf, anchorAt: data.positionAt, units: { distance: "m", speed: "m/s", duration: "s" },
      durationSeconds, arrivalWindow, comparison, mayAlreadyHaveArrived: arrivalWindow ? instant(arrivalWindow.earliest) <= asOf : null,
      expectedArrival: expected, assumptions: ["Remaining distance is anchored at positionAt, not silently advanced to asOf.", "Speed bounds cover the complete remaining route; dwell is additional time. These supplied bounds are not learned traffic predictions.", "Binary64 arithmetic and millisecond endpoints are expanded outwards; this does not calibrate input bounds."], notificationIntentsEmitted: false },
  }
}

function transitions(data: Obj, input: string[], tenantId: string, operationId: string): Obj {
  exact(data, ["vehicleId", "asOf", "geofence", "samples", "policy"])
  const vehicleId = identity(data.vehicleId), asOf = instant(data.asOf), policy = object(data.policy)
  exact(policy, ["maxObservationAgeSeconds", "maxPollGapSeconds"])
  const age = finite(policy.maxObservationAgeSeconds, 0, 31_536_000), gap = finite(policy.maxPollGapSeconds, 0, 31_536_000)
  const samples = list(data.samples, 1, 64).map((value): Sample => {
    const sample = object(value); exact(sample, ["id", "coordinates", "observedAt", "receivedAt", "horizontalUncertaintyM", "partial", "conflictsWith", "sourceObservationIds"])
    if (sample.receivedAt !== null) instant(sample.receivedAt)
    if (sample.observedAt !== null) instant(sample.observedAt)
    return sample as unknown as Sample
  })
  const knownConflictIds = new Set(samples.filter((s) => s.receivedAt !== null && s.observedAt !== null && instant(s.observedAt) <= instant(s.receivedAt) && instant(s.receivedAt) <= asOf).flatMap((s) => identities(s.conflictsWith, true)))
  const geofence = data.geofence as RetainedGeofence
  const kernelInput: GeofenceEvidenceRequest = {
    contract: "spatial.geofence-evidence.request.v1", tenantId,
    assessmentId: `freight-${hashCanonical([operationId, data]).slice(0, 48)}`, asOf: data.asOf as string, frame: "OGC:CRS84",
    inputObservationIds: input, geofence,
    samples: samples.map(({ receivedAt: _receipt, ...sample }) => { void _receipt; return sample }), policy: { maxObservationAgeSeconds: age },
  }
  const evaluated = assessGeofenceEvidence(kernelInput)
  const rows = evaluated.samples.map((row, index) => {
    const sample = samples[index], reasons = [...row.reasons]
    if (sample.receivedAt === null) reasons.push("RECEIPT_TIME_UNOBSERVED")
    else if (instant(sample.receivedAt) > asOf) reasons.push("RECEIVED_AFTER_AS_OF")
    if (sample.observedAt !== null && sample.receivedAt !== null && instant(sample.observedAt) > instant(sample.receivedAt)) reasons.push("OBSERVATION_AFTER_RECEIPT")
    if (sample.sourceObservationIds.some((source) => knownConflictIds.has(source))) reasons.push("KNOWN_CONFLICT_WITH_SUPPLIED_SOURCE")
    if (sample.horizontalUncertaintyM !== 0) reasons.push("POSITION_UNCERTAINTY_NOT_PROPAGATED")
    if (row.status !== "ASSESSED") reasons.push("MEMBERSHIP_SUPPORT_INCOMPLETE")
    if (row.relation === "BOUNDARY") reasons.push("BOUNDARY_IS_NOT_AN_INSIDE_OUTSIDE_STATE")
    return { id: row.id, observedAt: sample.observedAt, receivedAt: sample.receivedAt,
      relation: reasons.length ? null : row.relation, reasons: [...new Set(reasons)], sourceObservationIds: row.sourceObservationIds }
  })
  const events: Obj[] = [], gaps: Obj[] = []
  let previous: typeof rows[number] | null = null, lastKnownTime: number | null = null
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], sample = samples[i]
    // Later receipts cannot alter the timeline that was knowable at asOf.
    if (sample.receivedAt !== null && instant(sample.receivedAt) > asOf) continue
    if (row.observedAt !== null) {
      const at = instant(row.observedAt)
      if (lastKnownTime !== null && at <= lastKnownTime) fail("Known timeline samples must have strictly increasing observation times.")
      lastKnownTime = at
    }
    if (row.relation === null || row.observedAt === null) { previous = null; continue }
    if (previous && previous.observedAt !== null) {
      const duration = (instant(row.observedAt) - instant(previous.observedAt)) / 1000
      if (duration > gap) gaps.push({ fromSampleId: previous.id, toSampleId: row.id, reason: "POLL_GAP_EXCEEDS_POLICY" })
      else if (previous.relation !== row.relation) events.push({
        kind: row.relation === "INSIDE" ? "ENTER_INTERVAL" : "EXIT_INTERVAL", fromSampleId: previous.id, toSampleId: row.id,
        after: previous.observedAt, atOrBefore: row.observedAt, exactCrossingAt: null,
        basis: "NET_POINT_MEMBERSHIP_CHANGE_BETWEEN_SUPPLIED_POLLS", physicalCrossingEstablished: false,
        sourceObservationIds: union([...previous.sourceObservationIds, ...row.sourceObservationIds]),
      })
    }
    previous = row
  }
  const partial = evaluated.coverage.isPartial || rows.some((row) => row.reasons.length > 0) || gaps.length > 0
  return { status: evaluated.status === "HELD" ? "HELD" : partial ? "PARTIAL" : "COMPUTED", partial,
    reasons: evaluated.reasons,
    result: { vehicleId, asOf: data.asOf, geofenceId: geofence.id, geofenceDigest: geofence.contentDigest,
      kernel: evaluated.kernel, samples: rows, events, gaps,
      eventSemantics: "Conditional point-membership endpoint changes only; no first-poll arrival, loading/departure inference, continuous coverage or exactly-once delivery.",
      geometryLimitations: evaluated.limitations, installedCheckpoint: false, edi214Emitted: false, notificationIntentsEmitted: false } }
}

function interval(value: unknown, max: number): Bound | null { if (value === null) return null; const v = object(value); exact(v, ["lower", "upper"]); const lower = finite(v.lower, 0, max), upper = finite(v.upper, 0, max); if (lower > upper) fail("Interval bounds are reversed."); return { lower, upper } }
function window(value: unknown, increasing: boolean): Window | null { if (value === null) return null; const v = object(value); exact(v, ["from", "to"]); const from = instant(v.from), to = instant(v.to); if (increasing ? from >= to : from > to) fail("Time window bounds are reversed or empty."); return { from: v.from as string, to: v.to as string } }
function divide(a: number, b: number): number { const result = a / b; if (!Number.isFinite(result) || result === 0 && a !== 0) fail("Travel-time division overflow/underflow."); return result }
function neighbor(value: number, increase: boolean): number { if (value === 0) return increase ? Number.MIN_VALUE : 0; if (!(value > 0 && Number.isFinite(value))) fail("Invalid outward arithmetic value."); const bytes = new DataView(new ArrayBuffer(8)); bytes.setFloat64(0, value); let high = bytes.getUint32(0), low = bytes.getUint32(4); if (increase) { low = (low + 1) >>> 0; if (low === 0) high++ } else { if (low === 0) high--; low = (low - 1) >>> 0 } bytes.setUint32(0, high); bytes.setUint32(4, low); return bytes.getFloat64(0) }
function down(value: number): number { return neighbor(value, false) }
function up(value: number): number { return neighbor(value, true) }
function object(value: unknown): Obj { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected a JSON object."); return value as Obj }
function exact(value: Obj, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array count outside supported bounds."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity."); return value }
function identities(value: unknown, empty = false): string[] { const result = list(value, empty ? 0 : 1, 256).map(identity); if (new Set(result).size !== result.length) fail("Duplicate source identities."); return [...result].sort() }
function union(value: string[]): string[] { return [...new Set(value)].sort() }
function lineage(input: string[], sources: string[]): void { if (canonical(input) !== canonical(union(sources))) fail("Input lineage must equal every declared source and conflict, including excluded support.") }
function boolean(value: unknown): boolean { if (typeof value !== "boolean") fail("Explicit boolean required."); return value }
function finite(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Invalid finite bound."); return value }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Canonical UTC millisecond instant required."); return Date.parse(value) }
function iso(value: number): string { const result = new Date(value); if (!Number.isFinite(result.getTime())) fail("Arrival outside supported calendar."); return result.toISOString() }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("freight-eta-invalid", message) }
function inspect(value: unknown): void {
  const active = new Set<object>(); let nodes = 0
  const blocked = new Set(["__proto__", "prototype", "constructor", "authoritative", "standing", "admission", "executionAuthorized", "measurementSupportEstablished", "sourceAuthenticityEstablished", "apiKey", "token", "password", "credentials", "authorization"])
  const visit = (entry: unknown, depth: number): void => {
    if (++nodes > 12_000 || depth > 24) fail("JSON structural bound exceeded.")
    if (entry === null || typeof entry === "boolean") return
    if (typeof entry === "number") { if (!Number.isFinite(entry)) fail("Nonfinite JSON number."); return }
    if (typeof entry === "string") { if (entry.length > 4096) fail("JSON text bound exceeded."); return }
    if (!entry || typeof entry !== "object" || active.has(entry)) fail("Expected acyclic plain JSON data.")
    const array = Array.isArray(entry), proto = Object.getPrototypeOf(entry)
    if ((array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(entry).length) fail("Plain JSON prototypes required.")
    const descriptors = Object.getOwnPropertyDescriptors(entry)
    if (Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("JSON accessors prohibited.")
    if (array ? Object.keys(entry).length !== entry.length || Object.getOwnPropertyNames(entry).length !== entry.length + 1 : Object.keys(entry).length !== Object.getOwnPropertyNames(entry).length) fail("Dense enumerable JSON data required.")
    active.add(entry)
    for (const [key, child] of Object.entries(entry)) { if (blocked.has(key) || key === "tenantId" && depth !== 0) fail("Nested identity, credential or authority metadata prohibited."); visit(child, depth + 1) }
    active.delete(entry)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Freight request exceeds 60 KiB.")
}
