import { FoundationError, hashCanonical } from "../foundation/canonical"

export type SystemNodeKind =
  | "entity"
  | "observation"
  | "model"
  | "transformation"
  | "constraint"
  | "certificate"
  | "decision"
  | "outcome"

export type SystemEdgeKind =
  | "observes"
  | "input-to"
  | "output-of"
  | "derives-from"
  | "constrains"
  | "certifies"
  | "conflicts-with"
  | "corrects"
  | "acted-on"
  | "resulted-in"

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type SystemNode = {
  id: string
  tenantId: string
  kind: SystemNodeKind
  contentDigest: string
  sourceObservationIds: readonly string[]
  partial: boolean
  attributes: Readonly<Record<string, JsonValue>>
}

export type SystemEdge = {
  id: string
  tenantId: string
  kind: SystemEdgeKind
  from: string
  to: string
  sourceObservationIds: readonly string[]
  attributes: Readonly<Record<string, JsonValue>>
}

export type SystemGraph = {
  contract: "governed-system-graph.v1"
  tenantId: string
  nodes: readonly SystemNode[]
  edges: readonly SystemEdge[]
}

export type GraphRetrievalQuery = {
  seedNodeIds: readonly string[]
  direction: "incoming" | "outgoing" | "both"
  maxDepth: number
  maxNodes: number
  edgeKinds?: readonly SystemEdgeKind[]
}

export type GraphRetrieval = {
  contract: "governed-system-graph.retrieval.v1"
  graphDigest: string
  query: GraphRetrievalQuery
  nodes: SystemNode[]
  edges: SystemEdge[]
  depthByNode: Record<string, number>
  truncated: boolean
  standing: "UNADMITTED"
  authoritative: false
}

export type KernelBinding = {
  contract: "governed-kernel-binding.v1"
  operationId: string
  operationVersion: string
  targetNodeId: string
  declarationDigest: string
  orderedInputNodeIds: readonly string[]
  orderedInputDigests: readonly string[]
  sourceObservationIds: readonly string[]
  runtimeDigest: string
}

export type KernelEligibility = {
  contract: "governed-kernel-eligibility.v1"
  status: "ELIGIBLE" | "NOT_ELIGIBLE"
  operationId: string
  targetNodeId: string
  declarationDigest: string | null
  reasons: string[]
  executionAuthorized: false
  admissionGranted: false
}

const DIGEST = /^sha256:[0-9a-f]{64}$/
const MAX_GRAPH_NODES = 10_000
const MAX_GRAPH_EDGES = 50_000
const NODE_KINDS = new Set<SystemNodeKind>(["entity", "observation", "model", "transformation", "constraint", "certificate", "decision", "outcome"])
const EDGE_KINDS = new Set<SystemEdgeKind>(["observes", "input-to", "output-of", "derives-from", "constrains", "certifies", "conflicts-with", "corrects", "acted-on", "resulted-in"])

export function validateSystemGraph(graph: SystemGraph): SystemGraph {
  if (graph.contract !== "governed-system-graph.v1" || !graph.tenantId.trim()) {
    throw new FoundationError("system-graph", "The graph needs its v1 contract and a tenant boundary.")
  }
  if (graph.nodes.length > MAX_GRAPH_NODES || graph.edges.length > MAX_GRAPH_EDGES) {
    throw new FoundationError("system-graph-bound", "The graph exceeds the bounded in-memory validation profile.")
  }
  const nodes = new Map<string, SystemNode>()
  for (const node of graph.nodes) {
    requireIdentifier(node.id, "node")
    if (nodes.has(node.id)) throw new FoundationError("system-graph-duplicate", `Duplicate node ${node.id}.`)
    if (!NODE_KINDS.has(node.kind)) throw new FoundationError("system-graph-kind", `Node ${node.id} has an unsupported kind.`)
    if (node.tenantId !== graph.tenantId) throw new FoundationError("system-graph-tenant", `Node ${node.id} crosses the graph tenant boundary.`)
    requireDigest(node.contentDigest, `Node ${node.id}`)
    requireSources(node.sourceObservationIds, `Node ${node.id}`)
    assertFiniteJson(node.attributes, `Node ${node.id} attributes`)
    nodes.set(node.id, node)
  }
  const edgeIds = new Set<string>()
  for (const edge of graph.edges) {
    requireIdentifier(edge.id, "edge")
    if (edgeIds.has(edge.id)) throw new FoundationError("system-graph-duplicate", `Duplicate edge ${edge.id}.`)
    edgeIds.add(edge.id)
    if (!EDGE_KINDS.has(edge.kind)) throw new FoundationError("system-graph-kind", `Edge ${edge.id} has an unsupported kind.`)
    if (edge.tenantId !== graph.tenantId) throw new FoundationError("system-graph-tenant", `Edge ${edge.id} crosses the graph tenant boundary.`)
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) throw new FoundationError("system-graph-endpoint", `Edge ${edge.id} has an unknown endpoint.`)
    requireSources(edge.sourceObservationIds, `Edge ${edge.id}`)
    assertFiniteJson(edge.attributes, `Edge ${edge.id} attributes`)
  }
  return graph
}

export function graphDigest(graph: SystemGraph): string {
  validateSystemGraph(graph)
  return `sha256:${hashCanonical({
    contract: graph.contract,
    tenantId: graph.tenantId,
    nodes: [...graph.nodes].sort(byId),
    edges: [...graph.edges].sort(byId),
  })}`
}

export function retrieveSystemSubgraph(graph: SystemGraph, query: GraphRetrievalQuery): GraphRetrieval {
  validateSystemGraph(graph)
  const normalized = normalizeQuery(query)
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]))
  for (const seed of normalized.seedNodeIds) {
    if (!nodesById.has(seed)) throw new FoundationError("system-graph-seed", `Unknown retrieval seed ${seed}.`)
  }
  const allowedKinds = normalized.edgeKinds ? new Set(normalized.edgeKinds) : null
  const incoming = new Map<string, SystemEdge[]>()
  const outgoing = new Map<string, SystemEdge[]>()
  for (const edge of graph.edges) {
    if (allowedKinds && !allowedKinds.has(edge.kind)) continue
    append(outgoing, edge.from, edge)
    append(incoming, edge.to, edge)
  }
  for (const bucket of [...incoming.values(), ...outgoing.values()]) bucket.sort(byId)

  const depth = new Map<string, number>()
  const queue: string[] = []
  for (const seed of [...new Set(normalized.seedNodeIds)].sort()) {
    depth.set(seed, 0)
    queue.push(seed)
  }
  let truncated = false
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor]!
    const currentDepth = depth.get(current)!
    if (currentDepth >= normalized.maxDepth) continue
    const candidates = traversalEdges(current, normalized.direction, incoming, outgoing)
    for (const edge of candidates) {
      const neighbor = edge.from === current ? edge.to : edge.from
      if (depth.has(neighbor)) continue
      if (depth.size >= normalized.maxNodes) {
        truncated = true
        continue
      }
      depth.set(neighbor, currentDepth + 1)
      queue.push(neighbor)
    }
  }
  const selected = new Set(depth.keys())
  return {
    contract: "governed-system-graph.retrieval.v1",
    graphDigest: graphDigest(graph),
    query: normalized,
    nodes: [...selected].sort().map((id) => nodesById.get(id)!),
    edges: graph.edges.filter((edge) => selected.has(edge.from) && selected.has(edge.to) && (!allowedKinds || allowedKinds.has(edge.kind))).sort(byId),
    depthByNode: Object.fromEntries([...depth.entries()].sort(([left], [right]) => left.localeCompare(right))),
    truncated,
    standing: "UNADMITTED",
    authoritative: false,
  }
}

export function kernelDeclarationDigest(graph: SystemGraph, targetNodeId: string, orderedInputNodeIds: readonly string[]): string {
  validateSystemGraph(graph)
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const target = nodes.get(targetNodeId)
  if (!target) throw new FoundationError("kernel-binding", `Unknown kernel target ${targetNodeId}.`)
  const inputs = orderedInputNodeIds.map((id) => {
    const node = nodes.get(id)
    if (!node) throw new FoundationError("kernel-binding", `Unknown kernel input ${id}.`)
    return node
  })
  const relevantEdges = graph.edges
    .filter((edge) => edge.from === targetNodeId || edge.to === targetNodeId || orderedInputNodeIds.includes(edge.from) || orderedInputNodeIds.includes(edge.to))
    .sort(byId)
  return `sha256:${hashCanonical({ target, orderedInputs: inputs, relevantEdges })}`
}

export function assessKernelEligibility(graph: SystemGraph, binding: KernelBinding): KernelEligibility {
  validateSystemGraph(graph)
  const reasons: string[] = []
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const target = nodes.get(binding.targetNodeId)
  if (binding.contract !== "governed-kernel-binding.v1") reasons.push("kernel binding contract is unsupported")
  if (!binding.operationId.trim() || !binding.operationVersion.trim()) reasons.push("operation identity is incomplete")
  if (!target) reasons.push("target node is missing")
  else if (!(["model", "transformation", "constraint"] as SystemNodeKind[]).includes(target.kind)) reasons.push("target is not a model, transformation, or constraint")
  if (!DIGEST.test(binding.runtimeDigest)) reasons.push("runtime digest is not content-addressed")
  if (new Set(binding.orderedInputNodeIds).size !== binding.orderedInputNodeIds.length) reasons.push("ordered inputs contain duplicates")
  if (binding.orderedInputNodeIds.length !== binding.orderedInputDigests.length) reasons.push("ordered input ids and digests have different lengths")
  const actualSources = new Set<string>()
  binding.orderedInputNodeIds.forEach((id, index) => {
    const node = nodes.get(id)
    if (!node) {
      reasons.push(`input ${id} is missing`)
      return
    }
    if (binding.orderedInputDigests[index] !== node.contentDigest) reasons.push(`input ${id} digest is stale`)
    for (const source of node.sourceObservationIds) actualSources.add(source)
  })
  const boundSources = [...new Set(binding.sourceObservationIds)].sort()
  if (boundSources.length !== binding.sourceObservationIds.length) reasons.push("source observation binding contains duplicates")
  if (JSON.stringify(boundSources) !== JSON.stringify([...actualSources].sort())) reasons.push("source observation binding does not match the current inputs")
  let declared: string | null = null
  if (target && binding.orderedInputNodeIds.every((id) => nodes.has(id))) {
    declared = kernelDeclarationDigest(graph, binding.targetNodeId, binding.orderedInputNodeIds)
    if (binding.declarationDigest !== declared) reasons.push("declaration digest is stale")
  }
  return {
    contract: "governed-kernel-eligibility.v1",
    status: reasons.length === 0 ? "ELIGIBLE" : "NOT_ELIGIBLE",
    operationId: binding.operationId,
    targetNodeId: binding.targetNodeId,
    declarationDigest: declared,
    reasons,
    executionAuthorized: false,
    admissionGranted: false,
  }
}

function normalizeQuery(query: GraphRetrievalQuery): GraphRetrievalQuery {
  if (!Number.isInteger(query.maxDepth) || query.maxDepth < 0 || query.maxDepth > 8) {
    throw new FoundationError("system-graph-query", "maxDepth must be an integer from 0 through 8.")
  }
  if (!Number.isInteger(query.maxNodes) || query.maxNodes < 1 || query.maxNodes > 1_000) {
    throw new FoundationError("system-graph-query", "maxNodes must be an integer from 1 through 1000.")
  }
  if (query.seedNodeIds.length === 0 || query.seedNodeIds.length > query.maxNodes) {
    throw new FoundationError("system-graph-query", "Retrieval needs at least one seed and seeds must fit inside maxNodes.")
  }
  return { ...query, seedNodeIds: [...query.seedNodeIds], edgeKinds: query.edgeKinds ? [...new Set(query.edgeKinds)].sort() : undefined }
}

function traversalEdges(
  node: string,
  direction: GraphRetrievalQuery["direction"],
  incoming: Map<string, SystemEdge[]>,
  outgoing: Map<string, SystemEdge[]>,
): SystemEdge[] {
  const edges = direction === "incoming" ? incoming.get(node) ?? []
    : direction === "outgoing" ? outgoing.get(node) ?? []
      : [...(incoming.get(node) ?? []), ...(outgoing.get(node) ?? [])]
  return [...new Map(edges.map((edge) => [edge.id, edge])).values()].sort(byId)
}

function append(index: Map<string, SystemEdge[]>, key: string, edge: SystemEdge): void {
  const bucket = index.get(key) ?? []
  bucket.push(edge)
  index.set(key, bucket)
}

function byId<T extends { id: string }>(left: T, right: T): number {
  return left.id.localeCompare(right.id)
}

function requireIdentifier(value: string, label: string): void {
  if (!value.trim() || value.length > 256) throw new FoundationError("system-graph-id", `Invalid ${label} identifier.`)
}

function requireDigest(value: string, label: string): void {
  if (!DIGEST.test(value)) throw new FoundationError("system-graph-digest", `${label} needs a sha256 content digest.`)
}

function requireSources(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length || values.some((value) => !value.trim())) {
    throw new FoundationError("system-graph-lineage", `${label} has invalid source observation lineage.`)
  }
}

function assertFiniteJson(value: JsonValue, label: string): void {
  if (typeof value === "number" && !Number.isFinite(value)) throw new FoundationError("system-graph-json", `${label} contains a non-finite number.`)
  if (Array.isArray(value)) for (const item of value) assertFiniteJson(item, label)
  else if (value && typeof value === "object") for (const item of Object.values(value)) assertFiniteJson(item, label)
}
