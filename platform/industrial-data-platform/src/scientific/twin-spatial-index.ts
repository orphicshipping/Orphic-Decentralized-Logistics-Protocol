import { FoundationError, hashCanonical } from "../foundation/canonical"

export const TWIN_SPATIAL_TRANSFORMATIONS = {
  "twin.spatial-neighborhood": { version: "twin.spatial-neighborhood.v1", entrypoint: "src/scientific/twin-spatial-index.ts", inputSchema: "twin.spatial-neighborhood.request.v1", outputSchema: "twin.spatial-neighborhood.receipt.v1" },
} as const

export type TwinSpatialPoint = {
  id: string
  entityId: string
  positionM: readonly (number | null)[]
  observedAt: string
  recordedAt: string
  partial: boolean
  conflictsWith: readonly string[]
  source: { tenantId: string; observationId: string; observationDigest: string }
}
export type TwinSpatialRequest = {
  contract: "twin.spatial-neighborhood.request.v1"
  tenantId: string
  indexId: string
  inputObservationIds: readonly string[]
  frame: { id: string; dimensions: 2 | 3; unit: "m" }
  asOf: string
  maxAgeMs: number
  partial: boolean
  originM: readonly number[]
  points: readonly TwinSpatialPoint[]
  queries: readonly { id: string; centerM: readonly number[]; radiusM: number; limit: number }[]
}
type Match = { id: string; entityId: string; distanceM: number; positionM: number[]; localPositionM: number[]; partial: boolean; conflictsWith: string[]; source: TwinSpatialPoint["source"] }
export type TwinSpatialReceipt = {
  contract: "twin.spatial-neighborhood.receipt.v1"
  tenantId: string
  indexId: string
  inputDigest: string
  frame: TwinSpatialRequest["frame"]
  originM: number[]
  asOf: string
  maxAgeMs: number
  method: "bounded-balanced-kd-tree-euclidean-radius"
  indexedCount: number
  excluded: { id: string; reasons: string[]; source: TwinSpatialPoint["source"] }[]
  queries: { id: string; matches: Match[]; totalMatches: number; truncated: boolean; visitedNodes: number }[]
  partial: boolean
  standing: "UNADMITTED"
  authoritative: false
  sourceObservationIds: string[]
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  physicalCoverageEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}
type Node = { point: TwinSpatialPoint; axis: number; left: Node | null; right: Node | null }

/** A disposable view of supplied observations, never an entity-state authority. */
export function queryTwinNeighborhood(request: TwinSpatialRequest): TwinSpatialReceipt {
  validate(request)
  const asOf = Date.parse(request.asOf)
  const excluded: TwinSpatialReceipt["excluded"] = []
  const eligible: TwinSpatialPoint[] = []
  for (const point of request.points) {
    const reasons: string[] = []
    if (point.positionM.some((n) => n === null)) reasons.push("coordinate-unobserved")
    if (Date.parse(point.recordedAt) > asOf) reasons.push("not-yet-recorded")
    if (Date.parse(point.observedAt) > Date.parse(point.recordedAt)) reasons.push("observation-after-recording-time")
    if (Date.parse(point.observedAt) > asOf) reasons.push("future-observation")
    if (asOf - Date.parse(point.observedAt) > request.maxAgeMs) reasons.push("observation-stale")
    if (reasons.length) excluded.push({ id: point.id, reasons, source: { ...point.source } })
    else eligible.push(point)
  }
  const root = build(eligible, request.frame.dimensions)
  const queries = request.queries.map((query) => {
    const found: { point: TwinSpatialPoint; distanceM: number }[] = []
    let visitedNodes = 0
    function visit(node: Node | null): void {
      if (!node) return
      visitedNodes++
      const position = node.point.positionM as readonly number[]
      const distanceM = Math.hypot(...position.map((n, i) => n - query.centerM[i]!))
      if (distanceM <= query.radiusM) found.push({ point: node.point, distanceM })
      const offset = query.centerM[node.axis]! - position[node.axis]!
      visit(offset <= 0 ? node.left : node.right)
      // Inclusive split boundaries preserve coincident points and zero-radius queries.
      if (Math.abs(offset) <= query.radiusM) visit(offset <= 0 ? node.right : node.left)
    }
    visit(root)
    found.sort((a, b) => a.distanceM - b.distanceM || compare(a.point.id, b.point.id))
    return {
      id: query.id, totalMatches: found.length, truncated: found.length > query.limit, visitedNodes,
      matches: found.slice(0, query.limit).map(({ point, distanceM }): Match => ({
        id: point.id, entityId: point.entityId, distanceM, positionM: [...point.positionM] as number[],
        localPositionM: point.positionM.map((n, i) => n! - request.originM[i]!),
        partial: point.partial || point.conflictsWith.length > 0,
        conflictsWith: [...point.conflictsWith], source: { ...point.source },
      })),
    }
  })
  const body: Omit<TwinSpatialReceipt, "contentDigest"> = {
    contract: "twin.spatial-neighborhood.receipt.v1", tenantId: request.tenantId, indexId: request.indexId,
    inputDigest: `sha256:${hashCanonical(request)}`, frame: { ...request.frame }, originM: [...request.originM],
    asOf: request.asOf, maxAgeMs: request.maxAgeMs, method: "bounded-balanced-kd-tree-euclidean-radius",
    indexedCount: eligible.length, excluded, queries,
    partial: request.partial || excluded.length > 0 || eligible.some((p) => p.partial || p.conflictsWith.length > 0) || queries.some((q) => q.truncated),
    standing: "UNADMITTED", authoritative: false, sourceObservationIds: [...request.inputObservationIds].sort(), sourceLinkage: "DECLARED_REFERENCES",
    measurementSupportEstablished: false, physicalCoverageEstablished: false, executionAuthorized: false,
    limitations: [
      "Distances use the declared Cartesian metre frame in binary64. No geodesic, CRS conversion, physical separation bound or collision clearance is established.",
      "Conflicting observations and repeated entities coexist as distinct points; this view selects no canonical entity state. Missing coordinates remain excluded with source references.",
      "As-of and age filters apply only to supplied observation timestamps. They do not reconstruct ledger history or establish acquisition completeness.",
      "Local coordinates subtract the declared origin without float32 conversion. A renderer must bind the same frame, origin and receipt digest; no floating-origin mutation changes evidence.",
      "References are declared, not authenticated here. Retained source validation, tenant access, computation admission and read custody remain with existing services.",
      "At most 4096 points, 32 queries and 256 returned matches per query are accepted. Total matches and truncation remain explicit; no complete physical coverage is inferred from an empty result.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function build(points: readonly TwinSpatialPoint[], dimensions: number, depth = 0): Node | null {
  if (!points.length) return null
  const axis = depth % dimensions
  const sorted = [...points].sort((a, b) => a.positionM[axis]! - b.positionM[axis]! || compare(a.id, b.id))
  const middle = Math.floor(sorted.length / 2)
  return { point: sorted[middle]!, axis, left: build(sorted.slice(0, middle), dimensions, depth + 1), right: build(sorted.slice(middle + 1), dimensions, depth + 1) }
}
function validate(request: TwinSpatialRequest): void {
  exact(request, ["contract", "tenantId", "indexId", "inputObservationIds", "frame", "asOf", "maxAgeMs", "partial", "originM", "points", "queries"])
  if (request.contract !== "twin.spatial-neighborhood.request.v1" || !id(request.tenantId) || !id(request.indexId)) fail("A tenant-bound v1 spatial neighborhood identity is required.")
  exact(request.frame, ["id", "dimensions", "unit"])
  if (!id(request.frame.id) || ![2, 3].includes(request.frame.dimensions) || request.frame.unit !== "m") fail("Declare a 2D or 3D Cartesian metre frame.")
  timestamp(request.asOf)
  if (!Number.isSafeInteger(request.maxAgeMs) || request.maxAgeMs < 0 || request.maxAgeMs > 86_400_000 || typeof request.partial !== "boolean") fail("Declare a bounded age policy and partiality.")
  vector(request.originM, request.frame.dimensions, false)
  dense(request.points, 0, 4096); dense(request.queries, 1, 32)
  dense(request.inputObservationIds, 0, 1000)
  if (request.inputObservationIds.some((value) => !sourceId(value)) || new Set(request.inputObservationIds).size !== request.inputObservationIds.length) fail("Require distinct bounded observation identities.")
  const pointIds = new Set<string>(), queryIds = new Set<string>(), sourceDigests = new Map<string, string>()
  for (const point of request.points) {
    exact(point, ["id", "entityId", "positionM", "observedAt", "recordedAt", "partial", "conflictsWith", "source"])
    if (!id(point.id) || !id(point.entityId) || pointIds.has(point.id) || typeof point.partial !== "boolean") fail("Point identities must be unique and partiality explicit.")
    pointIds.add(point.id)
    vector(point.positionM, request.frame.dimensions, true)
    timestamp(point.observedAt); timestamp(point.recordedAt)
    dense(point.conflictsWith, 0, 32)
    if (point.conflictsWith.some((v) => !id(v) || v === point.id) || new Set(point.conflictsWith).size !== point.conflictsWith.length) fail("Declare distinct conflict references.")
    exact(point.source, ["tenantId", "observationId", "observationDigest"])
    if (point.source.tenantId !== request.tenantId || !sourceId(point.source.observationId) || typeof point.source.observationDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(point.source.observationDigest)) fail("Each point needs a same-tenant source reference and SHA-256 digest.")
    const prior = sourceDigests.get(point.source.observationId)
    if (prior !== undefined && prior !== point.source.observationDigest) fail("One immutable observation identity cannot name conflicting source digests.")
    sourceDigests.set(point.source.observationId, point.source.observationDigest)
  }
  if (sourceDigests.size !== request.inputObservationIds.length || request.inputObservationIds.some((value) => !sourceDigests.has(value))) fail("Inputs must equal the complete point-source union, including excluded observations.")
  for (const query of request.queries) {
    exact(query, ["id", "centerM", "radiusM", "limit"])
    if (!id(query.id) || queryIds.has(query.id)) fail("Query identities must be unique.")
    queryIds.add(query.id); vector(query.centerM, request.frame.dimensions, false)
    if (typeof query.radiusM !== "number" || !Number.isFinite(query.radiusM) || query.radiusM < 0 || query.radiusM > 2_000_000_000 || !Number.isInteger(query.limit) || query.limit < 1 || query.limit > 256) fail("Query radius and output limit exceed the bounded contract.")
  }
}
function vector(value: readonly (number | null)[], dimensions: number, nullable: boolean): void {
  dense(value, dimensions, dimensions)
  if (value.some((n) => !(nullable && n === null) && (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 1_000_000_000))) fail("Coordinates must be finite bounded Cartesian metres or explicitly null.")
}
function dense(value: unknown, minimum: number, maximum: number): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum || Reflect.ownKeys(value).length !== value.length + 1) fail("Require a bounded dense JSON array.")
  for (let i = 0; i < value.length; i++) if (!Object.getOwnPropertyDescriptor(value, String(i))?.enumerable || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, String(i))!, "value")) fail("Array accessors and holes are unsupported.")
}
function exact(value: unknown, keys: string[]): void {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Reflect.ownKeys(value).length !== keys.length) fail("Require an exact plain JSON object.")
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) fail("Unknown, missing or accessor fields are unsupported.")
  }
}
function id(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value) }
function sourceId(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) }
function timestamp(value: unknown): void {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Require canonical millisecond UTC timestamps.")
}
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function fail(message: string): never { throw new FoundationError("twin-spatial-index-invalid", message) }
