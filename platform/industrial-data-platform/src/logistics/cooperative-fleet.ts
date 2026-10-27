import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

/** Bounded offline civilian-fleet projections. Nothing emitted is a vehicle command. */
export const COOPERATIVE_FLEET_TRANSFORMATIONS = {
  "fleet.cooperative-allocation": { version: "fleet.cooperative-allocation.v1", entrypoint: "src/logistics/cooperative-fleet.ts", inputSchema: "fleet.cooperative-allocation.request.v1", outputSchema: "fleet.cooperative-allocation.receipt.v1" },
  "fleet.separation-assessment": { version: "fleet.separation-assessment.v1", entrypoint: "src/logistics/cooperative-fleet.ts", inputSchema: "fleet.separation-assessment.request.v1", outputSchema: "fleet.separation-assessment.receipt.v1" },
} as const

type Vector = [number, number, number]
type Row = Record<string, unknown>
type Evidence = { sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean }
type Base = { tenantId: string; operationId: string; asOf: string; inputObservationIds: string[]; frame: { id: string; unit: "m"; semantics: "LOCAL_CARTESIAN" } }
export type CooperativeAllocationRequest = Base & {
  contract: "fleet.cooperative-allocation.request.v1"
  vehicles: (Evidence & { id: string; observedAt: string | null; positionM: Vector | null; cruiseSpeedMps: number | null; enduranceSeconds: number | null; availablePayloadKg: number | null; batteryPct: number | null; linkQuality: number | null; capabilities: string[] | null })[]
  tasks: (Evidence & { id: string; targetM: Vector | null; requiredPayloadKg: number | null; requiredCapabilities: string[]; serviceSeconds: number | null; deadlineAt: string | null; priority: number })[]
  policy: { maxTelemetryAgeSeconds: number; minimumBatteryPct: number; minimumLinkQuality: number; distanceScaleM: number; batteryPenaltyWeight: number; linkPenaltyWeight: number }
}
export type FleetSeparationRequest = Base & {
  contract: "fleet.separation-assessment.request.v1"
  vehicles: (Evidence & { id: string; observedAt: string | null; positionM: Vector | null; velocityMps: Vector | null; positionErrorBoundM: number | null; velocityErrorBoundMps: number | null })[]
  policy: { maxTelemetryAgeSeconds: number; horizonSeconds: number; minimumSeparationM: number }
}

export function executeCooperativeFleet(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(COOPERATIVE_FLEET_TRANSFORMATIONS, id)) fail("operation", "Unsupported cooperative-fleet operation.")
  inspectJson(payload)
  if (Buffer.byteLength(JSON.stringify(payload)) > 58 * 1024) fail("bounds", "Request exceeds the bounded 58 KiB profile.")
  const r = row(payload), spec = COOPERATIVE_FLEET_TRANSFORMATIONS[id as keyof typeof COOPERATIVE_FLEET_TRANSFORMATIONS]
  if (r.contract !== spec.inputSchema) fail("contract", "Exact cooperative-fleet request contract required.")
  const tenantId = identity(r.tenantId), operationId = identity(r.operationId), asOf = utc(r.asOf), inputs = references(r.inputObservationIds)
  const frame = row(r.frame); exact(frame, ["id", "unit", "semantics"]); identity(frame.id)
  if (frame.unit !== "m" || frame.semantics !== "LOCAL_CARTESIAN") fail("frame", "A single declared metre-valued local Cartesian frame is required.")
  const allSources = new Set<string>(), result = id === "fleet.cooperative-allocation" ? allocation(r, asOf, allSources) : separation(r, asOf, allSources)
  const sources = [...allSources].sort()
  if (canonical([...inputs].sort()) !== canonical(sources)) fail("lineage", "Input lineage must equal all supplied source and conflict references, including held records.")
  const body = { contract: spec.outputSchema, tenantId, operationId, asOf: r.asOf, frame: structuredClone(frame), methodVersion: spec.version,
    inputDigest: digest(r), sourceObservationIds: sources, partial: result.partial, result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    executionAuthorized: false, humanApprovalRequired: true, commandsEmitted: false, sourceAuthenticityEstablished: false,
    limitations: [
      "Offline advisory model only. No vehicle, autopilot, network, key, source registry, canonical fleet state or flight authority is accessed or modified.",
      "Coordinates, timestamps, capabilities, resource budgets, error bounds and source references are caller declarations; physical truth, commercial rights and safety qualification are not established.",
      "Allocation assumes last-observed Cartesian points and direct travel with supplied constant speed, excluding obstacles, wind, return travel, reserve energy and simultaneous task execution. Endurance must already include operator-required reserves.",
      "Separation uses constant velocity and declared ball-bounded initial position/velocity errors over a finite horizon, excluding acceleration, unobserved vehicles, obstacles and unmodelled sensor errors. A model-clear result is not an airspace or collision-avoidance approval.",
      "Arithmetic is binary64, not interval-certified. Declared error bounds describe the supplied model and do not establish physically calibrated bounds or numerical proof.",
    ] }
  inspectJson(body)
  if (Buffer.byteLength(canonical(body)) > 256 * 1024) fail("bounds", "Receipt exceeds the bounded 256 KiB profile; no results are truncated.")
  return { ...body, contentDigest: digest(body) }
}

function allocation(r: Row, asOf: number, sources: Set<string>) {
  exact(r, ["contract", "tenantId", "operationId", "asOf", "inputObservationIds", "frame", "vehicles", "tasks", "policy"])
  const p = row(r.policy); exact(p, ["maxTelemetryAgeSeconds", "minimumBatteryPct", "minimumLinkQuality", "distanceScaleM", "batteryPenaltyWeight", "linkPenaltyWeight"])
  const maxAge = bounded(p.maxTelemetryAgeSeconds, 0, 3600), minBattery = bounded(p.minimumBatteryPct, 0, 100), minLink = bounded(p.minimumLinkQuality, 0, 1)
  const distanceScale = bounded(p.distanceScaleM, 1e-6, 1e7), batteryWeight = bounded(p.batteryPenaltyWeight, 0, 1e6), linkWeight = bounded(p.linkPenaltyWeight, 0, 1e6)
  const vehicles = list(r.vehicles, 0, 16).map((value) => {
    const v = row(value); exact(v, ["id", "observedAt", "positionM", "cruiseSpeedMps", "enduranceSeconds", "availablePayloadKg", "batteryPct", "linkQuality", "capabilities", "sourceObservationIds", "conflictsWith", "partial"])
    return { id: identity(v.id), evidence: evidence(v, sources), observedAt: v.observedAt === null ? null : utc(v.observedAt), position: nullableVector(v.positionM, 1e7),
      speed: nullableNumber(v.cruiseSpeedMps, 1e-6, 1000), endurance: nullableNumber(v.enduranceSeconds, 0, 86400), capacity: nullableNumber(v.availablePayloadKg, 0, 1e6),
      battery: nullableNumber(v.batteryPct, 0, 100), link: nullableNumber(v.linkQuality, 0, 1), capabilities: v.capabilities === null ? null : names(v.capabilities, 0, 16) }
  }).sort(byId)
  unique(vehicles.map((v) => v.id))
  const tasks = list(r.tasks, 1, 16).map((value) => {
    const t = row(value); exact(t, ["id", "targetM", "requiredPayloadKg", "requiredCapabilities", "serviceSeconds", "deadlineAt", "priority", "sourceObservationIds", "conflictsWith", "partial"])
    return { id: identity(t.id), evidence: evidence(t, sources), target: nullableVector(t.targetM, 1e7), payload: nullableNumber(t.requiredPayloadKg, 0, 1e6),
      capabilities: names(t.requiredCapabilities, 0, 16), service: nullableNumber(t.serviceSeconds, 0, 86400), deadline: t.deadlineAt === null ? null : utc(t.deadlineAt), priority: bounded(t.priority, 0, 100) }
  }).sort((a, b) => b.priority - a.priority || compare(a.id, b.id))
  unique(tasks.map((t) => t.id))
  const conflicted = new Set([...vehicles.flatMap((v) => v.evidence.conflictsWith), ...tasks.flatMap((t) => t.evidence.conflictsWith)])
  const used = new Set<string>()
  const assessments = tasks.map((task) => {
    const candidates = vehicles.map((vehicle) => {
      const reasons = [...evidenceReasons(task.evidence, "TASK", conflicted), ...evidenceReasons(vehicle.evidence, "VEHICLE", conflicted), ...ageReasons(vehicle.observedAt, asOf, maxAge)]
      if (task.target === null) reasons.push("TASK_TARGET_UNKNOWN")
      if (task.payload === null) reasons.push("TASK_PAYLOAD_UNKNOWN")
      if (task.service === null) reasons.push("TASK_SERVICE_DURATION_UNKNOWN")
      if (task.deadline === null) reasons.push("TASK_DEADLINE_UNKNOWN")
      if (vehicle.position === null) reasons.push("VEHICLE_POSITION_UNKNOWN")
      if (vehicle.speed === null) reasons.push("VEHICLE_CRUISE_SPEED_UNKNOWN")
      if (vehicle.endurance === null) reasons.push("VEHICLE_ENDURANCE_UNKNOWN")
      if (vehicle.capacity === null) reasons.push("VEHICLE_CAPACITY_UNKNOWN")
      if (vehicle.battery === null) reasons.push("VEHICLE_BATTERY_UNKNOWN")
      else if (vehicle.battery < minBattery) reasons.push("VEHICLE_BATTERY_BELOW_POLICY")
      if (vehicle.link === null) reasons.push("VEHICLE_LINK_UNKNOWN")
      else if (vehicle.link < minLink) reasons.push("VEHICLE_LINK_BELOW_POLICY")
      if (vehicle.capabilities === null) reasons.push("VEHICLE_CAPABILITIES_UNKNOWN")
      else if (task.capabilities.some((capability) => !vehicle.capabilities!.includes(capability))) reasons.push("VEHICLE_CAPABILITY_MISSING")
      if (vehicle.capacity !== null && task.payload !== null && vehicle.capacity < task.payload) reasons.push("VEHICLE_PAYLOAD_EXCEEDED")
      const distanceM = vehicle.position !== null && task.target !== null ? norm(subtract(task.target, vehicle.position)) : null
      const durationSeconds = distanceM !== null && vehicle.speed !== null && task.service !== null ? distanceM / vehicle.speed + task.service : null
      if (durationSeconds !== null && vehicle.endurance !== null && durationSeconds > vehicle.endurance) reasons.push("VEHICLE_ENDURANCE_EXCEEDED")
      if (durationSeconds !== null && task.deadline !== null && asOf + durationSeconds * 1000 > task.deadline) reasons.push("TASK_DEADLINE_EXCEEDED")
      const score = distanceM !== null && vehicle.battery !== null && vehicle.link !== null ? distanceM / distanceScale + batteryWeight * (1 - vehicle.battery / 100) + linkWeight * (1 - vehicle.link) : null
      const eligible = reasons.length === 0
      return { vehicleId: vehicle.id, status: eligible ? "MODEL_ELIGIBLE" : "HELD", reasons, distanceM, durationSeconds, score,
        availableInThisPass: !used.has(vehicle.id), sourceObservationIds: union(task.evidence.references, vehicle.evidence.references) }
    })
    const ranked = candidates.filter((candidate) => candidate.status === "MODEL_ELIGIBLE" && candidate.availableInThisPass)
      .sort((a, b) => a.score! - b.score! || compare(a.vehicleId, b.vehicleId))
    const proposed = ranked[0] ?? null
    if (proposed) used.add(proposed.vehicleId)
    return { taskId: task.id, priority: task.priority, status: proposed ? "PROPOSED" : "UNASSIGNED", proposedVehicleId: proposed?.vehicleId ?? null,
      unassignedReason: proposed ? null : "NO_REMAINING_MODEL_ELIGIBLE_VEHICLE", candidates }
  })
  const partial = vehicles.length === 0 || tasks.some((t) => t.target === null || t.payload === null || t.service === null || t.deadline === null)
    || vehicles.some((v) => v.evidence.partial || v.evidence.conflictsWith.length > 0) || tasks.some((t) => t.evidence.partial || t.evidence.conflictsWith.length > 0)
    || assessments.some((t) => t.candidates.some((c) => c.reasons.some((reason) => reason.endsWith("_UNKNOWN") || reason === "TELEMETRY_STALE" || reason === "TELEMETRY_FROM_FUTURE")))
  return { partial, status: assessments.every((task) => task.proposedVehicleId !== null) ? "ALL_TASKS_PROPOSED" : "HELD_OR_UNASSIGNED",
    assignmentMethod: "PRIORITY_DESCENDING_THEN_TASK_ID_GREEDY_SCORE_THEN_VEHICLE_ID", globallyOptimal: false,
    oneTaskPerVehicle: true, assessments, unassignedVehicleIds: vehicles.filter((v) => !used.has(v.id)).map((v) => v.id) }
}

function separation(r: Row, asOf: number, sources: Set<string>) {
  exact(r, ["contract", "tenantId", "operationId", "asOf", "inputObservationIds", "frame", "vehicles", "policy"])
  const p = row(r.policy); exact(p, ["maxTelemetryAgeSeconds", "horizonSeconds", "minimumSeparationM"])
  const maxAge = bounded(p.maxTelemetryAgeSeconds, 0, 3600), horizon = bounded(p.horizonSeconds, 0, 3600), minimum = bounded(p.minimumSeparationM, 1e-6, 1e6)
  const vehicles = list(r.vehicles, 2, 16).map((value) => {
    const v = row(value); exact(v, ["id", "observedAt", "positionM", "velocityMps", "positionErrorBoundM", "velocityErrorBoundMps", "sourceObservationIds", "conflictsWith", "partial"])
    const observedAt = v.observedAt === null ? null : utc(v.observedAt), pos = nullableVector(v.positionM, 1e7), velocity = nullableVector(v.velocityMps, 1000)
    const positionBound = nullableNumber(v.positionErrorBoundM, 0, 1e6), velocityBound = nullableNumber(v.velocityErrorBoundMps, 0, 1000)
    const support = evidence(v, sources), reasons = [...evidenceReasons(support, "VEHICLE"), ...ageReasons(observedAt, asOf, maxAge)]
    if (pos === null) reasons.push("VEHICLE_POSITION_UNKNOWN")
    if (velocity === null) reasons.push("VEHICLE_VELOCITY_UNKNOWN")
    if (positionBound === null) reasons.push("POSITION_ERROR_BOUND_UNKNOWN")
    if (velocityBound === null) reasons.push("VELOCITY_ERROR_BOUND_UNKNOWN")
    const age = observedAt === null || observedAt > asOf ? null : (asOf - observedAt) / 1000
    const projected = pos !== null && velocity !== null && age !== null ? pos.map((x, i) => x + velocity[i]! * age) as Vector : null
    return { id: identity(v.id), reasons, age, position: projected, velocity, positionBound, velocityBound, support }
  }).sort(byId)
  unique(vehicles.map((v) => v.id))
  const conflicted = new Set(vehicles.flatMap((v) => v.support.conflictsWith))
  for (const vehicle of vehicles) if (vehicle.support.references.some((ref) => conflicted.has(ref)) && !vehicle.reasons.includes("VEHICLE_SOURCE_CONFLICTS")) vehicle.reasons.push("VEHICLE_SOURCE_CONFLICTS")
  const pairs: Row[] = []
  for (let i = 0; i < vehicles.length; i++) for (let j = i + 1; j < vehicles.length; j++) {
    const a = vehicles[i]!, b = vehicles[j]!, reasons = [...new Set([...a.reasons, ...b.reasons])]
    let closestAtSeconds: number | null = null, closestDistanceM: number | null = null, worstCaseErrorRadiusM: number | null = null, lowerSeparationBoundM: number | null = null
    if (a.position !== null && b.position !== null && a.velocity !== null && b.velocity !== null) {
      const relativePosition = subtract(b.position, a.position), relativeVelocity = subtract(b.velocity, a.velocity), speed2 = dot(relativeVelocity, relativeVelocity)
      closestAtSeconds = speed2 === 0 ? 0 : Math.max(0, Math.min(horizon, -dot(relativePosition, relativeVelocity) / speed2))
      closestDistanceM = norm(relativePosition.map((x, k) => x + relativeVelocity[k]! * closestAtSeconds!) as Vector)
      if (a.positionBound !== null && b.positionBound !== null && a.velocityBound !== null && b.velocityBound !== null && a.age !== null && b.age !== null) {
        // A single horizon-wide envelope is conservative: it can over-report conflict,
        // but cannot use the centre's closest-approach time to shrink a later error ball.
        worstCaseErrorRadiusM = a.positionBound + b.positionBound + (a.age + horizon) * a.velocityBound + (b.age + horizon) * b.velocityBound
        lowerSeparationBoundM = Math.max(0, closestDistanceM - worstCaseErrorRadiusM)
      }
    }
    const status = reasons.length > 0 || lowerSeparationBoundM === null ? "INCOMPLETE" : lowerSeparationBoundM < minimum ? "POTENTIAL_CONFLICT" : "DECLARED_MODEL_CLEAR"
    pairs.push({ vehicleIds: [a.id, b.id], status, reasons, closestAtSeconds, closestDistanceM, worstCaseErrorRadiusM, lowerSeparationBoundM,
      sourceObservationIds: union(a.support.references, b.support.references) })
  }
  return { partial: pairs.some((pair) => pair.status === "INCOMPLETE"), model: "CONSTANT_VELOCITY_WITH_DECLARED_BALL_ERROR_ENVELOPE", horizonSeconds: horizon,
    minimumSeparationM: minimum, status: pairs.some((pair) => pair.status === "POTENTIAL_CONFLICT") ? "POTENTIAL_CONFLICTS" : pairs.some((pair) => pair.status === "INCOMPLETE") ? "INCOMPLETE" : "DECLARED_MODEL_CLEAR", pairs }
}

function evidence(value: Row, sources: Set<string>) {
  const refs = names(value.sourceObservationIds, 1, 8), conflictsWith = names(value.conflictsWith, 0, 8)
  if (typeof value.partial !== "boolean") fail("partial", "Source partiality must be explicit.")
  for (const reference of [...refs, ...conflictsWith]) sources.add(reference)
  return { references: union(refs, conflictsWith), conflictsWith, partial: value.partial }
}
function evidenceReasons(v: ReturnType<typeof evidence>, label: string, conflicted = new Set<string>()) { return [...v.partial ? [`${label}_SOURCE_PARTIAL`] : [], ...v.conflictsWith.length || v.references.some((ref) => conflicted.has(ref)) ? [`${label}_SOURCE_CONFLICTS`] : []] }
function ageReasons(observedAt: number | null, asOf: number, maxAge: number) { return observedAt === null ? ["OBSERVATION_TIME_UNKNOWN"] : observedAt > asOf ? ["TELEMETRY_FROM_FUTURE"] : asOf - observedAt > maxAge * 1000 ? ["TELEMETRY_STALE"] : [] }
function union(a: string[], b: string[]) { return [...new Set([...a, ...b])].sort() }
function unique(ids: string[]) { if (new Set(ids).size !== ids.length) fail("identity", "Vehicle and task identities must be unique within their collections.") }
function compare(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0 }
function byId(a: { id: string }, b: { id: string }) { return compare(a.id, b.id) }
function subtract(a: Vector, b: Vector): Vector { return a.map((x, i) => x - b[i]!) as Vector }
function dot(a: Vector, b: Vector) { return a.reduce((sum, x, i) => sum + x * b[i]!, 0) }
function norm(a: Vector) { return Math.hypot(...a) }
function row(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) fail("shape", "Expected a declared object."); return value as Row }
function exact(value: Row, keys: string[]) { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("shape", "Missing or unsupported cooperative-fleet fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("bounds", "Collection cardinality is outside this bounded profile."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identity", "Expected a bounded local identity."); return value }
function names(value: unknown, min = 1, max = 128) { const ids = list(value, min, max).map(identity); unique(ids); return ids }
function references(value: unknown) { return names(value) }
function bounded(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("number", "Numeric declaration is nonfinite or outside the profile."); return value }
function nullableNumber(value: unknown, min: number, max: number) { return value === null ? null : bounded(value, min, max) }
function nullableVector(value: unknown, max: number): Vector | null { return value === null ? null : list(value, 3, 3).map((x) => bounded(x, -max, max)) as Vector }
function utc(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("time", "Use a millisecond-exact UTC calendar instant."); const parsed = Date.parse(value); if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value || value.startsWith("0000")) fail("time", "Invalid UTC calendar instant."); return parsed }
function digest(value: unknown) { return `sha256:${hashCanonical(value)}` }
function fail(code: string, message: string): never { throw new FoundationError(`cooperative-fleet-${code}`, message) }

function inspectJson(value: unknown): void {
  const active = new Set<object>(); let count = 0
  function visit(v: unknown, depth: number): void {
    if (++count > 20000 || depth > 24) fail("json", "JSON structural budget exhausted.")
    if (v === null || typeof v === "boolean") return
    if (typeof v === "string") { if (v.length > 8192 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v)) fail("json", "Invalid or oversized Unicode string."); return }
    if (typeof v === "number") { if (!Number.isFinite(v)) fail("json", "Nonfinite JSON numbers are unavailable."); return }
    if (typeof v !== "object" || active.has(v)) fail("json", "Only acyclic plain JSON values are supported.")
    const array = Array.isArray(v), prototype = Object.getPrototypeOf(v)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail("json", "Custom prototypes are unavailable.")
    active.add(v)
    const descriptors = Object.getOwnPropertyDescriptors(v), keys = Reflect.ownKeys(descriptors)
    if (keys.length > 4096) fail("json", "Object or array exceeds the structural width bound.")
    if (keys.some((key) => typeof key !== "string")) fail("json", "Symbol keys are unavailable.")
    const length = array ? Number(descriptors.length!.value) : 0
    if (array && keys.length !== length + 1) fail("json", "Sparse or decorated arrays are unavailable.")
    for (const key of array ? Array.from({ length }, (_, i) => String(i)) : keys as string[]) {
      const d = descriptors[key]
      if (!d || !d.enumerable || !("value" in d) || ["toJSON", "__proto__", "constructor", "prototype"].includes(key)) fail("json", "Accessors, hidden properties, serialization hooks and structural keys are unavailable.")
      visit(d.value, depth + 1)
    }
    active.delete(v)
  }
  visit(value, 0)
}
