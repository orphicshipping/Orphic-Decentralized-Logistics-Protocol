import { hashCanonical } from "../foundation/canonical"
import { evaluatePilotApprovals, type PilotApproval, type PilotApprovalContext } from "./approval"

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

export type ShadowPilotAction = PilotApprovalContext & {
  contract: "pilot.action.v1"
  action: "shadow.evaluate"
  resource: string
  inputDigest: string
}

export function createShadowPilotAction(input: Omit<ShadowPilotInput, "approvals" | "at">): ShadowPilotAction {
  const sourceObservationIds = [...new Set(input.sourceObservationIds)].sort()
  const scope = `corridor:${input.corridor}/commodity:${input.commodity}`
  const purpose = "evaluate-held-shadow-opportunity"
  const descriptor = {
    contract: "pilot.action.v1" as const,
    tenantId: input.tenantId,
    action: "shadow.evaluate" as const,
    resource: `shadow/${input.runId}`,
    scope,
    purpose,
    inputDigest: hashCanonical({
      runId: input.runId,
      tenantId: input.tenantId,
      corridor: input.corridor,
      commodity: input.commodity,
      sourceObservationIds,
      candidateMarginUsd: input.candidateMarginUsd,
    }),
  }
  return { ...descriptor, actionDigest: hashCanonical(descriptor) }
}

export function runShadowPilot(input: ShadowPilotInput) {
  const action = createShadowPilotAction(input)
  const gate = evaluatePilotApprovals(input.approvals, action, new Date(input.at))
  const sourceObservationIds = [...new Set(input.sourceObservationIds)].sort()
  const complete = sourceObservationIds.length >= 2 && input.candidateMarginUsd != null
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
    sourceObservationIds,
    action,
    approvalGate: gate,
    at: input.at,
  }
  return { ...result, digest: hashCanonical(result) }
}
