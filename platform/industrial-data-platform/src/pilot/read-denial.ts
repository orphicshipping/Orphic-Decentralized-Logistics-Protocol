import { hashCanonical, sha256 } from "../foundation/canonical"
import { PostgresComputeStore } from "../scaling/postgres"
import type { ReadSurface } from "../governance/read"
import { authenticatePilotRequest } from "./auth"
import { loadPilotConfig, loadPilotReviewerConfig } from "./config"
import { PILOT_READ_HEADERS } from "./read-policy"

const routes = {
  "/api/pilot/acquisition":"acquisition", "/api/pilot/workflows":"workflows",
  "/api/pilot/observations":"observations", "/api/pilot/compute":"compute", "/api/pilot/instruments":"instruments",
  "/api/pilot/twin":"twin", "/api/pilot/state":"state", "/api/pilot/packages":"packages",
  "/api/pilot/review":"review", "/api/pilot/read":"read", "/api/pilot/review/read":"review-read", "/api/pilot/mcp":"mcp",
} as const
export type DeniedReadContext = { reviewer?: boolean; surface?: ReadSurface; inputDigest?: string | null }
const internalReads = new WeakSet<Request>()

/** Suppress only the duplicate denial of an internal controller invocation.
 * Its outer public read records the refused surface. No HTTP header can select
 * this path, and the source controller still authenticates its resource role. */
export async function invokeInternalRead(request: Request, read: (request: Request)=>Promise<Response>): Promise<Response> {
  internalReads.add(request)
  try { return await read(request) } finally { internalReads.delete(request) }
}

export async function withDeniedRead(request: Request, read: ()=>Promise<Response>, context: DeniedReadContext = {}): Promise<Response> {
  if (internalReads.has(request)) return read()
  return retainReadDenial(request,await read(),context)
}

/** The existing JWT is verified again only on a refused read. Anonymous,
 * expired or mismatched-tenant requests never manufacture evidence identities.
 * Only digests and bounded policy metadata are retained, never request bytes. */
export async function retainReadDenial(request: Request, response: Response, context: DeniedReadContext = {}): Promise<Response> {
  if (![400,403,404,409,413,422].includes(response.status)) return response
  const url = new URL(request.url)
  if (!Object.hasOwn(routes,url.pathname)) return response
  const route = routes[url.pathname as keyof typeof routes], surface = context.surface ?? "api"
  if (response.headers.get("x-denied-read-scope") === route && response.headers.get("x-denied-read-surface") === surface) return response
  let config,principal
  try {
    config = context.reviewer ? loadPilotReviewerConfig() : loadPilotConfig()
    principal = await authenticatePilotRequest(request,config.oidc,[])
  } catch { return response }
  // SQL uses the same bounded identity grammar. Do not persist an arbitrary
  // tenant header or a malformed verified identity into another tenant's chain.
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(principal.tenantId) || principal.subject.length>256 || /[\u0000-\u001f\u007f]/.test(principal.subject)) return response
  const requestDigest = hashCanonical({ contract:"pilot.refused-read-request.v1",route,method:request.method,
    queryDigest:sha256(url.search),purposeDigest:sha256(request.headers.get("x-read-purpose")??""),inputDigest:context.inputDigest??null })
  const errorCode = await refusalCode(response)
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    const receipt = await store.recordDeniedRead({tenantId:principal.tenantId,subject:principal.subject,surface,route,requestDigest,status:response.status,errorCode})
    const headers = new Headers(response.headers)
    for (const [key,value] of Object.entries(PILOT_READ_HEADERS)) if(key!=="vary") headers.set(key,value)
    const vary=new Set((headers.get("vary")??"").split(",").map(item=>item.trim()).filter(Boolean))
    for(const field of ["authorization","x-tenant-id","x-read-purpose"]) vary.add(field)
    headers.set("vary",[...vary].join(", "))
    headers.set("x-denied-read-receipt-hash",receipt.receiptHash);headers.set("x-denied-read-audit-hash",receipt.auditEventHash)
    headers.set("x-denied-read-scope",route);headers.set("x-denied-read-surface",surface)
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers})
  } catch(error) {
    if(error&&typeof error==="object"&&"code"in error&&error.code==="P2901") return Response.json({error:"read-denial-budget",message:"The bounded refused-read budget is exhausted. Retry after the current minute."},{status:429,headers:{...PILOT_READ_HEADERS,"retry-after":"60"}})
    return Response.json({error:"read-denial-custody-unavailable",message:"The refused read could not establish durable custody."},{status:503,headers:PILOT_READ_HEADERS})
  } finally { await store.close() }
}

async function refusalCode(response: Response): Promise<string> {
  const fallback = `http-${response.status}`, reader = response.clone().body?.getReader()
  if(!reader) return fallback
  const chunks:Uint8Array[]=[];let bytes=0
  try {
    while(true){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>4096){void reader.cancel().catch(()=>undefined);return fallback}chunks.push(next.value)}
    const buffer=Buffer.concat(chunks),value=JSON.parse(buffer.toString("utf8")) as {error?:unknown}
    if(typeof value.error==="string"&&/^[a-z][a-z0-9-]{0,63}$/.test(value.error)) return value.error
    if(value.error&&typeof value.error==="object"&&"code"in value.error&&Number.isSafeInteger(value.error.code)) return `mcp${String(value.error.code)}`
    return fallback
  } catch { return fallback }
  finally { reader.releaseLock() }
}
