import { RESIN_SIGNAL_KINDS, type ResinShipmentRequest } from "../logistics/resin-shipment"
import type { PilotRehearsalCase } from "./rehearsal"

/** Synthetic customer/grade/stock and transport claims, not a captured real shipment or approved substitution. */
export function resinShipmentFixture(tenantId = "pilot-huron-south"): ResinShipmentRequest {
  const evidence = (source: string) => ({ observedAt: "2026-10-28T11:00:00.000Z", receivedAt: "2026-10-28T11:05:00.000Z", validUntil: "2026-11-30T00:00:00.000Z", partial: false, conflictsWith: [], sourceObservationIds: [source.replace(/^obs-/, "obs-pilot-resin-")] })
  const material = { producerId: "producer-demo", gradeId: "uv-engineering-demo", specificationRevision: "revision-1" }
  const signals = RESIN_SIGNAL_KINDS.map(kind => ({ id: `signal-${kind}`, kind, scopeId: `declared-${kind}`, state: kind === "PORT_CONGESTION" ? "CONSTRAINT" as const : "CLEAR" as const, support: evidence(`obs-${kind}`) }))
  const scenario = (id: string, kind: "KEEP_PLAN" | "EXPEDITE_CRITICAL_LOT", arrival: string, mass: number) => ({
    id, kind, routeId: `route-${id}`, ...material, allocatedMassG: mass, baselineArrival: { earliestAt: arrival, latestAt: arrival },
    delayModel: "DECLARED_INCREMENTAL_SERIAL_STAGES" as const,
    delayStages: kind === "KEEP_PLAN" ? [{ id: "port-additional-delay", delaySeconds: { lower: 4 * 86_400, upper: 6 * 86_400 }, signalIds: ["signal-PORT_CONGESTION"] }] : [],
    signalIds: signals.map(row => row.id), support: evidence(`obs-scenario-${id}`),
    capacity: { ...evidence(`obs-capacity-${id}`), confirmedMassG: mass },
    handling: { ...evidence(`obs-handling-${id}`), compatibility: "SUPPORTED" as const }, materialApproval: null,
    additionalCost: { currency: "USD", lowerMinor: kind === "KEEP_PLAN" ? 100_000 : 300_000, upperMinor: kind === "KEEP_PLAN" ? 150_000 : 400_000 },
  })
  const data: ResinShipmentRequest["data"] = {
    shipment: { id: "shipment-resin-demo", customerId: "customer-demo", ...material, totalMassG: 1_000_000, criticalMassG: 20_000, requiredByAt: "2026-11-15T12:00:00.000Z", stockCoverUntil: "2026-11-13T12:00:00.000Z", handlingWindow: { required: true, untilAt: "2026-11-17T12:00:00.000Z" }, support: evidence("obs-shipment-demo") },
    policy: { maxEvidenceAgeSeconds: 86_400, maxForecastSeconds: 60 * 86_400, requiredSignalKinds: [...RESIN_SIGNAL_KINDS] }, signals,
    scenarios: [scenario("ocean", "KEEP_PLAN", "2026-11-10T12:00:00.000Z", 1_000_000), scenario("air-critical", "EXPEDITE_CRITICAL_LOT", "2026-11-12T12:00:00.000Z", 20_000)],
  }
  const refs = [data.shipment.support, ...data.signals.map(row => row.support), ...data.scenarios.flatMap(row => [row.support, row.capacity!, row.handling!])]
  return { contract: "logistics.resin-shipment-assessment.request.v1", tenantId, assessmentId: "resin-demo-assessment", asOf: "2026-10-28T12:00:00.000Z", inputObservationIds: [...new Set(refs.flatMap(row => row.sourceObservationIds))].sort(), data }
}

export function resinShipmentRehearsalCases(): PilotRehearsalCase[] {
  return [{ transformationId: "logistics.resin-shipment-assessment", outputKind: "artifact", payload: resinShipmentFixture() }]
}
