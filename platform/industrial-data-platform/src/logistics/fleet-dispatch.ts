import { FoundationError, hashCanonical } from "../foundation/canonical"

/** Planning-only contracts. A feasible candidate never constitutes a dispatch authorization. */
export type FleetDispatchStop = {
  id: string
  earliestAt: string
  latestAt: string
  serviceMinutes: number
}

export type FleetDispatchCandidate = {
  id: string
  tenantId: string
  observedAt: string | null
  availableAt: string | null
  /** Remaining elapsed-duty budget effective at request.asOf, not at observedAt or availableAt. */
  driverDutyMinutesRemaining: number | null
  massCapacityKg: number | null
  volumeCapacityM3: number | null
  capabilities: string[] | null
  /** One travel interval from availability position to stop 0, then between successive stops. */
  travelMinutes: ({ min: number; max: number } | null)[]
  sourceObservationIds: string[]
}

export type FleetDispatchRequest = {
  contract: "fleet.dispatch.request.v1"
  tenantId: string
  operationId: string
  asOf: string
  order: {
    id: string
    tenantId: string
    requiredMassKg: number | null
    requiredVolumeM3: number | null
    requiredCapabilities: string[]
    stops: FleetDispatchStop[]
    sourceObservationIds: string[]
  }
  candidates: FleetDispatchCandidate[]
  policy: { maxTelemetryAgeSeconds: number }
  /** Exact union of the order and candidate source references. */
  inputObservationIds: string[]
}

export type FleetDispatchAssessment = {
  candidateId: string
  status: "FEASIBLE" | "INCOMPLETE" | "INFEASIBLE"
  reasons: string[]
  missing: string[]
  schedule: {
    stopId: string
    arrivalEarliestAt: string
    arrivalLatestAt: string
    serviceStartEarliestAt: string
    serviceStartLatestAt: string
    completionEarliestAt: string
    completionLatestAt: string
  }[]
  completionLatestAt: string | null
  worstCaseDutyMinutes: number | null
  sourceObservationIds: string[]
}

export type FleetDispatchReceipt = {
  contract: "fleet.dispatch.receipt.v1"
  tenantId: string
  operationId: string
  asOf: string
  orderId: string
  inputDigest: string
  contentDigest: string
  sourceObservationIds: string[]
  assessments: FleetDispatchAssessment[]
  rankedCandidateIds: string[]
  rankingMethod: "feasible-only-worst-case-completion-then-id"
  partial: boolean
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  standing: "UNADMITTED"
  authoritative: false
  executionAuthorized: false
  humanApprovalRequired: true
  limitations: string[]
}

export type FleetbaseSourceBinding = { tenantId: string; companyUuid: string; sourceObservationIds: string[] }

/**
 * Read-only database/export adapter for Fleetbase's fleetbase_orders and fleetbase_waypoints.
 * A provider integration must attest companyUuid -> tenantId; a provider-supplied tenant is never trusted.
 * Missing windows, service duration or skill requirements produce a partial intake result, not invented defaults.
 */
export function adaptFleetbaseOrder(
  record: unknown,
  waypoints: unknown[],
  binding: FleetbaseSourceBinding & { requiredMassKg: number | null; requiredVolumeM3: number | null },
): { order: FleetDispatchRequest["order"] | null; missing: string[]; sourceObservationIds: string[] } {
  validateBinding(binding)
  nullableNumber(binding.requiredMassKg, 0, 1e9); nullableNumber(binding.requiredVolumeM3, 0, 1e9)
  const raw = providerRecord(record, binding)
  if (!Array.isArray(waypoints) || waypoints.length < 1 || waypoints.length > 32) fail("provider-waypoints")
  const missing: string[] = []
  let requiredCapabilities: string[] = []
  if (raw.required_skills == null) missing.push("required_skills")
  else { strings(raw.required_skills, 32, true); requiredCapabilities = [...raw.required_skills] }
  const stops: (FleetDispatchStop & { order: number })[] = []
  for (const value of waypoints) {
    const stop = providerRecord(value, binding)
    if (raw.payload_uuid == null || stop.payload_uuid == null || raw.payload_uuid !== stop.payload_uuid) fail("provider-payload-binding")
    identifier(raw.payload_uuid)
    if (stop.order == null) { missing.push(`${stop.uuid}.order`); continue }
    number(stop.order, 0, 1_000_000)
    if (!Number.isSafeInteger(stop.order)) fail("provider-waypoint-order")
    if (stop.time_window_start == null || stop.time_window_end == null || stop.service_time == null) {
      for (const key of ["time_window_start", "time_window_end", "service_time"]) if (stop[key] == null) missing.push(`${stop.uuid}.${key}`)
      continue
    }
    // DATETIME without an offset is deliberately refused: export must carry an explicit UTC conversion.
    const earliest = timestamp(stop.time_window_start)
    const latest = timestamp(stop.time_window_end)
    if (earliest > latest) fail("time-window")
    number(stop.service_time, 0, 604_800)
    stops.push({ id: stop.uuid as string, earliestAt: stop.time_window_start as string, latestAt: stop.time_window_end as string, serviceMinutes: stop.service_time / 60, order: stop.order })
  }
  if (new Set(stops.map((stop) => stop.id)).size !== stops.length || new Set(stops.map((stop) => stop.order)).size !== stops.length) fail("provider-waypoint-duplicate")
  stops.sort((a, b) => a.order - b.order)
  return {
    order: missing.length > 0 ? null : {
      id: raw.uuid as string, tenantId: binding.tenantId, requiredMassKg: binding.requiredMassKg, requiredVolumeM3: binding.requiredVolumeM3,
      requiredCapabilities, stops: stops.map(({ id, earliestAt, latestAt, serviceMinutes }) => ({ id, earliestAt, latestAt, serviceMinutes })),
      sourceObservationIds: [...binding.sourceObservationIds],
    },
    missing, sourceObservationIds: [...binding.sourceObservationIds],
  }
}

/**
 * Fleetbase payload_capacity/cargo_volume describe nominal dimensions with provider-dependent units;
 * online/updated_at are not availability/telemetry proofs. Keep those fields unknown until separately evidenced.
 */
export function adaptFleetbaseVehicle(record: unknown, binding: FleetbaseSourceBinding, stopCount: number): FleetDispatchCandidate {
  validateBinding(binding)
  const raw = providerRecord(record, binding)
  number(stopCount, 1, 32)
  if (!Number.isSafeInteger(stopCount)) fail("stops")
  if (raw.skills != null) strings(raw.skills, 32, true)
  return {
    id: raw.uuid as string, tenantId: binding.tenantId, observedAt: null, availableAt: null,
    driverDutyMinutesRemaining: null, massCapacityKg: null, volumeCapacityM3: null,
    capabilities: raw.skills == null ? null : [...raw.skills as string[]],
    travelMinutes: Array.from({ length: stopCount }, () => null), sourceObservationIds: [...binding.sourceObservationIds],
  }
}

function validateBinding(binding: FleetbaseSourceBinding): void {
  if (!binding || typeof binding !== "object") fail("provider-binding")
  identifier(binding.tenantId); identifier(binding.companyUuid); strings(binding.sourceObservationIds, 1_024)
}

function providerRecord(value: unknown, binding: FleetbaseSourceBinding): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("provider-shape")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.keys(descriptors).length > 256 || Object.values(descriptors).some((descriptor) => !("value" in descriptor))) fail("provider-shape")
  const record = value as Record<string, unknown>
  identifier(record.uuid)
  if (record.company_uuid !== binding.companyUuid) fail("tenant-mismatch")
  return record
}

/** Conservative interval schedule screening, not a route optimizer or a legal duty-hours check. */
export function assessFleetDispatch(request: FleetDispatchRequest): FleetDispatchReceipt {
  validateRequest(request)
  const asOf = timestamp(request.asOf)
  const assessments = request.candidates.map((candidate): FleetDispatchAssessment => {
    const reasons: string[] = []
    const missing: string[] = []
    if (candidate.observedAt === null) missing.push("observedAt")
    else if (asOf - timestamp(candidate.observedAt) > request.policy.maxTelemetryAgeSeconds * 1_000) missing.push("freshTelemetry")
    if (candidate.availableAt === null) missing.push("availableAt")
    if (candidate.driverDutyMinutesRemaining === null) missing.push("driverDutyMinutesRemaining")
    const dimensions = [
      ["massKg", request.order.requiredMassKg, candidate.massCapacityKg],
      ["volumeM3", request.order.requiredVolumeM3, candidate.volumeCapacityM3],
    ] as const
    for (const [dimension, required, capacity] of dimensions) {
      if (required === null) missing.push(`order.${dimension}`)
      if (capacity === null) missing.push(`capacity.${dimension}`)
      if (required !== null && capacity !== null && required > capacity) reasons.push(`insufficient-${dimension}-capacity`)
    }
    if (candidate.capabilities === null) missing.push("capabilities")
    else for (const capability of request.order.requiredCapabilities) {
      if (!candidate.capabilities.includes(capability)) reasons.push(`capability-missing:${capability}`)
    }
    const schedule: FleetDispatchAssessment["schedule"] = []
    const start = candidate.availableAt === null ? null : Math.max(asOf, timestamp(candidate.availableAt))
    let earliest = start
    let latest = start
    for (const [index, stop] of request.order.stops.entries()) {
      const travel = candidate.travelMinutes[index]!
      if (travel === null) {
        missing.push(`travelMinutes[${index}]`)
        earliest = latest = null
      }
      if (earliest === null || latest === null || travel === null) continue
      const arrivalEarliest = addMinutes(earliest, travel.min)
      const arrivalLatest = addMinutes(latest, travel.max)
      earliest = Math.max(arrivalEarliest, timestamp(stop.earliestAt))
      latest = Math.max(arrivalLatest, timestamp(stop.earliestAt))
      // latestAt is the latest allowed service START. Every supplied travel realization must fit.
      if (latest > timestamp(stop.latestAt)) reasons.push(`time-window-not-robust:${stop.id}`)
      const completionEarliest = addMinutes(earliest, stop.serviceMinutes)
      const completionLatest = addMinutes(latest, stop.serviceMinutes)
      schedule.push({
        stopId: stop.id,
        arrivalEarliestAt: iso(arrivalEarliest), arrivalLatestAt: iso(arrivalLatest),
        serviceStartEarliestAt: iso(earliest), serviceStartLatestAt: iso(latest),
        completionEarliestAt: iso(completionEarliest), completionLatestAt: iso(completionLatest),
      })
      earliest = completionEarliest
      latest = completionLatest
    }
    // The budget is declared effective at asOf. Conservatively consume every elapsed
    // minute, including waiting until a future availableAt; telemetry freshness does
    // not establish the budget's effective time or independently validate its value.
    const worstCaseDutyMinutes = latest === null ? null : (latest - asOf) / 60_000
    if (worstCaseDutyMinutes !== null && candidate.driverDutyMinutesRemaining !== null && worstCaseDutyMinutes > candidate.driverDutyMinutesRemaining) {
      reasons.push("driver-duty-budget-exceeded")
    }
    return {
      candidateId: candidate.id,
      status: reasons.length > 0 ? "INFEASIBLE" : missing.length > 0 ? "INCOMPLETE" : "FEASIBLE",
      reasons, missing, schedule, completionLatestAt: latest === null ? null : iso(latest), worstCaseDutyMinutes,
      sourceObservationIds: union(request.order.sourceObservationIds, candidate.sourceObservationIds),
    }
  })
  assessments.sort((a, b) => compare(a.candidateId, b.candidateId))
  const rankedCandidateIds = assessments.filter((value) => value.status === "FEASIBLE")
    .sort((a, b) => timestamp(a.completionLatestAt!) - timestamp(b.completionLatestAt!) || compare(a.candidateId, b.candidateId))
    .map((value) => value.candidateId)
  const receipt: Omit<FleetDispatchReceipt, "contentDigest"> = {
    contract: "fleet.dispatch.receipt.v1", tenantId: request.tenantId, operationId: request.operationId,
    asOf: request.asOf, orderId: request.order.id, inputDigest: `sha256:${hashCanonical(request)}`,
    sourceObservationIds: [...request.inputObservationIds], assessments, rankedCandidateIds,
    rankingMethod: "feasible-only-worst-case-completion-then-id",
    partial: assessments.some((value) => value.missing.length > 0),
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    standing: "UNADMITTED", authoritative: false,
    executionAuthorized: false, humanApprovalRequired: true,
    limitations: [
      "Candidates are independent alternatives for one order; this does not reserve capacity or assign multiple orders.",
      "Travel intervals are supplied evidence, not road routing or calibrated probabilities; all supplied intervals must fit service-start windows.",
      "The remaining duty budget must be attested effective at request.asOf; all elapsed time through completion, including waiting for availability, travel, stop waits and service, consumes that budget. This is not jurisdiction-specific hours-of-service compliance.",
      "Capacity must be remaining usable capacity. Route legality, safety, live conflicts, execution authority and human approval require separate checks.",
      "Unknown mass, volume, availability, telemetry, capabilities, duty or travel remain missing and exclude a candidate from ranking.",
      "Source identities are declared references only; this receipt does not independently establish measurement support or the budget's evidential validity.",
    ],
  }
  return { ...receipt, contentDigest: `sha256:${hashCanonical(receipt)}` }
}

function validateRequest(request: FleetDispatchRequest): void {
  shape(request, ["contract", "tenantId", "operationId", "asOf", "order", "candidates", "policy", "inputObservationIds"])
  if (request.contract !== "fleet.dispatch.request.v1") fail("contract")
  identifier(request.tenantId); identifier(request.operationId)
  const asOf = timestamp(request.asOf)
  shape(request.policy, ["maxTelemetryAgeSeconds"])
  number(request.policy.maxTelemetryAgeSeconds, 1, 86_400)
  shape(request.order, ["id", "tenantId", "requiredMassKg", "requiredVolumeM3", "requiredCapabilities", "stops", "sourceObservationIds"])
  identifier(request.order.id)
  if (request.order.tenantId !== request.tenantId) fail("tenant-mismatch")
  nullableNumber(request.order.requiredMassKg, 0, 1e9)
  nullableNumber(request.order.requiredVolumeM3, 0, 1e9)
  strings(request.order.requiredCapabilities, 32, true)
  strings(request.order.sourceObservationIds, 1_024)
  if (!Array.isArray(request.order.stops) || request.order.stops.length < 1 || request.order.stops.length > 32) fail("stops")
  for (const stop of request.order.stops) {
    shape(stop, ["id", "earliestAt", "latestAt", "serviceMinutes"])
    identifier(stop.id)
    if (timestamp(stop.earliestAt) > timestamp(stop.latestAt)) fail("time-window")
    number(stop.serviceMinutes, 0, 10_080)
  }
  if (new Set(request.order.stops.map((stop) => stop.id)).size !== request.order.stops.length) fail("duplicate-stop")
  if (!Array.isArray(request.candidates) || request.candidates.length < 1 || request.candidates.length > 256) fail("candidates")
  for (const candidate of request.candidates) {
    shape(candidate, ["id", "tenantId", "observedAt", "availableAt", "driverDutyMinutesRemaining", "massCapacityKg", "volumeCapacityM3", "capabilities", "travelMinutes", "sourceObservationIds"])
    identifier(candidate.id)
    if (candidate.tenantId !== request.tenantId) fail("tenant-mismatch")
    if (candidate.observedAt !== null && timestamp(candidate.observedAt) > asOf) fail("future-telemetry")
    if (candidate.availableAt !== null) timestamp(candidate.availableAt)
    nullableNumber(candidate.driverDutyMinutesRemaining, 0, 10_080)
    nullableNumber(candidate.massCapacityKg, 0, 1e9)
    nullableNumber(candidate.volumeCapacityM3, 0, 1e9)
    if (candidate.capabilities !== null) strings(candidate.capabilities, 32, true)
    strings(candidate.sourceObservationIds, 1_024)
    if (!Array.isArray(candidate.travelMinutes) || candidate.travelMinutes.length !== request.order.stops.length) fail("travel-shape")
    for (const interval of candidate.travelMinutes) {
      if (interval === null) continue
      shape(interval, ["min", "max"])
      number(interval.min, 0, 10_080); number(interval.max, 0, 10_080)
      if (interval.min > interval.max) fail("travel-interval")
    }
  }
  if (new Set(request.candidates.map((candidate) => candidate.id)).size !== request.candidates.length) fail("duplicate-candidate")
  strings(request.inputObservationIds, 1_024)
  const actual = union(request.order.sourceObservationIds, ...request.candidates.map((candidate) => candidate.sourceObservationIds))
  if (actual.length !== request.inputObservationIds.length || actual.some((id) => !request.inputObservationIds.includes(id))) fail("lineage-union")
}

function shape(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.keys(descriptors).length !== keys.length || keys.some((key) => !descriptors[key] || !("value" in descriptors[key]!))) fail("shape")
}

function strings(value: unknown, max: number, empty = false): asserts value is string[] {
  if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > max || new Set(value).size !== value.length) fail("list")
  value.forEach(identifier)
}

function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identifier")
}

function number(value: unknown, min: number, max: number): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("number")
}

function nullableNumber(value: unknown, min: number, max: number): void {
  if (value !== null) number(value, min, max)
}

function timestamp(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) fail("timestamp")
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString().replace(/\.000Z$/, "Z") !== value.replace(/\.000Z$/, "Z")) fail("timestamp")
  return time
}

function addMinutes(time: number, minutes: number): number {
  const result = time + minutes * 60_000
  if (!Number.isFinite(result) || result > 253_402_300_799_999) fail("schedule-range")
  return result
}

function iso(time: number): string { return new Date(time).toISOString() }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function union(...lists: string[][]): string[] { return [...new Set(lists.flat())].sort(compare) }
function fail(reason: string): never { throw new FoundationError(`fleet-dispatch-${reason}`, `Invalid fleet dispatch input: ${reason}.`) }
