import type { PilotRehearsalCase } from "./rehearsal"

export function facilityRenderRehearsalCases(): PilotRehearsalCase[] {
  const common = { tenantId: "pilot-huron-south", operationId: "pilot-facility-profile", inputObservationIds: ["obs-pilot-facility-mesh"], sourceObservationIds: ["obs-pilot-facility-mesh"], conflictsWith: [], partial: false, frame: "pilot-facility-local", coordinateUnit: "m", geometryCoverage: "DECLARED_COMPLETE" }
  const rawObj = "# synthetic supplied facility triangle\nv 0 0 0\nv 4 0 0\nv 0 3 0\nusemtl cladding\nf 1 2 3\n"
  return [
    { transformationId: "facility.obj-profile", outputKind: "artifact", payload: { contract: "facility.obj-profile.request.v1", ...structuredClone(common), data: { rawObj } } },
    { transformationId: "facility.render-brief", outputKind: "artifact", payload: { contract: "facility.render-brief.request.v1", ...structuredClone(common), inputObservationIds: ["obs-pilot-facility-mesh", "obs-pilot-facility-material"], data: { rawObj, viewPlanes: ["XY", "XZ", "YZ"], appearance: { style: "TECHNICAL", materials: [{ name: "cladding", description: "Declared synthetic cladding", colour: "#8899AA", sourceObservationIds: ["obs-pilot-facility-material"], partial: false, conflictsWith: [] }] } } } },
  ]
}
