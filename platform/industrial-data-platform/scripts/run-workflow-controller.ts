import { writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { WorkflowController, loadWorkflowControllerConfig } from "../src/pilot/workflow-controller"

const cancellation=new AbortController()
for(const signal of ["SIGINT","SIGTERM"] as const)process.once(signal,()=>cancellation.abort(new Error("Workflow controller stopped.")))
async function main(){
  const config=loadWorkflowControllerConfig(),controller=new WorkflowController(config,{progress:async state=>{await writeFile("/tmp/workflow-health.json",JSON.stringify({checkedAt:Date.now(),state}),{mode:0o600})}})
  while(!cancellation.signal.aborted){
    try{const result=await controller.runOnce(cancellation.signal);await writeFile("/tmp/workflow-health.json",JSON.stringify({checkedAt:Date.now(),state:result.state}),{mode:0o600});console.log(JSON.stringify({contract:"pilot.workflow-controller-event.v1",state:result.state}))}
    catch{if(cancellation.signal.aborted)break;console.error(JSON.stringify({contract:"pilot.workflow-controller-event.v1",state:"boundary-unavailable"}))}
    try{await delay(config.pollMs,undefined,{signal:cancellation.signal})}catch{break}
  }
}
main().catch(()=>{console.error("Workflow controller configuration failed closed.");process.exitCode=1})
