import { CORRIDOR_WORKFLOW } from "./corridor-workflow"
import { setTimeout as delay } from "node:timers/promises"
import { FoundationError } from "../foundation/canonical"
import { callPilotService, PilotServiceHttpError } from "./acquisition-controller"
import { validateWorkflowLease, workflowId, workflowObject, workflowDigest, type WorkflowLease, type WorkflowRunView } from "./durable-workflow"

export type WorkflowControllerConfig={api:string;tokenFile:string;tenantId:string;planId:string;pollMs:number}
export function loadWorkflowControllerConfig(env:NodeJS.ProcessEnv=process.env):WorkflowControllerConfig{
  if(env.PILOT_LOCAL_REHEARSAL!=="true"||env.PILOT_WORKFLOW_LOCAL!=="true")throw Error("The fixed workflow runner is an explicitly local profile.")
  const url=new URL(env.PILOT_WORKFLOW_API??"")
  if(url.username||url.password||url.search||url.hash||url.pathname!=="/api/pilot/workflows"||(url.protocol!=="https:"&&!(url.protocol==="http:"&&(url.hostname==="127.0.0.1"||url.hostname==="app"&&url.port==="3000"))))throw Error("A fixed private/local workflow API path is required.")
  const tokenFile=env.PILOT_WORKFLOW_TOKEN_FILE
  if(!tokenFile||!tokenFile.startsWith("/")||tokenFile.includes("\0"))throw Error("A dedicated absolute workflow service token-file path is required.")
  const tenantId=env.PILOT_TENANT_ID??"";if(!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId))throw Error("A bounded configured workflow tenant is required.")
  const planId=workflowId(env.PILOT_WORKFLOW_PLAN_ID),pollMs=Number(env.PILOT_WORKFLOW_POLL_MS??"1000")
  if(!Number.isSafeInteger(pollMs)||pollMs<250||pollMs>30000)throw Error("Workflow poll interval must be250..30000ms.")
  return{api:url.href,tokenFile,tenantId,planId,pollMs}
}
type Dependencies={call:(value:Record<string,unknown>,signal:AbortSignal)=>Promise<Record<string,unknown>>;sleep:(ms:number,signal:AbortSignal)=>Promise<void>;progress:(state:string)=>Promise<void>}
export class WorkflowController{
  private readonly dependencies:Dependencies
  constructor(readonly config:WorkflowControllerConfig,dependencies:Partial<Dependencies>={}){this.dependencies={call:(body,signal)=>callPilotService(config,body,signal),sleep:async(ms,signal)=>{await delay(ms,undefined,{signal})},progress:async()=>{},...dependencies}}
  async runOnce(signal:AbortSignal):Promise<{state:string;reason?:string;runId?:string}>{
    signal.throwIfAborted()
    const claim=await this.dependencies.call({operation:"claim",planId:this.config.planId},signal)
    if(claim.claimed===false){
      if(claim.run&&typeof claim.run==="object"&&"state"in claim.run&&claim.run.state==="failed"&&"runId"in claim.run){return{state:"failed",runId:workflowId(claim.run.runId)}}
      return{state:"idle",reason:typeof claim.reason==="string"?claim.reason:"no-due-workflow"}
    }
    if(claim.claimed!==true)throw new FoundationError("workflow-driver-contract","The claim reply did not establish a leased workflow.",409)
    const definition=workflowObject(claim.definition);if(definition.planId!==this.config.planId||claim.definitionDigest!==workflowDigest(definition))throw new FoundationError("workflow-driver-contract","The claim does not bind its configured definition.",409)
    const lease=validateWorkflowLease(claim.lease);assertRun(claim,lease,["leased"])
    const input={planId:this.config.planId,lease}
    for(let step=0;step<700;step++){
      signal.throwIfAborted()
      try{
        const heartbeat=await this.dependencies.call({operation:"heartbeat",...input},signal);assertRun(heartbeat,lease,["leased"]);await this.dependencies.progress("leased")
        const advanced=await this.dependencies.call({operation:"advance",...input},signal),state=assertRun(advanced,lease,["leased","succeeded","held","failed","cancelled"])
        if(state!=="leased")return{state:state==="cancelled"?"fenced":state,runId:lease.runId}
        await this.dependencies.sleep(advanced.pending?500:100,signal)
      }catch(error){
        if(signal.aborted)throw error
        if(error instanceof PilotServiceHttpError&&["workflow-stale-lease","workflow-stale-control"].includes(error.code))return{state:"fenced",runId:lease.runId}
        if(error instanceof PilotServiceHttpError&&(error.status===429||error.status>=500)){await this.dependencies.sleep(Math.min(30000,Math.max(1000,(error.retryAfterSeconds??0)*1000)),signal);continue}
        if(!(error instanceof FoundationError)&&!(error instanceof PilotServiceHttpError)){await this.dependencies.sleep(1000,signal);continue}
        throw error
      }
    }
    const yielded=await this.dependencies.call({operation:"yield",...input},signal);assertRun(yielded,lease,["queued"])
    return{state:"yielded",runId:lease.runId}
  }
}
function assertRun(value:Record<string,unknown>,lease:WorkflowLease,states:string[]):string{
  const run=workflowObject(value.run)
  if(run.runId!==lease.runId||run.revision!==lease.revision||typeof run.state!=="string"||!states.includes(run.state))throw new FoundationError("workflow-driver-contract","The driver reply does not bind its exact run/revision and durable state.",409)
  if(run.state!=="leased"&&run.state!=="queued"&&(typeof run.latestOccurrenceDigest!=="string"||!/^sha256:[a-f0-9]{64}$/.test(run.latestOccurrenceDigest)))throw new FoundationError("workflow-driver-contract","A terminal workflow reply needs its durable occurrence digest.",409)
  if(run.state==="succeeded"){
    const steps=value.steps
    if(!Array.isArray(steps)||(workflowObject(value.definition).workflow===CORRIDOR_WORKFLOW?[0,1,2,3]:[0,1]).some(index=>!steps.some((raw:unknown)=>{if(!raw||typeof raw!=="object"||!("index"in raw)||raw.index!==index||!("stage"in raw)||raw.stage!=="COMPLETED"||!("body"in raw))return false;const body=workflowObject(raw.body);return typeof body.jobId==="string"&&typeof body.outputDigest==="string"&&/^[a-f0-9]{64}$/.test(body.outputDigest)&&Boolean(body.derived)})))throw new FoundationError("workflow-driver-contract","A successful workflow reply needs every fixed committed child result.",409)
  }
  if(run.state==="leased"){
    const current=validateWorkflowLease(value.lease)
    if(current.runId!==lease.runId||current.revision!==lease.revision||current.attempt!==lease.attempt||current.leaseToken!==lease.leaseToken)throw new FoundationError("workflow-driver-contract","The driver reply changed its live lease identity.",409)
  }
  return run.state
}
export type {WorkflowRunView}
