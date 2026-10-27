import type { RationalConstraintsRequest } from "../scientific/rational-reconciliation"
import type { PilotRehearsalCase } from "./rehearsal"

export function rationalReconciliationRehearsalCases(): PilotRehearsalCase[] {
  const inputObservationIds = ["obs-pilot-rational-law"]
  const payload: RationalConstraintsRequest = {
    contract: "reconciliation.rational-constraints.request.v1", tenantId: "pilot-huron-south", systemId: "pilot-rational-affine-laws",
    frame: "declared-mass-balance", inputObservationIds, partial: true, conflictsWith: [],
    variables: [{ id: "tank-a", unit: "kg" }, { id: "tank-b", unit: "kg" }],
    constraints: [{ id: "declared-total", coefficients: ["3", "0"], rightHandSide: "1", unit: "kg", sourceObservationIds: [...inputObservationIds] }],
  }
  return [{ transformationId: "reconciliation.rational-constraints", outputKind: "artifact", payload }]
}
