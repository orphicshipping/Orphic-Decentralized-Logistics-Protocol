import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const SHIP_REPLAY_TRANSFORMATIONS = {
  "maritime.replay-window": { version: "maritime.replay-window.v1", entrypoint: "src/scientific/ship-replay.ts", inputSchema: "maritime.replay-window.request.v1", outputSchema: "maritime.replay-window.receipt.v1" },
  "simulation.ship-step": { version: "simulation.ship-step.v1", entrypoint: "src/scientific/ship-replay.ts", inputSchema: "simulation.ship-step.request.v1", outputSchema: "simulation.ship-step.receipt.v1" },
} as const
type Obj = Record<string, unknown>
type Position = [number, number]
type Observation = { id: string; observedAt: string; receivedAt: string; positionM: Position | null; speedMps: number | null; headingRad: number | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Cell = { at: string; positionM: Position | null; speedMps: number | null; headingRad: number | null; mask: { positionM: boolean; speedMps: boolean; headingRad: boolean }; usable: boolean; reasons: string[]; recordIds: string[]; sourceObservationIds: string[] }

/** Bounded original replay and kinematic reference; no policy, native simulation engine or equipment gateway. */
export function executeShipReplay(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(SHIP_REPLAY_TRANSFORMATIONS, id)) fail("Unknown ship replay operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected ship replay request contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant identity.")
  const input = identities(request.inputObservationIds), data = object(request.data)
  const projection = id === "maritime.replay-window" ? replay(data) : step(data)
  if (canonical(input) !== canonical(projection.sources)) fail("Input lineage must exactly include context, all supplied records, models, actions, policies and conflict references, including exclusions.")
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: projection.sources,
    status: projection.reasons.length ? "PARTIAL" : "COMPUTED", partial: projection.reasons.length > 0, reasons: projection.reasons, result: projection.result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Declared Cartesian EN metres and clockwise-from-north radians are required. No AIS/geographic conversion, clock calibration, acquisition or producer authentication is inferred.",
      "History cells use exact supplied timestamps and the known-at-asOf record set. Null masks are structural absence; no interpolation, carry-forward or fabricated zero observations are used.",
      "A step applies a declared world-frame displacement and heading increment under a bounded kinematic profile. It is not ShipNaviSim architecture or trained-policy equivalence, vessel hydrodynamics, COLREG compliance, collision avoidance or physical control.",
      "Rewards and terminal assessments are supplied-model projections with explicit missing terms. They create no canonical state, operational safety or authority to execute a vessel action.",
    ],
  }
  inspect(body); return { ...body, contentDigest: digest(body) }
}

function context(value: unknown): { value: Obj; sources: string[] } {
  const c = object(value); exact(c, ["frameId", "axisOrder", "coordinateUnit", "headingConvention", "headingUnit", "speedUnit", "clockId", "sourceObservationIds"])
  identity(c.frameId); identity(c.clockId)
  if (c.axisOrder !== "east-north" || c.coordinateUnit !== "m" || c.headingConvention !== "clockwise-from-north" || c.headingUnit !== "rad" || c.speedUnit !== "m/s") fail("Declare the supported EN/metre/clockwise-from-north-radian profile without implicit conversion.")
  return { value: structuredClone(c), sources: identities(c.sourceObservationIds) }
}
function readObservation(value: unknown): Observation {
  const r = object(value); exact(r, ["id", "observedAt", "receivedAt", "positionM", "speedMps", "headingRad", "sourceObservationIds", "partial", "conflictsWith"])
  const speedMps = r.speedMps === null ? null : range(r.speedMps, 0, 200), headingRad = r.headingRad === null ? null : heading(r.headingRad)
  return { id: identity(r.id), observedAt: timestamp(r.observedAt), receivedAt: timestamp(r.receivedAt), positionM: r.positionM === null ? null : position(r.positionM), speedMps, headingRad, ...references(r) }
}
function knownReasons(r: Observation, asOf: string): string[] {
  return [...r.receivedAt > asOf ? ["NOT_YET_RECEIVED"] : [], ...r.observedAt > asOf ? ["OBSERVED_AFTER_ASOF"] : [], ...r.receivedAt < r.observedAt ? ["RECEIPT_PRECEDES_OBSERVATION"] : []]
}
function sourceRefs(r: { sourceObservationIds: string[]; conflictsWith: string[] }): string[] { return [...r.sourceObservationIds, ...r.conflictsWith] }
function sorted(values: string[]): string[] { return [...new Set(values)].sort() }

function replay(data: Obj) {
  exact(data, ["context", "asOf", "egoVesselId", "sampleTimes", "vessels"])
  const c = context(data.context), asOf = timestamp(data.asOf), egoId = identity(data.egoVesselId), times = list(data.sampleTimes, 1, 16).map(timestamp)
  if (times.some((t, i) => t > asOf || i > 0 && t <= times[i - 1])) fail("Replay times must be strictly increasing and no later than asOf.")
  const vessels = list(data.vessels, 1, 8).map((value) => { const v = object(value); exact(v, ["id", "records"]); return { id: identity(v.id), records: list(v.records, 0, 64).map(readObservation) } }).sort((a, b) => compare(a.id, b.id))
  unique(vessels.map((v) => v.id)); if (!vessels.some((v) => v.id === egoId)) fail("The explicit ego vessel must be supplied.")
  const records = vessels.flatMap((v) => v.records); if (records.length > 64) fail("At most64 records may participate in this bounded window."); unique(records.map((r) => r.id))
  const sources = sorted([...c.sources, ...records.flatMap(sourceRefs)]), excluded: Obj[] = []
  // Future receipts must not taint a past view through duplicate or conflict indexes.
  const known = records.filter((r) => knownReasons(r, asOf).length === 0), conflictSources = new Set(known.flatMap((r) => r.conflictsWith))
  const histories = vessels.map((v) => {
    const candidates = v.records.filter((r) => {
      const reasons = knownReasons(r, asOf); if (!times.includes(r.observedAt)) reasons.push("OUTSIDE_TARGET_GRID")
      if (reasons.length) excluded.push({ vesselId: v.id, recordId: r.id, observedAt: r.observedAt, receivedAt: r.receivedAt, reasons, sourceObservationIds: sorted(sourceRefs(r)) })
      return reasons.length === 0
    })
    const cells: Cell[] = times.map((at) => {
      const matched = candidates.filter((r) => r.observedAt === at).sort((a, b) => compare(a.id, b.id)), record = matched.length === 1 ? matched[0] : null
      const reasons = [...matched.length === 0 ? ["NO_EXACT_TIME_OBSERVATION"] : [], ...matched.length > 1 ? ["MULTIPLE_RECORDS_AT_TARGET"] : []]
      if (record?.partial) reasons.push("SOURCE_DECLARED_PARTIAL")
      if (record && (record.conflictsWith.length || record.sourceObservationIds.some((s) => conflictSources.has(s)))) reasons.push("SOURCE_DECLARED_CONFLICTS")
      const positionM = record?.positionM ?? null, speedMps = record?.speedMps ?? null, headingRad = record?.headingRad ?? null
      if (positionM === null) reasons.push("POSITION_NOT_SUPPLIED"); if (speedMps === null) reasons.push("SPEED_NOT_SUPPLIED"); if (headingRad === null) reasons.push("HEADING_NOT_SUPPLIED")
      return { at, positionM, speedMps, headingRad, mask: { positionM: positionM !== null, speedMps: speedMps !== null, headingRad: headingRad !== null }, usable: reasons.length === 0, reasons, recordIds: matched.map((r) => r.id), sourceObservationIds: sorted(matched.flatMap(sourceRefs)) }
    })
    return { vesselId: v.id, cells }
  })
  const ego = histories.find((v) => v.vesselId === egoId)!
  const relativeHistories = histories.filter((v) => v.vesselId !== egoId).map((v) => ({ vesselId: v.vesselId, cells: v.cells.map((cell, i) => {
    const anchor = ego.cells[i], tainted = (value: Cell) => value.reasons.some((r) => ["SOURCE_DECLARED_PARTIAL", "SOURCE_DECLARED_CONFLICTS", "MULTIPLE_RECORDS_AT_TARGET"].includes(r))
    const eligible = anchor.positionM !== null && anchor.headingRad !== null && cell.positionM !== null && !tainted(anchor) && !tainted(cell)
    let relativePositionM: Position | null = null
    if (eligible) { const [de, dn] = cell.positionM!.map((x, j) => checked(x - anchor.positionM![j])), h = anchor.headingRad!; relativePositionM = [checked(product(de, Math.sin(h)) + product(dn, Math.cos(h))), checked(product(de, Math.cos(h)) - product(dn, Math.sin(h)))] }
    return { at: cell.at, relativePositionM, relativeHeadingRad: eligible && cell.headingRad !== null ? signedAngle(cell.headingRad - anchor.headingRad!) : null, reasons: eligible ? [] : ["SAME_TIME_EGO_OR_NEIGHBOR_SUPPORT_UNAVAILABLE"], sourceObservationIds: sorted([...c.sources, ...anchor.sourceObservationIds, ...cell.sourceObservationIds]) }
  }) }))
  const reasons = sorted([...histories.flatMap((v) => v.cells.flatMap((cell) => cell.reasons)), ...excluded.length ? ["SUPPLIED_RECORDS_EXCLUDED"] : []])
  return { sources, reasons, result: { context: c.value, asOf, egoVesselId: egoId, sampleTimes: times, histories, relativeHistories, relativeFrame: "per-target-time-ego-forward-right", excluded, interpolationApplied: false, missingValuesFilled: false, zeroStatesTreatedAsMissing: false } }
}

function step(data: Obj) {
  exact(data, ["context", "asOf", "state", "model", "action", "goal", "region", "episode", "reward"])
  const c = context(data.context), asOf = timestamp(data.asOf), state = object(data.state); exact(state, ["vesselId", "record"])
  const vesselId = identity(state.vesselId), record = readObservation(state.record), model = object(data.model)
  exact(model, ["id", "profile", "dtSeconds", "maxDisplacementM", "maxHeadingChangeRad", "maxStateAgeSeconds", "sourceObservationIds"])
  identity(model.id); if (model.profile !== "world-displacement-step.v1") fail("Only the declared bounded displacement-step model is supported.")
  const dt = integer(model.dtSeconds, 1, 3600), maxDisplacement = range(model.maxDisplacementM, 0, 100000), maxHeading = range(model.maxHeadingChangeRad, 0, Math.PI), maxAge = range(model.maxStateAgeSeconds, 0, 86400), modelSources = identities(model.sourceObservationIds)
  const action = object(data.action); exact(action, ["deltaPositionM", "deltaHeadingRad", "sourceObservationIds", "partial", "conflictsWith"])
  const delta = action.deltaPositionM === null ? null : position(action.deltaPositionM), turn = action.deltaHeadingRad === null ? null : range(action.deltaHeadingRad, -Math.PI, Math.PI), actionRefs = references(action)
  const goal = data.goal === null ? null : object(data.goal); if (goal) exact(goal, ["positionM", "radiusM", "sourceObservationIds"])
  const goalPosition = goal ? position(goal.positionM) : null, radius = goal ? range(goal.radiusM, 0, 1e7) : null, goalSources = goal ? identities(goal.sourceObservationIds) : []
  const region = data.region === null ? null : object(data.region); if (region) exact(region, ["minM", "maxM", "sourceObservationIds"])
  const minimum = region ? position(region.minM) : null, maximum = region ? position(region.maxM) : null, regionSources = region ? identities(region.sourceObservationIds) : []
  if (minimum && maximum && minimum.some((x, j) => x >= maximum[j])) fail("The declared rectangular region must have positive width in each axis.")
  const episode = object(data.episode); exact(episode, ["elapsedSteps", "maxSteps"])
  const elapsed = integer(episode.elapsedSteps, 0, 10000), horizon = integer(episode.maxSteps, 1, 10000)
  const reward = object(data.reward); exact(reward, ["progressPerM", "accelerationPerMps2", "headingPerRad", "outsidePenalty", "goalBonus", "sourceObservationIds"])
  for (const key of ["progressPerM", "accelerationPerMps2", "headingPerRad", "outsidePenalty", "goalBonus"]) range(reward[key], 0, 1e6)
  const sources = sorted([...c.sources, ...sourceRefs(record), ...modelSources, ...sourceRefs(actionRefs), ...goalSources, ...regionSources, ...identities(reward.sourceObservationIds)])
  const holds = knownReasons(record, asOf)
  if (Date.parse(asOf) - Date.parse(record.observedAt) > maxAge * 1000) holds.push("STATE_TOO_OLD_FOR_DECLARED_MODEL")
  if (record.positionM === null || record.headingRad === null) holds.push("REQUIRED_STATE_NOT_SUPPLIED")
  if (record.partial || actionRefs.partial) holds.push("SOURCE_DECLARED_PARTIAL")
  if (record.conflictsWith.length || actionRefs.conflictsWith.length) holds.push("SOURCE_DECLARED_CONFLICTS")
  if (delta === null || turn === null) holds.push("ACTION_NOT_SUPPLIED")
  if (delta !== null && Math.hypot(...delta) > maxDisplacement || turn !== null && Math.abs(turn) > maxHeading) holds.push("ACTION_OUTSIDE_DECLARED_MODEL_LIMITS")
  if (delta !== null && Math.hypot(...delta) / dt > 200) holds.push("PROJECTED_SPEED_OUTSIDE_STATE_PROFILE")
  if (delta !== null && record.positionM !== null && delta.some((value, i) => Math.abs(record.positionM![i] + value) > 1e7)) holds.push("PROJECTED_POSITION_OUTSIDE_STATE_PROFILE")
  if (elapsed >= horizon) holds.push("EPISODE_HORIZON_ALREADY_EXHAUSTED")
  const reasons = [...holds]
  if (!goal) reasons.push("GOAL_NOT_SUPPLIED"); if (!region) reasons.push("REGION_NOT_SUPPLIED"); if (record.speedMps === null) reasons.push("PREVIOUS_SPEED_NOT_SUPPLIED")
  let assessment: Obj | null = null
  if (!holds.length) {
    const p = record.positionM!, displacement = delta!, headingDelta = turn!, next = displacement.map((x, j) => representableAdd(p[j], x)) as Position
    const headingRad = unsignedAngle(representableAdd(record.headingRad!, headingDelta)), moved = checked(Math.hypot(...displacement)), speed = quotient(moved, dt)
    const previousDistanceM = goalPosition ? checked(Math.hypot(...p.map((x, j) => x - goalPosition[j]))) : null, distanceToGoalM = goalPosition ? checked(Math.hypot(...next.map((x, j) => x - goalPosition[j]))) : null
    const progressM = previousDistanceM === null || distanceToGoalM === null ? null : checked(previousDistanceM - distanceToGoalM), accelerationMps2 = record.speedMps === null ? null : quotient(speed - record.speedMps, dt)
    const outsideRegion = minimum && maximum ? next.some((x, j) => x < minimum[j] || x > maximum[j]) : null, goalReached = distanceToGoalM === null ? null : distanceToGoalM <= radius!
    const components = {
      progress: progressM === null ? null : product(progressM, reward.progressPerM as number), acceleration: accelerationMps2 === null ? null : -product(Math.abs(accelerationMps2), reward.accelerationPerMps2 as number),
      heading: -product(Math.abs(headingDelta), reward.headingPerRad as number), outside: outsideRegion === null ? null : outsideRegion ? -(reward.outsidePenalty as number) : 0, goal: goalReached === null ? null : goalReached ? reward.goalBonus as number : 0,
    }
    const at = new Date(checked(Date.parse(record.observedAt) + dt * 1000)).toISOString(); timestamp(at)
    assessment = { projectedState: { at, positionM: next, speedMps: speed, headingRad }, distanceMovedM: moved, previousDistanceM, distanceToGoalM, progressM, accelerationMps2, courseRad: moved === 0 ? null : unsignedAngle(Math.atan2(displacement[0], displacement[1])), outsideRegion, goalReached, horizonExhausted: elapsed + 1 >= horizon, reward: { components, total: Object.values(components).some((v) => v === null) ? null : checked(Object.values(components).reduce<number>((sum, v) => sum + v!, 0)) }, neighborAssessment: "NOT_COMPUTED" }
  }
  return { sources, reasons: sorted(reasons), result: { context: c.value, asOf, vesselId, startState: record, model: structuredClone(model), action: structuredClone(action), projectionInterval: { from: record.observedAt, dtSeconds: dt }, assessment, holds: sorted(holds), elapsedSteps: elapsed, modelProfile: "world-displacement-step.v1", valuesImputed: false, policyExecuted: false, equipmentCommandProduced: false } }
}

function references(value: Obj): { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] } { if (typeof value.partial !== "boolean") fail("Explicit partiality required."); return { sourceObservationIds: identities(value.sourceObservationIds), partial: value.partial, conflictsWith: identities(value.conflictsWith, true) } }
function position(value: unknown): Position { return list(value, 2, 2).map((v) => range(v, -1e7, 1e7)) as Position }
function heading(value: unknown): number { const h = range(value, 0, 2 * Math.PI); if (h === 2 * Math.PI) fail("Headings use [0,2pi)."); return h }
function unsignedAngle(value: number): number { const a = value % (2 * Math.PI); if (a >= 0) return a; const wrapped = a + 2 * Math.PI; if (wrapped === 2 * Math.PI) fail("Wrapped angle is not representable in the declared half-open interval."); return wrapped }
function signedAngle(value: number): number { const angle = unsignedAngle(value); return angle >= Math.PI ? angle - 2 * Math.PI : angle }
function timestamp(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Explicit valid UTC millisecond timestamps required."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("A bounded declared identity is required."); return value }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function unique(value: string[]): void { if (new Set(value).size !== value.length) fail("Duplicate identity.") }
function identities(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 128).map(identity); unique(ids); return ids.sort() }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array exceeds the bounded profile."); return value }
function object(value: unknown): Obj { if (value === null || typeof value !== "object" || Array.isArray(value)) fail("Plain JSON object required."); return value as Obj }
function exact(value: Obj, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unknown or missing ship contract field.") }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value)) fail("Finite numeric value required without coercion."); return value }
function range(value: unknown, min: number, max: number): number { const n = finite(value); if (n < min || n > max) fail("Numeric value outside the declared profile."); return n }
function integer(value: unknown, min: number, max: number): number { const n = range(value, min, max); if (!Number.isSafeInteger(n)) fail("Bounded integer required."); return n }
function checked(value: number): number { if (!Number.isFinite(value)) fail("Nonfinite numerical result."); return value }
function product(a: number, b: number): number { const result = checked(a * b); if (a !== 0 && b !== 0 && result === 0) fail("Numerical product underflow."); return result }
function quotient(a: number, b: number): number { const result = checked(a / b); if (a !== 0 && result === 0) fail("Numerical quotient underflow."); return result }
function representableAdd(a: number, b: number): number { const result = checked(a + b); if (b !== 0 && result === a) fail("Increment is not representable at the supplied state scale."); return result }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("ship-replay-invalid", message) }
function inspect(value: unknown): void {
  let count = 0; const seen = new Set<object>(), tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (x: unknown, depth: number) => {
    if (++count > 18000 || depth > 24) fail("Ship JSON structure budget exceeded.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { finite(x); return }
    if (typeof x === "string") { if (x.length > 2048) fail("Ship JSON text exceeds its bound."); return }
    if (!x || typeof x !== "object" || seen.has(x)) fail("Only acyclic finite JSON is supported.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("Symbols and accessors are not JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense standard arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Enumerable plain JSON objects required.")
    for (const [key, d] of Object.entries(descriptors)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe JSON key.")
      if (key === "tenantId" && d.value !== tenant) fail("Nested tenant mismatch.")
      if (["standing", "admission"].includes(key) && d.value !== "UNADMITTED") fail("Authority grant forbidden.")
      if (["authoritative", "measurementSupportEstablished", "executionAuthorized", "policyExecuted", "equipmentCommandProduced"].includes(key) && d.value !== false) fail("Authority grant forbidden.")
    }
    seen.add(x); for (const d of Object.values(descriptors)) visit(d.value, depth + 1); seen.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Ship JSON exceeds58KiB; no truncation is performed.")
}
