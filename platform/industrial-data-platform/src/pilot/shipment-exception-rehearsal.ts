import type { ShipmentExceptionRequest } from "../logistics/shipment-exception"
import type { PilotRehearsalCase } from "./rehearsal"
import type { ShipmentExceptionEvaluationRequest } from "../logistics/shipment-exception-evaluation"

/** Fictional fixed source claims. No carrier, customer, equipment or live feed. */
export function shipmentExceptionFixture(tenantId = "pilot-huron-south"): ShipmentExceptionRequest {
  return { contract: "logistics.shipment-exception.request.v1", tenantId, operationId: "shipment-exception-example", asOf: "2026-10-29T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-shipment-rule", "obs-pilot-shipment-event"], data: { shipmentId: "synthetic-resin-shipment", assetId: "synthetic-resin-trailer",
      rule: { id: "synthetic-handoff-rule", version: "1", shipmentId: "synthetic-resin-shipment", assetId: "synthetic-resin-trailer", kind: "HANDOFF", expectedByAt: "2026-10-29T10:00:00.000Z", maxLatenessMs: 300_000, maxEvidenceAgeMs: 86_400_000,
        receivedAt: "2026-10-28T12:00:00.000Z", validFrom: "2026-10-28T00:00:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", partial: false, sourceObservationIds: ["obs-pilot-shipment-rule"], conflictsWith: [] },
      events: [{ id: "synthetic-handoff", shipmentId: "synthetic-resin-shipment", assetId: "synthetic-resin-trailer", kind: "HANDOFF", eventTime: { earliestAt: "2026-10-29T10:30:00.000Z", latestAt: "2026-10-29T10:31:00.000Z" }, clockBasis: "UTC", clockUncertaintyMs: 1000,
        receivedAt: "2026-10-29T10:32:00.000Z", partial: false, sourceObservationIds: ["obs-pilot-shipment-event"], conflictsWith: [] }],
    } }
}

export function shipmentExceptionRehearsalCases(tenantId = "pilot-huron-south"): PilotRehearsalCase[] {
  return [
    { transformationId: "logistics.shipment-exception", outputKind: "artifact", payload: shipmentExceptionFixture(tenantId) },
    { transformationId: "logistics.shipment-exception-evaluation", outputKind: "artifact", payload: shipmentExceptionEvaluationFixture(tenantId) },
  ]
}

export function shipmentExceptionEvaluationFixture(tenantId = "pilot-huron-south"): ShipmentExceptionEvaluationRequest {
  const labels = ["EXCEPTION", "NO_EXCEPTION", "NO_EXCEPTION", "EXCEPTION", "EXCEPTION", null] as const
  const cases = labels.map((label, i) => {
    const request = shipmentExceptionFixture(tenantId)
    request.operationId = `synthetic-exception-${i}`
    if (i === 2 || i === 3) request.data.events[0]!.eventTime = { earliestAt: "2026-10-29T09:58:00.000Z", latestAt: "2026-10-29T09:59:00.000Z" }
    if (i === 4) request.data.events[0]!.clockUncertaintyMs = null
    return { id: `synthetic-label-case-${i}`, request, label, labelReceivedAt: "2026-10-29T13:00:00.000Z", labelObservationIds: [`obs-pilot-shipment-label-${i}`], reviewDurationMs: i * 1000, resolutionDurationMs: i % 2 ? null : i * 5000, latencyMs: i * 10 }
  })
  return { contract: "logistics.shipment-exception-evaluation.request.v1", tenantId, operationId: "synthetic-shipment-evaluation", asOf: "2026-10-29T14:00:00.000Z",
    inputObservationIds: [...new Set(cases.flatMap(c => [...c.request.inputObservationIds, ...c.labelObservationIds]))].sort(),
    data: { labelSetId: "synthetic-independent-labels", labelSetVersion: "1", labelingMethod: "INDEPENDENT_SUPPLIED_LABELS", cases } }
}
