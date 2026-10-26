import { FoundationError } from "../foundation/canonical"

export const PILOT_APPROVALS = ["source-rights", "security-review", "recovery-exercise", "operations-readiness"] as const
export type PilotApprovalKind = (typeof PILOT_APPROVALS)[number]

export type PilotApproval = {
  kind: PilotApprovalKind
  approvedBy: string
  approverRole: string
  evidenceDigest: string
  approvedAt: string
  expiresAt: string
}

export const PILOT_ACCEPTANCE_THRESHOLDS = {
  status: "proposed-awaiting-owner-approval" as const,
  availabilityPercent: 99.0,
  p95ApiLatencyMs: 1_500,
  p95QueueWaitSeconds: 60,
  recoveryPointMinutes: 15,
  recoveryTimeMinutes: 120,
  maximumMonthlyCostUsd: 2_500,
  crossTenantDisclosureCount: 0,
  unauthorizedOperationalActions: 0,
} as const

export function evaluatePilotApprovals(approvals: PilotApproval[], now = new Date()): { ready: boolean; missing: PilotApprovalKind[] } {
  const current = new Map<PilotApprovalKind, PilotApproval>()
  for (const approval of approvals) {
    if (!PILOT_APPROVALS.includes(approval.kind) || !approval.approvedBy || !approval.approverRole || !/^[a-f0-9]{64}$/i.test(approval.evidenceDigest)) {
      throw new FoundationError("pilot-approval", "Pilot approvals require a named approver, role, and evidence digest.")
    }
    if (Date.parse(approval.approvedAt) > now.getTime() || Date.parse(approval.expiresAt) <= now.getTime()) continue
    current.set(approval.kind, approval)
  }
  const missing = PILOT_APPROVALS.filter((kind) => !current.has(kind))
  return { ready: missing.length === 0, missing }
}
