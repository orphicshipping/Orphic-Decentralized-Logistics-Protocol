import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { graphDigest, validateSystemGraph, type JsonValue, type SystemEdge, type SystemEdgeKind, type SystemGraph, type SystemNode } from "./system-graph"

export type GraphifyImportRequest = {
  contract: "graphify.import.request.v1"
  tenantId: string
  importId: string
  namespace: string
  inputObservationIds: readonly string[]
  exportObservationId: string
  sourceBindings: readonly { sourceFile: string; sourceObservationIds: readonly string[] }[]
  relationMappings: readonly { relation: string; kind: SystemEdgeKind; reverse: boolean }[]
  unknownRelationPolicy: "hold" | "reject"
  /** Actual NetworkX node-link Graphify export; `edges` is a supported alias for `links`. */
  graph: Record<string, JsonValue>
}

export type GraphifyImportReceipt = {
  contract: "graphify.import.receipt.v1"
  tenantId: string
  importId: string
  inputDigest: string
  exportedGraphDigest: string
  sourceSchemaVersion: 1 | null
  graphifyVersionClaim: string | null
  graph: SystemGraph
  graphDigest: string
  sourceObservationIds: string[]
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  nodeIdBindings: { graphifyId: string; systemNodeId: string }[]
  heldRelations: {
    index: number
    relation: string
    source: string
    target: string
    sourceObservationIds: string[]
    linkDigest: string
    reason: "unmapped-relation"
  }[]
  unboundSourceFiles: string[]
  missingSourceItemCount: number
  legacyDirectionMarkersApplied: number
  conflictEdgeIds: string[]
  partial: true
  limitations: string[]
  standing: "UNADMITTED"
  authoritative: false
  executionAuthorized: false
  contentDigest: string
}

const KINDS = new Set<SystemEdgeKind>(["observes", "input-to", "output-of", "derives-from", "constrains", "certifies", "conflicts-with", "corrects", "acted-on", "resulted-in"])
const REQUEST_KEYS = ["contract", "tenantId", "importId", "namespace", "inputObservationIds", "exportObservationId", "sourceBindings", "relationMappings", "unknownRelationPolicy", "graph"]
const MAX_BYTES = 48 * 1024

/** Import explicit source claims into the existing candidate graph; never execute Graphify or infer relation semantics. */
export function importGraphifyEvidence(request: GraphifyImportRequest): GraphifyImportReceipt {
  validateJson(request)
  exact(request, REQUEST_KEYS, "request")
  if (request.contract !== "graphify.import.request.v1") fail("Unsupported graph import contract.")
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(request.tenantId)) fail("Invalid tenant boundary.")
  identifier(request.importId, "importId"); identifier(request.namespace, "namespace")
  ids(request.inputObservationIds, "inputObservationIds")
  identifier(request.exportObservationId, "exportObservationId")
  if (request.unknownRelationPolicy !== "hold" && request.unknownRelationPolicy !== "reject") fail("Unknown relations require an explicit hold or reject policy.")
  if (Buffer.byteLength(canonical(request), "utf8") > MAX_BYTES) fail("Graph import request exceeds the 48 KiB boundary.")
  const raw = object(request.graph, "graph")
  if (typeof raw.directed !== "boolean" || typeof raw.multigraph !== "boolean") fail("Node-link exports must declare directed and multigraph flags.")
  if (Object.hasOwn(raw, "links") === Object.hasOwn(raw, "edges")) fail("Provide exactly one node-link edge collection: links or edges.")
  const rawNodes = collection(raw.nodes, "graph.nodes", 128)
  if (rawNodes.length === 0) fail("At least one exported node is required.")
  const rawLinks = collection(raw.links ?? raw.edges, "graph.links", 256)
  const metadata = raw.graph === undefined ? {} : object(raw.graph, "graph.graph")
  if (metadata.schema_version !== undefined && metadata.schema_version !== 1) fail("Unsupported Graphify export schema version.")
  const graphifyVersionClaim = metadata.graphify_version === undefined ? null : text(metadata.graphify_version, "graphify_version", 128)
  for (const hyperedges of [raw.hyperedges, metadata.hyperedges]) {
    if (hyperedges !== undefined && collection(hyperedges, "hyperedges", 256).length > 0) fail("Hyperedges require a dedicated contract; pairwise clique expansion is refused.")
  }
  const sourceBindings = new Map<string, string[]>()
  const allSources = new Set([request.exportObservationId])
  for (const value of collection(request.sourceBindings, "sourceBindings", 128)) {
    const binding = object(value, "source binding")
    exact(binding, ["sourceFile", "sourceObservationIds"], "source binding")
    const path = text(binding.sourceFile, "sourceFile", 1_024)
    if (sourceBindings.has(path)) fail("Duplicate source-file binding.")
    ids(binding.sourceObservationIds, "source binding observations")
    sourceBindings.set(path, [...binding.sourceObservationIds])
    for (const id of binding.sourceObservationIds) allSources.add(id)
  }
  if (canonical([...allSources].sort()) !== canonical([...request.inputObservationIds].sort())) fail("Input observation IDs must exactly equal the export and source-file binding union.")
  const mappings = new Map<string, { kind: SystemEdgeKind; reverse: boolean }>()
  for (const value of collection(request.relationMappings, "relationMappings", 64)) {
    const mapping = object(value, "relation mapping")
    exact(mapping, ["relation", "kind", "reverse"], "relation mapping")
    const relation = text(mapping.relation, "relation", 128)
    if (mappings.has(relation) || !KINDS.has(mapping.kind as SystemEdgeKind) || typeof mapping.reverse !== "boolean") fail("Relation mappings must be unique and name explicit supported edge semantics/direction.")
    mappings.set(relation, { kind: mapping.kind as SystemEdgeKind, reverse: mapping.reverse })
  }
  const encounteredFiles = new Set<string>()
  const unboundFiles = new Set<string>()
  let missingSourceItemCount = 0
  const sources = (record: Record<string, unknown>): string[] => {
    const sourceFile = record.source_file
    if (sourceFile === null || sourceFile === undefined || sourceFile === "") {
      missingSourceItemCount += 1
      return [request.exportObservationId]
    }
    const path = text(sourceFile, "source_file", 1_024)
    encounteredFiles.add(path)
    const bound = sourceBindings.get(path)
    if (!bound) { unboundFiles.add(path); missingSourceItemCount += 1 }
    return [...new Set([request.exportObservationId, ...(bound ?? [])])].sort()
  }
  const nodeIds = new Map<string, string>()
  const nodes: SystemNode[] = rawNodes.map((value) => {
    const node = object(value, "graphify node")
    const id = text(node.id, "graphify node id", 256)
    text(node.label, "node label", 1_024)
    text(node.file_type, "node file_type", 128)
    if (nodeIds.has(id)) fail("Duplicate graphify node identity; overwriting conflicting claims is refused.")
    const systemId = `graphify:${request.tenantId}:${request.namespace}:${hashCanonical(id).slice(0, 32)}`
    nodeIds.set(id, systemId)
    return {
      id: systemId, tenantId: request.tenantId, kind: "entity", partial: true,
      contentDigest: `sha256:${hashCanonical(node)}`, sourceObservationIds: sources(node),
      attributes: { graphify: structuredClone(node) as Record<string, JsonValue>, extractionIsCandidate: true, confidenceCalibrated: false },
    }
  })
  const heldRelations: GraphifyImportReceipt["heldRelations"] = []
  let legacyDirectionMarkersApplied = 0
  const edges: SystemEdge[] = []
  rawLinks.forEach((value, index) => {
    const link = object(value, "graphify link")
    const relation = text(link.relation, "link relation", 128)
    const source = text(link.source, "link source", 256)
    const target = text(link.target, "link target", 256)
    if (!nodeIds.has(source) || !nodeIds.has(target)) fail("Every exported link endpoint must identify an explicit exported node.")
    let from = source, to = target
    if (Object.hasOwn(link, "_src") || Object.hasOwn(link, "_tgt")) {
      from = text(link._src, "legacy direction source", 256)
      to = text(link._tgt, "legacy direction target", 256)
      if (!((from === source && to === target) || (from === target && to === source))) fail("Legacy direction markers may reverse an arc but cannot redirect it to unrelated nodes.")
      legacyDirectionMarkersApplied += 1
    }
    if (link.confidence !== undefined && !["EXTRACTED", "INFERRED", "AMBIGUOUS"].includes(link.confidence as string)) fail("Unsupported graphify confidence label.")
    if (link.confidence_score !== undefined && (typeof link.confidence_score !== "number" || link.confidence_score < 0 || link.confidence_score > 1)) fail("confidence_score must be a finite unit-interval claim.")
    const sourceObservationIds = sources(link)
    const linkDigest = `sha256:${hashCanonical(link)}`
    const mapping = mappings.get(relation)
    if (!mapping) {
      if (request.unknownRelationPolicy === "reject") fail(`No semantic mapping was supplied for relation ${relation}.`)
      heldRelations.push({ index, relation, source: from, target: to, sourceObservationIds, linkDigest, reason: "unmapped-relation" })
      return
    }
    if (mapping.reverse) [from, to] = [to, from]
    edges.push({
      id: `graphify-edge:${request.tenantId}:${request.namespace}:${index}:${hashCanonical(link).slice(0, 24)}`,
      tenantId: request.tenantId, kind: mapping.kind, from: nodeIds.get(from)!, to: nodeIds.get(to)!, sourceObservationIds,
      attributes: { graphify: structuredClone(link) as Record<string, JsonValue>, linkDigest, mappingDeclared: true, mappingReversed: mapping.reverse, confidenceCalibrated: false },
    })
  })
  if ([...sourceBindings.keys()].some((path) => !encounteredFiles.has(path))) fail("A source-file binding must refer to a node or link in this export.")
  const graph: SystemGraph = { contract: "governed-system-graph.v1", tenantId: request.tenantId, nodes, edges }
  validateSystemGraph(graph)
  const body: Omit<GraphifyImportReceipt, "contentDigest"> = {
    contract: "graphify.import.receipt.v1", tenantId: request.tenantId, importId: request.importId,
    inputDigest: `sha256:${hashCanonical(request)}`, exportedGraphDigest: `sha256:${hashCanonical(request.graph)}`,
    sourceSchemaVersion: metadata.schema_version === 1 ? 1 : null, graphifyVersionClaim,
    graph, graphDigest: graphDigest(graph), sourceObservationIds: [...allSources].sort(),
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    nodeIdBindings: [...nodeIds].map(([graphifyId, systemNodeId]) => ({ graphifyId, systemNodeId })),
    heldRelations, unboundSourceFiles: [...unboundFiles].sort(), missingSourceItemCount, legacyDirectionMarkersApplied,
    conflictEdgeIds: edges.filter((edge) => edge.kind === "conflicts-with").map((edge) => edge.id), partial: true,
    limitations: [
      "Imported nodes and relationships are extraction claims, not admitted facts or executable code.",
      "All nodes remain partial; Graphify extraction, confidence labels and community membership do not establish complete coverage or calibrated probabilities.",
      "Relation meanings and direction conversions are explicitly caller-declared; no default conversion from calls, contains, imports or similarity is inferred.",
      "Parallel and conflict links remain separate; duplicate node identities and nonempty hyperedges are refused rather than collapsed.",
      "Source-file bindings preserve declared provenance only; raw export custody does not prove source truth, measurement support, tenant entitlement or commercial rights.",
      "No Graphify executable, agent skill, model, network fetch, database exporter, file reader or admission operation was run.",
    ],
    standing: "UNADMITTED", authoritative: false, executionAuthorized: false,
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function fail(message: string): never { throw new FoundationError("graphify-import", message) }
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail(`${label} must be a plain object.`)
  return value as Record<string, unknown>
}
function exact(value: unknown, keys: readonly string[], label: string): void {
  const record = object(value, label)
  if (Object.keys(record).length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))) fail(`${label} contains missing or unexpected fields.`)
}
function collection(value: unknown, label: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail(`${label} exceeds its collection boundary.`)
  return value
}
function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== "string" || !value || value.trim() !== value || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) fail(`${label} must be bounded text.`)
  return value
}
function identifier(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value)) fail(`${label} must be a bounded identifier.`)
}
function ids(value: unknown, label: string): asserts value is string[] {
  const values = collection(value, label, 128)
  if (!values.length) fail(`${label} must be nonempty.`)
  values.forEach((id) => identifier(id, label))
  if (new Set(values).size !== values.length) fail(`${label} cannot contain duplicates.`)
}
function validateJson(value: unknown): void {
  let count = 0
  const ancestors = new Set<object>()
  const tenantDescriptor = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId") : undefined
  const expectedTenant = tenantDescriptor && Object.hasOwn(tenantDescriptor, "value") ? tenantDescriptor.value : undefined
  const visit = (item: unknown, depth: number) => {
    if (++count > 8_192 || depth > 12) fail("Input exceeds the finite JSON complexity boundary.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON numbers are refused."); return }
    if (typeof item === "string") { if (item.length > 4_096) fail("Oversized text is refused."); return }
    if (!item || typeof item !== "object" || ancestors.has(item)) fail("Only acyclic finite JSON is accepted.")
    if (Object.getOwnPropertySymbols(item).length) fail("JSON cannot contain symbol keys.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("JSON accessors are refused without evaluation.")
    ancestors.add(item)
    if (Array.isArray(item)) {
      if (item.length > 512 || Object.keys(item).length !== item.length || !Object.keys(item).every((key, index) => key === String(index))) fail("Only dense bounded JSON arrays are accepted.")
      for (const child of item) visit(child, depth + 1)
    } else {
      object(item, "JSON object")
      if (Object.keys(item).length > 128 || Object.values(descriptors).some((descriptor) => !descriptor.enumerable)) fail("Only bounded enumerable JSON objects are accepted.")
      for (const [key, child] of Object.entries(item)) {
        if (!key || key.length > 256) fail("Invalid JSON property name.")
        if (key === "tenantId" && child !== expectedTenant) fail("Nested graph metadata cannot cross the request tenant boundary.")
        if (key === "authoritative" && child !== false) fail("Imported graph metadata cannot claim authority.")
        if ((key === "standing" || key === "admission") && child !== "UNADMITTED") fail("Imported graph metadata must remain unadmitted.")
        visit(child, depth + 1)
      }
    }
    ancestors.delete(item)
  }
  visit(value, 0)
}
