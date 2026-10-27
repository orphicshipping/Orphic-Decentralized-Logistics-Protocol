import { FoundationError, hashCanonical } from "../foundation/canonical"

export const FREIGHT_PORTFOLIO_TRANSFORMATIONS = {
  "logistics.satellite-activity": { version: "logistics.satellite-activity.v1", entrypoint: "src/logistics/freight-portfolio.ts", inputSchema: "logistics.satellite-activity.request.v1", outputSchema: "logistics.satellite-activity.receipt.v1" },
  "logistics.terminal-readiness": { version: "logistics.terminal-readiness.v1", entrypoint: "src/logistics/freight-portfolio.ts", inputSchema: "logistics.terminal-readiness.request.v1", outputSchema: "logistics.terminal-readiness.receipt.v1" },
  "logistics.terminal-allocation": { version: "logistics.terminal-allocation.v1", entrypoint: "src/logistics/freight-portfolio.ts", inputSchema: "logistics.terminal-allocation.request.v1", outputSchema: "logistics.terminal-allocation.receipt.v1" },
} as const

type Context = {
  tenantId: string
  assessmentId: string
  asOf: string
  inputObservationIds: string[]
  evidenceMode: "recorded" | "simulated"
}
type Sourced = { sourceObservationIds: string[] }
export type SatelliteActivityRequest = Context & {
  contract: "logistics.satellite-activity.request.v1"
  minimumClearRoadFraction: number
  observations: (Sourced & {
    id: string; sceneId: string; corridorId: string
    acquisition: { start: string; end: string }
    availableAt: string
    status: "completed" | "failed"
    roadPixels: number | null; clearRoadPixels: number | null; detectionCount: number | null
  })[]
}

/** Quality-gated retained candidate counts. Never estimates unseen vehicles or throughput. */
export function assessSatelliteActivity(input: SatelliteActivityRequest) {
  context(input, ["minimumClearRoadFraction", "observations"])
  if (input.contract !== "logistics.satellite-activity.request.v1") fail("contract")
  finite(input.minimumClearRoadFraction, 1)
  if (input.minimumClearRoadFraction === 0) fail("zero-coverage-threshold")
  array(input.observations, 512); uniqueIds(input.observations)
  // Validate every provider row before looking across rows for repeated scene support.
  for (const row of input.observations) {
    exact(row, ["id", "sceneId", "corridorId", "acquisition", "availableAt", "status", "roadPixels", "clearRoadPixels", "detectionCount", "sourceObservationIds"])
    id(row.sceneId); id(row.corridorId)
  }
  const sources: string[] = []
  const rows = input.observations.map((row) => {
    exact(row, ["id", "sceneId", "corridorId", "acquisition", "availableAt", "status", "roadPixels", "clearRoadPixels", "detectionCount", "sourceObservationIds"])
    id(row.id); id(row.sceneId); id(row.corridorId); source(row, sources)
    exact(row.acquisition, ["start", "end"])
    const start = instant(row.acquisition.start), end = instant(row.acquisition.end)
    if (start > end || end > instant(row.availableAt) || instant(row.availableAt) > instant(input.asOf)) fail("information-horizon")
    if (!["completed", "failed"].includes(row.status)) fail("status")
    for (const n of [row.roadPixels, row.clearRoadPixels, row.detectionCount]) if (n !== null) integer(n, 1e9)
    if (row.clearRoadPixels !== null && row.roadPixels !== null && row.clearRoadPixels > row.roadPixels) fail("pixel-support")
    const fraction = row.roadPixels !== null && row.roadPixels > 0 && row.clearRoadPixels !== null ? row.clearRoadPixels / row.roadPixels : null
    const reasons: string[] = []
    if (row.status === "failed") reasons.push("processing-failed")
    if (fraction === null) reasons.push("road-support-unavailable")
    else if (fraction < input.minimumClearRoadFraction) reasons.push("insufficient-clear-road-support")
    if (row.detectionCount === null) reasons.push("candidate-count-unavailable")
    const usable = reasons.length === 0
    const peers = input.observations.filter((other) => other.id !== row.id && other.sceneId === row.sceneId && other.corridorId === row.corridorId)
      .map((other) => other.id).sort()
    if (peers.length) reasons.push("repeated-scene-support-not-independent")
    return {
      id: row.id, sceneId: row.sceneId, corridorId: row.corridorId, acquisition: { ...row.acquisition }, availableAt: row.availableAt,
      reportedDetectionCount: row.detectionCount, eligibleDetectionCount: usable ? row.detectionCount : null,
      clearRoadFraction: fraction, status: usable ? "SUPPORTED_CANDIDATE_COUNT" as const : "GAP" as const,
      overlappingSceneObservationIds: peers, reasons, sourceObservationIds: [...row.sourceObservationIds].sort(),
    }
  }).sort((a, b) => compare(a.id, b.id))
  lineage(input, sources)
  return receipt(input, "logistics.satellite-activity.receipt.v1", {
    rows, partial: rows.length === 0 || rows.some((row) => row.status === "GAP" || row.clearRoadFraction !== 1 || row.overlappingSceneObservationIds.length > 0),
    populationCount: null, throughputVehiclesPerHour: null, detectorAccuracyEstablished: false,
    limitations: ["Counts describe supplied candidate signatures, not verified vehicles, vehicle classes, freight volume or continuous traffic.", "Clear-road masks and counts are retained claims; no pixels, model, geometry, area weighting or independent detection accuracy were verified.", "Excluded acquisitions remain gaps. Repeated scenes are linked and never summed as independent traffic. No coverage-normalized extrapolation is performed."],
  })
}

export type TerminalReadinessRequest = Context & {
  contract: "logistics.terminal-readiness.request.v1"
  planningCutoffAt: string
  containers: (Sourced & {
    id: string; destinationZone: string | null; verifiedGrossMassKg: number | null
    dataAvailableAt: string | null; ics2Approved: boolean | null
    customsChannel: "GREEN" | "YELLOW" | "RED" | null; commercialRelease: boolean | null
  })[]
}

/** Screens declared administrative inputs against a supplied planning cutoff, not customs authority. */
export function assessTerminalReadiness(input: TerminalReadinessRequest) {
  context(input, ["planningCutoffAt", "containers"])
  if (input.contract !== "logistics.terminal-readiness.request.v1") fail("contract")
  const cutoff = instant(input.planningCutoffAt)
  array(input.containers, 512); uniqueIds(input.containers)
  const sources: string[] = []
  const containers = input.containers.map((row) => {
    exact(row, ["id", "destinationZone", "verifiedGrossMassKg", "dataAvailableAt", "ics2Approved", "customsChannel", "commercialRelease", "sourceObservationIds"])
    id(row.id); source(row, sources)
    if (row.destinationZone !== null) id(row.destinationZone)
    if (row.verifiedGrossMassKg !== null) finite(row.verifiedGrossMassKg, 1e7)
    if (row.dataAvailableAt !== null && instant(row.dataAvailableAt) > instant(input.asOf)) fail("information-horizon")
    for (const value of [row.ics2Approved, row.commercialRelease]) if (value !== null && typeof value !== "boolean") fail("clearance-claim")
    if (row.customsChannel !== null && !["GREEN", "YELLOW", "RED"].includes(row.customsChannel)) fail("customs-channel")
    const reasons: string[] = []
    if (row.destinationZone === null) reasons.push("destination-unavailable")
    if (row.verifiedGrossMassKg === null) reasons.push("verified-gross-mass-unavailable")
    if (row.dataAvailableAt === null) reasons.push("data-availability-time-unavailable")
    else if (instant(row.dataAvailableAt) > cutoff) reasons.push("planning-cutoff-missed")
    if (row.ics2Approved !== true) reasons.push(row.ics2Approved === null ? "ics2-unavailable" : "ics2-not-approved")
    if (row.commercialRelease !== true) reasons.push(row.commercialRelease === null ? "commercial-release-unavailable" : "commercial-release-not-claimed")
    if (row.customsChannel !== "GREEN") reasons.push(row.customsChannel === null ? "customs-channel-unavailable" : "customs-review-required")
    return {
      ...row, sourceObservationIds: [...row.sourceObservationIds].sort(), reasons,
      disposition: reasons.length > 0 ? "HOLD" as const : input.evidenceMode === "simulated" ? "SCENARIO_CANDIDATE" as const : "PLANNING_CANDIDATE" as const,
      physicalReleaseEstablished: false as const,
    }
  }).sort((a, b) => compare(a.id, b.id))
  lineage(input, sources)
  return receipt(input, "logistics.terminal-readiness.receipt.v1", {
    planningCutoffAt: input.planningCutoffAt, containers, partial: containers.length === 0 || containers.some((row) => row.disposition === "HOLD"),
    limitations: ["All clearance and VGM values remain supplied claims. This screen establishes no legal approval, physical readiness, TOS integration, rail capacity, safe stowage or permission to move cargo.", "Missing mass, destination, customs or commercial records are never replaced by synthetic defaults. A planning candidate still requires the existing evidence admission and execution reviews.", "The cutoff is a caller-declared operating constraint. A deadline match does not establish data completeness or current validity beyond the supplied record."],
  })
}

export type TerminalAllocationRequest = Context & {
  contract: "logistics.terminal-allocation.request.v1"
  containers: (Sourced & { id: string; zoneId: string | null; massKg: { lower: number; upper: number } | null; slots: number | null })[]
  units: (Sourced & { id: string; allowedZoneIds: string[] | null; massCapacityKg: number | null; slotCapacity: number | null })[]
}

/** Deterministic bounded packing with an explicit disposition for every input; not a stability solver. */
export function allocateTerminalLoads(input: TerminalAllocationRequest) {
  context(input, ["containers", "units"])
  if (input.contract !== "logistics.terminal-allocation.request.v1") fail("contract")
  array(input.containers, 512); array(input.units, 128)
  uniqueIds(input.containers); uniqueIds(input.units)
  const sources: string[] = []
  for (const row of input.containers) {
    exact(row, ["id", "zoneId", "massKg", "slots", "sourceObservationIds"]); id(row.id); source(row, sources)
    if (row.zoneId !== null) id(row.zoneId)
    if (row.slots !== null) { integer(row.slots, 1e6); if (row.slots === 0) fail("zero-required-slots") }
    if (row.massKg !== null) {
      exact(row.massKg, ["lower", "upper"]); finite(row.massKg.lower, 1e7); finite(row.massKg.upper, 1e7)
      if (row.massKg.lower > row.massKg.upper) fail("mass-interval")
    }
  }
  for (const unit of input.units) {
    exact(unit, ["id", "allowedZoneIds", "massCapacityKg", "slotCapacity", "sourceObservationIds"]); id(unit.id); source(unit, sources)
    if (unit.allowedZoneIds !== null) identifiers(unit.allowedZoneIds, 64)
    if (unit.massCapacityKg !== null) finite(unit.massCapacityKg, 1e9)
    if (unit.slotCapacity !== null) integer(unit.slotCapacity, 1e6)
  }
  lineage(input, sources)
  const units = input.units.map((unit) => ({ ...unit, allowedZoneIds: unit.allowedZoneIds === null ? null : [...unit.allowedZoneIds].sort(), sourceObservationIds: [...unit.sourceObservationIds].sort(), allocatedContainerIds: [] as string[], remainingMassKg: unit.massCapacityKg, remainingSlots: unit.slotCapacity })).sort((a, b) => compare(a.id, b.id))
  const dispositions = [...input.containers].sort((a, b) => compare(a.id, b.id)).map((row) => {
    const reasons: string[] = []
    if (row.zoneId === null) reasons.push("zone-unavailable")
    if (row.massKg === null) reasons.push("mass-unavailable")
    if (row.slots === null) reasons.push("slots-unavailable")
    let assigned: typeof units[number] | undefined
    if (reasons.length === 0) {
      assigned = units.find((unit) => unit.allowedZoneIds !== null && unit.allowedZoneIds.includes(row.zoneId!) && unit.remainingMassKg !== null && unit.remainingSlots !== null && row.massKg!.upper <= unit.remainingMassKg && row.slots! <= unit.remainingSlots)
      if (assigned) {
        assigned.remainingMassKg! -= row.massKg!.upper; assigned.remainingSlots! -= row.slots!
        assigned.allocatedContainerIds.push(row.id)
      } else reasons.push("no-supplied-unit-with-established-remaining-capacity")
    }
    return { containerId: row.id, unitId: assigned?.id ?? null, disposition: assigned ? "ALLOCATED_CANDIDATE" as const : "UNASSIGNED" as const, reasons, sourceObservationIds: [...row.sourceObservationIds].sort() }
  })
  return receipt(input, "logistics.terminal-allocation.receipt.v1", {
    dispositions, units, assignedContainerIds: dispositions.filter((row) => row.unitId !== null).map((row) => row.containerId),
    unassignedContainerIds: dispositions.filter((row) => row.unitId === null).map((row) => row.containerId),
    partial: dispositions.length === 0 || dispositions.some((row) => row.unitId === null) || units.some((unit) => unit.allowedZoneIds === null || unit.massCapacityKg === null || unit.slotCapacity === null),
    algorithm: "container-id-then-unit-id-first-fit-upper-mass-bound" as const, stabilityEstablished: false,
    limitations: ["Every supplied container has one disposition; overflow is retained as unassigned. This bounded greedy plan is not an optimizer or an infeasibility proof.", "Only declared gross mass, abstract slots and destination compatibility are checked. No vessel stability, axle loads, geometry, reefer supply, hazardous segregation, lashing, route legality or clearance is established.", "Simulation capacities and game payouts are never promoted to physical capacity, executable rates or commercial actuals. Allocation is a planning projection only."],
  })
}

function receipt<T extends object>(input: Context, contract: string, result: T) {
  const body = {
    contract, tenantId: input.tenantId, assessmentId: input.assessmentId, asOf: input.asOf, evidenceMode: input.evidenceMode,
    inputDigest: `sha256:${hashCanonical(input)}`, sourceObservationIds: [...input.inputObservationIds].sort(),
    standing: "UNADMITTED" as const, authoritative: false as const, executionAuthorized: false as const,
    sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, ...result,
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}
function context(value: Context, extra: string[]) {
  exact(value, ["contract", "tenantId", "assessmentId", "asOf", "inputObservationIds", "evidenceMode", ...extra])
  id(value.tenantId); id(value.assessmentId); instant(value.asOf); identifiers(value.inputObservationIds, 1024)
  if (!["recorded", "simulated"].includes(value.evidenceMode)) fail("evidence-mode")
}
function source(value: Sourced, union: string[]) { identifiers(value.sourceObservationIds, 64); if (value.sourceObservationIds.length === 0) fail("missing-source"); union.push(...value.sourceObservationIds) }
function lineage(input: Context, sources: string[]) { const union = new Set(sources); if (union.size !== input.inputObservationIds.length || input.inputObservationIds.some((value) => !union.has(value))) fail("lineage") }
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("object")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(descriptors, key)) || Object.values(descriptors).some((entry) => !("value" in entry) || !entry.enumerable)) fail("fields")
}
function array(value: unknown, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) fail("array")
  for (let i = 0; i < value.length; i++) { const d = Object.getOwnPropertyDescriptor(value, String(i)); if (!d || !("value" in d) || !d.enumerable) fail("array-element") }
}
function identifiers(value: unknown, max: number): asserts value is string[] { array(value, max); value.forEach(id); if (new Set(value).size !== value.length) fail("duplicate-identifier") }
function uniqueIds(value: { id: string }[]) { if (new Set(value.map((row) => { exactIdShape(row); return row.id })).size !== value.length) fail("duplicate-row") }
function exactIdShape(value: unknown): asserts value is { id: string } { if (!value || typeof value !== "object" || !Object.hasOwn(value, "id")) fail("row"); const descriptor = Object.getOwnPropertyDescriptor(value, "id"); if (!descriptor || !("value" in descriptor)) fail("row-id"); id(descriptor.value) }
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identifier") }
function finite(value: unknown, max: number): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) fail("number") }
function integer(value: unknown, max: number): asserts value is number { finite(value, max); if (!Number.isSafeInteger(value)) fail("integer") }
function instant(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("timestamp")
  const ms = Date.parse(value); if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) fail("timestamp")
  return ms
}
function compare(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0 }
function fail(reason: string): never { throw new FoundationError("freight-portfolio-invalid", `Invalid freight portfolio request: ${reason}.`) }
