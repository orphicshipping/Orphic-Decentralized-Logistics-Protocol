import { canonical, FoundationError, hashCanonical, isFoundationError } from "../foundation/canonical"
import { authenticatePilotRequest } from "./auth"
import { loadPilotConfig, loadPilotReviewerConfig } from "./config"
import { readPilotRequest } from "./request-json"
import { exactReadQuery, MAX_PILOT_READ_RESPONSE_BYTES, PILOT_READ_HEADERS, requireReadPurpose, requireReadTransferSize } from "./read-policy"
import { PostgresComputeStore } from "../scaling/postgres"
import { invokeInternalRead, withDeniedRead, type DeniedReadContext } from "./read-denial"
import { GET as compute } from "../app/api/pilot/compute/route"
import { GET as instruments } from "../app/api/pilot/instruments/route"
import { GET as state } from "../app/api/pilot/state/route"
import { GET as twin } from "../app/api/pilot/twin/route"
import { GET as packages } from "../app/api/pilot/packages/route"
import { GET as review } from "../app/api/pilot/review/route"
import { GET as workflows } from "../app/api/pilot/workflows/route"
import { GET as acquisition } from "../app/api/pilot/acquisition/route"
import { GET as observation } from "../app/api/pilot/observations/route"
import { retainedObservationReferences } from "./governed-compute"

export const PROJECTED_READ_SURFACES = ["ui", "export", "dossier", "graph", "object", "mcp"] as const
export type ProjectedReadSurface = typeof PROJECTED_READ_SURFACES[number]
export type SurfaceReadPlan = {
  surface: ProjectedReadSurface; source: Record<string, unknown>; path: string; purpose: string;
  requiresRelease: boolean; reviewer: boolean;
  read: (request: Request) => Promise<Response>
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype,null].includes(Object.getPrototypeOf(value)) || Object.getOwnPropertySymbols(value).length) throw new FoundationError("read-surface-input", "A plain bounded read selector is required.")
  for (const item of Object.values(Object.getOwnPropertyDescriptors(value))) if (!item.enumerable || !("value" in item)) throw new FoundationError("read-surface-input", "Read selectors cannot contain accessors or hidden fields.")
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, names: string[]): void { if (Object.keys(value).sort().join("\0") !== [...names].sort().join("\0")) throw new FoundationError("read-surface-input", "The read must select its exact supported resource fields.") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value)) throw new FoundationError("read-surface-input", "A bounded resource identity is required."); return value }
function text(value: unknown): string { if (typeof value !== "string" || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new FoundationError("read-surface-input", "A bounded read field is required."); return value }

/** Select only existing controllers, never an input URL, object path or program. */
export function prepareSurfaceRead(value: unknown, reviewerOnly = false): SurfaceReadPlan {
  const raw = object(value); keys(raw,["surface","source"])
  if (!(PROJECTED_READ_SURFACES as readonly unknown[]).includes(raw.surface)) throw new FoundationError("read-surface-input", "Unknown read surface.")
  const surface = raw.surface as ProjectedReadSurface, source = object(raw.source)
  let path: string, purpose: string, read: SurfaceReadPlan["read"], requiresRelease = false, reviewer = false
  const query = (base: string, params: Record<string,string>) => `${base}?${new URLSearchParams(params)}`
  if (source.kind === "compute") {
    keys(source,["kind","jobId","include"])
    if (source.include !== "status" && source.include !== "result") throw new FoundationError("read-surface-input", "Choose retained status or result explicitly.")
    path = query("/api/pilot/compute",{jobId:id(source.jobId),include:source.include}); purpose = source.include === "result" ? "compute-result-inspection" : "compute-status"; read = compute
  } else if (source.kind === "observation") {
    keys(source,["kind","observationId","observationDigest"])
    const reference=retainedObservationReferences([{observationId:source.observationId,observationDigest:source.observationDigest}])[0]
    path=query("/api/pilot/observations",{observationId:reference.observationId,observationDigest:reference.observationDigest});purpose="observation-inspection";read=observation
  } else if (source.kind === "catalog") {
    keys(source,["kind"]); path = "/api/pilot/instruments"; purpose = "instrumentation-catalog-inspection"; read = instruments
  } else if (source.kind === "workflow") {
    if(source.mode==="plan"){keys(source,["kind","mode","planId"]);path=query("/api/pilot/workflows",{planId:id(source.planId)})}
    else if(source.mode==="run"){keys(source,["kind","mode","planId","runId"]);path=query("/api/pilot/workflows",{planId:id(source.planId),runId:id(source.runId)})}
    else throw new FoundationError("read-surface-input","Choose the exact workflow plan or run scope.")
    purpose="workflow-inspection";read=workflows
  } else if (source.kind === "acquisition") {
    keys(source,["kind","planId"]); path=query("/api/pilot/acquisition",{planId:id(source.planId)}); purpose="acquisition-status-inspection"; read=acquisition
  } else if (source.kind === "state") {
    keys(source,["kind","entityId","validAt","knownAt"])
    path = query("/api/pilot/state",{entityId:id(source.entityId),validAt:text(source.validAt),knownAt:text(source.knownAt)}); purpose = "temporal-state-inspection"; read = state
  } else if (source.kind === "twin") {
    keys(source,["kind","projectionId"]); path = query("/api/pilot/twin",{projectionId:id(source.projectionId)}); purpose = "twin-inspection"; read = twin
  } else if (source.kind === "review") {
    keys(source,["kind","actionDigest"])
    if (typeof source.actionDigest !== "string" || !/^[a-f0-9]{64}$/i.test(source.actionDigest)) throw new FoundationError("read-surface-input", "An exact action digest is required.")
    path = query("/api/pilot/review",{actionDigest:source.actionDigest}); purpose = "review-action-status"; read = review; reviewer = true
  } else if (source.kind === "package") {
    read = packages
    if (source.mode === "manifest") { keys(source,["kind","mode","packageId","version"]); path = query("/api/pilot/packages",{mode:"manifest",packageId:id(source.packageId),version:id(source.version)}); purpose = "package-management" }
    else if (source.mode === "correction") { keys(source,["kind","mode","correctionId"]); path = query("/api/pilot/packages",{mode:"correction",correctionId:id(source.correctionId)}); purpose = "package-correction-inspection" }
    else if (source.mode === "notice") { keys(source,["kind","mode","correctionId","deliveryId"]); path = query("/api/pilot/packages",{mode:"notice",correctionId:id(source.correctionId),deliveryId:id(source.deliveryId)}); purpose = "package-correction-notice" }
    else if (source.mode === "delivery") { keys(source,["kind","mode","grantId","deliveryId","purpose"]); path = query("/api/pilot/packages",{mode:"delivery",grantId:id(source.grantId),deliveryId:id(source.deliveryId)}); purpose = id(source.purpose); requiresRelease = true }
    else throw new FoundationError("read-surface-input", "Choose a supported package read.")
  } else throw new FoundationError("read-surface-input", "Unknown retained read resource.")
  if (reviewerOnly !== reviewer) throw new FoundationError("read-surface-service", "Review data uses only its separate reviewer read service.", 403)
  if (surface === "object" && !(source.kind === "observation" || source.kind === "compute" && source.include === "result")) throw new FoundationError("read-surface-scope", "Object reads require an exact retained observation or compute result.",403)
  if (surface === "graph" && !(source.kind === "compute" && source.include === "result")) throw new FoundationError("read-surface-scope", "Graph reads require an exact retained compute result.",403)
  if (surface === "dossier" && source.kind !== "package") throw new FoundationError("read-surface-scope", "Dossier reads require an exact package or correction selector.",403)
  if (surface === "mcp" && requiresRelease) throw new FoundationError("read-surface-scope", "Read-only agent tools cannot initiate package releases.",403)
  return {surface,source:structuredClone(source),path,purpose,read,requiresRelease,reviewer}
}

/** Always reopens the original authenticated resource. Caller-supplied/cached
 * bytes and old read-receipt hashes are not accepted at this boundary. */
export async function serveSurfaceRead(request: Request, input: unknown, reviewerOnly = false): Promise<Response> {
  const config = reviewerOnly ? loadPilotReviewerConfig() : loadPilotConfig()
  const principal = await authenticatePilotRequest(request,config.oidc,[])
  exactReadQuery(request,[])
  const plan = prepareSurfaceRead(input,reviewerOnly)
  requireReadPurpose(request,`read-surface:${plan.surface}`)
  if (plan.surface === "export" && !principal.roles.includes("pilot:export")) throw new FoundationError("forbidden","Export requires its explicit pilot:export role in addition to current resource permissions.",403)
  if (plan.surface === "mcp" && !principal.roles.includes("pilot:agent-read")) throw new FoundationError("forbidden","Agent reads require the pilot:agent-read role in addition to current resource permissions.",403)
  const headers = new Headers(request.headers); headers.set("x-read-purpose",plan.purpose)
  const response = await invokeInternalRead(new Request(new URL(plan.path,request.url),{headers}),plan.read)
  if (!response.ok) return response
  const witness = response.headers.get("x-read-receipt-hash")
  if (!witness || !/^[a-f0-9]{64}$/.test(witness)) throw new FoundationError("read-custody","The source read did not supply exact retained custody.",503)
  const wire = await response.text()
  if (Buffer.byteLength(wire)>MAX_PILOT_READ_RESPONSE_BYTES) throw new FoundationError("read-size","The retained read exceeds its bounded transfer size.",413)
  const value: unknown = JSON.parse(wire), payload = canonical(value)
  requireReadTransferSize(payload,plan.surface)
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    const receipt = await store.projectReadReceipt({tenantId:principal.tenantId,subject:principal.subject,sourceReadReceiptHash:witness,surface:plan.surface})
    return new Response(payload,{status:200,headers:{...PILOT_READ_HEADERS,"content-type":"application/json; charset=utf-8",
      "x-read-surface":plan.surface,"x-read-purpose":receipt.purpose,"x-source-read-purpose":receipt.sourcePurpose,
      "x-read-receipt-hash":receipt.receiptHash,"x-source-read-receipt-hash":witness,"x-result-digest":receipt.resultDigest,
      "x-response-canonical-digest":hashCanonical(value),...(plan.surface === "export" ? {"content-disposition":'attachment; filename="orphic-inspection.json"'} : {})}})
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "42501") throw new FoundationError("read-surface-denied","The fresh source receipt does not authorize this resource/surface projection. Reinspect the selected resource.",403)
    throw error
  } finally { await store.close() }
}

export async function surfaceReadRoute(request: Request, reviewerOnly = false): Promise<Response> {
  const context:DeniedReadContext={reviewer:reviewerOnly}
  return withDeniedRead(request,async()=>{
    try {
      const input=await readPilotRequest(request,16*1024)
      context.inputDigest=hashCanonical(input)
      if((PROJECTED_READ_SURFACES as readonly unknown[]).includes(input.surface)) context.surface=input.surface as ProjectedReadSurface
      return await serveSurfaceRead(request,input,reviewerOnly)
    } catch(error){return surfaceReadFailure(error)}
  },context)
}
export function surfaceReadFailure(error: unknown): Response {
  if (isFoundationError(error)) return Response.json({error:error.code,message:error.message},{status:error.http,headers:PILOT_READ_HEADERS})
  return Response.json({error:"read-surface-failed",message:"The scoped read failed closed."},{status:500,headers:PILOT_READ_HEADERS})
}
