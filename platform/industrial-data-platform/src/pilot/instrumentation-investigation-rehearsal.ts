import type { InvestigationRequest } from "./instrumentation-investigation"
import type { PilotRehearsalCase } from "./rehearsal"

/** A local, exactly bound forward/inverse coordinate investigation using declared source claims. */
export function instrumentationInvestigationRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south"
  const inputObservationIds = ["obs-pilot-instrument-coordinate"]
  const payload = (sourceCrs: string, targetCrs: string, coordinates: (number | null)[]) => ({
    contract: "spatial.crs-project.request.v1", tenantId, projectionId: "pilot-instrument-projection",
    sourceCrs, targetCrs, inputObservationIds: [...inputObservationIds],
    samples: [{ id: "pilot-instrument-point", coordinates, partial: false, conflictsWith: [], sourceObservationIds: [...inputObservationIds] }],
  })
  const request: InvestigationRequest = {
    contract: "instrumentation.investigate.request.v1", tenantId, investigationId: "pilot-local-investigation", inputObservationIds,
    steps: [
      { id: "forward", transformationId: "spatial.crs-project", payload: payload("OGC:CRS84", "EPSG:3857", [10, 45]), bindings: [] },
      { id: "inverse", transformationId: "spatial.crs-project", payload: payload("EPSG:3857", "OGC:CRS84", [0, 0]), bindings: [
        { fromStep: "forward", fromPath: "/samples/0/coordinates", toPath: "/samples/0/coordinates", interpretation: "Use Web Mercator x,y metres as explicitly declared input to its inverse; this numeric test establishes no physical accuracy." },
      ] },
    ],
  }
  return [{ transformationId: "instrumentation.investigate", outputKind: "artifact", payload: request }]
}
