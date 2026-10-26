import { FoundationError, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { PilotObjectStore } from "@/pilot/object-store"
import { parsePilotRequestBytes, PILOT_REQUEST_MAX_BYTES } from "@/pilot/request-json"
import { runShadowPilot } from "@/pilot/shadow"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:shadow"])
    const raw = await boundedJson(request)
    const runId = string(raw.runId, "runId")
    const sourceObservationIds = strings(raw.sourceObservationIds, "sourceObservationIds")
    const candidateMarginUsd = raw.candidateMarginUsd == null ? null : finite(raw.candidateMarginUsd, "candidateMarginUsd")
    const result = runShadowPilot({
      runId,
      tenantId: principal.tenantId,
      corridor: "huron-south",
      commodity: "PE-HD-4360",
      sourceObservationIds,
      candidateMarginUsd,
      approvals: [],
      at: new Date().toISOString(),
    })
    const objects = new PilotObjectStore(config.objectStore)
    const retained = await objects.putJson(principal.tenantId, `shadow/${runId}/result.json`, result)
    store = new PostgresComputeStore(config.databaseUrl)
    await store.recordActionProposal({
      actionDigest: result.action.actionDigest,
      tenantId: result.action.tenantId,
      actionType: result.action.action,
      resource: result.action.resource,
      scope: result.action.scope,
      purpose: result.action.purpose,
      inputDigest: result.action.inputDigest,
      requestedBy: principal.subject,
      payload: { proposedDecision: result.proposedDecision, approvalGate: result.approvalGate, retainedDigest: retained.digest },
      at: new Date(result.at),
    })
    await store.recordAudit({ tenantId: principal.tenantId, actorId: principal.subject, serviceId: principal.serviceId, action: "shadow.evaluate", resource: runId, outcome: "succeeded", detail: { digest: retained.digest, objectKey: retained.key, operationalDecision: "HELD" } })
    return Response.json({ ...result, retained: { key: retained.key, digest: retained.digest } }, { status: 200 })
  } catch (error) {
    if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http })
    return Response.json({ error: "pilot-failed", message: "The shadow evaluation failed closed." }, { status: 500 })
  } finally {
    await store?.close()
  }
}

function string(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 128) throw new FoundationError("pilot-input", `${name} must be a bounded string.`)
  return value.trim()
}

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100 || value.some((item) => typeof item !== "string" || !item || item.length > 256)) throw new FoundationError("pilot-input", `${name} must be a bounded string array.`)
  return [...new Set(value as string[])]
}

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new FoundationError("pilot-input", `${name} must be finite.`)
  return value
}

async function boundedJson(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (declared > PILOT_REQUEST_MAX_BYTES) throw new FoundationError("pilot-json", "The shadow request exceeds 64 KiB.", 413)
  if (!request.body) throw new FoundationError("pilot-json", "The shadow request body is required.")
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > PILOT_REQUEST_MAX_BYTES) {
      await reader.cancel()
      throw new FoundationError("pilot-json", "The shadow request exceeds 64 KiB.", 413)
    }
    chunks.push(value)
  }
  return parsePilotRequestBytes(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))))
}
