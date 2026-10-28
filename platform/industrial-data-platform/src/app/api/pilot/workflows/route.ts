import { isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { requireWorkflowController, workflowId } from "@/pilot/durable-workflow"
import { workflowBroker } from "@/pilot/workflow-broker"
import { readPilotRequest } from "@/pilot/request-json"
import { withDeniedRead } from "@/pilot/read-denial"
import { exactReadQuery, PILOT_READ_HEADERS, requireReadPurpose } from "@/pilot/read-policy"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic="force-dynamic"
export async function POST(request:Request){
  try{const config=loadPilotConfig(),principal=await authenticatePilotRequest(request,config.oidc,[]);return Response.json(await workflowBroker(config,principal,await readPilotRequest(request)),{headers:PILOT_READ_HEADERS})}
  catch(error){return failed(error)}
}
export async function GET(request:Request){return withDeniedRead(request,()=>inspect(request))}
async function inspect(request:Request){
  let store:PostgresComputeStore|null=null
  try{
    const config=loadPilotConfig(),principal=await authenticatePilotRequest(request,config.oidc,["pilot:workflow-read"])
    requireReadPurpose(request,"workflow-inspection")
    const query=exactReadQuery(request,["planId"],["runId"]),planId=workflowId(query.get("planId")),runId=query.has("runId")?workflowId(query.get("runId")):null
    const service=principal.workflowPlanId===undefined?null:requireWorkflowController(principal,planId)
    store=new PostgresComputeStore(config.databaseUrl)
    const result=await store.workflowControl<{value:unknown;readReceiptHash:string;resultDigest:string;auditEventHash:string}>(principal.tenantId,principal.subject,service,"status",{planId,mode:runId?"run":"plan",id:runId??planId})
    return Response.json(result.value,{headers:{...PILOT_READ_HEADERS,"x-read-receipt-hash":result.readReceiptHash,"x-result-digest":result.resultDigest,"x-read-audit-hash":result.auditEventHash}})
  }catch(error){return failed(error)}finally{await store?.close()}
}
function failed(error:unknown){return Response.json({error:isFoundationError(error)?error.code:"workflow-unavailable",message:isFoundationError(error)?error.message:"The durable workflow operation failed closed; independently retained partial effects may remain."},{status:isFoundationError(error)?error.http:500,headers:PILOT_READ_HEADERS})}
