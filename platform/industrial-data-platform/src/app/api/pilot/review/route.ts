import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { PILOT_APPROVALS, type PilotApprovalKind } from "@/pilot/approval"
import { loadPilotReviewerConfig } from "@/pilot/config"
import { readPilotRequest } from "@/pilot/request-json"
import { PILOT_READ_HEADERS, requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { PostgresComputeStore, type ActionReviewDecision } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request),{reviewer:true})
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotReviewerConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:review"])
    const actionDigest = digest(requirePilotRead(request, "review").get("actionDigest"), "actionDigest")
    store = new PostgresComputeStore(config.databaseUrl)
    const status = await store.actionReviewStatus(principal.tenantId, actionDigest)
    const receipt = await store.recordReadReceipt({
      tenantId: principal.tenantId,
      subject: principal.subject,
      surface: "api",
      purpose: "review-action-status",
      resource: `actions/${actionDigest}`,
      decision: "ALLOWED",
      resultDigest: hashCanonical(status),
      resultCount: status.approved.length + status.refused.length,
    })
    return Response.json({ ...status, readReceipt: receipt }, { status: 200, headers: { ...PILOT_READ_HEADERS, "x-read-receipt-hash": receipt.receiptHash, "x-result-digest": hashCanonical(status) } })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotReviewerConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:review"])
    const raw = await readPilotRequest(request)
    const operation = raw.operation == null ? "review" : bounded(raw.operation, "operation", 32)
    store = new PostgresComputeStore(config.databaseUrl)
    if (operation === "revoke") {
      const result = await store.revokeActionReview({
        tenantId: principal.tenantId,
        reviewSeq: integer(raw.reviewSeq, "reviewSeq"),
        revokedBy: principal.subject,
        reason: bounded(raw.reason, "reason", 2_000),
      })
      return Response.json({ operation, ...result }, { status: result.duplicate ? 200 : 201, headers: { "cache-control": "no-store" } })
    }
    if (operation !== "review") throw new FoundationError("pilot-input", "operation must be review or revoke.")
    const expiresAt = timestamp(raw.expiresAt, "expiresAt")
    const maximum = Date.now() + 90 * 24 * 60 * 60 * 1_000
    if (expiresAt.getTime() <= Date.now() || expiresAt.getTime() > maximum) {
      throw new FoundationError("pilot-input", "expiresAt must be in the future and no more than 90 days away.")
    }
    const result = await store.recordActionReview({
      tenantId: principal.tenantId,
      actionDigest: digest(raw.actionDigest, "actionDigest"),
      kind: approvalKind(raw.kind),
      decision: decision(raw.decision),
      approvedBy: principal.subject,
      approverRole: "pilot:review",
      evidenceDigest: digest(raw.evidenceDigest, "evidenceDigest"),
      expiresAt,
    })
    return Response.json({ operation, ...result }, { status: 201, headers: { "cache-control": "no-store" } })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}

function approvalKind(value: unknown): PilotApprovalKind {
  if (typeof value !== "string" || !PILOT_APPROVALS.includes(value as PilotApprovalKind)) {
    throw new FoundationError("pilot-input", `kind must be one of: ${PILOT_APPROVALS.join(", ")}.`)
  }
  return value as PilotApprovalKind
}

function decision(value: unknown): ActionReviewDecision {
  if (value !== "APPROVED" && value !== "REFUSED") throw new FoundationError("pilot-input", "decision must be APPROVED or REFUSED.")
  return value
}

function digest(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) throw new FoundationError("pilot-input", `${name} must be a SHA-256 digest.`)
  return value.toLowerCase()
}

function bounded(value: unknown, name: string, maximum: number): string {
  if (typeof value !== "string" || value.trim() !== value || value.length < 1 || value.length > maximum) {
    throw new FoundationError("pilot-input", `${name} must be a bounded string.`)
  }
  return value
}

function integer(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new FoundationError("pilot-input", `${name} must be a positive integer.`)
  return Number(value)
}

function timestamp(value: unknown, name: string): Date {
  if (typeof value !== "string") throw new FoundationError("pilot-input", `${name} must be an ISO timestamp.`)
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) throw new FoundationError("pilot-input", `${name} must be a canonical ISO timestamp.`)
  return parsed
}

function failed(error: unknown): Response {
  if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: PILOT_READ_HEADERS })
  return Response.json({ error: "pilot-review-failed", message: "The pilot review operation failed closed." }, { status: 500, headers: PILOT_READ_HEADERS })
}
