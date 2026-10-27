import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type RouteInterval = { lower: number; upper: number }
export type RouteEdge = {
  id: string
  from: string
  to: string
  distanceM: RouteInterval | null
  travelSeconds: RouteInterval | null
  energyKWh: RouteInterval | null
  access: "open" | "closed" | "unknown"
  partial: boolean
  sourceObservationIds: string[]
}
export type FrozenRouteGraph = {
  contract: "routing.frozen-graph.v1"
  id: string
  producer: { name: "routee-compass" | "orphic-normalized"; version: string | null; artifactDigest: string }
  vertices: string[]
  edges: RouteEdge[]
  forbiddenTurns: { fromEdgeId: string; toEdgeId: string; sourceObservationIds: string[] }[]
  partial: boolean
  sourceObservationIds: string[]
  contentDigest: string
}
export type RouteSearchRequest = {
  contract: "routing.route-search.request.v1"
  tenantId: string
  searchId: string
  inputObservationIds: string[]
  graph: FrozenRouteGraph
  query: {
    origin: string
    destination: string
    /** Nonnegative query-time weights in declared score units per m, second, kWh. */
    weights: { distanceM: number; travelSeconds: number; energyKWh: number }
    maxTravelSeconds: number | null
    maxEnergyKWh: number | null
    sourceObservationIds: string[]
  }
  budget: { maxExpandedLabels: number; maxFrontierLabels: number }
}
export type RouteCandidate = {
  vertexIds: string[]
  edgeIds: string[]
  distanceM: RouteInterval | null
  travelSeconds: RouteInterval | null
  energyKWh: RouteInterval | null
  worstCaseWeightedScore: number
  partial: boolean
  sourceObservationIds: string[]
}
export type RouteSearchReceipt = {
  contract: "routing.route-search.receipt.v1"
  tenantId: string
  searchId: string
  inputDigest: string
  graphDigest: string
  query: RouteSearchRequest["query"]
  status: "CANDIDATE" | "NO_PATH" | "INCOMPLETE" | "BUDGET_EXHAUSTED"
  candidate: RouteCandidate | null
  terminationReason: "TARGET_REACHED" | "FRONTIER_EMPTY" | "EXPANSION_LIMIT" | "FRONTIER_LIMIT"
  expandedLabels: number
  peakFrontierLabels: number
  searchComplete: boolean
  supportedSubgraphSearchComplete: boolean
  partial: boolean
  optimalityEstablished: boolean
  optimalityScope: "declared-simple-path-model" | "none"
  searchScope: "simple-directed-paths-with-explicit-turn-bans"
  excludedEdges: { edgeId: string; reasons: string[] }[]
  monetaryCost: null
  commercialMargin: null
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const METRICS = ["distanceM", "travelSeconds", "energyKWh"] as const
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/

export function routeGraphDigest(graph: Omit<FrozenRouteGraph, "contentDigest">): string {
  json(graph)
  return `sha256:${hashCanonical(graph)}`
}

/** Bounded original model search. It never mutates an assignment, reserves capacity or authorizes travel. */
export function searchRouteCandidates(request: RouteSearchRequest): RouteSearchReceipt {
  validate(request)
  const { graph, query, budget } = request
  const exclusions: RouteSearchReceipt["excludedEdges"] = []
  const adjacency = new Map(graph.vertices.map((id) => [id, [] as RouteEdge[]]))
  for (const edge of graph.edges) {
    const reasons: string[] = []
    if (edge.access !== "open") reasons.push(`access-${edge.access}`)
    for (const metric of METRICS) {
      const required = query.weights[metric] > 0 || (metric === "travelSeconds" && query.maxTravelSeconds !== null)
        || (metric === "energyKWh" && query.maxEnergyKWh !== null)
      if (edge.access === "open" && required && edge[metric] === null) reasons.push(`missing-${metric}`)
    }
    if (reasons.length) exclusions.push({ edgeId: edge.id, reasons })
    else adjacency.get(edge.from)!.push(edge)
  }
  for (const edges of adjacency.values()) edges.sort((a, b) => compareText(a.id, b.id))
  const bans = new Set(graph.forbiddenTurns.map((turn) => `${turn.fromEdgeId}\0${turn.toEdgeId}`))
  type Label = RouteCandidate & { key: string }
  const frontier: Label[] = [{ vertexIds: [query.origin], edgeIds: [], distanceM: { lower: 0, upper: 0 }, travelSeconds: { lower: 0, upper: 0 }, energyKWh: { lower: 0, upper: 0 }, worstCaseWeightedScore: 0, partial: false, sourceObservationIds: [], key: "" }]
  let best: Label | null = query.origin === query.destination ? frontier[0]! : null
  let reason: RouteSearchReceipt["terminationReason"] = "FRONTIER_EMPTY"
  let expandedLabels = 0, peakFrontierLabels = 1
  search: while (frontier.length) {
    if (expandedLabels >= budget.maxExpandedLabels) { reason = "EXPANSION_LIMIT"; break }
    const label = frontier.shift()!
    expandedLabels += 1
    const vertex = label.vertexIds.at(-1)!
    if (vertex === query.destination) { best = label; reason = "TARGET_REACHED"; break }
    const previous = label.edgeIds.at(-1)
    for (const edge of adjacency.get(vertex)!) {
      if (label.vertexIds.includes(edge.to) || (previous && bans.has(`${previous}\0${edge.id}`))) continue
      const distanceM = plus(label.distanceM, edge.distanceM)
      const travelSeconds = plus(label.travelSeconds, edge.travelSeconds)
      const energyKWh = plus(label.energyKWh, edge.energyKWh)
      if (query.maxTravelSeconds !== null && travelSeconds!.upper > query.maxTravelSeconds) continue
      if (query.maxEnergyKWh !== null && energyKWh!.upper > query.maxEnergyKWh) continue
      const metrics = { distanceM, travelSeconds, energyKWh }
      let score = 0
      for (const metric of METRICS) if (query.weights[metric] > 0) score += query.weights[metric] * metrics[metric]!.upper
      finite(score, "path objective", 1e18)
      const edgeIds = [...label.edgeIds, edge.id]
      const next: Label = {
        vertexIds: [...label.vertexIds, edge.to], edgeIds, ...metrics, worstCaseWeightedScore: score,
        partial: label.partial || edge.partial,
        sourceObservationIds: union([...label.sourceObservationIds, ...edge.sourceObservationIds]), key: edgeIds.join("\0"),
      }
      if (edge.to === query.destination && (best === null || compareLabel(next, best) < 0)) best = next
      if (frontier.length >= budget.maxFrontierLabels) { reason = "FRONTIER_LIMIT"; break search }
      insertLabel(frontier, next)
      peakFrontierLabels = Math.max(peakFrontierLabels, frontier.length)
    }
  }
  const budgetExhausted = reason === "EXPANSION_LIMIT" || reason === "FRONTIER_LIMIT"
  const unsupported = graph.partial || graph.edges.some((edge) => edge.access !== "closed" && edge.partial)
    || exclusions.some((edge) => edge.reasons.some((item) => item !== "access-closed"))
  const partial = unsupported || budgetExhausted
  const candidate: RouteCandidate | null = best ? {
    vertexIds: [...best.vertexIds], edgeIds: [...best.edgeIds], distanceM: best.distanceM, travelSeconds: best.travelSeconds,
    energyKWh: best.energyKWh, worstCaseWeightedScore: best.worstCaseWeightedScore, partial: best.partial || graph.partial,
    sourceObservationIds: union([...graph.sourceObservationIds, ...query.sourceObservationIds, ...best.sourceObservationIds, ...graph.forbiddenTurns.flatMap((turn) => turn.sourceObservationIds)]),
  } : null
  const body: Omit<RouteSearchReceipt, "contentDigest"> = {
    contract: "routing.route-search.receipt.v1", tenantId: request.tenantId, searchId: request.searchId,
    inputDigest: `sha256:${hashCanonical(request)}`, graphDigest: graph.contentDigest, query: structuredClone(query),
    status: budgetExhausted ? "BUDGET_EXHAUSTED" : unsupported ? "INCOMPLETE" : candidate ? "CANDIDATE" : "NO_PATH",
    candidate, terminationReason: reason, expandedLabels, peakFrontierLabels, searchComplete: !partial, supportedSubgraphSearchComplete: !budgetExhausted,
    partial, optimalityEstablished: !partial && candidate !== null,
    optimalityScope: !partial && candidate !== null ? "declared-simple-path-model" : "none",
    searchScope: "simple-directed-paths-with-explicit-turn-bans", excludedEdges: exclusions.sort((a, b) => compareText(a.edgeId, b.edgeId)),
    monetaryCost: null, commercialMargin: null, sourceObservationIds: [...request.inputObservationIds].sort(),
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Search considers only simple directed paths, explicit forbidden turns, static nonnegative per-edge intervals and the supplied worst-case budgets.",
      "Weights are declared score factors per metre, second and kWh, not currency rates, prices or calibrated preferences. Money and margin remain unknown.",
      "Missing required metrics or unknown access exclude edges; a retained candidate then cannot establish optimality over the incomplete graph.",
      "Unused unknown metrics remain null in path totals. A zero weight ignores a metric in the score; it does not convert an unknown measurement to zero.",
      "No charging, regenerative negative energy, state-of-charge dynamics, time-dependent traffic, road legality, capacity reservation or physical execution is modeled.",
      "Results apply to the supplied frozen graph and its declared values, not a live network or qualified RouteE powertrain model. Arithmetic uses finite IEEE-754 numbers.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

/** Reads numeric EdgeConfig export rows after CSV parsing; it does not load code, files or model binaries. */
export function adaptRouteeEdgeRows(rows: unknown, binding: {
  namespace: string; edgeListId: string; sourceObservationIds: string[]
  metrics: { edgeId: number; travelSeconds: RouteInterval | null; energyKWh: RouteInterval | null; access: RouteEdge["access"]; partial: boolean; sourceObservationIds: string[] }[]
}): RouteEdge[] {
  json({ rows, binding })
  exact(binding, ["namespace", "edgeListId", "sourceObservationIds", "metrics"])
  id(binding.namespace); id(binding.edgeListId); ids(binding.sourceObservationIds)
  list(rows, 256); list(binding.metrics, 256)
  const facts = new Map<number, typeof binding.metrics[number]>()
  for (const metric of binding.metrics) {
    exact(metric, ["edgeId", "travelSeconds", "energyKWh", "access", "partial", "sourceObservationIds"])
    integer(metric.edgeId, "edgeId", Number.MAX_SAFE_INTEGER); ids(metric.sourceObservationIds)
    interval(metric.travelSeconds, "travelSeconds"); interval(metric.energyKWh, "energyKWh")
    if (!["open", "closed", "unknown"].includes(metric.access) || typeof metric.partial !== "boolean" || facts.has(metric.edgeId)) fail("Invalid or duplicate RouteE metric binding.")
    facts.set(metric.edgeId, metric)
  }
  const seen = new Set<number>()
  const result: RouteEdge[] = []
  for (const rowValue of rows as unknown[]) {
    const row = object(rowValue)
    if (!["edge_id", "src_vertex_id", "dst_vertex_id", "distance"].every((key) => Object.hasOwn(row, key))) fail("RouteE rows require edge_id, src_vertex_id, dst_vertex_id and distance.")
    integer(row.edge_id, "edge_id", Number.MAX_SAFE_INTEGER); integer(row.src_vertex_id, "src_vertex_id", Number.MAX_SAFE_INTEGER); integer(row.dst_vertex_id, "dst_vertex_id", Number.MAX_SAFE_INTEGER)
    if (seen.has(row.edge_id as number)) fail("Duplicate edge ID inside a RouteE edge list.")
    seen.add(row.edge_id as number)
    const distance = row.distance === null ? null : finite(row.distance, "RouteE distance metres", 1e9)
    const metric = facts.get(row.edge_id as number)
    const edge: RouteEdge = {
      id: `${binding.namespace}:list:${binding.edgeListId}:edge:${row.edge_id}`,
      from: `${binding.namespace}:vertex:${row.src_vertex_id}`, to: `${binding.namespace}:vertex:${row.dst_vertex_id}`,
      distanceM: distance === null ? null : { lower: distance, upper: distance }, travelSeconds: metric?.travelSeconds ?? null,
      energyKWh: metric?.energyKWh ?? null, access: metric?.access ?? "unknown", partial: metric?.partial ?? true,
      sourceObservationIds: union([...binding.sourceObservationIds, ...(metric?.sourceObservationIds ?? [])]),
    }
    id(edge.id); id(edge.from); id(edge.to)
    result.push(edge)
  }
  if ([...facts.keys()].some((edgeId) => !seen.has(edgeId))) fail("Metric binding references an edge absent from the RouteE export.")
  return structuredClone(result)
}

function validate(request: RouteSearchRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "searchId", "inputObservationIds", "graph", "query", "budget"])
  if (request.contract !== "routing.route-search.request.v1") fail("Unsupported route request.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant.")
  id(request.searchId); ids(request.inputObservationIds)
  const { graph, query, budget } = request
  exact(graph, ["contract", "id", "producer", "vertices", "edges", "forbiddenTurns", "partial", "sourceObservationIds", "contentDigest"])
  if (graph.contract !== "routing.frozen-graph.v1" || typeof graph.partial !== "boolean") fail("Invalid frozen graph contract/partiality.")
  id(graph.id); ids(graph.sourceObservationIds)
  exact(graph.producer, ["name", "version", "artifactDigest"])
  if (!["routee-compass", "orphic-normalized"].includes(graph.producer.name)
    || !(graph.producer.version === null || (typeof graph.producer.version === "string" && /^[A-Za-z0-9_.+-]{1,64}$/.test(graph.producer.version)))
    || typeof graph.producer.artifactDigest !== "string" || !DIGEST.test(graph.producer.artifactDigest)) fail("Invalid model producer binding.")
  list(graph.vertices, 64, 1); graph.vertices.forEach(id)
  if (new Set(graph.vertices).size !== graph.vertices.length) fail("Duplicate graph vertex.")
  list(graph.edges, 256); list(graph.forbiddenTurns, 512)
  const vertices = new Set(graph.vertices), edges = new Map<string, RouteEdge>(), allSources = new Set(graph.sourceObservationIds)
  for (const edge of graph.edges) {
    exact(edge, ["id", "from", "to", ...METRICS, "access", "partial", "sourceObservationIds"])
    id(edge.id); id(edge.from); id(edge.to); ids(edge.sourceObservationIds)
    if (edges.has(edge.id) || !vertices.has(edge.from) || !vertices.has(edge.to) || edge.from === edge.to) fail("Invalid or duplicate graph edge endpoints.")
    for (const metric of METRICS) interval(edge[metric], metric)
    if (!["open", "closed", "unknown"].includes(edge.access) || typeof edge.partial !== "boolean") fail("Invalid edge support/access.")
    edges.set(edge.id, edge)
    edge.sourceObservationIds.forEach((source) => allSources.add(source))
  }
  const turns = new Set<string>()
  for (const turn of graph.forbiddenTurns) {
    exact(turn, ["fromEdgeId", "toEdgeId", "sourceObservationIds"])
    id(turn.fromEdgeId); id(turn.toEdgeId); ids(turn.sourceObservationIds)
    const from = edges.get(turn.fromEdgeId), to = edges.get(turn.toEdgeId), key = `${turn.fromEdgeId}\0${turn.toEdgeId}`
    if (!from || !to || from.to !== to.from || turns.has(key)) fail("Turn bans must bind a unique consecutive directed-edge pair.")
    turns.add(key); turn.sourceObservationIds.forEach((source) => allSources.add(source))
  }
  const { contentDigest, ...body } = graph
  if (typeof contentDigest !== "string" || !DIGEST.test(contentDigest) || routeGraphDigest(body) !== contentDigest) fail("Frozen graph digest mismatch.")
  exact(query, ["origin", "destination", "weights", "maxTravelSeconds", "maxEnergyKWh", "sourceObservationIds"])
  id(query.origin); id(query.destination); ids(query.sourceObservationIds)
  if (!vertices.has(query.origin) || !vertices.has(query.destination)) fail("Query endpoints must exist in the frozen graph.")
  exact(query.weights, METRICS)
  for (const metric of METRICS) finite(query.weights[metric], `weight ${metric}`, 1e6)
  if (METRICS.every((metric) => query.weights[metric] === 0)) fail("At least one route objective weight must be positive.")
  if (query.maxTravelSeconds !== null) finite(query.maxTravelSeconds, "time budget", 1e12)
  if (query.maxEnergyKWh !== null) finite(query.maxEnergyKWh, "energy budget", 1e12)
  query.sourceObservationIds.forEach((source) => allSources.add(source))
  if (canonical([...allSources].sort()) !== canonical([...request.inputObservationIds].sort())) fail("Input lineage must exactly equal graph/edge/turn/query source references.")
  exact(budget, ["maxExpandedLabels", "maxFrontierLabels"])
  integer(budget.maxExpandedLabels, "expansion budget", 2_000, 1); integer(budget.maxFrontierLabels, "frontier budget", 2_000, 1)
  if (Buffer.byteLength(canonical(request)) > 60 * 1024) fail("Route request exceeds 60 KiB.")
}

function plus(a: RouteInterval | null, b: RouteInterval | null): RouteInterval | null {
  if (a === null || b === null) return null
  return { lower: finite(a.lower + b.lower, "path lower bound", 1e18), upper: finite(a.upper + b.upper, "path upper bound", 1e18) }
}
function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function compareLabel(a: { worstCaseWeightedScore: number; key: string }, b: { worstCaseWeightedScore: number; key: string }): number {
  return a.worstCaseWeightedScore - b.worstCaseWeightedScore || compareText(a.key, b.key)
}
function insertLabel<T extends { worstCaseWeightedScore: number; key: string }>(frontier: T[], label: T): void {
  let lo = 0, hi = frontier.length
  while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (compareLabel(frontier[mid]!, label) <= 0) lo = mid + 1; else hi = mid }
  frontier.splice(lo, 0, label)
}
function union(values: string[]): string[] { return [...new Set(values)].sort() }
function interval(value: unknown, label: string): void {
  if (value === null) return
  exact(value, ["lower", "upper"])
  const row = value as RouteInterval
  finite(row.lower, label, 1e12); finite(row.upper, label, 1e12)
  if (row.lower > row.upper) fail("Inverted metric interval.")
}
function finite(value: unknown, label: string, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max || Object.is(value, -0)) fail(`Invalid nonnegative ${label}.`)
  return value
}
function integer(value: unknown, label: string, max: number, min = 0): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail(`Invalid integer ${label}.`)
}
function id(value: unknown): void { if (typeof value !== "string" || !ID.test(value)) fail("Invalid bounded identifier.") }
function ids(value: unknown): void { list(value, 1_000, 1); (value as unknown[]).forEach(id); if (new Set(value as unknown[]).size !== (value as unknown[]).length) fail("Duplicate source observation identity.") }
function list(value: unknown, maximum: number, minimum = 0): void {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum || Object.keys(value).length !== value.length) fail("Invalid bounded dense array.")
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected plain object.")
  return value as Record<string, unknown>
}
function exact(value: unknown, keys: readonly string[]): void {
  const row = object(value), actual = Object.keys(row)
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) fail("Unexpected or missing object fields.")
}
function json(value: unknown): void {
  const seen = new WeakSet<object>()
  let count = 0
  const walk = (item: unknown, depth: number): void => {
    if (++count > 20_000 || depth > 24) fail("JSON request complexity bound exceeded.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON value."); return }
    if (typeof item === "string") { if (item.length > 4_096) fail("Oversized JSON text."); return }
    if (typeof item !== "object" || seen.has(item)) fail("Input must be acyclic JSON.")
    seen.add(item)
    if (!Array.isArray(item)) object(item)
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length) fail("JSON symbols are forbidden.")
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(item) && key === "length") continue
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) fail("Accessors and hidden JSON fields are forbidden.")
      walk(descriptor.value, depth + 1)
    }
    if (Array.isArray(item)) list(item, 20_000)
    seen.delete(item)
  }
  walk(value, 0)
}
function fail(message: string): never { throw new FoundationError("route-search-invalid", message) }
