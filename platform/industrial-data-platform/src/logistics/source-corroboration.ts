import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const SOURCE_CORROBORATION_TRANSFORMATIONS = {
  "evidence.source-corroboration": { version: "evidence.source-corroboration.v1", entrypoint: "src/logistics/source-corroboration.ts", inputSchema: "evidence.source-corroboration.request.v1", outputSchema: "evidence.source-corroboration.receipt.v1" },
} as const

type Asset = { kind: "VESSEL" | "FACILITY" | "CORRIDOR" | "REFERENCE_STATION" | "REGION"; id: string }
export type CorroborationLineageNode = { id: string; upstreamIds: string[]; upstreamComplete: boolean; sourceObservationIds: string[] }
export type CorroborationReading = {
  id: string; lineageNodeId: string; kind: "DIRECT" | "CONTEXT"
  quantity: string | null; unit: string | null; asset: Asset | null; frame: string | null; spatialSupport: string | null
  interval: { startAt: string; endAt: string } | null; availableAt: string
  value?: { lower: number; upper: number } | null
  partial: boolean; conflictsWith: string[]; sourceObservationIds: string[]
}
export type SourceCorroborationRequest = {
  contract: "evidence.source-corroboration.request.v1"; tenantId: string; assessmentId: string; asOf: string
  inputObservationIds: string[]
  data: { maxAgeSeconds: number; lineage: CorroborationLineageNode[]; observations: CorroborationReading[] }
}
type Row = Record<string, unknown>
type Ancestry = { nodes: Set<string>; sources: Set<string>; missing: Set<string>; complete: boolean }
const OPERATION = "evidence.source-corroboration"
const ASSET_KINDS = ["VESSEL", "FACILITY", "CORRIDOR", "REFERENCE_STATION", "REGION"]
const READING_FIELDS = ["id", "lineageNodeId", "kind", "quantity", "unit", "asset", "frame", "spatialSupport", "interval", "availableAt", "partial", "conflictsWith", "sourceObservationIds"]

/** Compare only supplied declared support. No acquisition, averaging, source
 * admission, calibrated confidence, causal attribution or physical action. */
export function executeSourceCorroboration(id: string, payload: unknown) {
  if (id !== OPERATION) fail("Unknown corroboration operation.")
  inspect(payload, 60 * 1024)
  const request = object(payload)
  exact(request, ["contract", "tenantId", "assessmentId", "asOf", "inputObservationIds", "data"])
  if (request.contract !== `${OPERATION}.request.v1`) fail("Exact corroboration request contract required.")
  const tenantId = identity(request.tenantId), assessmentId = identity(request.assessmentId), asOf = timestamp(request.asOf)
  const inputIds = identities(request.inputObservationIds, 0, 512), data = object(request.data)
  exact(data, ["maxAgeSeconds", "lineage", "observations"])
  if (!Number.isSafeInteger(data.maxAgeSeconds) || Number(data.maxAgeSeconds) < 0 || Number(data.maxAgeSeconds) > 31_536_000) fail("Explicit max age must be an integer from0 to31536000 seconds.")
  const maxAgeMs = Number(data.maxAgeSeconds) * 1000, sourceIds = new Set<string>()
  const nodes = new Map<string, CorroborationLineageNode>()
  let edges = 0
  for (const raw of array(data.lineage, 0, 128)) {
    const node = object(raw); exact(node, ["id", "upstreamIds", "upstreamComplete", "sourceObservationIds"])
    const nodeId = identity(node.id)
    if (nodes.has(nodeId)) fail("Duplicate lineage node identity.")
    const upstreamIds = identities(node.upstreamIds, 0, 128), refs = references(node.sourceObservationIds, sourceIds)
    edges += upstreamIds.length
    if (edges > 256) fail("Lineage exceeds256 edges.")
    nodes.set(nodeId, { id: nodeId, upstreamIds, upstreamComplete: bool(node.upstreamComplete), sourceObservationIds: refs })
  }
  const visited = new Map<string, Ancestry>(), active = new Set<string>()
  function ancestry(nodeId: string): Ancestry {
    const cached = visited.get(nodeId)
    if (cached) return cached
    if (active.has(nodeId)) fail("Lineage cycles are not accepted.")
    const node = nodes.get(nodeId), result: Ancestry = { nodes: new Set([nodeId]), sources: new Set(node?.sourceObservationIds ?? []), missing: new Set(), complete: node?.upstreamComplete === true }
    if (!node) result.missing.add(nodeId)
    else {
      active.add(nodeId)
      for (const parent of node.upstreamIds) {
        const upstream = ancestry(parent)
        for (const item of upstream.nodes) result.nodes.add(item)
        for (const item of upstream.sources) result.sources.add(item)
        for (const item of upstream.missing) result.missing.add(item)
        result.complete &&= upstream.complete
      }
      active.delete(nodeId)
    }
    visited.set(nodeId, result)
    return result
  }
  // Validate structural cycles even in supplied graph components with no reading.
  for (const nodeId of nodes.keys()) ancestry(nodeId)
  const seenReadings = new Set<string>()
  const records = array(data.observations, 0, 64).map(raw => {
    const reading = object(raw)
    exact(reading, [...READING_FIELDS, ...(Object.hasOwn(reading, "value") ? ["value"] : [])])
    const readingId = identity(reading.id)
    if (seenReadings.has(readingId)) fail("Duplicate reading identity.")
    seenReadings.add(readingId)
    const lineageNodeId = identity(reading.lineageNodeId)
    if (reading.kind !== "DIRECT" && reading.kind !== "CONTEXT") fail("Reading kind must distinguish direct readings from context.")
    for (const key of ["quantity", "unit", "frame", "spatialSupport"]) if (reading[key] !== null) token(reading[key])
    if (reading.asset !== null) {
      const asset = object(reading.asset); exact(asset, ["kind", "id"]); identity(asset.id)
      if (!ASSET_KINDS.includes(String(asset.kind))) fail("Only declared vessel, facility, corridor, reference-station or region assets are accepted; no person/crew fields.")
    }
    const available = timestamp(reading.availableAt), partial = bool(reading.partial)
    references(reading.sourceObservationIds, sourceIds)
    for (const ref of identities(reading.conflictsWith, 0, 64)) sourceIds.add(ref)
    let end: number | null = null
    if (reading.interval !== null) {
      const interval = object(reading.interval); exact(interval, ["startAt", "endAt"])
      const start = timestamp(interval.startAt); end = timestamp(interval.endAt)
      if (start > end) fail("Observation interval is reversed.")
    }
    if (Object.hasOwn(reading, "value") && reading.value !== null) {
      const value = object(reading.value); exact(value, ["lower", "upper"])
      finite(value.lower); finite(value.upper)
      if (Number(value.lower) > Number(value.upper)) fail("Reported value bounds are reversed.")
    }
    const support = ancestry(lineageNodeId), reasons: string[] = []
    if (partial) reasons.push("SOURCE_DECLARED_PARTIAL")
    if ((reading.conflictsWith as string[]).length > 0) reasons.push("DECLARED_SOURCE_CONFLICT")
    if (!support.complete) reasons.push("UPSTREAM_LINEAGE_UNKNOWN_OR_INCOMPLETE")
    if (!Object.hasOwn(reading, "value")) reasons.push("VALUE_ABSENT")
    else if (reading.value === null) reasons.push("VALUE_UNKNOWN")
    if (reading.kind === "CONTEXT") reasons.push("CONTEXT_ONLY")
    if ([reading.quantity, reading.unit, reading.asset, reading.frame, reading.spatialSupport].some(value => value === null)) reasons.push("DECLARED_SPATIAL_QUANTITY_SUPPORT_UNKNOWN")
    if (end === null) reasons.push("TEMPORAL_SUPPORT_UNKNOWN")
    else {
      if (end > available) reasons.push("UNRECONCILED_CLOCK_ORDER")
      if (asOf - end > maxAgeMs) reasons.push("STALE_UNDER_DECLARED_POLICY")
    }
    if (available > asOf) reasons.push("NOT_AVAILABLE_AS_OF")
    const excluding = reasons.filter(reason => !["SOURCE_DECLARED_PARTIAL", "DECLARED_SOURCE_CONFLICT", "UPSTREAM_LINEAGE_UNKNOWN_OR_INCOMPLETE"].includes(reason))
    const retainedSourceRefs = new Set([...support.sources, ...(reading.sourceObservationIds as string[])])
    return { observation: structuredClone(reading) as unknown as CorroborationReading, lineageComplete: support.complete, eligibleForComparison: excluding.length === 0, reasons, support, retainedSourceRefs }
  }).sort((a, b) => compare(a.observation.id, b.observation.id))
  if (canonical(inputIds) !== canonical([...sourceIds].sort())) fail("Input observation references must equal all lineage, reading and declared conflict source references.")

  const parents = records.map((_, index) => index)
  const find = (n: number): number => parents[n] === n ? n : (parents[n] = find(parents[n]))
  for (let a = 0; a < records.length; a++) for (let b = a + 1; b < records.length; b++) {
    if ([...records[a].support.nodes].some(node => records[b].support.nodes.has(node)) || [...records[a].retainedSourceRefs].some(ref => records[b].retainedSourceRefs.has(ref))) parents[find(b)] = find(a)
  }
  const grouped = new Map<number, typeof records>()
  records.forEach((record, index) => { const key = find(index); grouped.set(key, [...(grouped.get(key) ?? []), record]) })
  const dependencyGroups = [...grouped.values()].map((members, index) => ({
    id: `group-${index + 1}`, observationIds: members.map(member => member.observation.id),
    declaredAncestorIds: [...new Set(members.flatMap(member => [...member.support.nodes]))].sort(),
    missingUpstreamIds: [...new Set(members.flatMap(member => [...member.support.missing]))].sort(),
    sourceObservationIds: [...new Set(members.flatMap(member => [...member.retainedSourceRefs]))].sort(),
    lineageComplete: members.every(member => member.lineageComplete),
    eligibleObservationIds: members.filter(member => member.eligibleForComparison).map(member => member.observation.id),
  }))
  const comparisons: { left: string; right: string; status: string; reasons: string[]; sharedDeclaredAncestry: boolean }[] = []
  for (let a = 0; a < records.length; a++) for (let b = a + 1; b < records.length; b++) {
    const left = records[a], right = records[b], reasons: string[] = []
    if (!left.eligibleForComparison || !right.eligibleForComparison) reasons.push("READING_SUPPORT_OR_FRESHNESS_UNAVAILABLE")
    for (const key of ["quantity", "unit", "asset", "frame", "spatialSupport", "interval"] as const) {
      if (canonical(left.observation[key]) !== canonical(right.observation[key])) reasons.push(`DIFFERENT_${key.replace(/[A-Z]/g, character => `_${character.toLowerCase()}`).toUpperCase()}`)
    }
    let status = "NOT_DIRECTLY_COMPARABLE"
    if (!reasons.length) {
      const x = left.observation.value!, y = right.observation.value!
      status = x.upper < y.lower || y.upper < x.lower ? "DECLARED_INTERVAL_CONFLICT" : "DECLARED_INTERVALS_OVERLAP"
    }
    comparisons.push({ left: left.observation.id, right: right.observation.id, status, reasons, sharedDeclaredAncestry: find(a) === find(b) })
  }
  const unknownLineage = records.some(record => !record.lineageComplete)
  const eligibleGroups = dependencyGroups.filter(group => group.eligibleObservationIds.length > 0)
  const body = {
    contract: `${OPERATION}.receipt.v1`, tenantId, assessmentId, asOf: request.asOf, inputDigest: digest(request),
    sourceObservationIds: inputIds, standing: "UNADMITTED", authoritative: false, executionAuthorized: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    partial: records.length === 0 || records.some(record => record.reasons.length > 0) || comparisons.some(pair => pair.status !== "DECLARED_INTERVALS_OVERLAP"),
    result: {
      observations: records.map(record => ({ observation: record.observation, lineageComplete: record.lineageComplete, eligibleForComparison: record.eligibleForComparison, reasons: record.reasons })), declaredLineage: structuredClone(data.lineage), dependencyGroups, comparisons,
      suppliedReadingCount: records.length, declaredDependencyGroupCount: dependencyGroups.length,
      eligibleDeclaredGroupUpperBound: unknownLineage ? 0 : eligibleGroups.length,
      independentCountWithheld: unknownLineage, verifiedIndependentSourceCount: null, calibratedConfidence: null,
      averagedValue: null, independenceEstablished: false, sourceRegistryVerified: false, causeAttributionEstablished: false,
      assetIdentityEstablished: false, physicalActionAuthorized: false, supportConvention: "EXACT_CALLER_DECLARED_TOKENS_AND_CLOSED_UTC_INTERVAL",
      policy: { maxAgeSeconds: data.maxAgeSeconds, standing: "CALLER_DECLARED_NOT_SOURCE_FACT" },
    },
    limitations: [
      "Lineage, asset identity, quantities, units, frames, spatial support, times and bounds are supplied claims. The existing intake/queue/result services retain their authority; this method does not verify providers or admit evidence.",
      "Groups merge shared ancestors and retained source references transitively, including mirrors and renamed lineage nodes. A shared composite source artifact is conservatively one family; unresolved internal independence is not invented. Missing or incomplete upstream support withholds every independent-count contribution. Complete disjoint declared groups provide an upper bound only, never measured independence or calibrated confidence.",
      "Only direct numeric readings with exact non-null declared quantity/unit/asset/frame/spatial/time support and current availability are compared. Context proxies, different sampling windows, counts versus waits, and radar signatures versus broadcasts are not silently converted or averaged.",
      "Disjoint reported intervals create explicit structural conflict links; overlapping intervals do not prove agreement or correctness. Partial, absent, null, zero, stale and conflicting source claims remain retained rather than overwritten.",
      "No observation establishes jamming, spoofing, fault causation, road clearance, flood depth, vessel wrongdoing, crew risk, physical compatibility or dispatch permission. Vessel positions require separately validated association, registration and uncertainty before a mismatch can be established.",
    ],
  }
  inspect(body, 1024 * 1024)
  return { ...body, contentDigest: digest(body) }
}

function object(value: unknown): Row { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain JSON object required."); return value as Row }
function exact(value: Row, fields: string[]): void { if (Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) fail("Unknown or missing corroboration field.") }
function array(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Corroboration array bound exceeded."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Bounded structured identity required."); return value }
function token(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(value)) fail("Explicit bounded quantity/unit/frame/support token required."); return value }
function identities(value: unknown, min: number, max: number): string[] { const result = array(value, min, max).map(identity); if (new Set(result).size !== result.length) fail("Duplicate source or upstream reference."); return result.sort() }
function references(value: unknown, union: Set<string>): string[] { const refs = identities(value, 1, 64); refs.forEach(ref => union.add(ref)); return refs }
function bool(value: unknown): boolean { if (typeof value !== "boolean") fail("Explicit boolean required."); return value }
function finite(value: unknown): void { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e100 || Object.is(value, -0)) fail("Finite bounded numeric reading required; no negative-zero coercion.") }
function timestamp(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Canonical UTC ISO timestamp with milliseconds required."); return Date.parse(value) }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("source-corroboration-invalid", message) }
function inspect(value: unknown, maximum: number): void {
  let count = 0; const active = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++count > 32768 || depth > 24) fail("Corroboration JSON node/depth bound exceeded.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { finite(item); return }
    if (typeof item === "string") { if (item.length > 2048) fail("Corroboration text bound exceeded."); return }
    if (!item || typeof item !== "object" || active.has(item)) fail("Only finite acyclic JSON is accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(descriptors).some(descriptor => !Object.hasOwn(descriptor, "value"))) fail("JSON accessors and symbols are prohibited.")
    if (Array.isArray(item)) { if (Object.getPrototypeOf(item) !== Array.prototype || Object.keys(item).length !== item.length || Object.getOwnPropertyNames(item).length !== item.length + 1) fail("Dense plain JSON arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.keys(item).length !== Object.getOwnPropertyNames(item).length) fail("Plain enumerable JSON objects required.")
    for (const key of Object.keys(descriptors)) if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe JSON key.")
    active.add(item); for (const child of Object.values(item)) visit(child, depth + 1); active.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > maximum) fail("Corroboration byte bound exceeded.")
}
