import type { PilotRehearsalCase } from "./rehearsal"

export function graphDynamicsRehearsalCases(): PilotRehearsalCase[] {
  const data = {
    context: { frameId: "pilot-yard-local", coordinateUnit: "m", origin: [0, 0], coordinateScale: [1, 1], frequencies: [], featureUnits: ["K"], featureOffset: [0], featureScale: [1], outputUnits: ["K"], outputOffset: [0], outputScale: [1], clockId: "pilot-elapsed-seconds", sampleTime: 0, horizonSeconds: 1, timeOffset: 0, timeScale: 1, boundaryConditionsId: "pilot-declared-boundaries", sourceObservationIds: ["obs-pilot-graph-context"] },
    nodes: [
      { id: "yard-a", position: [0, 0], features: [1], sourceObservationIds: ["obs-pilot-graph-yard-a"], partial: false, conflictsWith: [] },
      { id: "yard-b", position: [1, 0], features: [3], sourceObservationIds: ["obs-pilot-graph-yard-b"], partial: false, conflictsWith: [] },
    ],
    edges: [{ id: "yard-a-to-b", sourceId: "yard-a", targetId: "yard-b", sourceObservationIds: ["obs-pilot-graph-adjacency"], partial: false, conflictsWith: [] }],
    model: { modelId: "pilot-synthetic-token-model", sourceObservationIds: ["obs-pilot-graph-model"], latentDimension: 1, encoder: { weights: [[1], [0], [0], [0], [0]], bias: [0] }, graphGain: 0, keyWeights: [[0]], valueWeights: [[1]], tokenQueries: [[0]], queryWeights: [[0]], tokenKeyWeights: [[1]], tokenValueWeights: [[1]], decoder: { weights: [[1]], bias: [0] } },
  }
  return ["science.manifold-graph-features", "science.graph-attention-project"].map((id) => {
    const copy = structuredClone(data), attention = id === "science.graph-attention-project"
    return { transformationId: id, outputKind: "artifact", payload: { contract: `${id}.request.v1`, tenantId: "pilot-huron-south", operationId: "pilot-synthetic-graph-dynamics", inputObservationIds: ["obs-pilot-graph-adjacency", "obs-pilot-graph-context", "obs-pilot-graph-yard-a", "obs-pilot-graph-yard-b", ...attention ? ["obs-pilot-graph-model"] : []].sort(), data: { ...copy, model: attention ? copy.model : null } } }
  })
}
