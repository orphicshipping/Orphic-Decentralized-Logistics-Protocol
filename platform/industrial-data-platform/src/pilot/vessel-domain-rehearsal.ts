import type { PilotRehearsalCase } from "./rehearsal"
import type { VesselDomainRequest } from "../logistics/vessel-domain"

export function vesselDomainRehearsalCases(): PilotRehearsalCase[] {
  const data = {
    tenantId: "pilot-huron-south", operationId: "pilot-vessel-domain", asOf: "2026-10-27T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-domain-own", "obs-pilot-domain-target", "obs-pilot-domain-waypoint-a", "obs-pilot-domain-waypoint-b"],
    frame: { id: "frame:synthetic-harbor-en", unit: "m", semantics: "LOCAL_EAST_NORTH", headingConvention: "CLOCKWISE_FROM_NORTH_RADIANS" },
    ownVessel: { id: "synthetic-own-vessel", observedAt: "2026-10-27T12:00:00.000Z", positionM: [0, 0], velocityMps: [0, 0], headingRad: 0, lengthM: 20, beamM: 5,
      sourceObservationIds: ["obs-pilot-domain-own"], conflictsWith: [], partial: false },
    domainPolicy: { forwardLengthFactor: 2, aftLengthFactor: 1, starboardBeamFactor: 2, portBeamFactor: 2, forwardLookaheadSeconds: 5, bufferM: 0, boundaryRelativeTolerance: 1e-10 },
    targets: [{ id: "synthetic-crossing-vessel", sourceObservationIds: ["obs-pilot-domain-target"], conflictsWith: [], partial: false,
      waypoints: [
        { offsetSeconds: 0, positionM: [0, 60], sourceObservationIds: ["obs-pilot-domain-waypoint-a"], conflictsWith: [], partial: false },
        { offsetSeconds: 100, positionM: [0, -40], sourceObservationIds: ["obs-pilot-domain-waypoint-b"], conflictsWith: [], partial: false },
      ] }],
    policy: { horizonSeconds: 100, maxOwnStateAgeSeconds: 10 },
  } satisfies Omit<VesselDomainRequest, "contract">
  return (["maritime.ship-domain", "maritime.domain-encounters"] as const).map((id) => ({ transformationId: id, outputKind: "artifact", payload: { ...structuredClone(data), contract: `${id}.request.v1` } satisfies VesselDomainRequest }))
}
