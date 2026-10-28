import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { PilotRequestFormatError, readPilotRequest } from "@/pilot/request-json"
import { exactReadQuery, MAX_PILOT_READ_RESPONSE_BYTES, MCP_PROTOCOL_VERSION, PILOT_READ_HEADERS, requireReadPurpose } from "@/pilot/read-policy"
import { serveSurfaceRead } from "@/pilot/surface-read"
import { retainReadDenial, withDeniedRead, type DeniedReadContext } from "@/pilot/read-denial"

export const dynamic = "force-dynamic"
const sourceSchema = {
  oneOf: [
    { type:"object",properties:{kind:{const:"workflow"},mode:{const:"plan"},planId:{type:"string"}},required:["kind","mode","planId"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"workflow"},mode:{const:"run"},planId:{type:"string"},runId:{type:"string"}},required:["kind","mode","planId","runId"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"acquisition"},planId:{type:"string"}},required:["kind","planId"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"compute"},jobId:{type:"string"},include:{enum:["status","result"]}},required:["kind","jobId","include"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"observation"},observationId:{type:"string"},observationDigest:{type:"string"}},required:["kind","observationId","observationDigest"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"catalog"}},required:["kind"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"state"},entityId:{type:"string"},validAt:{type:"string"},knownAt:{type:"string"}},required:["kind","entityId","validAt","knownAt"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"twin"},projectionId:{type:"string"}},required:["kind","projectionId"],additionalProperties:false },
    { type:"object",properties:{kind:{const:"package"},mode:{const:"manifest"},packageId:{type:"string"},version:{type:"string"}},required:["kind","mode","packageId","version"],additionalProperties:false },
  ],
}
export async function POST(request: Request) {
  const context:DeniedReadContext={surface:"mcp"}
  return withDeniedRead(request,()=>handle(request,context),context)
}
async function handle(request:Request,context:DeniedReadContext) {
  let id: string | number | null = null
  try {
    const config = loadPilotConfig()
    await authenticatePilotRequest(request,config.oidc,["pilot:agent-read"])
    exactReadQuery(request,[])
    requireReadPurpose(request,"read-surface:mcp")
    const protocol = request.headers.get("mcp-protocol-version")
    if (protocol !== null && protocol !== MCP_PROTOCOL_VERSION) throw new FoundationError("mcp-version","Unsupported MCP protocol version.")
    const raw = await readPilotRequest(request,16*1024)
    context.inputDigest=hashCanonical(raw)
    if (raw.jsonrpc !== "2.0" || typeof raw.method !== "string" || raw.method.length>64 || Object.keys(raw).some(key=>!["jsonrpc","id","method","params"].includes(key))) return rpc(id,undefined,{code:-32600,message:"Invalid JSON-RPC request."},400)
    if (raw.id !== undefined) {
      if ((typeof raw.id !== "string" || raw.id.length<1 || raw.id.length>128) && (typeof raw.id !== "number" || !Number.isSafeInteger(raw.id))) return rpc(null,undefined,{code:-32600,message:"A bounded request ID is required."},400)
      id=raw.id as string|number
    }
    // Valid JSON-RPC notifications never receive a protocol response, including
    // unsupported notifications. This stateless read profile has no ongoing
    // work to cancel, and notifications cannot invoke its retained-read tool.
    if (raw.id === undefined) return new Response(null,{status:202,headers:PILOT_READ_HEADERS})
    if (raw.method === "initialize") {
      const params = object(raw.params)
      if (params.protocolVersion !== MCP_PROTOCOL_VERSION) return rpc(id,undefined,{code:-32602,message:`This profile supports ${MCP_PROTOCOL_VERSION}.`},400)
      return rpc(id,{protocolVersion:MCP_PROTOCOL_VERSION,capabilities:{tools:{listChanged:false}},serverInfo:{name:"orphic-retained-reads",version:"1.0.0"},instructions:"Read-only retained resources through the existing tenant, role, purpose and custody boundary. No execution, acquisition-control, source-fetch or package release tools."})
    }
    if (raw.method === "ping") return rpc(id,{})
    if (raw.method === "tools/list") {
      if (raw.params !== undefined && Object.keys(object(raw.params)).length) return rpc(id,undefined,{code:-32602,message:"Pagination/cursor parameters are not supported."},400)
      return rpc(id,{tools:[{name:"inspect_retained",description:"Freshly inspect one retained resource. Its original permissions remain required; package release and review-service reads are excluded.",inputSchema:{type:"object",properties:{source:sourceSchema},required:["source"],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}]})
    }
    if (raw.method !== "tools/call") return rpc(id,undefined,{code:-32601,message:"Method not found."})
    const params=object(raw.params)
    if (params.name!=="inspect_retained" || Object.keys(params).some(key=>!["name","arguments"].includes(key))) return rpc(id,undefined,{code:-32602,message:"Only the fixed inspect_retained tool is supported."})
    const args=object(params.arguments)
    if (Object.keys(args).length!==1 || !Object.hasOwn(args,"source")) return rpc(id,undefined,{code:-32602,message:"One exact retained-source selector is required."})
    const selected=object(args.source)
    if (selected.kind === "package" && selected.mode !== "manifest") return rpc(id,undefined,{code:-32602,message:"This tool supports package metadata only; no delivery or correction operations."})
    // The same server read planner and fresh custody path used by the UI.
    const response=await serveSurfaceRead(request,{surface:"mcp",source:args.source})
    if (!response.ok) {
      const refused=await retainReadDenial(request,response,context)
      return rpc(id,{content:[{type:"text",text:`Retained read refused with HTTP ${refused.status}.`}],isError:true},undefined,refused.status===429||refused.status>=500?refused.status:200,refused.headers)
    }
    const body=await response.json()
    return rpc(id,{content:[{type:"text",text:"Retained inspection completed. Exact data and source/surface custody are supplied in structuredContent and response headers."}],structuredContent:body,isError:false},undefined,200,response.headers)
  } catch(error) {
    if(error instanceof PilotRequestFormatError) return rpc(id,undefined,{code:error.reason==="syntax"?-32700:-32600,message:error.reason==="syntax"?"Parse error.":"Invalid JSON-RPC request."},400)
    if(isFoundationError(error)) return rpc(id,undefined,{code:error.http===401?-32001:error.http===403?-32003:-32602,message:error.message},error.http)
    return rpc(id,undefined,{code:-32603,message:"The retained-read protocol failed closed."},500)
  }
}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw new FoundationError("mcp-input","A parameter object is required.");return value as Record<string,unknown>}
function rpc(id:string|number|null,result?:unknown,error?:{code:number;message:string},status=200,inherited?:Headers):Response{
  const body=error?{jsonrpc:"2.0",id,error}:{jsonrpc:"2.0",id,result}
  if(Buffer.byteLength(JSON.stringify(body))>MAX_PILOT_READ_RESPONSE_BYTES) return rpc(id,undefined,{code:-32000,message:"The retained-read protocol response exceeds its transfer bound."},413)
  const headers=new Headers(inherited);for(const[key,value]of Object.entries(PILOT_READ_HEADERS))headers.set(key,value)
  headers.set("mcp-protocol-version",MCP_PROTOCOL_VERSION);headers.set("x-response-canonical-digest",hashCanonical(body));headers.delete("content-disposition")
  if(status===401)headers.set("www-authenticate",'Bearer realm="orphic-retained-reads"')
  return Response.json(body,{status,headers})
}
