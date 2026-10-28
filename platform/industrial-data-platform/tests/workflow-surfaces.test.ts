import assert from "node:assert/strict"
import test from "node:test"
import { spawn } from "node:child_process"
import { prepareSurfaceRead } from "../src/pilot/surface-read"

test("workflow read/export/MCP preserve exact plan/run selectors and cannot bypass the source API or become an object/dossier/graph",()=>{
 for(const surface of["ui","export","mcp"]){for(const mode of["plan","run"]){const source={kind:"workflow",mode,planId:"mass-plan",...(mode==="run"?{runId:"run-1"}:{})};const plan=prepareSurfaceRead({surface,source});assert.equal(plan.path,`/api/pilot/workflows?planId=mass-plan${mode==="run"?"&runId=run-1":""}`);assert.equal(plan.purpose,"workflow-inspection");assert.equal(plan.reviewer,false);assert.equal(plan.requiresRelease,false)}}
 for(const surface of["object","dossier","graph"])assert.throws(()=>prepareSurfaceRead({surface,source:{kind:"workflow",mode:"plan",planId:"mass-plan"}}))
 for(const source of[{kind:"workflow",mode:"run",runId:"run-1"},{kind:"workflow",mode:"run",planId:"mass-plan",runId:"../foreign"},{kind:"workflow",mode:"plan",planId:"mass-plan",runId:"hidden-run"},{kind:"workflow",mode:"plan",planId:"mass-plan",url:"http://169.254.169.254"},{kind:"workflow",mode:"plan",planId:"mass-plan",leaseToken:"forged"}])assert.throws(()=>prepareSurfaceRead({surface:"export",source}))
 assert.throws(()=>prepareSurfaceRead({surface:"ui",source:{kind:"workflow",mode:"plan",planId:"mass-plan"}},true))
})
test("invalid supervised workflow configuration exits promptly with nonzero status and no retained server handle",{timeout:7000},async()=>{
 const result=await new Promise<{code:number|null;output:string}>((resolve,reject)=>{const child=spawn(process.execPath,["--import","tsx","scripts/run-workflow-controller.ts"],{cwd:process.cwd(),env:{...process.env,PILOT_LOCAL_REHEARSAL:"true",PILOT_WORKFLOW_LOCAL:"true",PILOT_WORKFLOW_API:"http://app:3000/api/pilot/workflows",PILOT_WORKFLOW_TOKEN_FILE:"",PILOT_WORKFLOW_PLAN_ID:"mass-plan",PILOT_TENANT_ID:"tenant-test"},stdio:["ignore","pipe","pipe"]});let output="";const timer=setTimeout(()=>{child.kill("SIGKILL");reject(Error("invalid configuration retained process handles"))},5000);child.stdout.on("data",b=>{output+=String(b)});child.stderr.on("data",b=>{output+=String(b)});child.once("error",reject);child.once("exit",code=>{clearTimeout(timer);resolve({code,output})})})
 assert.equal(result.code,1);assert.match(result.output,/configuration failed closed/)
})
