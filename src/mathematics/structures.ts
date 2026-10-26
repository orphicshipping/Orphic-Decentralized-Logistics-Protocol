import { FoundationError, canonical, hashCanonical, sha256 } from "../foundation/canonical"
import { compose, declareArrow, identityArrow, type Arrow, type TypeObject } from "./contract"

export const TYPES = {
  bytes: type("bytes", "opaque-bytes", null, "acquisition-failed", null),
  retained: type("retained", "content-digest", null, "acquisition-failed", null),
  parsed: type("parsed", "native-fields", null, "parse-failed", null),
  observation: type("observation", "observation.normalized", null, "contract", null),
  refusal: type("refusal", "admission.refusal", null, "admission-refused", null),
  ledgerHead: type("ledger-head", "journal", null, "stale-index", null),
  index: type("index", "projection", null, "stale-index", null),
  text: type("text", "text", null, "text", null),
  price: type("price", "decimal", "USD per gallon", "quarantine", null),
  length: type("length", "decimal", "metre", "quarantine", null),
  geodeticLonLat: type("geodetic", "epsg:4326", "degree", "coordinate-missing", "lon,lat"),
  geodeticLatLon: type("geodetic", "epsg:4326", "degree", "coordinate-missing", "lat,lon"),
  projected: type("projected", "epsg:3857", "metre", "coordinate-missing", "easting,northing"),
} as const

function type(
  id: string,
  schema: string,
  unit: string | null,
  failure: string,
  axisOrder: string | null,
): TypeObject {
  const quantity: TypeObject["unit"] =
    unit === "metre"
      ? { dimension: "length", unit: "metre" }
      : unit === "USD per gallon"
        ? { dimension: "currency-per-volume", unit: "USD per gallon" }
        : unit === "degree"
          ? { dimension: "angle", unit: "degree" }
          : { dimension: "none" }
  const crs: TypeObject["crs"] =
    axisOrder === "lon,lat"
      ? {
          system: "EPSG:4326",
          axes: ["longitude", "latitude"],
          convention: "adapter-longitude-then-latitude",
          epsgAxisOrderClaimed: false,
        }
      : axisOrder === "lat,lon"
        ? {
            system: "EPSG:4326",
            axes: ["latitude", "longitude"],
            convention: "latitude-then-longitude",
            epsgAxisOrderClaimed: false,
          }
        : axisOrder === "easting,northing"
          ? {
              system: "EPSG:3857",
              axes: ["easting", "northing"],
              convention: "projected-metres",
              epsgAxisOrderClaimed: false,
            }
          : null
  return {
    id,
    version: "v1",
    schema: { name: schema, version: "v1" },
    unit: quantity,
    scope: { kind: "workspace" },
    failure: { code: failure },
    crs,
  }
}

export type Retained = { digest: string; bytes: Buffer }
export type ParsedFields = { digest: string; fields: Record<string, string>; dropped: string[] }
export type ObservationView = {
  id: string
  digest: string
  standing: "UNADMITTED"
  scientificAuthority: false
  fields: Record<string, string>
}
export type RefusalView = {
  observationId: string
  digest: string
  disposition: "REFUSED"
  scientificAuthority: false
  releaseEligible: false
}
export type IndexView = { authoritative: false; observationIds: string[] }

export const retainBytes: Arrow<Buffer, Retained> = declareArrow({
  id: "retain-bytes",
  version: "v1",
  domain: TYPES.bytes,
  codomain: TYPES.retained,
  accepts: "The original input bytes.",
  changes: ["storage-address"],
  preserves: ["content-digest", "byte-identity"],
  validWhen: "The stored digest equals the digest of the original bytes.",
  failure: [{ code: "acquisition-failed", when: "The bytes were not retained." }],
  provenance: { entity: "retained-bytes", activity: "retain", agent: "acquisition-worker" },
  invertible: true,
  lossy: false,
  apply: (bytes) => ({ digest: sha256(bytes), bytes }),
})

export const parseFields: Arrow<Retained, ParsedFields> = declareArrow({
  id: "parse-fields",
  version: "v1",
  domain: TYPES.retained,
  codomain: TYPES.parsed,
  accepts: "Retained JSON object bytes. Unknown keys are dropped.",
  changes: ["field-selection"],
  preserves: ["content-digest"],
  validWhen: "The parsed value still cites the retained digest. Dropped keys are listed.",
  failure: [{ code: "parse-failed", when: "The bytes are not a JSON object." }],
  provenance: { entity: "parsed-fields", activity: "parse", agent: "parser.portfolio.v1" },
  invertible: false,
  lossy: true,
  apply: (retained) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(retained.bytes.toString("utf8"))
    } catch {
      throw new FoundationError("parse-failed", "The retained bytes are not JSON.")
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new FoundationError("parse-failed", "The retained bytes are not a JSON object.")
    }
    const record = parsed as Record<string, unknown>
    const fields: Record<string, string> = {}
    const dropped: string[] = []
    for (const [key, value] of Object.entries(record)) {
      if (key === "note" || value === undefined) {
        dropped.push(key)
        continue
      }
      fields[key] = String(value)
    }
    return { digest: retained.digest, fields, dropped }
  },
})

export const normalizeFields: Arrow<ParsedFields, ObservationView> = declareArrow({
  id: "normalize-fields",
  version: "v1",
  domain: TYPES.parsed,
  codomain: TYPES.observation,
  accepts: "Parsed fields that still cite a retained digest.",
  changes: ["standing"],
  preserves: ["content-digest", "unadmitted-standing"],
  validWhen: "The observation is unadmitted and claims no scientific authority.",
  failure: [{ code: "contract", when: "The digest or the standing is missing." }],
  provenance: { entity: "observation", activity: "normalize", agent: "parser.portfolio.v1" },
  invertible: false,
  lossy: false,
  apply: (parsed) => ({
    id: `obs-${parsed.digest.slice(0, 12)}`,
    digest: parsed.digest,
    standing: "UNADMITTED",
    scientificAuthority: false,
    fields: parsed.fields,
  }),
})

export const refuseAdmission: Arrow<ObservationView, RefusalView> = declareArrow({
  id: "refuse-admission",
  version: "v1",
  domain: TYPES.observation,
  codomain: TYPES.refusal,
  accepts: "An unadmitted observation.",
  changes: ["admission-record"],
  preserves: ["unadmitted-standing", "content-digest"],
  validWhen: "The refusal names the observation and does not release it.",
  failure: [{ code: "ncp-cannot-admit", when: "Execution tries to admit its own output." }],
  provenance: { entity: "admission-refusal", activity: "refuse-admission", agent: "qualification-operator" },
  invertible: false,
  lossy: false,
  apply: (observation) => {
    if (observation.standing !== "UNADMITTED" || observation.scientificAuthority !== false) {
      throw new FoundationError("ncp-cannot-admit", "Normalization cannot authorize the observation.")
    }
    return {
      observationId: observation.id,
      digest: observation.digest,
      disposition: "REFUSED",
      scientificAuthority: false,
      releaseEligible: false,
    }
  },
})

export const readIndex: Arrow<{ head: string; unadmittedIds: string[] }, IndexView> = declareArrow({
  id: "read-index",
  version: "v1",
  domain: TYPES.ledgerHead,
  codomain: TYPES.index,
  accepts: "A ledger head and the ids of observations that were not admitted.",
  changes: ["view"],
  preserves: ["unadmitted-standing"],
  validWhen: "The view lists those ids and marks itself non-authoritative.",
  failure: [{ code: "stale-index", when: "The index is behind the ledger head or a publication is open." }],
  provenance: { entity: "index-view", activity: "project", agent: "projection" },
  invertible: false,
  lossy: true,
  apply: (input) => ({ authoritative: false, observationIds: [...input.unadmittedIds] }),
})

export const textIdentity: Arrow<string, string> = declareArrow({
  ...identityArrow<string>(TYPES.text),
  preserves: ["text-type", "value", "case"],
})

export const trimText: Arrow<string, string> = declareArrow({
  id: "trim",
  version: "v1",
  domain: TYPES.text,
  codomain: TYPES.text,
  accepts: "Text.",
  changes: ["outer-whitespace"],
  preserves: ["text-type", "case"],
  validWhen: "The result is the same text without outer whitespace.",
  failure: [{ code: "text", when: "The input is not text." }],
  provenance: { entity: "text", activity: "trim", agent: "platform" },
  invertible: false,
  lossy: true,
  apply: (input) => input.trim(),
})

export const lowerText: Arrow<string, string> = declareArrow({
  id: "lower",
  version: "v1",
  domain: TYPES.text,
  codomain: TYPES.text,
  accepts: "Text.",
  changes: ["case"],
  preserves: ["text-type"],
  validWhen: "The result is the lowercase form.",
  failure: [{ code: "text", when: "The input is not text." }],
  provenance: { entity: "text", activity: "lower", agent: "platform" },
  invertible: false,
  lossy: true,
  apply: (input) => input.toLowerCase(),
})

export const markText: Arrow<string, string> = declareArrow({
  id: "mark",
  version: "v1",
  domain: TYPES.text,
  codomain: TYPES.text,
  accepts: "Text.",
  changes: ["affix"],
  preserves: ["text-type", "case"],
  validWhen: "The result adds a fixed mark.",
  failure: [{ code: "text", when: "The input is not text." }],
  provenance: { entity: "text", activity: "mark", agent: "platform" },
  invertible: true,
  lossy: false,
  apply: (input) => `«${input}»`,
})

export const scalePrice: Arrow<number, number> = declareArrow({
  id: "scale-price",
  version: "v1",
  domain: TYPES.price,
  codomain: TYPES.price,
  accepts: "A decimal price in USD per gallon.",
  changes: ["magnitude"],
  preserves: ["unit"],
  validWhen: "The unit remains USD per gallon.",
  failure: [{ code: "quarantine", when: "The value is not a price in that unit." }],
  provenance: { entity: "price", activity: "scale", agent: "platform" },
  invertible: true,
  lossy: false,
  apply: (input) => input * 2,
})

export const scaleLength: Arrow<number, number> = declareArrow({
  id: "scale-length",
  version: "v1",
  domain: TYPES.length,
  codomain: TYPES.length,
  accepts: "A length in metres.",
  changes: ["magnitude"],
  preserves: ["unit"],
  validWhen: "The unit remains metres.",
  failure: [{ code: "quarantine", when: "The value is not a length in metres." }],
  provenance: { entity: "length", activity: "scale", agent: "platform" },
  invertible: true,
  lossy: false,
  apply: (input) => input * 2,
})

export function pipeline() {
  return compose(retainBytes, compose(parseFields, normalizeFields))
}

export type AcquisitionProgress = {
  budget: number
  state: "ready" | "failed" | "published" | "blocked" | "budget-exhausted"
  fetched: boolean
  authority: false
  digest: string | null
}

export type AcquisitionEvent =
  | { kind: "blocked" }
  | { kind: "failure" }
  | { kind: "retained"; digest: string }

export function ready(budget: number): AcquisitionProgress {
  return { budget, state: "ready", fetched: false, authority: false, digest: null }
}

export function rank(state: AcquisitionProgress): number {
  const terminal = state.state === "published" || state.state === "blocked" || state.state === "budget-exhausted"
  return state.budget * 2 + (terminal ? 0 : 1)
}

export function stepAcquisition(state: AcquisitionProgress, event: AcquisitionEvent): AcquisitionProgress {
  if (state.state === "published" || state.state === "blocked" || state.state === "budget-exhausted") return state
  if (event.kind === "blocked") {
    return { ...state, state: "blocked", fetched: false, authority: false }
  }
  if (event.kind === "failure") {
    if (state.budget <= 0) return { ...state, state: "budget-exhausted", authority: false }
    const budget = state.budget - 1
    return {
      ...state,
      budget,
      state: budget === 0 ? "budget-exhausted" : "failed",
      authority: false,
    }
  }
  return { ...state, state: "published", fetched: true, digest: event.digest, authority: false }
}

export function progressUnder(conditions: { eligible: boolean; bytes: boolean; budget: number }): AcquisitionProgress {
  const state = ready(conditions.budget)
  if (!conditions.eligible) return stepAcquisition(state, { kind: "blocked" })
  if (!conditions.bytes) return stepAcquisition(state, { kind: "failure" })
  return stepAcquisition(state, { kind: "retained", digest: "sha256:present" })
}

export function permute<T>(items: readonly T[], permutation: readonly number[]): T[] {
  if (permutation.length !== items.length || new Set(permutation).size !== items.length) {
    throw new FoundationError("group", "A permutation must use each position once.")
  }
  if (permutation.some((index) => index < 0 || index >= items.length)) {
    throw new FoundationError("group", "A permutation index is outside the batch.")
  }
  return permutation.map((index) => items[index] as T)
}

export function invertPermutation(permutation: readonly number[]): number[] {
  const inverse = Array.from({ length: permutation.length }, () => -1)
  permutation.forEach((from, to) => {
    inverse[from] = to
  })
  return inverse
}

export function semanticBatch(items: readonly { key: string; digest: string }[]): string {
  const ordered = [...items].sort((a, b) => a.key.localeCompare(b.key) || a.digest.localeCompare(b.digest))
  return hashCanonical({ schema: "semantic-batch.v1", duplicates: "preserved", items: ordered })
}

export function deduplicate(items: readonly string[]): string[] {
  return [...new Set(items)]
}

export function routeMeaning(stops: readonly string[]): string {
  return stops.join(" → ")
}

export function causalSignature(events: readonly { id: string }[]): string {
  return events.map((event) => event.id).join(" < ")
}

export type GraphNode = { id: string; label: string }
export type GraphEdge = { id: string; type: string; from: string; to: string; sources: string[] }
export type MultiGraph = { nodes: GraphNode[]; edges: GraphEdge[] }

export function addRelationship(graph: MultiGraph, edge: GraphEdge): MultiGraph {
  return { nodes: graph.nodes, edges: [...graph.edges, edge] }
}

export function renameIds(graph: MultiGraph, map: Record<string, string>): MultiGraph {
  const next = (id: string) => map[id] ?? id
  return {
    nodes: graph.nodes.map((node) => ({ ...node, id: next(node.id) })),
    edges: graph.edges.map((edge) => ({
      ...edge,
      id: next(edge.id),
      from: next(edge.from),
      to: next(edge.to),
    })),
  }
}

export function neighborsById(graph: MultiGraph, id: string): string[] {
  return graph.edges
    .filter((edge) => edge.from === id || edge.to === id)
    .map((edge) => (edge.from === id ? edge.to : edge.from))
    .sort()
}

export function neighborsByLabel(graph: MultiGraph, label: string): string[] {
  const node = graph.nodes.find((item) => item.label === label)
  if (!node) return []
  return neighborsById(graph, node.id)
    .map((id) => graph.nodes.find((item) => item.id === id)?.label ?? id)
    .sort()
}

export type Derivation = { id: string; used: string[]; generated: string; agent: string }

export function addDerivation(existing: readonly Derivation[], step: Derivation): Derivation[] {
  const next = [...existing, step]
  if (derivationHasCycle(next)) {
    throw new FoundationError(
      "provenance-cycle",
      "Evidence lineage is a DAG. A cycle belongs on the relationship graph, not on provenance.",
    )
  }
  return next
}

function derivationHasCycle(steps: readonly Derivation[]): boolean {
  const adjacent = new Map<string, string[]>()
  for (const step of steps) {
    for (const used of step.used) {
      const list = adjacent.get(used) ?? []
      list.push(step.generated)
      adjacent.set(used, list)
    }
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (node: string): boolean => {
    if (visiting.has(node)) return true
    if (visited.has(node)) return false
    visiting.add(node)
    for (const next of adjacent.get(node) ?? []) {
      if (visit(next)) return true
    }
    visiting.delete(node)
    visited.add(node)
    return false
  }
  return [...adjacent.keys()].some((node) => visit(node))
}

export function separateOrders(input: {
  dependency: readonly string[]
  causal: readonly string[]
  evidence: readonly string[]
  authorized: boolean
  decisionAt: string | null
}) {
  return {
    dependency: input.dependency,
    causal: input.causal,
    evidenceInclusion: input.evidence,
    authorization: input.authorized,
    confidence: "PROVENANCE" as const,
    decisionAt: input.decisionAt,
    evidenceGrantsPermission: false as const,
    evidenceRaisesConfidence: false as const,
    evidenceRefreshesDecision: false as const,
  }
}

export type GeometryStructure = "topology" | "affine" | "metric" | "geodetic"

const ALLOWED: Record<GeometryStructure, readonly string[]> = {
  topology: ["incident", "connected"],
  affine: ["parallel"],
  metric: ["distance", "angle"],
  geodetic: ["project"],
}

export function operationAllowed(structure: GeometryStructure, operation: string): boolean {
  return ALLOWED[structure].includes(operation)
}

export function parallel(u: readonly [number, number], v: readonly [number, number]): boolean {
  return u[0] * v[1] === u[1] * v[0]
}

export type DeclaredGeometry = {
  structure: GeometryStructure
  referenceSystem: string | null
  axisOrder: string | null
  unit: string | null
  dimensionality: number | null
  uncertainty: string | null
  coordinates: readonly number[] | null
  presence: "PRESENT" | "UNAVAILABLE"
}

export function declareGeodetic(input: {
  coordinates: readonly (number | null | undefined)[] | null
  axisOrder: "lon,lat" | "lat,lon"
  uncertainty: string | null
}): DeclaredGeometry {
  if (!input.uncertainty) {
    throw new FoundationError("geometry", "Uncertainty must be stated, including when it is unknown.")
  }
  const coordinates = input.coordinates
  const missing = !coordinates || coordinates.some((item) => item === null || item === undefined)
  if (missing) {
    return {
      structure: "geodetic",
      referenceSystem: "EPSG:4326",
      axisOrder: input.axisOrder,
      unit: "degree",
      dimensionality: 2,
      uncertainty: input.uncertainty,
      coordinates: null,
      presence: "UNAVAILABLE",
    }
  }
  if (coordinates.length !== 2 || coordinates.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    throw new FoundationError("geometry", "A declared point has two finite coordinates.")
  }
  return {
    structure: "geodetic",
    referenceSystem: "EPSG:4326",
    axisOrder: input.axisOrder,
    unit: "degree",
    dimensionality: 2,
    uncertainty: input.uncertainty,
    coordinates: [coordinates[0] as number, coordinates[1] as number],
    presence: "PRESENT",
  }
}

const EARTH_RADIUS_M = 6_378_137

export type Projected = DeclaredGeometry & {
  preservesDistance: false
  preservesArea: false
  groundDistance: false
}

export function projectWebMercator(geometry: DeclaredGeometry): Projected {
  if (geometry.presence !== "PRESENT" || !geometry.coordinates) {
    throw new FoundationError(
      "coordinate-missing",
      "Missing coordinates are not projected. They are not replaced with zero.",
    )
  }
  if (
    geometry.structure !== "geodetic" ||
    geometry.referenceSystem !== "EPSG:4326" ||
    geometry.axisOrder !== "lon,lat" ||
    geometry.unit !== "degree" ||
    geometry.dimensionality !== 2
  ) {
    throw new FoundationError(
      "structure-mismatch",
      "Web Mercator accepts EPSG:4326 in lon, lat order. Another structure is not promoted into it.",
    )
  }
  const [lon, lat] = geometry.coordinates
  if (lat === undefined || lon === undefined || Math.abs(lat) >= 90) {
    throw new FoundationError("geometry", "Latitude must be declared inside the projection domain.")
  }
  const x = EARTH_RADIUS_M * (lon * Math.PI / 180)
  const y = EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  return {
    structure: "metric",
    referenceSystem: "EPSG:3857",
    axisOrder: "easting,northing",
    unit: "metre",
    dimensionality: 2,
    uncertainty: geometry.uncertainty,
    coordinates: [x, y],
    presence: "PRESENT",
    preservesDistance: false,
    preservesArea: false,
    groundDistance: false,
  }
}

export function mapDistance(a: Projected, b: Projected): { kind: "map-distance"; unit: "metre"; value: number; groundDistance: false } {
  if (a.coordinates === null || b.coordinates === null || a.unit !== "metre" || b.unit !== "metre") {
    throw new FoundationError("structure-mismatch", "Map distance needs two projected metre positions.")
  }
  const [ax, ay] = a.coordinates
  const [bx, by] = b.coordinates
  if (ax === undefined || ay === undefined || bx === undefined || by === undefined) {
    throw new FoundationError("coordinate-missing", "A projected position is missing a coordinate.")
  }
  return {
    kind: "map-distance",
    unit: "metre",
    value: Math.hypot(bx - ax, by - ay),
    groundDistance: false,
  }
}

export type RecordRep = { fields: Record<string, string> }

export function renameField(record: RecordRep, from: string, to: string): RecordRep {
  if (from === to) return { fields: { ...record.fields } }
  const fields = { ...record.fields }
  if (from in fields) {
    fields[to] = fields[from] as string
    delete fields[from]
  }
  return { fields }
}

export function toCanonical(record: RecordRep): string {
  return canonical(record.fields)
}

export function renameCanonical(encoded: string, from: string, to: string): string {
  const fields = JSON.parse(encoded) as Record<string, string>
  return toCanonical(renameField({ fields }, from, to))
}

export function sameCanonical(left: string, right: string): boolean {
  return left === right
}
