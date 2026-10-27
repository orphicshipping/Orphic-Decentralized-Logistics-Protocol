import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { Observation, ObservationCoverage, ObservationInterval, Presence } from "../decision/observation"
import type { SettlementCapture } from "../decision/settlement"
import { validateSystemGraph, type GraphRetrieval, type JsonValue, type SystemEdge, type SystemEdgeKind, type SystemNode } from "../scientific/system-graph"

export const GOVERNED_TWIN_OVERLAY_CONTRACT = "twin.governed-overlay.v1" as const
export const GOVERNED_TWIN_OVERLAY_MAX_BYTES = 2 * 1024 * 1024

const MAX_RETRIEVALS = 8
const MAX_GRAPH_NODES = 2_000
const MAX_GRAPH_EDGES = 5_000
const MAX_SETTLEMENTS = 100
const MAX_SETTLEMENT_OBSERVATIONS = 500
const GRAPH_DIGEST = /^sha256:[0-9a-f]{64}$/
const HEX_DIGEST = /^[0-9a-f]{64}$/
const TIME_SCALES = new Set(["GPS", "UTC", "Galileo", "TAI", "unknown"])
const EDGE_KINDS = new Set<SystemEdgeKind>(["observes", "input-to", "output-of", "derives-from", "constrains", "certifies", "conflicts-with", "corrects", "acted-on", "resulted-in"])

export type GovernedSettlementObservation = Pick<
  Observation,
  | "id"
  | "subject"
  | "predicate"
  | "value"
  | "presence"
  | "unit"
  | "digest"
  | "observationTime"
  | "observationScale"
  | "observationInterval"
  | "receiptTime"
  | "uncertainty"
  | "coverage"
  | "conflictsWith"
  | "sourceKind"
  | "sourceIds"
  | "producer"
  | "assumptions"
>

export type GovernedSettlementSummary = {
  tenantId: string
  decisionId: string
  stage: SettlementCapture["decision"]["stage"]
  recordedObservationIds: string[]
  absentMetrics: string[]
  observations: GovernedSettlementObservation[]
}

export type GovernedGraphSummary = {
  contract: GraphRetrieval["contract"]
  graphDigest: string
  query: GraphRetrieval["query"]
  nodes: SystemNode[]
  edges: SystemEdge[]
  depthByNode: Record<string, number>
  truncated: boolean
  standing: "UNADMITTED"
  authoritative: false
}

export type GovernedTwinOverlay = {
  contract: typeof GOVERNED_TWIN_OVERLAY_CONTRACT
  tenantId: string
  graphRetrievals: GovernedGraphSummary[]
  settlements: GovernedSettlementSummary[]
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  overlayDigest: string
}

export function createGovernedTwinOverlay(input: {
  tenantId: string
  graphRetrievals?: readonly GraphRetrieval[]
  settlements?: readonly SettlementCapture[]
}): GovernedTwinOverlay {
  requireTenant(input.tenantId)
  for (const retrieval of input.graphRetrievals ?? []) validateGraphSummary(retrieval, input.tenantId)
  const graphRetrievals = JSON.parse(canonical(input.graphRetrievals ?? [])) as GovernedGraphSummary[]
  const settlements = (input.settlements ?? []).map((capture) => projectSettlement(capture, input.tenantId))
  const sourceObservationIds = [...new Set([
    ...graphRetrievals.flatMap((retrieval) => [
      ...retrieval.nodes.flatMap((node) => node.sourceObservationIds),
      ...retrieval.edges.flatMap((edge) => edge.sourceObservationIds),
    ]),
    ...settlements.flatMap((settlement) => settlement.observations.flatMap((observation) => observation.sourceIds)),
  ])].sort()
  const base = {
    contract: GOVERNED_TWIN_OVERLAY_CONTRACT,
    tenantId: input.tenantId,
    graphRetrievals,
    settlements,
    sourceObservationIds,
    standing: "UNADMITTED" as const,
    authoritative: false as const,
  }
  return validateGovernedTwinOverlay({ ...base, overlayDigest: hashCanonical(base) }, input.tenantId)
}

export function validateGovernedTwinOverlay(input: unknown, expectedTenantId?: string): GovernedTwinOverlay {
  if (!plain(input)) throw new FoundationError("twin-overlay", "The governed twin overlay must be an object.")
  const overlay = structuredClone(input) as GovernedTwinOverlay
  if (
    overlay.contract !== GOVERNED_TWIN_OVERLAY_CONTRACT
    || overlay.standing !== "UNADMITTED"
    || overlay.authoritative !== false
    || !HEX_DIGEST.test(overlay.overlayDigest)
  ) throw new FoundationError("twin-overlay", "The governed twin overlay has an invalid contract, standing, authority, or digest.")
  requireTenant(overlay.tenantId)
  if (expectedTenantId != null && overlay.tenantId !== expectedTenantId) {
    throw new FoundationError("twin-overlay-tenant", "The governed twin overlay crosses the projection tenant boundary.")
  }
  if (!Array.isArray(overlay.graphRetrievals) || overlay.graphRetrievals.length > MAX_RETRIEVALS) {
    throw new FoundationError("twin-overlay-bound", `A governed twin overlay accepts at most ${MAX_RETRIEVALS} graph retrievals.`)
  }
  if (!Array.isArray(overlay.settlements) || overlay.settlements.length > MAX_SETTLEMENTS) {
    throw new FoundationError("twin-overlay-bound", `A governed twin overlay accepts at most ${MAX_SETTLEMENTS} settlement summaries.`)
  }
  if (overlay.graphRetrievals.length + overlay.settlements.length === 0) {
    throw new FoundationError("twin-overlay", "A governed twin overlay must carry graph or settlement evidence.")
  }
  let nodeCount = 0
  let edgeCount = 0
  for (const retrieval of overlay.graphRetrievals) {
    validateGraphSummary(retrieval, overlay.tenantId)
    nodeCount += retrieval.nodes.length
    edgeCount += retrieval.edges.length
  }
  if (nodeCount > MAX_GRAPH_NODES || edgeCount > MAX_GRAPH_EDGES) {
    throw new FoundationError("twin-overlay-bound", "The governed twin overlay exceeds its aggregate graph bounds.")
  }
  let observationCount = 0
  for (const settlement of overlay.settlements) {
    validateSettlementSummary(settlement, overlay.tenantId)
    observationCount += settlement.observations.length
  }
  if (observationCount > MAX_SETTLEMENT_OBSERVATIONS) {
    throw new FoundationError("twin-overlay-bound", "The governed twin overlay exceeds its settlement-observation bound.")
  }
  const expectedSources = [...new Set([
    ...overlay.graphRetrievals.flatMap((retrieval) => [
      ...retrieval.nodes.flatMap((node) => node.sourceObservationIds),
      ...retrieval.edges.flatMap((edge) => edge.sourceObservationIds),
    ]),
    ...overlay.settlements.flatMap((settlement) => settlement.observations.flatMap((observation) => observation.sourceIds)),
  ])].sort()
  if (!stringArray(overlay.sourceObservationIds) || canonical(overlay.sourceObservationIds) !== canonical(expectedSources)) {
    throw new FoundationError("twin-overlay-lineage", "The governed twin overlay source lineage does not match its retained evidence.")
  }
  const { overlayDigest, ...base } = overlay
  if (hashCanonical(base) !== overlayDigest) throw new FoundationError("twin-overlay-integrity", "The governed twin overlay failed its digest contract.", 409)
  assertFiniteJson(overlay as unknown as JsonValue, "governed twin overlay")
  if (Buffer.byteLength(canonical(overlay), "utf8") > GOVERNED_TWIN_OVERLAY_MAX_BYTES) {
    throw new FoundationError("twin-overlay-size", "The governed twin overlay exceeds the 2 MiB response boundary.", 413)
  }
  return overlay
}

function projectSettlement(capture: SettlementCapture, expectedTenantId: string): GovernedSettlementSummary {
  if (capture.contract !== "decision.operational-settlement.v1" || capture.standing !== "UNADMITTED" || capture.authoritative !== false
    || capture.tenantId !== expectedTenantId || capture.decision.admission !== "UNADMITTED" || capture.decision.production !== "NO-GO") {
    throw new FoundationError("twin-overlay-settlement", "The twin accepts only non-authoritative operational-settlement captures.")
  }
  const selected = new Set(capture.recordedObservationIds)
  const observations = capture.decision.observations
    .filter((observation) => selected.has(observation.id))
    .map((observation) => ({
      id: observation.id,
      subject: observation.subject,
      predicate: observation.predicate,
      value: observation.value,
      presence: observation.presence,
      unit: observation.unit,
      digest: observation.digest,
      observationTime: observation.observationTime,
      observationScale: observation.observationScale,
      observationInterval: observation.observationInterval,
      receiptTime: observation.receiptTime,
      uncertainty: observation.uncertainty,
      coverage: observation.coverage,
      conflictsWith: observation.conflictsWith,
      sourceKind: observation.sourceKind,
      sourceIds: observation.sourceIds,
      producer: observation.producer,
      assumptions: observation.assumptions,
    }))
  if (observations.length !== selected.size) {
    throw new FoundationError("twin-overlay-settlement", "Every projected settlement observation must exist on the retained decision.")
  }
  return {
    tenantId: capture.tenantId,
    decisionId: capture.decision.id,
    stage: capture.decision.stage,
    recordedObservationIds: [...capture.recordedObservationIds],
    absentMetrics: [...capture.absentMetrics],
    observations,
  }
}

function validateGraphSummary(retrieval: GovernedGraphSummary, tenantId: string): void {
  if (!plain(retrieval) || retrieval.contract !== "governed-system-graph.retrieval.v1" || retrieval.standing !== "UNADMITTED" || retrieval.authoritative !== false || !GRAPH_DIGEST.test(retrieval.graphDigest)) {
    throw new FoundationError("twin-overlay-graph", "The overlay graph retrieval has an invalid contract, digest, or authority boundary.")
  }
  if (!Array.isArray(retrieval.nodes) || !Array.isArray(retrieval.edges)) throw new FoundationError("twin-overlay-graph", "The overlay graph retrieval needs node and edge arrays.")
  validateSystemGraph({ contract: "governed-system-graph.v1", tenantId, nodes: retrieval.nodes, edges: retrieval.edges })
  if (!plain(retrieval.query) || !Array.isArray(retrieval.query.seedNodeIds) || !["incoming", "outgoing", "both"].includes(retrieval.query.direction)
    || !Number.isInteger(retrieval.query.maxDepth) || retrieval.query.maxDepth < 0 || retrieval.query.maxDepth > 8
    || !Number.isInteger(retrieval.query.maxNodes) || retrieval.query.maxNodes < 1 || retrieval.query.maxNodes > 1_000
    || (retrieval.query.edgeKinds !== undefined && (!Array.isArray(retrieval.query.edgeKinds) || retrieval.query.edgeKinds.some((kind) => !EDGE_KINDS.has(kind))))) {
    throw new FoundationError("twin-overlay-graph", "The overlay graph query is invalid.")
  }
  const nodeIds = new Set(retrieval.nodes.map((node) => node.id))
  if (!stringArray(retrieval.query.seedNodeIds) || retrieval.query.seedNodeIds.length < 1 || retrieval.query.seedNodeIds.length > retrieval.query.maxNodes
    || new Set(retrieval.query.seedNodeIds).size !== retrieval.query.seedNodeIds.length || retrieval.query.seedNodeIds.some((id) => !nodeIds.has(id))) {
    throw new FoundationError("twin-overlay-graph", "The overlay graph query has an unknown or invalid seed.")
  }
  if (!plain(retrieval.depthByNode) || Object.keys(retrieval.depthByNode).length !== nodeIds.size) throw new FoundationError("twin-overlay-graph", "The overlay graph depths do not cover its nodes.")
  for (const [id, depth] of Object.entries(retrieval.depthByNode)) {
    if (!nodeIds.has(id) || !Number.isInteger(depth) || depth < 0 || depth > retrieval.query.maxDepth) throw new FoundationError("twin-overlay-graph", "The overlay graph has an invalid node depth.")
  }
  if (typeof retrieval.truncated !== "boolean") throw new FoundationError("twin-overlay-graph", "The overlay graph truncation flag is invalid.")
}

function validateSettlementSummary(settlement: GovernedSettlementSummary, expectedTenantId: string): void {
  if (!plain(settlement) || settlement.tenantId !== expectedTenantId || !identifier(settlement.decisionId) || !["candidate", "quoted", "booked", "monitoring", "exception", "reconciled"].includes(settlement.stage)) {
    throw new FoundationError("twin-overlay-settlement", "The settlement summary has an invalid decision identity or stage.")
  }
  if (!stringArray(settlement.recordedObservationIds) || new Set(settlement.recordedObservationIds).size !== settlement.recordedObservationIds.length
    || !stringArray(settlement.absentMetrics) || new Set(settlement.absentMetrics).size !== settlement.absentMetrics.length
    || !Array.isArray(settlement.observations)) throw new FoundationError("twin-overlay-settlement", "The settlement summary has invalid observation or absence lists.")
  const ids = settlement.observations.map((observation) => observation.id)
  if (canonical(ids) !== canonical(settlement.recordedObservationIds)) throw new FoundationError("twin-overlay-settlement", "The settlement observation membership differs from its declared list.")
  for (const observation of settlement.observations) validateSettlementObservation(observation, settlement.decisionId)
  const absent = settlement.observations
    .filter((observation) => observation.presence === "missing")
    .map((observation) => observation.predicate.replace(/^decision\.operational\./, ""))
  if (canonical(absent) !== canonical(settlement.absentMetrics)) throw new FoundationError("twin-overlay-settlement", "Missing settlement metrics differ from the declared absence list.")
}

function validateSettlementObservation(observation: GovernedSettlementObservation, decisionId: string): void {
  const presences: Presence[] = ["present", "missing"]
  if (!plain(observation) || !identifier(observation.id) || observation.subject !== decisionId || typeof observation.predicate !== "string" || !observation.predicate.startsWith("decision.operational.")
    || !presences.includes(observation.presence) || (observation.presence === "missing" ? observation.value !== null : observation.value === null)
    || (typeof observation.value !== "string" && typeof observation.value !== "number" && observation.value !== null)
    || (typeof observation.value === "number" && !Number.isFinite(observation.value))
    || (observation.unit !== null && typeof observation.unit !== "string") || !HEX_DIGEST.test(observation.digest ?? "")
    || (observation.observationTime === null) !== (observation.observationScale === null)
    || (observation.observationTime !== null && (!validInstant(observation.observationTime) || !TIME_SCALES.has(observation.observationScale ?? "")))
    || (observation.receiptTime !== null && !validInstant(observation.receiptTime))
    || (observation.uncertainty !== null && typeof observation.uncertainty !== "string")
    || (observation.sourceKind !== null && typeof observation.sourceKind !== "string")
    || !validProducer(observation.producer)) {
    throw new FoundationError("twin-overlay-settlement", "The overlay contains an invalid settlement observation.")
  }
  validateCoverage(observation.coverage)
  if (!stringArray(observation.sourceIds) || observation.sourceIds.length === 0 || !stringArray(observation.conflictsWith) || !stringArray(observation.assumptions)) {
    throw new FoundationError("twin-overlay-settlement", "The settlement observation has invalid lineage, conflicts, or assumptions.")
  }
  if (observation.observationInterval != null) validateInterval(observation.observationInterval)
}

function validateCoverage(coverage: ObservationCoverage): void {
  if (!plain(coverage) || !["complete", "partial", "unknown"].includes(coverage.status) || !stringArray(coverage.observed) || !stringArray(coverage.missing)
    || (coverage.note !== null && typeof coverage.note !== "string") || (coverage.status === "complete" && coverage.missing.length > 0)) {
    throw new FoundationError("twin-overlay-settlement", "The settlement observation has invalid coverage.")
  }
}

function validateInterval(interval: ObservationInterval): void {
  const start = Date.parse(interval.start)
  const end = Date.parse(interval.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || !TIME_SCALES.has(interval.scale)) {
    throw new FoundationError("twin-overlay-settlement", "The settlement observation has an invalid interval.")
  }
}

function validProducer(value: GovernedSettlementObservation["producer"]): boolean {
  return value === null || (plain(value) && identifier(value.tool) && identifier(value.version)
    && (value.library === null || typeof value.library === "string") && (value.libraryVersion === null || typeof value.libraryVersion === "string"))
}

function validInstant(value: string): boolean { return Number.isFinite(Date.parse(value)) }

function requireTenant(value: string): void {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(value)) throw new FoundationError("twin-overlay-tenant", "The governed twin overlay needs a bounded tenant identity.")
}

function identifier(value: unknown): value is string { return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 256 }
function stringArray(value: unknown): value is string[] { return Array.isArray(value) && value.every(identifier) }
function plain(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype }
function assertFiniteJson(value: JsonValue, label: string, ancestors = new Set<object>(), depth = 0, budget = { values: 0 }): void {
  budget.values += 1
  if (budget.values > 100_000 || depth > 32) throw new FoundationError("twin-overlay-json", `${label} exceeds its structural boundary.`)
  if (typeof value === "number" && !Number.isFinite(value)) throw new FoundationError("twin-overlay-json", `${label} contains a non-finite number.`)
  if (!value || typeof value !== "object") return
  if (ancestors.has(value)) throw new FoundationError("twin-overlay-json", `${label} must be acyclic.`)
  ancestors.add(value)
  if (Array.isArray(value)) for (const item of value) assertFiniteJson(item, label, ancestors, depth + 1, budget)
  else for (const item of Object.values(value)) assertFiniteJson(item, label, ancestors, depth + 1, budget)
  ancestors.delete(value)
}
