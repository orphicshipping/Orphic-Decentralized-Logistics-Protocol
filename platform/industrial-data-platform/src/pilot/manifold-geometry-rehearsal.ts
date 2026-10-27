import type { PilotRehearsalCase } from "./rehearsal"

export function manifoldGeometryRehearsalCases(): PilotRehearsalCase[] {
  return [{ transformationId: "geometry.mesh-differential", outputKind: "artifact", payload: {
    contract: "geometry.mesh-differential.request.v1", tenantId: "pilot-huron-south", operationId: "pilot-yard-mesh-gradient",
    frame: "pilot-local-yard", coordinateUnit: "m", scalarUnit: "dimensionless", partial: false,
    inputObservationIds: ["obs-pilot-yard-mesh", "obs-pilot-yard-field"], sourceObservationIds: ["obs-pilot-yard-mesh", "obs-pilot-yard-field"], conflictsWith: [],
    support: { meshId: "pilot-yard-tile", coverage: "DECLARED_COMPLETE" },
    data: { vertices: [{ id: "a", position: [0, 0, 0], scalar: 0 }, { id: "b", position: [1, 0, 0], scalar: 1 }, { id: "c", position: [0, 1, 0], scalar: 2 }], faces: [{ id: "f0", vertexIds: ["a", "b", "c"] }] },
  } }]
}
