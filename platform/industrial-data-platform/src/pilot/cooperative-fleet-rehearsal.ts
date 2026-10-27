import type { PilotRehearsalCase } from "./rehearsal"
import type { CooperativeAllocationRequest, FleetSeparationRequest } from "../logistics/cooperative-fleet"

export function cooperativeFleetRehearsalCases(): PilotRehearsalCase[] {
  const asOf = "2026-10-27T12:00:00.000Z", tenantId = "pilot-huron-south", frame = { id: "frame:synthetic-yard-enu", unit: "m" as const, semantics: "LOCAL_CARTESIAN" as const }
  const allocation: CooperativeAllocationRequest = {
    contract: "fleet.cooperative-allocation.request.v1", tenantId, operationId: "pilot-cooperative-inspection-allocation", asOf, frame,
    inputObservationIds: ["obs-pilot-cooperative-vehicle-a", "obs-pilot-cooperative-vehicle-b", "obs-pilot-cooperative-inspection-task"],
    vehicles: ["a", "b"].map((id, i) => ({ id: `inspection-vehicle-${id}`, observedAt: asOf, positionM: [i * 20, 0, 0], cruiseSpeedMps: 2,
      enduranceSeconds: 120, availablePayloadKg: 2, batteryPct: 80, linkQuality: 0.9, capabilities: ["visual-inspection"],
      sourceObservationIds: [`obs-pilot-cooperative-vehicle-${id}`], conflictsWith: [], partial: false })),
    tasks: [{ id: "synthetic-yard-inspection", targetM: [10, 0, 0], requiredPayloadKg: 1, requiredCapabilities: ["visual-inspection"], serviceSeconds: 30,
      deadlineAt: "2026-10-27T12:02:00.000Z", priority: 50, sourceObservationIds: ["obs-pilot-cooperative-inspection-task"], conflictsWith: [], partial: false }],
    policy: { maxTelemetryAgeSeconds: 10, minimumBatteryPct: 30, minimumLinkQuality: 0.5, distanceScaleM: 100, batteryPenaltyWeight: 0.3, linkPenaltyWeight: 0.2 },
  }
  const separation: FleetSeparationRequest = {
    contract: "fleet.separation-assessment.request.v1", tenantId, operationId: "pilot-cooperative-separation-projection", asOf, frame,
    inputObservationIds: ["obs-pilot-cooperative-motion-a", "obs-pilot-cooperative-motion-b"],
    vehicles: ["a", "b"].map((id, i) => ({ id: `inspection-vehicle-${id}`, observedAt: asOf, positionM: [i * 20, 0, 0], velocityMps: [i ? -1 : 1, 0, 0],
      positionErrorBoundM: 1, velocityErrorBoundMps: 0.1, sourceObservationIds: [`obs-pilot-cooperative-motion-${id}`], conflictsWith: [], partial: false })),
    policy: { maxTelemetryAgeSeconds: 10, horizonSeconds: 20, minimumSeparationM: 5 },
  }
  return [{ transformationId: "fleet.cooperative-allocation", outputKind: "artifact", payload: allocation }, { transformationId: "fleet.separation-assessment", outputKind: "artifact", payload: separation }]
}
