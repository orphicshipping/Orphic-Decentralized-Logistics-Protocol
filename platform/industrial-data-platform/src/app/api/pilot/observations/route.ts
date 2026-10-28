import { hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import {
  MAX_RETAINED_OBSERVATION_BYTES,
  retainedObservationReferences,
  validateRetainedObservationEnvelope,
} from "@/pilot/governed-compute"
import { PilotObjectStore } from "@/pilot/object-store"
import { retainPilotObservation } from "@/pilot/governed-write"
import { readPilotRequest } from "@/pilot/request-json"
import { PILOT_READ_HEADERS, requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET(request:Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store:PostgresComputeStore|null=null
  try {
    const config=loadPilotConfig(),principal=await authenticatePilotRequest(request,config.oidc,["pilot:observation-read"])
    const query=requirePilotRead(request,"observation")
    const reference=retainedObservationReferences([{observationId:query.get("observationId"),observationDigest:query.get("observationDigest")}])[0]
    const objects=new PilotObjectStore(config.objectStore)
    const envelope=validateRetainedObservationEnvelope(await objects.getJson(principal.tenantId,reference.objectKey,undefined,MAX_RETAINED_OBSERVATION_BYTES),principal.tenantId,reference)
    const resource=`observations/${reference.observationId}/${reference.observationDigest.slice(7)}`,resultDigest=reference.observationDigest.slice(7)
    store=new PostgresComputeStore(config.databaseUrl)
    const receipt=await store.recordReadReceipt({tenantId:principal.tenantId,subject:principal.subject,surface:"api",purpose:"observation-inspection",resource,decision:"ALLOWED",resultDigest,resultCount:1})
    await store.recordAudit({tenantId:principal.tenantId,actorId:principal.subject,serviceId:config.serviceId,action:"observation.read",resource,outcome:"allowed",detail:{resultDigest,readReceiptHash:receipt.receiptHash}})
    return Response.json(envelope,{headers:{...PILOT_READ_HEADERS,"x-read-receipt-hash":receipt.receiptHash,"x-result-digest":resultDigest,"x-observation-digest":reference.observationDigest,"x-response-canonical-digest":hashCanonical(envelope)}})
  }catch(error){return failed(error)}
  finally{await store?.close()}
}

export async function POST(request: Request) {
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:observation-retain"])
    const receipt = await retainPilotObservation(config, principal, await readPilotRequest(request))
    return Response.json(receipt, { status: receipt.duplicate ? 200 : 201,
      headers: { "cache-control": "no-store", "x-observation-digest": receipt.observationDigest, vary: "authorization, x-tenant-id" } })
  } catch (error) { return failed(error) }
}
function failed(error: unknown): Response {
  if (isFoundationError(error)) {
    return Response.json({ error: error.code, message: error.message }, {
      status: error.http,
      headers: { "cache-control": "no-store" },
    })
  }
  return Response.json({ error: "observation-retention-failed", message: "The observation retention operation failed closed." }, {
    status: 500,
    headers: { "cache-control": "no-store" },
  })
}
