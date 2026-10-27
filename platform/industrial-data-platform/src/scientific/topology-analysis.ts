import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const TOPOLOGY_TRANSFORMATIONS = {
  "topology.graph-persistence": { version: "topology.graph-persistence.v1", entrypoint: "src/scientific/topology-analysis.ts", inputSchema: "topology.graph-persistence.request.v1", outputSchema: "topology.graph-persistence.receipt.v1" },
  "topology.descent-basins": { version: "topology.descent-basins.v1", entrypoint: "src/scientific/topology-analysis.ts", inputSchema: "topology.descent-basins.request.v1", outputSchema: "topology.descent-basins.receipt.v1" },
} as const

type JsonObject = Record<string, unknown>
type Provenance = { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Node = Provenance & { id: string; value: number | null; absenceReason: string | null }
type Edge = Provenance & { id: string; source: string; target: string; length: number | null }
type KnownNode = Node & { value: number }
type Bar = { birthNodeId: string; birthValue: number; deathValue: number | null; persistence: number | null; mergedIntoBirthNodeId: string | null }

/** Graph-only calculations over supplied retained references; neither a source lookup nor continuous Morse inference. */
export function executeTopologyAnalysis(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(TOPOLOGY_TRANSFORMATIONS, id)) fail("Unknown graph topology operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected graph topology contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid topology tenant identity.")
  const input = identities(request.inputObservationIds), data = object(request.data)
  exact(data, ["field", "nodes", "edges", "lengthUnit", "graphCoverage"])
  const field = object(data.field); exact(field, ["property", "unit", "frame", "support"])
  for (const key of ["property", "unit", "frame"]) text(field[key])
  text(data.lengthUnit)
  if (!["DECLARED_COMPLETE", "PARTIAL_OR_UNKNOWN"].includes(data.graphCoverage as string)) fail("Graph coverage must be explicit.")
  if (field.support !== null) {
    const support = object(field.support); exact(support, ["clockId", "start", "end", "convention"])
    identity(support.clockId); const start = finite(support.start), end = finite(support.end)
    if (!(support.convention === "point" && start === end || support.convention === "half-open" && start < end)) fail("Field support requires a point or a nonempty half-open interval.")
  }
  const nodes = list(data.nodes, 1, 256).map(readNode).sort(byId), edges = list(data.edges, 0, 1024).map(readEdge).sort(byId)
  unique(nodes.map((node) => node.id), "node"); unique(edges.map((edge) => edge.id), "edge")
  const nodeMap = new Map(nodes.map((node) => [node.id, node])), pairs = new Set<string>()
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target) || edge.source === edge.target) fail("Graph edges need two distinct declared endpoints.")
    const pair = canonical([edge.source, edge.target].sort())
    if (pairs.has(pair)) fail("Parallel or reversed duplicate undirected edges are ambiguous.")
    pairs.add(pair)
  }
  const sources = [...new Set([...nodes, ...edges].flatMap((item) => [...item.sourceObservationIds, ...item.conflictsWith]))].sort()
  if (canonical(input) !== canonical(sources)) fail("Input lineage must exactly include all node/edge sources and conflicts, including exclusions.")
  const known = nodes.filter((node): node is KnownNode => node.value !== null), knownIds = new Set(known.map((node) => node.id))
  const excludedNodes = nodes.filter((node) => node.value === null).map((node) => ({ id: node.id, reason: node.absenceReason! }))
  const excludedEdges = edges.filter((edge) => !knownIds.has(edge.source) || !knownIds.has(edge.target)).map((edge) => ({ id: edge.id, reason: "ENDPOINT_SCALAR_UNAVAILABLE" }))
  const usable = edges.filter((edge) => knownIds.has(edge.source) && knownIds.has(edge.target))
  const analysis = id === "topology.graph-persistence" ? persistence(known, usable) : descent(known, usable)
  if ("metricExclusions" in analysis) excludedEdges.push(...analysis.metricExclusions)
  excludedEdges.sort(byId)
  const partial = data.graphCoverage !== "DECLARED_COMPLETE" || field.support === null || excludedNodes.length > 0 || excludedEdges.length > 0 || [...nodes, ...edges].some((item) => item.partial || item.conflictsWith.length > 0)
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: sources,
    status: known.length === 0 ? "UNKNOWN" : partial ? "PARTIAL" : "COMPUTED", partial,
    result: { field: structuredClone(field), lengthUnit: data.lengthUnit, graphCoverage: data.graphCoverage, graphKind: "SUPPLIED_UNDIRECTED_SCALAR_GRAPH", includedNodeIds: known.map((node) => node.id), retainedNodes: nodes, retainedEdges: edges, excludedNodes, excludedEdges,
      ...(id === "topology.graph-persistence" ? analysis : { plateaus: "plateaus" in analysis ? analysis.plateaus : [], nodeBasins: "nodeBasins" in analysis ? analysis.nodeBasins : [], boundaryEdgeIds: "boundaryEdgeIds" in analysis ? analysis.boundaryEdgeIds : [], method: "plateau-steepest-explicit-edge-length.v1" }),
      valuesImputed: false, graphConnectivityInferred: false, continuousManifoldEstablished: false,
    },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["Results describe only the supplied finite graph and scalar field. Graph completeness and time/frame conventions remain source declarations; no physical connectivity, hazard probability, causality or continuous manifold is established.", "H0 sublevel persistence is exact for the supplied graph's lower-star filtration, using simultaneous equal-value levels, an identity-based elder tie rule and omission of zero-length intervals. It does not compute higher homology, a contour tree or a continuous Morse-Smale complex.", "Descent basins collapse connected equal-valued plateaus, then select maximum scalar drop per explicit boundary-edge length, with identity tie breaks. Plateau traversal adds no field drop. No continuous gradient, interior saddle, flight route, collision avoidance or equipment command is inferred.", "Missing scalars are excluded without interpolation; missing strict-descent lengths are excluded without a distance substitute. All excluded and conflicting source references remain in lineage; these conditional calculations never resolve a conflict by overwrite."],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

/** H0 union-find with all vertices/edges of one filtration value processed as a batch. */
function persistence(nodes: KnownNode[], edges: Edge[]) {
  const map = new Map(nodes.map((node) => [node.id, node])), parent = new Map<string, string>(), bars: Bar[] = []
  const find = (id: string): string => { let root = id; while (parent.get(root) !== root) root = parent.get(root)!; let current = id; while (parent.get(current) !== current) { const next = parent.get(current)!; parent.set(current, root); current = next } return root }
  const elder = (a: string, b: string) => map.get(a)!.value - map.get(b)!.value || compare(a, b)
  let zeroLengthBarsOmitted = 0, activeEdges = 0
  const sublevelComponents: { value: number; componentCount: number; activeNodeCount: number; activeEdgeCount: number }[] = []
  for (const level of [...new Set(nodes.map((node) => node.value))].sort((a, b) => a - b)) {
    for (const node of nodes) if (node.value === level) parent.set(node.id, node.id)
    const pending: { dying: string; survivor: string }[] = []
    for (const edge of edges) {
      if (Math.max(map.get(edge.source)!.value, map.get(edge.target)!.value) !== level) continue
      activeEdges++
      const a = find(edge.source), b = find(edge.target)
      if (a === b) continue
      const [survivor, dying] = elder(a, b) <= 0 ? [a, b] : [b, a]
      parent.set(dying, survivor)
      if (map.get(dying)!.value === level) zeroLengthBarsOmitted++
      else pending.push({ dying, survivor })
    }
    for (const item of pending) { const birthValue = map.get(item.dying)!.value; bars.push({ birthNodeId: item.dying, birthValue, deathValue: level, persistence: level - birthValue, mergedIntoBirthNodeId: find(item.survivor) }) }
    sublevelComponents.push({ value: level, componentCount: new Set([...parent.keys()].map(find)).size, activeNodeCount: parent.size, activeEdgeCount: activeEdges })
  }
  for (const root of [...new Set(nodes.map((node) => find(node.id)))]) bars.push({ birthNodeId: root, birthValue: map.get(root)!.value, deathValue: null, persistence: null, mergedIntoBirthNodeId: null })
  bars.sort((a, b) => a.birthValue - b.birthValue || compare(a.birthNodeId, b.birthNodeId))
  return { method: "graph-lower-star-h0.v1", bars, sublevelComponents, zeroLengthBarsOmitted, essentialIntervalEncoding: "NULL_DEATH_AND_PERSISTENCE", tieRule: "ELDER_BIRTH_THEN_ASCII_NODE_ID", higherHomologyComputed: false }
}

function descent(nodes: KnownNode[], edges: Edge[]) {
  const map = new Map(nodes.map((node) => [node.id, node])), parent = new Map(nodes.map((node) => [node.id, node.id]))
  const find = (id: string): string => { let root = id; while (parent.get(root) !== root) root = parent.get(root)!; return root }
  for (const edge of edges) if (map.get(edge.source)!.value === map.get(edge.target)!.value) { const a = find(edge.source), b = find(edge.target); if (a !== b) parent.set(compare(a, b) < 0 ? b : a, compare(a, b) < 0 ? a : b) }
  const groups = new Map<string, string[]>()
  for (const node of nodes) { const id = find(node.id); groups.set(id, [...groups.get(id) ?? [], node.id]) }
  const next = new Map<string, { plateauId: string; edgeId: string; scalarDrop: number; slope: number }>(), metricExclusions: { id: string; reason: string }[] = []
  for (const edge of edges) {
    const a = find(edge.source), b = find(edge.target)
    if (a === b) continue
    if (edge.length === null) { metricExclusions.push({ id: edge.id, reason: "EDGE_LENGTH_UNAVAILABLE" }); continue }
    const [higher, lower] = map.get(a)!.value > map.get(b)!.value ? [a, b] : [b, a], scalarDrop = map.get(higher)!.value - map.get(lower)!.value, slope = scalarDrop / edge.length
    if (!Number.isFinite(slope) || slope <= 0) fail("Binary64 edge slope underflow/overflow; no zero-gradient substitute.")
    const candidate = { plateauId: lower, edgeId: edge.id, scalarDrop, slope }, previous = next.get(higher)
    if (!previous || slope > previous.slope || slope === previous.slope && (compare(lower, previous.plateauId) < 0 || lower === previous.plateauId && compare(edge.id, previous.edgeId) < 0)) next.set(higher, candidate)
  }
  const plateaus = [...groups].sort(([a], [b]) => compare(a, b)).map(([id, nodeIds]) => {
    const path = [id]; let current = id
    while (next.has(current)) { current = next.get(current)!.plateauId; path.push(current); if (path.length > nodes.length) fail("A strictly descending graph path must be acyclic.") }
    return { id, value: map.get(id)!.value, nodeIds: nodeIds.sort(), next: next.get(id) ?? null, terminalPlateauId: current, path }
  })
  const terminal = new Map(plateaus.map((plateau) => [plateau.id, plateau.terminalPlateauId]))
  const nodeBasins = nodes.map((node) => ({ nodeId: node.id, basinId: terminal.get(find(node.id))! }))
  const boundaryEdgeIds = edges.filter((edge) => terminal.get(find(edge.source)) !== terminal.get(find(edge.target))).map((edge) => edge.id)
  return { plateaus, nodeBasins, boundaryEdgeIds, metricExclusions }
}

function readNode(value: unknown): Node { const item = object(value); exact(item, ["id", "value", "absenceReason", "sourceObservationIds", "partial", "conflictsWith"]); const id = identity(item.id); if (item.value !== null) { finite(item.value); if (item.absenceReason !== null) fail("A present scalar cannot also be absent.") } else if (!["not_measured", "unavailable", "withheld", "lost_in_acquisition"].includes(item.absenceReason as string)) fail("Missing scalar requires an explicit absence reason."); return { id, value: item.value as number | null, absenceReason: item.absenceReason as string | null, ...provenance(item) } }
function readEdge(value: unknown): Edge { const item = object(value); exact(item, ["id", "source", "target", "length", "sourceObservationIds", "partial", "conflictsWith"]); if (item.length !== null && (finite(item.length) < 1e-100)) fail("Edge length must be positive, bounded and explicitly declared or unknown."); const endpoints = [identity(item.source), identity(item.target)].sort(); return { id: identity(item.id), source: endpoints[0], target: endpoints[1], length: item.length as number | null, ...provenance(item) } }
function provenance(item: JsonObject): Provenance { if (typeof item.partial !== "boolean") fail("Source partiality must be explicit."); return { sourceObservationIds: identities(item.sourceObservationIds), partial: item.partial, conflictsWith: identities(item.conflictsWith, true) } }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function byId(a: { id: string }, b: { id: string }): number { return compare(a.id, b.id) }
function object(value: unknown): JsonObject { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain topology JSON object required."); return value as JsonObject }
function exact(value: JsonObject, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing topology field.") }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e100) fail("Finite topology quantity bounded to1e100 required."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Stable bounded topology identity required."); return value }
function text(value: unknown): string { if (typeof value !== "string" || value.trim().length === 0 || value.length > 256) fail("Explicit bounded field/frame/unit text required."); return value }
function unique(values: string[], kind: string): void { if (new Set(values).size !== values.length) fail(`Duplicate ${kind} identity.`) }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Topology array exceeds declared bounds."); return value }
function identities(value: unknown, empty = false): string[] { const result = list(value, empty ? 0 : 1, 512).map(identity); unique(result, "source reference"); return result.sort() }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("topology-invalid", message) }
function inspect(value: unknown): void {
  let count = 0; const active = new Set<object>()
  const visit = (x: unknown, depth: number): void => {
    if (++count > 32_768 || depth > 24) fail("Topology JSON exceeds node/depth bounds.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite topology JSON."); return }
    if (typeof x === "string") { if (x.length > 2048) fail("Oversized topology text."); return }
    if (!x || typeof x !== "object" || active.has(x)) fail("Only finite acyclic topology JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("No accessors or symbols in topology JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense standard arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Plain enumerable objects required.")
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("Unsafe topology JSON key.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "continuousManifoldEstablished"].includes(key) && descriptor.value !== false) fail("Authority grants prohibited in topology JSON.")
      if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Admission claims prohibited in topology JSON.")
    }
    active.add(x); for (const descriptor of Object.values(descriptors)) visit(descriptor.value, depth + 1); active.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Topology JSON exceeds58KiB.")
}
