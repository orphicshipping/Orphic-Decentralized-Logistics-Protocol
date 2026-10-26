import { FoundationError } from "../foundation/canonical"

export const PILOT_APPROVALS = ["source-rights", "security-review", "recovery-exercise", "operations-readiness"] as const
export type PilotApprovalKind = (typeof PILOT_APPROVALS)[number]

export type PilotApproval = {
  kind: PilotApprovalKind
  tenantId: string
  actionDigest: string
  scope: string
  purpose: string
  approvedBy: string
  approverRole: string
  evidenceDigest: string
  approvedAt: string
  expiresAt: string
}

export type PilotApprovalContext = Pick<PilotApproval, "tenantId" | "actionDigest" | "scope" | "purpose">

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

export function evaluatePilotApprovals(
  approvals: PilotApproval[],
  context: PilotApprovalContext,
  now = new Date(),
): { ready: boolean; missing: PilotApprovalKind[] } {
  validateContext(context)
  if (Number.isNaN(now.getTime())) throw new FoundationError("pilot-approval", "The approval evaluation time must be valid.")
  const current = new Map<PilotApprovalKind, PilotApproval>()
  for (const approval of approvals) {
    validateApproval(approval)
    if (
      approval.tenantId !== context.tenantId
      || approval.actionDigest.toLowerCase() !== context.actionDigest.toLowerCase()
      || approval.scope !== context.scope
      || approval.purpose !== context.purpose
    ) {
      continue
    }
    const approvedAt = Date.parse(approval.approvedAt)
    const expiresAt = Date.parse(approval.expiresAt)
    if (approvedAt > now.getTime() || expiresAt <= now.getTime()) continue
    const prior = current.get(approval.kind)
    if (!prior || Date.parse(prior.approvedAt) < approvedAt) current.set(approval.kind, approval)
  }
  const missing = PILOT_APPROVALS.filter((kind) => !current.has(kind))
  return { ready: missing.length === 0, missing }
}

function validateContext(context: PilotApprovalContext): void {
  if (
    !bounded(context.tenantId, 128)
    || !digest(context.actionDigest)
    || !bounded(context.scope, 512)
    || !bounded(context.purpose, 256)
  ) {
    throw new FoundationError("pilot-approval", "Pilot approval context requires a tenant, action digest, scope, and purpose.")
  }
}

function validateApproval(approval: PilotApproval): void {
  const approvedAt = Date.parse(approval.approvedAt)
  const expiresAt = Date.parse(approval.expiresAt)
  if (
    !PILOT_APPROVALS.includes(approval.kind)
    || !bounded(approval.approvedBy, 256)
    || !bounded(approval.approverRole, 256)
    || !digest(approval.evidenceDigest)
    || !bounded(approval.tenantId, 128)
    || !digest(approval.actionDigest)
    || !bounded(approval.scope, 512)
    || !bounded(approval.purpose, 256)
    || !Number.isFinite(approvedAt)
    || !Number.isFinite(expiresAt)
    || approvedAt >= expiresAt
  ) {
    throw new FoundationError("pilot-approval", "Pilot approvals require exact action binding, a named approver and role, a valid evidence digest, and a valid approval interval.")
  }
}

function bounded(value: string, maximum: number): boolean {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum
}

function digest(value: string): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value)
}
