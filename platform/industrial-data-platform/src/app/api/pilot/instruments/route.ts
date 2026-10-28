import path from "node:path"
import { hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { CONTROL_PROTOCOL_SOURCE, CONTROL_PROTOCOL_SYSTEMS } from "@/platform/control-protocol-systems"
import { NATIVE_DOMAIN_SOURCE_INVENTORY, NATIVE_DOMAIN_SOURCES } from "@/platform/native-domain-sources"
import { FREIGHT_MARITIME_SOURCE_INVENTORY, FREIGHT_MARITIME_SOURCES } from "@/platform/freight-maritime-sources"
import { scalingTransformationCatalog } from "@/scaling/catalog"
import { PostgresComputeStore } from "@/scaling/postgres"
import { requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { computeRequestProfile } from "@/pilot/catalog-request-profile"
import { capabilityCatalog } from "@/capabilities/catalog"
import { configuredCapabilityRuntimeCatalog } from "@/capabilities/runtime-catalog"
import { publicIntelligenceSourceCatalog } from "@/platform/public-intelligence-sources"

export const dynamic = "force-dynamic"

/** Local manifest inspection uses the same identity, read custody and audit boundary as compute results. */
export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute-read"])
    const purpose = "instrumentation-catalog-inspection"
    requirePilotRead(request, "instruments")
    const transformations = scalingTransformationCatalog(path.resolve(process.cwd())).map((item) => ({
      id: item.id, version: item.version, runtime: item.runtime, entrypoint: item.entrypoint,
      inputSchema: item.inputSchema, outputSchema: item.outputSchema, sourceDigest: item.sourceDigest,
      network: item.network, libraries: item.libraries, resources: item.resources, outputAdmission: item.outputAdmission,
      requestProfile: computeRequestProfile(item.id, item.inputSchema),
    }))
    const systems = [...CONTROL_PROTOCOL_SYSTEMS, ...NATIVE_DOMAIN_SOURCES, ...FREIGHT_MARITIME_SOURCES]
    const body = {
      contract: "instrumentation.local-catalog.v1", tenantId: principal.tenantId,
      sourceInventory: CONTROL_PROTOCOL_SOURCE, nativeSourceInventory: NATIVE_DOMAIN_SOURCE_INVENTORY, freightSourceInventory: FREIGHT_MARITIME_SOURCE_INVENTORY, systems, transformations,
      capabilities: capabilityCatalog(configuredCapabilityRuntimeCatalog(path.resolve(process.cwd()))),
      publicIntelligenceSources: publicIntelligenceSourceCatalog(),
      executionSurface: "/api/pilot/compute", requestRetentionSurface: "/api/pilot/observations",
      authority: "DESCRIPTIVE_MANIFEST", executionAuthorized: false,
      limitations: ["Installed source capabilities are separate from deployed worker/image availability.",
        "Bounded local methods are not complete ports of every upstream application; each system records its remaining gaps."],
    }
    const resultDigest = hashCanonical(body)
    store = new PostgresComputeStore(config.databaseUrl)
    const receipt = await store.recordReadReceipt({
      tenantId: principal.tenantId, subject: principal.subject, surface: "api", purpose,
      resource: "instrumentation/catalog", decision: "ALLOWED", resultDigest, resultCount: transformations.length,
    })
    await store.recordAudit({
      tenantId: principal.tenantId, actorId: principal.subject, serviceId: config.serviceId,
      action: "instrumentation.catalog.read", resource: "instrumentation/catalog", outcome: "allowed",
      detail: { resultDigest, transformationCount: transformations.length, systemCount: systems.length, readReceiptHash: receipt.receiptHash },
    })
    return Response.json(body, { headers: {
      "cache-control": "no-store", "x-result-digest": resultDigest, "x-read-receipt-hash": receipt.receiptHash,
      vary: "authorization, x-tenant-id, x-read-purpose",
    } })
  } catch (error) {
    if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: { "cache-control": "no-store" } })
    return Response.json({ error: "instrumentation-catalog-failed", message: "The local instrument catalogue could not be inspected." }, { status: 500, headers: { "cache-control": "no-store" } })
  } finally { await store?.close() }
}
