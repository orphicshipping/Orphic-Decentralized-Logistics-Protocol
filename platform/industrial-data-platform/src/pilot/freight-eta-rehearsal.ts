import type { PilotRehearsalCase } from "./rehearsal"
import { geofenceGeometryDigest } from "../scientific/geofence-evidence"

export function freightEtaRehearsalCases(): PilotRehearsalCase[] {
  const fence = {
    id: "pilot-loading-yard", geometry: { type: "Polygon" as const, coordinates: [[[-0.01, -0.01], [0.01, -0.01], [0.01, 0.01], [-0.01, 0.01], [-0.01, -0.01]]] },
    validFrom: "2026-10-27T00:00:00.000Z", validUntil: "2026-10-28T00:00:00.000Z", partial: false, sourceObservationIds: ["obs-pilot-loading-yard"],
  }
  const sample = (id: string, at: string, coordinates: [number, number], source: string) => ({ id, observedAt: at, receivedAt: at, coordinates, horizontalUncertaintyM: 0, partial: false, sourceObservationIds: [source], conflictsWith: [] })
  return [
    { transformationId: "logistics.eta-window", outputKind: "artifact", payload: {
      contract: "logistics.eta-window.request.v1", tenantId: "pilot-huron-south", operationId: "pilot-freight-eta", inputObservationIds: ["obs-pilot-route-support"],
      data: { loadId: "pilot-freight-load", asOf: "2026-10-27T12:00:00.000Z", positionAt: "2026-10-27T12:00:00.000Z",
        remainingDistanceM: { lower: 36_000, upper: 72_000 }, speedMps: { lower: 10, upper: 20 }, dwellSeconds: { lower: 300, upper: 600 },
        modelValidity: { from: "2026-10-27T12:00:00.000Z", to: "2026-10-28T12:00:00.000Z" }, expectedArrival: { from: "2026-10-27T12:00:00.000Z", to: "2026-10-27T15:00:00.000Z" },
        sourceObservationIds: ["obs-pilot-route-support"], partial: false, conflictsWith: [], policy: { maxPositionAgeSeconds: 300, maxForecastSeconds: 86400 } },
    } },
    { transformationId: "logistics.geofence-transitions", outputKind: "artifact", payload: {
      contract: "logistics.geofence-transitions.request.v1", tenantId: "pilot-huron-south", operationId: "pilot-freight-geofence", inputObservationIds: ["obs-pilot-loading-yard", "obs-pilot-truck-a", "obs-pilot-truck-b", "obs-pilot-truck-c"],
      data: { vehicleId: "pilot-truck", asOf: "2026-10-27T12:02:00.000Z", geofence: { ...fence, contentDigest: geofenceGeometryDigest(fence) },
        samples: [sample("pilot-fix-a", "2026-10-27T12:00:00.000Z", [-0.02, 0], "obs-pilot-truck-a"), sample("pilot-fix-b", "2026-10-27T12:01:00.000Z", [0, 0], "obs-pilot-truck-b"), sample("pilot-fix-c", "2026-10-27T12:02:00.000Z", [0.02, 0], "obs-pilot-truck-c")],
        policy: { maxObservationAgeSeconds: 3600, maxPollGapSeconds: 120 } },
    } },
  ]
}
