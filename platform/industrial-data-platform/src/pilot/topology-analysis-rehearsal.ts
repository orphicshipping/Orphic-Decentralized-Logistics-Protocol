import type { PilotRehearsalCase } from "./rehearsal"

export function topologyAnalysisRehearsalCases(): PilotRehearsalCase[] {
  const provenance = { sourceObservationIds: ["obs-pilot-risk-field"], partial: false, conflictsWith: [] }
  const data = {
    graphCoverage: "DECLARED_COMPLETE", field: { property: "yard-congestion-score", unit: "dimensionless", frame: "pilot-yard-network", support: { clockId: "pilot-simulation-seconds", start: 0, end: 0, convention: "point" } }, lengthUnit: "m",
    nodes: [{ id: "a", value: 0 }, { id: "b", value: 2 }, { id: "c", value: 1 }].map((node) => ({ ...node, absenceReason: null, ...structuredClone(provenance) })),
    edges: [{ id: "a-b", source: "a", target: "b" }, { id: "b-c", source: "b", target: "c" }].map((edge) => ({ ...edge, length: 1, ...structuredClone(provenance) })),
  }
  return ["topology.graph-persistence", "topology.descent-basins"].map((id) => ({ transformationId: id, outputKind: "artifact", payload: { contract: `${id}.request.v1`, tenantId: "pilot-huron-south", operationId: "pilot-topology-analysis", inputObservationIds: ["obs-pilot-risk-field"], data: structuredClone(data) } }))
}
