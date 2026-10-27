import { graphDigest, type SystemEdge, type SystemGraph, type SystemNode } from "../scientific/system-graph"
import type { CorrectionImpactRequest } from "../scientific/correction-impact"
import type { PilotRehearsalCase } from "./rehearsal"

/** Existing evidence is never changed by this synthetic proposed-correction projection. */
export function correctionImpactRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south", evidence = "obs-pilot-impact-measurement", claim = "obs-pilot-impact-correction"
  const node = (id: string, kind: SystemNode["kind"], digit: string): SystemNode => ({ id, tenantId, kind, contentDigest: `sha256:${digit.repeat(64)}`, sourceObservationIds: [evidence], partial: false, attributes: {} })
  const edge = (id: string, kind: SystemEdge["kind"], from: string, to: string): SystemEdge => ({ id, tenantId, kind, from, to, sourceObservationIds: [evidence], attributes: {} })
  const graph: SystemGraph = {
    contract: "governed-system-graph.v1", tenantId,
    nodes: [node("source-old", "observation", "1"), node("source-alias", "observation", "1"), node("source-replacement", "observation", "2"), node("method", "transformation", "3"), node("projection", "outcome", "4"), node("delivery", "outcome", "5"), node("unrelated", "entity", "6")],
    edges: [edge("input", "input-to", "source-old", "method"), edge("projected-output", "output-of", "projection", "method"), edge("delivered-derivation", "derives-from", "delivery", "projection"), edge("historical-correction", "corrects", "source-replacement", "source-old")],
  }
  const request: CorrectionImpactRequest = {
    contract: "evidence.correction-impact.request.v1", tenantId, assessmentId: "pilot-correction-impact", inputObservationIds: [evidence, claim], graph, graphDigest: graphDigest(graph),
    artifactRoles: [{ nodeId: "source-old", role: "SOURCE" }, { nodeId: "source-alias", role: "SOURCE" }, { nodeId: "source-replacement", role: "SOURCE" }, { nodeId: "method", role: "DERIVED" }, { nodeId: "projection", role: "PROJECTION" }, { nodeId: "delivery", role: "DELIVERY" }, { nodeId: "unrelated", role: "OTHER" }],
    dependencies: [{ edgeId: "input", prerequisiteNodeId: "source-old", dependentNodeId: "method", sourceObservationIds: [evidence] }, { edgeId: "projected-output", prerequisiteNodeId: "method", dependentNodeId: "projection", sourceObservationIds: [evidence] }, { edgeId: "delivered-derivation", prerequisiteNodeId: "projection", dependentNodeId: "delivery", sourceObservationIds: [evidence] }],
    unresolvedDependencies: [],
    corrections: [{ id: "proposed-correction", claimObservationId: claim, sourceNodeId: "source-old", sourceContentDigest: graph.nodes[0].contentDigest, replacementNodeId: "source-replacement", replacementContentDigest: graph.nodes[2].contentDigest, declaredDisposition: "PROPOSED", reviewObservationId: null, sourceObservationIds: [claim] }],
    budget: { maxVisitedNodesPerCorrection: 32, maxTraversedEdgesPerCorrection: 64, maxDepth: 8 },
  }
  return [{ transformationId: "evidence.correction-impact", outputKind: "artifact", payload: request }]
}
