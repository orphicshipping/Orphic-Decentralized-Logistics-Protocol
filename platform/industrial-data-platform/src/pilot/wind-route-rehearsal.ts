import type { WindRouteRequest } from "../logistics/wind-route"
import type { PilotRehearsalCase } from "./rehearsal"

export function windRouteRehearsalCases(): PilotRehearsalCase[] {
  const payload: WindRouteRequest = {
    contract: "logistics.wind-route.request.v1", tenantId: "pilot-huron-south", operationId: "pilot-wind-route",
    inputObservationIds: ["obs-pilot-airspeed", "obs-pilot-corridor", "obs-pilot-wind"],
    data: {
      departureAt: "2026-10-27T12:00:00.000Z",
      model: { surface: "DECLARED_SPHERE", radiusMetres: 6_371_008.8, trueAirspeedMps: 50, cruiseAltitudeMetres: 120, sourceObservationIds: ["obs-pilot-airspeed"], partial: false, conflictsWith: [] },
      candidates: [{
        id: "pilot-east-corridor", waypoints: [[0, 0], [1, 0]], sourceObservationIds: ["obs-pilot-corridor"], partial: false, conflictsWith: [],
        winds: [{ eastMps: 0, northMps: 0, spatialModel: "LEG_CONSTANT_AT_MIDPOINT", support: { from: "2026-10-27T12:00:00.000Z", to: "2026-10-28T12:00:00.000Z", altitudeMetres: 120 }, sourceObservationIds: ["obs-pilot-wind"], partial: false, conflictsWith: [] }],
      }],
    },
  }
  return [{ transformationId: "logistics.wind-route", outputKind: "artifact", payload }]
}
