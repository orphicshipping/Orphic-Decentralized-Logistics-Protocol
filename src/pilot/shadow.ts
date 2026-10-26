import { hashCanonical } from "../foundation/canonical"
import { evaluatePilotApprovals, type PilotApproval } from "./approval"

export type ShadowPilotInput = {
  runId: string
  tenantId: string
  corridor: "huron-south"
  commodity: "PE-HD-4360"
  sourceObservationIds: string[]
  candidateMarginUsd: number | null
  approvals: PilotApproval[]
  at: string
}

export function runShadowPilot(input: ShadowPilotInput) {
  const gate = evaluatePilotApprovals(input.approvals, new Date(input.at))
  const complete = input.sourceObservationIds.length >= 2 && input.candidateMarginUsd != null
  const result = {
    contract: "pilot.shadow-decision.v1" as const,
    runId: input.runId,
    tenantId: input.tenantId,
    corridor: input.corridor,
    commodity: input.commodity,
    mode: "shadow" as const,
    inputCoverage: complete ? "complete" as const : "partial" as const,
    proposedDecision: complete && input.candidateMarginUsd! > 0 ? "would-quote" as const : "hold" as const,
    operationalDecision: "HELD" as const,
    executed: false as const,
    admission: "UNADMITTED" as const,
    sourceObservationIds: [...new Set(input.sourceObservationIds)],
    approvalGate: gate,
    at: input.at,
  }
  return { ...result, digest: hashCanonical(result) }
}
