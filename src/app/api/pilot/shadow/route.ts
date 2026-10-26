import { isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { PilotObjectStore } from "@/pilot/object-store"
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
  if (typeof value !== "string" || !value.trim() || value.length > 128) throw new Error(`${name} must be a bounded string.`)
  return value.trim()
}

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100 || value.some((item) => typeof item !== "string" || !item || item.length > 256)) throw new Error(`${name} must be a bounded string array.`)
  return [...new Set(value as string[])]
}

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${name} must be finite.`)
  return value
}

async function boundedJson(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (declared > 65_536) throw new Error("The shadow request exceeds 64 KiB.")
  if (!request.body) throw new Error("The shadow request body is required.")
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > 65_536) {
      await reader.cancel()
      throw new Error("The shadow request exceeds 64 KiB.")
    }
    chunks.push(value)
  }
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
  const parsed = JSON.parse(bytes.toString("utf8")) as unknown
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The shadow request must be a JSON object.")
  return parsed as Record<string, unknown>
}
