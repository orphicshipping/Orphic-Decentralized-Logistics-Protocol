import { canonical, FoundationError } from "../foundation/canonical"
import { assessSupplyChainRisk } from "../logistics/donor-risk"
import { assessFleetDispatch } from "../logistics/fleet-dispatch"
import { assessBookingHandoff } from "../logistics/booking-handoff"
import { explainDecision } from "../scientific/decision-explanation"
import { projectCameraToGround } from "../scientific/bev-projection"

/** Original implementations of useful donor concepts, within the existing control plane. */
export const OPERATIONS_TRANSFORMATIONS = {
  "logistics.supply-chain-risk": {
    version: "logistics.supply-chain-risk.v1", entrypoint: "src/logistics/donor-risk.ts",
    inputSchema: "logistics.supply-chain-risk.request.v1", outputSchema: "logistics.supply-chain-risk.v1",
  },
  "fleet.dispatch-feasibility": {
    version: "fleet.dispatch-feasibility.v1", entrypoint: "src/logistics/fleet-dispatch.ts",
    inputSchema: "fleet.dispatch.request.v1", outputSchema: "fleet.dispatch.receipt.v1",
  },
  "booking.intent-check": {
    version: "booking.intent-check.v1", entrypoint: "src/logistics/booking-handoff.ts",
    inputSchema: "logistics.booking-handoff.request.v1", outputSchema: "logistics.booking-handoff.receipt.v1",
  },
  "decision.explain-additive": {
    version: "decision.explain-additive.v1", entrypoint: "src/scientific/decision-explanation.ts",
    inputSchema: "governed-decision-explanation.request.v1", outputSchema: "governed-decision-explanation.receipt.v1",
  },
  "sensing.camera-ground": {
    version: "sensing.camera-ground.v1", entrypoint: "src/scientific/bev-projection.ts",
    inputSchema: "sensing.camera-ground.request.v1", outputSchema: "sensing.camera-ground.receipt.v1",
  },
} as const

export type OperationsTransformationId = keyof typeof OPERATIONS_TRANSFORMATIONS

export const OPERATIONS_COMPUTE_CONTRACTS = Object.fromEntries(
  Object.entries(OPERATIONS_TRANSFORMATIONS).map(([id, declaration]) => [id, declaration.version]),
) as { [Id in OperationsTransformationId]: typeof OPERATIONS_TRANSFORMATIONS[Id]["version"] }

export function isOperationsTransformation(id: string): id is OperationsTransformationId {
  return Object.hasOwn(OPERATIONS_TRANSFORMATIONS, id)
}

export function executeOperationsTransformation(id: OperationsTransformationId, payload: unknown, tenantId: string): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)
    || (payload as Record<string, unknown>).tenantId !== tenantId) {
    throw new FoundationError("compute-tenant", "The operational request must match the authenticated or leased tenant.", 403)
  }
  let value: unknown
  if (id === "logistics.supply-chain-risk") value = assessSupplyChainRisk(payload as Parameters<typeof assessSupplyChainRisk>[0])
  else if (id === "fleet.dispatch-feasibility") value = assessFleetDispatch(payload as Parameters<typeof assessFleetDispatch>[0])
  else if (id === "booking.intent-check") value = assessBookingHandoff(payload as Parameters<typeof assessBookingHandoff>[0])
  else if (id === "decision.explain-additive") value = explainDecision(payload as Parameters<typeof explainDecision>[0])
  else value = projectCameraToGround(payload as Parameters<typeof projectCameraToGround>[0])
  const output = value as Record<string, unknown>
  const inputSources = (payload as Record<string, unknown>).inputObservationIds
  if (output.contract !== OPERATIONS_TRANSFORMATIONS[id].outputSchema || output.tenantId !== tenantId
    || output.authoritative !== false || output.standing !== "UNADMITTED"
    || output.sourceLinkage !== "DECLARED_REFERENCES" || output.measurementSupportEstablished !== false
    || !validSources(inputSources) || !validSources(output.sourceObservationIds)
    || canonical([...inputSources].sort()) !== canonical([...output.sourceObservationIds].sort())) {
    throw new FoundationError("worker-output-contract", "Operational output must preserve the exact input lineage, tenant, schema, and non-authority boundary.")
  }
  return value
}

export function operationsInputLineage(id: OperationsTransformationId, payload: unknown, tenantId: string): string[] {
  const output = executeOperationsTransformation(id, payload, tenantId) as { sourceObservationIds: string[] }
  return [...output.sourceObservationIds].sort()
}

/** The credentialed supervisor recomputes these bounded kernels before retaining an executor result. */
export function validateOperationsOutput(id: OperationsTransformationId, payload: unknown, tenantId: string, emitted: unknown): unknown {
  const expected = executeOperationsTransformation(id, payload, tenantId)
  if (canonical(expected) !== canonical(emitted)) {
    throw new FoundationError("worker-output-contract", "Operational executor output differs from its exact tenant-bound deterministic request.")
  }
  return structuredClone(expected)
}

function validSources(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 1_000
    && value.every((id) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(id))
    && new Set(value).size === value.length
}
