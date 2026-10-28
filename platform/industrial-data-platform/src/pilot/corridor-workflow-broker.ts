import { canonical, FoundationError } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeAttemptHistory } from "../scaling/attempt-history"
import { createOperationsRequestObservation, prepareGovernedComputeSubmission, type RetainedComputeResult } from "./governed-compute"
import { validateTransformationOutput } from "./runtime-handlers"
import { bindWorkflowSubmission, workflowAttemptTimeout, type WorkflowComputeBinding, type WorkflowEnqueueFence } from "./workflow-compute-binding"
import { workflowReferences, type WorkflowReference, type WorkflowRunView, type WorkflowStep } from "./durable-workflow"
import { corridorAssessmentSummary, corridorBinding, corridorDigest, corridorRequestIdentity, corridorStageInput, validateCorridorEvidence, type CorridorDefinition, type CorridorEvidence, type CorridorIndex } from "./corridor-workflow"

/** Ports are adapters to the existing broker/store/object authority, not another engine or persistence implementation. */
export type CorridorWorkflowPorts = {
 tenantId:string;read:(reference:WorkflowReference)=>Promise<Record<string,unknown>>
 retain:(observation:Record<string,unknown>)=>Promise<WorkflowReference>
 resolve:(index:CorridorIndex)=>RegisteredTransformation
 submit:(raw:Record<string,unknown>,binding:WorkflowComputeBinding,fence:WorkflowEnqueueFence)=>Promise<{id:string;inputDigest:string}>
 job:(jobId:string)=>Promise<ComputeJob>;result:(job:ComputeJob)=>Promise<RetainedComputeResult>
 attempts:(jobId:string)=>Promise<ComputeAttemptHistory>
 transition:(operation:string,raw:Record<string,unknown>)=>Promise<WorkflowRunView<CorridorDefinition>>
}
export async function corridorRetainedEvidence(p:Pick<CorridorWorkflowPorts,"read"|"tenantId">,definition:CorridorDefinition):Promise<CorridorEvidence>{
 const scenario=await p.read(definition.scenario),mapping=definition.mapping?await p.read(definition.mapping):null
 return validateCorridorEvidence(p.tenantId,definition,{scenario,mapping} as unknown as CorridorEvidence)
}
function fail(message:string):never{throw new FoundationError("workflow-child-binding",message,409)}
export async function advanceCorridorWorkflow(p:CorridorWorkflowPorts,view:WorkflowRunView<CorridorDefinition>):Promise<WorkflowRunView<CorridorDefinition>|Record<string,unknown>>{
 if(view.run.state!=="leased"||!view.lease||view.lease.runId!==view.run.runId||view.lease.revision!==view.run.revision||view.lease.attempt!==view.run.attempt||view.definitionDigest!==corridorDigest(view.definition))fail("An exact active parent lease and retained definition are required.")
 const d=view.definition,lease=view.lease!,base={planId:d.planId,lease},evidence=await corridorRetainedEvidence(p,d),values:Record<string,unknown>[]=[],digests:string[]=[],derived:WorkflowReference[]=[]
 if(!view.run.deadlineAt||!Number.isFinite(Date.parse(view.run.deadlineAt)))fail("A corridor run requires its database-owned absolute deadline.")
 if(Date.parse(view.run.deadlineAt)<=Date.now())throw new FoundationError("workflow-deadline","The absolute corridor deadline expired; late child outcomes cannot be accepted.",409)
 const supports=()=>workflowReferences([...d.sourceEvidence,view.declaration,...derived])
 const prepare=(index:CorridorIndex)=>corridorStageInput(p.tenantId,d,evidence,index,values,digests,supports().map(r=>r.observationId))
 const selection=(index:CorridorIndex)=>{const spec=p.resolve(index);if(canonical(corridorBinding(spec))!==canonical(d.implementations[index]))fail("The locally approved runtime differs from the retained stage selection.");return spec}
 const makeBinding=(index:CorridorIndex,generation:number,payload:Record<string,unknown>,parameters:WorkflowComputeBinding["parameters"]):WorkflowComputeBinding=>({contract:"pilot.workflow-compute-binding.v1",workflow:d.workflow,tenantId:p.tenantId,runId:view.run.runId,revision:view.run.revision,generation,index,definitionDigest:view.definitionDigest,deadline:view.run.deadlineAt!,specDigest:selection(index).specDigest,payloadDigest:corridorDigest(payload),parameters,supportingEvidence:supports(),upstreamOutputDigests:[...digests]})
 const finish=async(summary:Record<string,unknown>,state:"held"|"succeeded")=>{
  const childSupport=view.steps.filter(s=>s.stage==="COMPLETED").map(s=>({index:s.index,generation:s.generation,jobId:s.body.jobId,outputDigest:s.body.outputDigest,result:s.body.derived,statusRead:{kind:"compute",jobId:s.body.jobId,include:"status"},resultRead:{kind:"compute",jobId:s.body.jobId,include:"result"}}))
  const body={contract:"pilot.abstract-corridor-assessment-result.v1",tenantId:p.tenantId,workflow:d.workflow,runId:view.run.runId,definitionDigest:view.definitionDigest,scenario:d.scenario,mapping:d.mapping,acquisition:d.acquisition,deadline:view.run.deadlineAt,budget:d.bounds,summary,childSupport,
   sourceRights:"UNRESOLVED",independentValidation:"UNRESOLVED",domainQualification:"UNRESOLVED",standing:"UNADMITTED",authoritative:false,measurementSupportEstablished:false,physicalCompatibilityEstablished:false,executionAuthorized:false,
   lateChildPolicy:"UNACCEPTED_BY_PARENT_RETAIN_ACTUAL_OWNER_ATTEMPTS_AFTER_DEADLINE_OR_CANCELLATION",cancellationPolicy:"PARENT_ACCEPTANCE_FENCED_CHILD_MAY_FINISH_WITHIN_ORIGINAL_DEADLINE",deadlineScope:"ATTEMPT_EXECUTION_AND_PARENT_TRANSITION_CHECK_NOT_DATABASE_COMMIT_BY_GUARANTEE",attemptHistoryOwner:"PROTECTED_COMPUTE_STATUS_SCHEMA0012_WITH_ACTUAL_CUTOVER_AND_LIMITS",resourcePolicy:"DECLARED_RESERVATIONS_AND_ATTEMPT_TIMEOUTS_NOT_HOST_CPU_OR_RSS_MEASUREMENT"}
  const result=await p.retain({id:`corridor-result-${corridorDigest(body).slice(7)}`,...body})
  return p.transition("finish",{...base,state,summary,result})
 }
 for(const index of [0,1,2,3]as const){
  const prepared=prepare(index)
  if(!prepared.payload)return finish({...corridorAssessmentSummary(values,evidence),status:"HELD",handoff:prepared.handoff},"held")
  const payload=prepared.payload,sources=supports().filter(ref=>(payload.inputObservationIds as string[]).includes(ref.observationId)),spec=selection(index)
  for(const ref of supports())await p.read(ref)
  const completed=view.steps.find(s=>s.index===index&&s.stage==="COMPLETED"),enqueued=completed??view.steps.find(s=>s.index===index&&s.generation===view.run.generation&&s.stage==="ENQUEUED")
  if(!enqueued){
   const identity=corridorRequestIdentity(view.run.runId,index,view.run.generation),request=await p.retain(createOperationsRequestObservation(identity.requestId,p.tenantId,payload))
   const raw={contractId:spec.id,contractVersion:spec.version,idempotencyKey:identity.idempotencyKey,payload,sourceEvidence:sources,requestEvidence:request}
   const submission=prepareGovernedComputeSubmission({tenantId:p.tenantId,...raw}),binding=makeBinding(index,view.run.generation,payload,submission.parameters)
   const submitted=await p.submit(raw,binding,{...lease,ownerId:d.controllerServiceId})
   return p.transition("enqueue-step",{...base,index,generation:view.run.generation,record:{jobId:submitted.id,inputDigest:submitted.inputDigest,payloadDigest:corridorDigest(payload),request,sourceEvidence:sources}})
  }
  const job=await p.job(enqueued.body.jobId)
  if(["dead-letter","cancelled"].includes(job.state))return failedChild(p,view,enqueued,job,"COMPUTE_FAILURE","child-compute-failed")
  if(job.state!=="succeeded")return{...view,pending:true}
  try{
   const identity=corridorRequestIdentity(view.run.runId,index,enqueued.generation),raw=prepareGovernedComputeSubmission({tenantId:p.tenantId,contractId:spec.id,contractVersion:spec.version,idempotencyKey:identity.idempotencyKey,payload,sourceEvidence:sources,requestEvidence:enqueued.body.request}),expected=bindWorkflowSubmission(raw,makeBinding(index,enqueued.generation,payload,raw.parameters))
   if(enqueued.body.request.observationId!==identity.requestId||canonical(await p.read(enqueued.body.request))!==canonical(createOperationsRequestObservation(identity.requestId,p.tenantId,payload))||canonical(enqueued.body.sourceEvidence)!==canonical(sources)||enqueued.body.payloadDigest!==corridorDigest(payload)||job.inputDigest!==expected.inputDigest||job.inputDigest!==enqueued.body.inputDigest||canonical(job.payload)!==canonical(expected.payload)||job.contractId!==spec.id||job.contractVersion!==spec.version||job.idempotencyKey!==identity.idempotencyKey)fail("Original retained child request/input/selection differs.")
   workflowAttemptTimeout(job,spec)
   const result=await p.result(job)
   if(result.imageDigest!==spec.imageDigest)fail("Retained child result image differs from the exact selected implementation.")
   const value=validateTransformationOutput(job,spec,result.value) as Record<string,unknown>
   if(completed){
    if(enqueued.body.outputDigest!==job.outputDigest||!enqueued.body.derived)fail("Committed corridor child lost its retained result.")
    const observation=await p.read(enqueued.body.derived),producer=observation.producer as Record<string,unknown>
    if(observation.contract!=="pilot.workflow-step-result.v1"||observation.workflow!==d.workflow||observation.runId!==view.run.runId||observation.definitionDigest!==view.definitionDigest||observation.index!==index||producer.jobId!==job.id||producer.outputDigest!==job.outputDigest||canonical(observation.methodReceipt)!==canonical(value)||canonical(observation.handoff)!==canonical(prepared.handoff))fail("Retained corridor child result/handoff differs.")
    values.push(value);digests.push(job.outputDigest!);derived.push(enqueued.body.derived);continue
   }
   const attempts=await p.attempts(job.id)
   const body={contract:"pilot.workflow-step-result.v1",tenantId:p.tenantId,workflow:d.workflow,runId:view.run.runId,index,generation:enqueued.generation,definitionDigest:view.definitionDigest,producer:{jobId:job.id,inputDigest:job.inputDigest,outputDigest:job.outputDigest,methodId:spec.id,methodVersion:spec.version,specDigest:spec.specDigest},methodReceipt:value,handoff:prepared.handoff,attemptHistory:attempts,standing:"UNADMITTED",authoritative:false,measurementSupportEstablished:false,executionAuthorized:false}
   const ref=await p.retain({id:`corridor-derived-${corridorDigest(body).slice(7)}`,...body})
   return p.transition("complete-step",{...base,index,generation:enqueued.generation,record:{...enqueued.body,outputDigest:job.outputDigest,derived:ref,scientificStatus:"COMPUTED",handoffStatus:"READY"}})
  }catch(error){if(error instanceof FoundationError&&["workflow-child-binding","worker-output-contract","object-integrity","compute-result-integrity"].includes(error.code))return completed?p.transition("fail-run",{...base,reason:"retained-result-binding-failed"}):failedChild(p,view,enqueued,job,"RESULT_BINDING_FAILURE","child-result-binding-failed");throw error}
 }
 const summary=corridorAssessmentSummary(values,evidence)
 return finish(summary,summary.status==="ENGINEERING_ASSESSMENT_COMPUTED"?"succeeded":"held")
}
async function failedChild(p:CorridorWorkflowPorts,view:WorkflowRunView<CorridorDefinition>,step:WorkflowStep<CorridorIndex>,job:ComputeJob,kind:string,errorCode:string){return p.transition("fail-step",{planId:view.definition.planId,lease:view.lease,index:step.index,generation:step.generation,record:{jobId:job.id,kind,errorCode,failedJobState:job.state}})}
