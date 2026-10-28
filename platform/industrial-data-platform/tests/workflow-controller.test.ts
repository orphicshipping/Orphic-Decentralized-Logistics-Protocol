import assert from "node:assert/strict"
import test from "node:test"
import { PilotServiceHttpError } from "../src/pilot/acquisition-controller"
import { WorkflowController, loadWorkflowControllerConfig, type WorkflowControllerConfig } from "../src/pilot/workflow-controller"
import { workflowDigest, type WorkflowRunView } from "../src/pilot/durable-workflow"
import { massWorkflowFixture } from "./fixtures/durable-workflow"

const config:WorkflowControllerConfig={api:"http://127.0.0.1:1/api/pilot/workflows",tenantId:"tenant-workflow",planId:"synthetic-loadcell-mass",tokenFile:"/tmp/unused-test-token",pollMs:1000}
function view():WorkflowRunView{
  const definition=massWorkflowFixture();definition.enabled=true
  return{claimed:true,definition,definitionDigest:workflowDigest(definition),declaration:{observationId:"definition-1",observationDigest:`sha256:${"a".repeat(64)}`},lease:{runId:"run-1",revision:2,attempt:1,leaseToken:"a".repeat(64)},run:{runId:"run-1",revision:2,attempt:1,generation:0,state:"leased",latestOccurrenceDigest:`sha256:${"b".repeat(64)}`},steps:[]}
}
function done(value:WorkflowRunView):Record<string,unknown>{
  value.run.state="succeeded";value.lease=null
  value.steps=([0,1] as const).map(index=>({index,generation:0,stage:"COMPLETED",body:{jobId:`job-${index}`,inputDigest:"a".repeat(64),payloadDigest:`sha256:${"b".repeat(64)}`,outputDigest:"c".repeat(64),request:{observationId:"request-1",observationDigest:`sha256:${"d".repeat(64)}`},sourceEvidence:[],derived:{observationId:"result-1",observationDigest:`sha256:${"e".repeat(64)}`}}}))
  return structuredClone(value) as unknown as Record<string,unknown>
}
test("fixed driver advances owned work and requires the durable two-child terminal outcome",async()=>{
  const current=view(),calls:string[]=[];let advances=0
  const controller=new WorkflowController(config,{sleep:async()=>{},call:async body=>{calls.push(String(body.operation));if(body.operation==="advance"&&++advances===3)return done(current);return structuredClone(current) as unknown as Record<string,unknown>}})
  assert.deepEqual(await controller.runOnce(new AbortController().signal),{state:"succeeded",runId:"run-1"});assert.equal(calls.filter(x=>x==="claim").length,1);assert.equal(advances,3)
})
test("wrong run, missing committed children, bad occurrence and changed leases never become a successful driver result",async()=>{
  for(const kind of ["run","children","occurrence","lease"]){
    const current=view()
    const controller=new WorkflowController(config,{sleep:async()=>{},call:async body=>{
      if(body.operation==="advance"){const completed=done(current);const run=completed.run as Record<string,unknown>;if(kind==="run")run.runId="foreign";if(kind==="children")completed.steps=[];if(kind==="occurrence")run.latestOccurrenceDigest=null;return completed}
      if(body.operation==="heartbeat"&&kind==="lease"){const other=structuredClone(current);other.lease!.leaseToken="f".repeat(64);return other as unknown as Record<string,unknown>}
      return structuredClone(current) as unknown as Record<string,unknown>
    }})
    await assert.rejects(controller.runOnce(new AbortController().signal),/reply|lease|results|occurrence/)
  }
})
test("transient429 preserves one owned lease and obeys bounded retry while control fencing stops progression",async()=>{
  const current=view(),waits:number[]=[];let calls=0,claims=0
  const controller=new WorkflowController(config,{sleep:async(ms)=>{waits.push(ms)},call:async body=>{if(body.operation==="claim")claims++;if(body.operation==="advance"){if(calls++===0)throw new PilotServiceHttpError(429,"quota",99999);return done(current)}return structuredClone(current) as unknown as Record<string,unknown>}})
  assert.equal((await controller.runOnce(new AbortController().signal)).state,"succeeded");assert.equal(claims,1);assert.deepEqual(waits,[30000])
  const fenced=new WorkflowController(config,{call:async body=>{if(body.operation==="heartbeat")throw new PilotServiceHttpError(409,"workflow-stale-lease",null);return structuredClone(view()) as unknown as Record<string,unknown>}})
  assert.equal((await fenced.runOnce(new AbortController().signal)).state,"fenced")
})
test("held and failed outer occurrences stay distinct, and invalid local endpoint/scope configuration is refused",async()=>{
  for(const state of ["held","failed"] as const){const current=view();const controller=new WorkflowController(config,{call:async body=>{if(body.operation==="advance"){current.run.state=state;current.lease=null}return structuredClone(current) as unknown as Record<string,unknown>}});assert.equal((await controller.runOnce(new AbortController().signal)).state,state)}
  const env:NodeJS.ProcessEnv={NODE_ENV:"test",PILOT_LOCAL_REHEARSAL:"true",PILOT_WORKFLOW_LOCAL:"true",PILOT_WORKFLOW_API:config.api,PILOT_WORKFLOW_PLAN_ID:config.planId,PILOT_TENANT_ID:config.tenantId,PILOT_WORKFLOW_TOKEN_FILE:config.tokenFile}
  assert.deepEqual(loadWorkflowControllerConfig(env),config);assert.equal(loadWorkflowControllerConfig({...env,PILOT_WORKFLOW_API:"http://app:3000/api/pilot/workflows"}).api,"http://app:3000/api/pilot/workflows")
  for(const extra of [{PILOT_WORKFLOW_LOCAL:"false"},{PILOT_WORKFLOW_API:"http://169.254.169.254/api/pilot/workflows"},{PILOT_WORKFLOW_API:"http://app:3001/api/pilot/workflows"},{PILOT_WORKFLOW_API:config.api+"?program=other"}])assert.throws(()=>loadWorkflowControllerConfig({...env,...extra}))
})
