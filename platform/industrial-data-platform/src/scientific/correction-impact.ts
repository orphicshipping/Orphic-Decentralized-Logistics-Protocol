import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { graphDigest, validateSystemGraph, type SystemGraph, type SystemEdge } from "./system-graph"

export const CORRECTION_IMPACT_TRANSFORMATIONS = {
  "evidence.correction-impact": { version: "evidence.correction-impact.v1", entrypoint: "src/scientific/correction-impact.ts", inputSchema: "evidence.correction-impact.request.v1", outputSchema: "evidence.correction-impact.receipt.v1" },
} as const
type Role = "SOURCE" | "DERIVED" | "PROJECTION" | "DELIVERY" | "DECISION" | "OTHER"
type Reliance = { edgeId: string; prerequisiteNodeId: string; dependentNodeId: string; sourceObservationIds: string[] }
type Correction = { id: string; claimObservationId: string; sourceNodeId: string; sourceContentDigest: string; replacementNodeId: string | null; replacementContentDigest: string | null; declaredDisposition: "PROPOSED" | "DECLARED_ACCEPTED" | "DECLARED_REJECTED"; reviewObservationId: string | null; sourceObservationIds: string[] }
export type CorrectionImpactRequest = {
  contract: "evidence.correction-impact.request.v1"; tenantId: string; assessmentId: string; inputObservationIds: string[]
  graph: SystemGraph; graphDigest: string
  artifactRoles: { nodeId: string; role: Role }[]
  dependencies: Reliance[]
  unresolvedDependencies: { dependentNodeId: string; externalReference: string; sourceObservationIds: string[] }[]
  corrections: Correction[]
  budget: { maxVisitedNodesPerCorrection: number; maxTraversedEdgesPerCorrection: number; maxDepth: number }
}
type RecordValue = Record<string, unknown>
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const HASH = /^sha256:[a-f0-9]{64}$/
const ROLES: Role[] = ["SOURCE", "DERIVED", "PROJECTION", "DELIVERY", "DECISION", "OTHER"]
const RELIANCE_KINDS = new Set(["input-to", "output-of", "derives-from"])

/** Conditional dependency-use impact only. Original evidence, accepted history and deliveries never change. */
export function executeCorrectionImpact(payload: unknown) {
  strictJson(payload)
  const r = record(payload)
  exact(r, ["contract", "tenantId", "assessmentId", "inputObservationIds", "graph", "graphDigest", "artifactRoles", "dependencies", "unresolvedDependencies", "corrections", "budget"])
  if (r.contract !== "evidence.correction-impact.request.v1") fail("contract", "The exact correction-impact request contract is required.")
  const tenantId = identifier(r.tenantId), assessmentId = identifier(r.assessmentId), declaredSources = references(r.inputObservationIds)
  const request = structuredClone(r) as unknown as CorrectionImpactRequest
  const graph = request.graph, usedSources = new Set<string>()
  exact(record(graph), ["contract", "tenantId", "nodes", "edges"])
  list(graph.nodes, 1, 64); list(graph.edges, 0, 128)
  if (graph.tenantId !== tenantId) fail("tenant", "The graph must belong to the exact request tenant.")
  validateSystemGraph(graph)
  if (request.graphDigest !== graphDigest(graph)) fail("digest", "Graph digest differs from the full retained typed graph.")
  const nodes = new Map(graph.nodes.map((node) => [node.id, node])), edges = new Map(graph.edges.map((edge) => [edge.id, edge]))
  for (const node of graph.nodes) {
    exact(record(node), ["id", "tenantId", "kind", "contentDigest", "sourceObservationIds", "partial", "attributes"])
    identifier(node.id); consume(node.sourceObservationIds, usedSources)
  }
  for (const edge of graph.edges) {
    exact(record(edge), ["id", "tenantId", "kind", "from", "to", "sourceObservationIds", "attributes"])
    identifier(edge.id); consume(edge.sourceObservationIds, usedSources)
  }
  const roles = new Map<string, Role>()
  for (const raw of list(request.artifactRoles, graph.nodes.length, graph.nodes.length)) {
    const row = record(raw); exact(row, ["nodeId", "role"])
    const id = identifier(row.nodeId), node = nodes.get(id)
    if (!node || roles.has(id) || !ROLES.includes(row.role as Role)) fail("role", "Every retained node needs exactly one explicit supported artifact role.")
    if ((row.role === "SOURCE") !== (node.kind === "observation")) fail("role", "SOURCE roles are exactly the existing observation nodes; labels cannot hide a source alias.")
    roles.set(id, row.role as Role)
  }
  const dependencies: Reliance[] = [], selectedEdges = new Set<string>()
  const children = new Map<string, Reliance[]>(graph.nodes.map((node) => [node.id, []]))
  for (const raw of list(request.dependencies, 0, 128)) {
    const row = record(raw); exact(row, ["edgeId", "prerequisiteNodeId", "dependentNodeId", "sourceObservationIds"])
    const edgeId = identifier(row.edgeId), edge = edges.get(edgeId)
    const prerequisite = identifier(row.prerequisiteNodeId), dependent = identifier(row.dependentNodeId)
    if (!edge || selectedEdges.has(edgeId) || !RELIANCE_KINDS.has(edge.kind)) fail("dependency", "Each reliance needs one unique retained computational edge; history, conflict and physical-causality edges are not reliance.")
    const expected = relianceDirection(edge)
    if (prerequisite !== expected[0] || dependent !== expected[1]) fail("direction", "Reliance endpoints contradict the fixed edge-kind direction.")
    const refs = references(row.sourceObservationIds)
    if (canonical(refs) !== canonical([...edge.sourceObservationIds].sort())) fail("lineage", "A reliance declaration must retain the exact supporting edge source set.")
    consume(refs, usedSources); selectedEdges.add(edgeId)
    const dependency = { edgeId, prerequisiteNodeId: prerequisite, dependentNodeId: dependent, sourceObservationIds: refs }
    dependencies.push(dependency); children.get(prerequisite)!.push(dependency)
  }
  for (const bucket of children.values()) bucket.sort((a, b) => compare(a.edgeId, b.edgeId))
  const unresolved = list(request.unresolvedDependencies, 0, 32).map((raw) => {
    const row = record(raw); exact(row, ["dependentNodeId", "externalReference", "sourceObservationIds"])
    const dependentNodeId = identifier(row.dependentNodeId), externalReference = identifier(row.externalReference)
    if (!nodes.has(dependentNodeId) || nodes.has(externalReference)) fail("unresolved", "Unresolved references need an existing dependent and an external identity absent from this graph.")
    const sourceObservationIds = references(row.sourceObservationIds); consume(sourceObservationIds, usedSources)
    return { dependentNodeId, externalReference, sourceObservationIds }
  })
  if (new Set(unresolved.map((row) => `${row.dependentNodeId}\0${row.externalReference}`)).size !== unresolved.length) fail("unresolved", "Duplicate unresolved reliance references are forbidden.")
  const correctionIds = new Set<string>()
  const corrections = list(request.corrections, 1, 8).map((raw) => {
    const row = record(raw)
    exact(row, ["id", "claimObservationId", "sourceNodeId", "sourceContentDigest", "replacementNodeId", "replacementContentDigest", "declaredDisposition", "reviewObservationId", "sourceObservationIds"])
    const id = identifier(row.id), claim = identifier(row.claimObservationId), sourceNodeId = identifier(row.sourceNodeId), source = nodes.get(sourceNodeId)
    if (correctionIds.has(id) || nodes.has(id) || nodes.has(claim) || id === claim) fail("correction", "Correction, retained-node and claim identities must remain distinct and correction IDs unique.")
    correctionIds.add(id)
    if (!source || roles.get(sourceNodeId) !== "SOURCE" || row.sourceContentDigest !== source.contentDigest) fail("correction", "Correction must bind an exact retained source observation and content digest.")
    if (!["PROPOSED", "DECLARED_ACCEPTED", "DECLARED_REJECTED"].includes(String(row.declaredDisposition))) fail("correction", "A supported declared disposition is required; no canonical review is inferred.")
    const refs = references(row.sourceObservationIds); consume(refs, usedSources)
    if (!refs.includes(claim)) fail("lineage", "The exact correction claim observation must be retained in its source references.")
    if (row.declaredDisposition === "PROPOSED") { if (row.reviewObservationId !== null) fail("review", "A proposed claim cannot impersonate a completed review reference.") }
    else {
      const review = identifier(row.reviewObservationId)
      if (!refs.includes(review) || review === claim || nodes.has(review)) fail("review", "Declared review needs its own distinct source observation reference.")
    }
    if (row.replacementNodeId === null) { if (row.replacementContentDigest !== null) fail("replacement", "Absent replacement must retain an absent digest.") }
    else {
      const replacement = nodes.get(identifier(row.replacementNodeId))
      if (!HASH.test(String(row.replacementContentDigest))) fail("replacement", "Declared replacement requires a full content digest.")
      if (replacement && (roles.get(replacement.id) !== "SOURCE" || replacement.contentDigest !== row.replacementContentDigest)) fail("replacement", "Retained replacement identity or source content differs.")
      if (row.replacementNodeId === sourceNodeId || row.replacementContentDigest === row.sourceContentDigest) fail("replacement", "A replacement needs distinct source bytes, not another alias of the original evidence.")
    }
    return { ...row, sourceObservationIds: refs } as unknown as Correction
  })
  const claims = corrections.map((correction) => correction.claimObservationId)
  const reviews = corrections.flatMap((correction) => correction.reviewObservationId === null ? [] : [correction.reviewObservationId])
  if (new Set(claims).size !== claims.length || new Set(reviews).size !== reviews.length || reviews.some((review) => claims.includes(review))
    || [...correctionIds].some((id) => usedSources.has(id))) fail("identity", "Correction, claim and review occurrences must remain distinct across the bounded correction list; shared batch reviews require another contract.")
  const budget = record(request.budget)
  exact(budget, ["maxVisitedNodesPerCorrection", "maxTraversedEdgesPerCorrection", "maxDepth"])
  const maxNodes = integer(budget.maxVisitedNodesPerCorrection, 1, 64), maxEdges = integer(budget.maxTraversedEdgesPerCorrection, 0, 128), maxDepth = integer(budget.maxDepth, 0, 32)
  if (canonical([...usedSources].sort()) !== canonical(declaredSources)) fail("lineage", "Input observation IDs must exactly equal all graph, reliance, unresolved and correction source references.")
  const cycle = cycleWitness([...nodes.keys()].sort(), children)
  const causes = new Map<string, string[]>(graph.nodes.map((node) => [node.id, []]))
  const scenarios = corrections.map((correction) => {
    const roots = graph.nodes.filter((node) => node.kind === "observation" && node.contentDigest === correction.sourceContentDigest).map((node) => node.id).sort()
    const visited = new Map<string, number>(), frontier = new Set<string>(), traversed: string[] = []
    const rejected = correction.declaredDisposition === "DECLARED_REJECTED"
    let truncated = false
    if (!cycle && !rejected) {
      for (const id of roots) { if (visited.size < maxNodes) visited.set(id, 0); else { frontier.add(id); truncated = true } }
      const queue = [...visited.keys()]
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const id = queue[cursor], depth = visited.get(id)!
        for (const edge of children.get(id)!) {
          const dependent = edge.dependentNodeId
          if (depth >= maxDepth || traversed.length >= maxEdges) { if (!visited.has(dependent)) { frontier.add(dependent); truncated = true }; continue }
          traversed.push(edge.edgeId)
          if (visited.has(dependent)) continue
          if (visited.size >= maxNodes) { frontier.add(dependent); truncated = true; continue }
          visited.set(dependent, depth + 1); queue.push(dependent)
        }
      }
      for (const id of visited.keys()) causes.get(id)!.push(correction.id)
      for (const id of visited.keys()) frontier.delete(id)
    }
    const replacementRetained = correction.replacementNodeId !== null && nodes.has(correction.replacementNodeId)
    return {
      correctionId: correction.id, claimObservationId: correction.claimObservationId, declaredDisposition: correction.declaredDisposition,
      reviewObservationId: correction.reviewObservationId, acceptedHistoryEstablished: false,
      scenario: rejected ? "DECLARED_REJECTION_NO_ACTIVE_SCENARIO" : correction.declaredDisposition === "PROPOSED" ? "IF_PROPOSED_CORRECTION_TAKES_EFFECT" : "IF_DECLARED_ACCEPTANCE_IS_EFFECTIVE",
      sourceNodeId: correction.sourceNodeId, sourceContentDigest: correction.sourceContentDigest, exactContentAliasRoots: roots,
      replacementNodeId: correction.replacementNodeId, replacementContentDigest: correction.replacementContentDigest,
      replacementRetained, replacementReachedByCorrectedReliance: correction.replacementNodeId === null ? null : visited.has(correction.replacementNodeId),
      traversalStatus: cycle ? "HELD_CYCLE" : rejected ? "NOT_RUN_DECLARED_REJECTION" : truncated ? "PARTIAL" : "COMPLETE_WITHIN_SELECTED_RELIANCE",
      visited: [...visited].sort(([a], [b]) => compare(a, b)).map(([nodeId, depth]) => ({ nodeId, depth })),
      traversedEdgeIds: traversed, unvisitedFrontierNodeIds: [...frontier].sort(), truncated,
      unresolvedDependenciesAtReachedNodes: unresolved.filter((row) => visited.has(row.dependentNodeId)),
    }
  })
  const omitted = graph.edges.filter((edge) => RELIANCE_KINDS.has(edge.kind) && !selectedEdges.has(edge.id)).map((edge) => edge.id).sort()
  const partialNodes = graph.nodes.filter((node) => node.partial).map((node) => node.id).sort()
  const partial = omitted.length > 0 || unresolved.length > 0 || partialNodes.length > 0 || scenarios.some((scenario) => scenario.truncated || !scenario.replacementRetained)
  const projections = [...nodes.keys()].sort().map((nodeId) => {
    const role = roles.get(nodeId)!, affectedBy = causes.get(nodeId)!.sort(), reached = affectedBy.length > 0
    const rootForCorrectionIds = scenarios.filter((scenario) => affectedBy.includes(scenario.correctionId) && scenario.exactContentAliasRoots.includes(nodeId)).map((scenario) => scenario.correctionId).sort()
    const needsReview = affectedBy.some((id) => !rootForCorrectionIds.includes(id))
    return { nodeId, contentDigest: nodes.get(nodeId)!.contentDigest, nodeKind: nodes.get(nodeId)!.kind, declaredArtifactRole: role,
      status: cycle ? "NOT_ASSESSED_CYCLE" : reached ? needsReview ? "REQUIRES_REEVALUATION" : "CORRECTION_SOURCE_REFERENCE" : "NOT_REACHED_IN_SELECTED_RELIANCE",
      affectedByCorrectionIds: affectedBy, rootForCorrectionIds, requiresReevaluation: needsReview,
      suggestedReview: !needsReview ? null : role === "DELIVERY" ? "REVIEW_DELIVERY_AND_RECORDED_RECIPIENTS" : role === "PROJECTION" ? "RECOMPUTE_PROJECTION_UNDER_EXPLICIT_CONTRACT" : role === "DECISION" ? "HUMAN_DECISION_REVIEW" : "REVIEW_DERIVED_RELIANCE",
      currentnessEstablished: false, canonicalStateChanged: false }
  })
  const body = {
    contract: "evidence.correction-impact.receipt.v1", operationVersion: "evidence.correction-impact.v1", tenantId, assessmentId,
    inputDigest: digest(r), graphDigest: request.graphDigest, sourceObservationIds: declaredSources,
    status: cycle ? "HELD" : partial ? "PARTIAL" : "ASSESSED", cycle: { detected: cycle !== null, witnessNodeIds: cycle },
    scenarios, projections, traversalPolicy: { ...request.budget, direction: "EXPLICIT_PREREQUISITE_TO_DEPENDENT", aliasPolicy: "OBSERVATION_NODES_WITH_EXACT_DECLARED_CONTENT_DIGEST" },
    coverage: { selectedRelianceEdgeIds: dependencies.map((edge) => edge.edgeId).sort(), omittedEligibleEdgeIds: omitted,
      unresolvedDependencies: unresolved, partialNodeIds: partialNodes, declaredTraversalComplete: !cycle && !scenarios.some((scenario) => scenario.truncated), scientificDependencyCompletenessEstablished: false },
    acceptedCorrectionHistoryEstablished: false, originalEvidenceRewritten: false, canonicalStalenessUpdated: false,
    deliveriesRevoked: false, recipientNotificationsSent: false, recomputationDispatched: false,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Conditional reevaluation over supplied typed dependencies only. Correction/review references and content digests are declared, not authenticated accepted history.",
      "Only explicitly selected input-to, output-of and derives-from edges are traversed with fixed directions. Causal, conflict, correction, comparison and physical-flow relationships do not become computational reliance.",
      "Nodes outside a bounded traversal are not certified current or unaffected. Missing references, omitted eligible edges, partial records and budget stops remain visible.",
      "Exact-content observation aliases share a declared source root; equal values alone are not compared. Evidence, results, decisions and deliveries remain unchanged.",
      "A delivery projection creates no recipient notification, correction publication, revocation, admission or actuation authority.",
    ],
  }
  return { ...body, contentDigest: digest(body) }
}

function relianceDirection(edge: SystemEdge): [string, string] { return edge.kind === "input-to" ? [edge.from, edge.to] : [edge.to, edge.from] }
function cycleWitness(ids: string[], children: Map<string, Reliance[]>): string[] | null {
  const colors = new Map<string, number>()
  for (const start of ids) {
    if (colors.has(start)) continue
    const stack = [{ id: start, cursor: 0 }]; colors.set(start, 1)
    while (stack.length) {
      const current = stack.at(-1)!, next = children.get(current.id)![current.cursor++]
      if (!next) { colors.set(current.id, 2); stack.pop(); continue }
      const neighbor = next.dependentNodeId
      if (colors.get(neighbor) === 1) return [...stack.slice(stack.findIndex((frame) => frame.id === neighbor)).map((frame) => frame.id), neighbor]
      if (!colors.has(neighbor)) { colors.set(neighbor, 1); stack.push({ id: neighbor, cursor: 0 }) }
    }
  }
  return null
}
function strictJson(value: unknown): void {
  const ancestors = new Set<object>(); let nodes = 0, textBytes = 0
  const tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("budget", "Request exceeds retained JSON node/depth limits.")
    if (typeof item === "string") { textBytes += Buffer.byteLength(item); if (textBytes > 58 * 1024) fail("budget", "Text exceeds the retained byte budget."); return }
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("json", "Nonfinite JSON is refused."); return }
    if (!item || typeof item !== "object" || ancestors.has(item)) fail("json", "Only acyclic plain JSON is accepted.")
    if (Object.getPrototypeOf(item) !== (Array.isArray(item) ? Array.prototype : Object.prototype) && Object.getPrototypeOf(item) !== null) fail("json", "Custom JSON prototypes are refused.")
    const keys = Reflect.ownKeys(item)
    if (keys.some((key) => typeof key !== "string")) fail("json", "Symbol fields are refused.")
    if (Array.isArray(item) && (keys.length !== item.length + 1 || item.length > 4096)) fail("json", "Sparse or decorated arrays exceed the profile.")
    if (Array.isArray(item)) for (let i = 0; i < item.length; i++) if (!Object.hasOwn(item, i)) fail("json", "Sparse array indices are refused.")
    ancestors.add(item)
    for (const key of keys) {
      if (Array.isArray(item) && key === "length") continue
      textBytes += Buffer.byteLength(String(key)); if (textBytes > 58 * 1024) fail("budget", "Keys exceed the retained byte budget.")
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!
      if (!descriptor.enumerable || !("value" in descriptor)) fail("json", "Getters and hidden fields are refused before evaluation.")
      if (["__proto__", "prototype", "constructor"].includes(String(key))) fail("json", "Unsafe JSON property.")
      if (key === "tenantId" && descriptor.value !== tenant) fail("tenant", "Nested tenant boundaries must agree.")
      if (["standing", "admission"].includes(String(key)) && descriptor.value !== "UNADMITTED") fail("authority", "A graph claim cannot promote foreign standing.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "admissionGranted"].includes(String(key)) && descriptor.value !== false) fail("authority", "Nested authority claims are refused.")
      visit(descriptor.value, depth + 1)
    }
    ancestors.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("budget", "Request exceeds the 58 KiB retained profile.")
}
function record(value: unknown): RecordValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("shape", "A plain JSON object is required."); return value as RecordValue }
function exact(value: RecordValue, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("shape", "Unexpected or missing correction-impact field.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("bounds", `Expected ${min}..${max} array entries.`); return value }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("identifier", "A bounded explicit identity is required."); return value }
function references(value: unknown): string[] { const refs = list(value, 1, 256).map(identifier); if (new Set(refs).size !== refs.length) fail("lineage", "Source references must be unique."); return refs.sort() }
function consume(value: unknown, target: Set<string>): void { references(value).forEach((id) => target.add(id)) }
function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) fail("budget", `Expected an integer ${min}..${max}.`); return value }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function fail(code: string, message: string): never { throw new FoundationError(`correction-impact-${code}`, message) }
