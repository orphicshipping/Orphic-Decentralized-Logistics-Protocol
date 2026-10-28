import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import {
  governedComputeJobView,
  loadRetainedComputeResult,
} from "@/pilot/governed-compute"
import { PilotObjectStore } from "@/pilot/object-store"
import { submitPilotCompute } from "@/pilot/governed-write"
import { readPilotRequest } from "@/pilot/request-json"
import { exactReadQuery, requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute"])
    const execution = await submitPilotCompute(config, principal, await readPilotRequest(request))
    return Response.json(execution, { status: execution.duplicate ? 200 : 202,
      headers: { "cache-control": "no-store", location: `/api/pilot/compute?jobId=${encodeURIComponent(execution.job.id)}` } })
  } catch (error) { return failed(error) }
}
export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute-read"])
    const query = exactReadQuery(request, ["jobId"], ["include"])
    const jobId = identifier(query.get("jobId"), "jobId")
    const includeResult = include(query.get("include"))
    const purpose = includeResult ? "compute-result-inspection" : "compute-status"
    requirePilotRead(request, includeResult ? "compute-result" : "compute-status")
    store = new PostgresComputeStore(config.databaseUrl)
    const status = includeResult ? null : await store.tenantJobStatus(principal.tenantId, jobId)
    const storedJob = status?.job ?? await store.tenantJob(principal.tenantId, jobId)
    const job = governedComputeJobView(storedJob)
    const attemptHistory = status?.attemptHistory
    let result: unknown = undefined
    if (includeResult) {
      if (storedJob.state !== "succeeded") throw new FoundationError("compute-result-pending", "The tenant-bound compute result is not available.", 409)
      const objects = new PilotObjectStore(config.objectStore)
      result = await loadRetainedComputeResult(storedJob, (key) => objects.getJson(principal.tenantId, key))
    }
    const response = includeResult ? { job, result } : { job, attemptHistory }
    const responseDigest = includeResult ? storedJob.outputDigest : hashCanonical(response)
    const receipt = await store.recordReadReceipt({
      tenantId: principal.tenantId,
      subject: principal.subject,
      surface: "api",
      purpose,
      resource: `compute/${jobId}`,
      decision: "ALLOWED",
      resultDigest: responseDigest,
      resultCount: storedJob.outputObservationIds.length + storedJob.outputArtifactIds.length,
    })
    await store.recordAudit({
      tenantId: principal.tenantId,
      actorId: principal.subject,
      serviceId: config.serviceId,
      action: "compute.read",
      resource: jobId,
      outcome: "allowed",
      detail: { state: storedJob.state, includeResult, purpose, outputDigest: storedJob.outputDigest, readReceiptHash: receipt.receiptHash, admission: "UNADMITTED" },
    })
    return Response.json(response, {
      status: 200,
      headers: {
        "cache-control": "no-store",
        "x-read-receipt-hash": receipt.receiptHash,
        ...(responseDigest ? { "x-result-digest": responseDigest } : {}),
        "x-response-canonical-digest": hashCanonical(response),
        vary: "authorization, x-tenant-id, x-read-purpose",
      },
    })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}

function include(value: string | null): boolean {
  if (value == null || value === "status") return false
  if (value === "result") return true
  throw new FoundationError("compute-input", "include must be status or result.")
}

function identifier(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(value)) throw new FoundationError("compute-input", `${name} must be a bounded identifier.`)
  return value
}

function failed(error: unknown): Response {
  if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: { "cache-control": "no-store" } })
  return Response.json({ error: "compute-failed", message: "The governed compute operation failed closed." }, { status: 500, headers: { "cache-control": "no-store" } })
}
