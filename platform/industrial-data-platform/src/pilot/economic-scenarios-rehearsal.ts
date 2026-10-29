import type { FiniteGameRequest } from "../logistics/economic-contract"
import type { PilotRehearsalCase } from "./rehearsal"
import { moldingReadinessFixture } from "./molding-readiness-rehearsal"
import type { CapabilitySemantics } from "../capabilities/profiles"
import { object } from "../logistics/economic-contract"

/** Entirely synthetic source claims. No real counterparty, margin or movement. */
export function finiteGameFixture(tenantId = "pilot-huron-south"): FiniteGameRequest {
  return { contract: "simulation.finite-game.request.v1", tenantId, operationId: "capacity-game-example", asOf: "2026-10-28T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-economic-scenario"],
    support: { observedAt: "2026-10-28T11:00:00.000Z", receivedAt: "2026-10-28T11:05:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-economic-scenario"] },
    data: { actors: [{ id: "customer-model", actions: ["a", "b"] }, { id: "carrier-model", actions: ["a", "b"] }],
      costs: [[1, -1, -1, 1], [-1, 1, 1, -1]], costUnit: "abstract-cost", minimumProbability: 0, tolerance: 1e-9, candidate: null } }
}
export function policyReplayFixture(tenantId = "pilot-huron-south") {
  const game = finiteGameFixture(tenantId), { candidate, ...data } = game.data
  void candidate
  data.costs = [[-3, 0, -5, -1], [-3, -5, 0, -1]]
  return { ...game, contract: "simulation.policy-replay.request.v1", operationId: "policy-population-example",
    data: { game: data, seed: 12345, rounds: 4, maxEvents: 100,
      actors: [
        { id: "customer-model", policy: "ALTERNATING", view: "PAIR", visibleActorIds: ["carrier-model", "facility-model"] },
        { id: "carrier-model", policy: "ALWAYS_0", view: "PAIR", visibleActorIds: ["customer-model", "facility-model"] },
        { id: "facility-model", policy: "ALTERNATING", view: "PAIR", visibleActorIds: ["customer-model", "carrier-model"] },
      ] } }
}
export function economicScenariosRehearsalCases(): PilotRehearsalCase[] {
  return [
    { transformationId: "simulation.finite-game", outputKind: "artifact", payload: finiteGameFixture() },
    { transformationId: "simulation.policy-replay", outputKind: "artifact", payload: policyReplayFixture() },
    { transformationId: "logistics.economic-scenario", outputKind: "artifact", payload: economicScenarioFixture() },
    { transformationId: "logistics.shipment-state", outputKind: "artifact", payload: shipmentStateFixture() },
    { transformationId: "logistics.financial-reconciliation", outputKind: "artifact", payload: financialClaimsFixture() },
  ]
}

export function shipmentStateFixture(tenantId = "pilot-huron-south") {
  const base = finiteGameFixture(tenantId)
  return { ...base, support: { ...base.support, observedAt: "2026-10-28T11:45:00.000Z", receivedAt: "2026-10-28T11:46:00.000Z" }, contract: "logistics.shipment-state.request.v1", operationId: "shipment-record-example", data: {
    shipmentId: "resin-machine-customer-case", stops: [{ id: "origin", kind: "PICKUP" }, { id: "customer", kind: "DELIVERY" }],
    events: [
      { id: "pickup-arrival", stopId: "origin", kind: "ARRIVED", occurredAt: "2026-10-28T10:00:00.000Z", receivedAt: "2026-10-28T10:01:00.000Z" },
      { id: "pickup-handoff", stopId: "origin", kind: "HANDOFF_COMPLETED", occurredAt: "2026-10-28T10:30:00.000Z", receivedAt: "2026-10-28T10:31:00.000Z" },
      { id: "delivery-arrival", stopId: "customer", kind: "ARRIVED", occurredAt: "2026-10-28T11:00:00.000Z", receivedAt: "2026-10-28T11:01:00.000Z" },
      { id: "delivery-handoff", stopId: "customer", kind: "HANDOFF_COMPLETED", occurredAt: "2026-10-28T11:30:00.000Z", receivedAt: "2026-10-28T11:31:00.000Z" },
    ].map(e => ({ ...e, sourceObservationIds: [...base.inputObservationIds], conflictsWith: [] as string[] })),
  } }
}
export function financialClaimsFixture(tenantId = "pilot-huron-south") {
  const base = finiteGameFixture(tenantId)
  return { ...base, contract: "logistics.financial-reconciliation.request.v1", operationId: "invoice-claims-example", data: {
    currency: "CAD", rounding: "HALF_AWAY_FROM_ZERO", claimedGrandTotalMinor: 3000 as number | null,
    lines: [{ id: "shipment-line", quantityMilli: 1500 as number | null, quantityUnit: "load" as string | null, rateQuantityUnit: "load" as string | null, rateMinor: 2000 as number | null, claimedTotalMinor: 3000 as number | null }],
  } }
}

export function economicScenarioSemantics(id: string, payload: unknown): CapabilitySemantics {
  const raw = object(payload), outer = object(raw.data)
  if (id === "logistics.shipment-state") return { scope: "DECLARED_SHIPMENT_EVENTS", unit: "UTC-ISO8601-ms", time: "CANONICAL_UTC_AS_OF_CLAIMS" }
  if (id === "logistics.financial-reconciliation") return { scope: "DECLARED_FINANCIAL_CLAIMS", unit: outer.currency === "CAD" ? "CAD-cent" : "USD-cent", time: "CANONICAL_UTC_AS_OF_CLAIMS" }
  const linked = id === "logistics.economic-scenario", replay = id === "simulation.policy-replay"
  const data = linked ? object(object(outer.game).data) : outer, game = replay ? object(data.game) : data
  return { scope: linked ? "LINKED_MOLDING_GAME" : replay ? "DECLARED_POLICY_REPLAY" : "DECLARED_FINITE_GAME", costUnit: game.costUnit as "abstract-cost" | "CAD-cent" | "USD-cent",
    actorOrder: (data.actors as { id: string }[]).map(a => a.id), objective: "MINIMIZE_DECLARED_COST", time: "FROZEN_SCENARIO_NO_FORECAST_QUALIFICATION" }
}

export function economicScenarioFixture(tenantId = "pilot-huron-south") {
  const molding = moldingReadinessFixture(tenantId), game = finiteGameFixture(tenantId)
  const sources = [...new Set([...molding.inputObservationIds, ...game.inputObservationIds])].sort()
  return { ...game, contract: "logistics.economic-scenario.request.v1", operationId: "linked-economic-example", inputObservationIds: sources,
    support: { ...game.support, sourceObservationIds: sources },
    data: { molding, game, decisionActorId: game.data.actors[0]!.id,
      actionPlans: [{ actionId: "a", planId: "earlier-tool" }, { actionId: "b", planId: "air-and-earlier-tool" }] } }
}
