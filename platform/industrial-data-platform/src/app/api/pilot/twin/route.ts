import { isFoundationError, FoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { PilotObjectStore } from "@/pilot/object-store"
import { PostgresComputeStore } from "@/scaling/postgres"
import { requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { isTwinProjectionId, validateTwinProjection } from "@/twin/projection"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:twin-read"])
    const projectionId = identifier(requirePilotRead(request, "twin").get("projectionId"), "projectionId")
    const resource = `twin/projections/${projectionId}`
    const objects = new PilotObjectStore(config.objectStore)
    const projection = validateTwinProjection(await objects.getJson(principal.tenantId, `${resource}.json`))
    if (projection.tenantId !== principal.tenantId || projection.projectionId !== projectionId) throw new FoundationError("tenant-mismatch", "The retained twin projection does not match the authenticated request.", 403)
    store = new PostgresComputeStore(config.databaseUrl)
    const receipt = await store.recordReadReceipt({
      tenantId: principal.tenantId,
      subject: principal.subject,
      surface: "api",
      purpose: "twin-inspection",
      resource,
      decision: "ALLOWED",
      resultDigest: projection.projectionDigest,
      resultCount: projection.stateRecords.length,
    })
    await store.recordAudit({ tenantId: principal.tenantId, actorId: principal.subject, serviceId: config.serviceId, action: "twin.projection.read", resource, outcome: "allowed", detail: { projectionDigest: projection.projectionDigest, readReceiptHash: receipt.receiptHash, authority: projection.authority } })
    return Response.json(projection, { status: 200, headers: { "cache-control": "no-store", "x-projection-digest": projection.projectionDigest, "x-read-receipt-hash": receipt.receiptHash, vary: "authorization, x-tenant-id, x-read-purpose" } })
  } catch (error) {
    if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: { "cache-control": "no-store" } })
    return Response.json({ error: "twin-read-failed", message: "The governed twin projection read failed closed." }, { status: 500, headers: { "cache-control": "no-store" } })
  } finally {
    await store?.close()
  }
}

function identifier(value: unknown, name: string): string {
  if (!isTwinProjectionId(value)) throw new FoundationError("pilot-input", `${name} must be a bounded identifier.`)
  return value
}
