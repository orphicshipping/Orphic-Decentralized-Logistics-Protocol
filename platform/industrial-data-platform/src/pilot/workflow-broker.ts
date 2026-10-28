import { CORRIDOR_WORKFLOW, CORRIDOR_STEPS, corridorBinding, type CorridorDefinition, type CorridorIndex } from "./corridor-workflow"
import { advanceCorridorWorkflow, corridorRetainedEvidence, type CorridorWorkflowPorts } from "./corridor-workflow-broker"
import { configuredCapabilityRuntimeCatalog } from "../capabilities/runtime-catalog"
import { registerTransformation } from "../scaling/contracts"
import { randomBytes, randomUUID } from "node:crypto"
import { canonical, FoundationError } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"
import { PostgresComputeStore } from "../scaling/postgres"
import type { MeasurementInstrumentationReceipt } from "../scientific/measurement-instrumentation"
import type { PilotPrincipal } from "./auth"
import type { PilotConfig } from "./config"
import { assessMassHandoff, estimationFromHandoff, requireWorkflowController, validateWorkflowChild, validateWorkflowDefinition, validateWorkflowLease, workflowCalibrationPayload, workflowDigest, workflowId, workflowKeys, workflowReferences, workflowRequestIdentity, WORKFLOW_STEPS, type WorkflowDefinition, type WorkflowHandoff, type WorkflowReference, type WorkflowRunView, type WorkflowStep } from "./durable-workflow"
import { createOperationsRequestObservation, loadRetainedComputeResult, MAX_RETAINED_OBSERVATION_BYTES, prepareGovernedComputeSubmission, retainedObservationReferences, validateRetainedObservationEnvelope } from "./governed-compute"
import { retainPilotObservation, submitPilotCompute } from "./governed-write"
import { PilotObjectStore } from "./object-store"

type Context = { config:PilotConfig;principal:PilotPrincipal;store:PostgresComputeStore;objects:PilotObjectStore }
type DefinitionView = {definition:WorkflowDefinition;definitionDigest:string;revision:number;declaration:WorkflowReference}

/** One fixed operating graph. Users never provide child IDs, bindings, result
 * bytes or jobs to accept. Children execute only through existing workers. */
export async function workflowBroker(config:PilotConfig,principal:PilotPrincipal,raw:Record<string,unknown>) {
  const operation=raw.operation
  if(typeof operation!=="string")throw new FoundationError("workflow-operation","An exact workflow operation is required.")
  const store=new PostgresComputeStore(config.databaseUrl),context={config,principal,store,objects:new PilotObjectStore(config.objectStore)}
  try {
    if(operation==="configure"){
      role(principal,"pilot:workflow-manage");workflowKeys(raw,["operation","expectedRevision","definition"])
      const definition=validateWorkflowDefinition(principal.tenantId,raw.definition);scope(principal,definition.planId)
      if(!Number.isSafeInteger(raw.expectedRevision)||(raw.expectedRevision as number)<0)throw new FoundationError("workflow-revision","A nonnegative expected revision is required.")
      if(raw.expectedRevision===0&&definition.enabled)throw new FoundationError("workflow-enable","New workflows start disabled; enable a separate retained revision.",409)
      for(const reference of definition.sourceEvidence)await readObservation(context,reference)
      if(definition.workflow===CORRIDOR_WORKFLOW){const ports=corridorPorts(context,definition);await corridorRetainedEvidence(ports,definition);for(const index of [0,1,2,3]as const)if(canonical(corridorBinding(ports.resolve(index)))!==canonical(definition.implementations[index]))throw new FoundationError("workflow-child-binding","Unapproved retained corridor runtime selection.",409)}
      const digest=workflowDigest(definition),declaration=await retainPilotObservation(config,principal,{observation:{id:`workflow-definition-${digest.slice(7)}`,tenantId:principal.tenantId,contract:"pilot.workflow-definition-observation.v1",definition,definitionDigest:digest,standing:"UNADMITTED",authoritative:false}})
      return await store.workflowControl(principal.tenantId,principal.subject,null,"configure",{planId:definition.planId,expectedRevision:raw.expectedRevision,definition,definitionDigest:digest,declaration:ref(declaration)})
    }
    const planId=workflowId(raw.planId);scope(principal,planId)
    if(operation==="start"){
      role(principal,"pilot:workflow-start");workflowKeys(raw,["operation","planId","expectedRevision","expectedDefinitionDigest","idempotencyKey"])
      workflowId(raw.idempotencyKey)
      const definition=await getDefinition(context,planId)
      // SQL also binds exact immutable revisions, including idempotent reply
      // recovery. The source/current declaration is re-opened before writes.
      await verifyDefinition(context,definition)
      return await store.workflowControl(principal.tenantId,principal.subject,null,"start",{planId,expectedRevision:raw.expectedRevision,expectedDefinitionDigest:raw.expectedDefinitionDigest,idempotencyKey:raw.idempotencyKey,runId:`workflow-run-${randomUUID()}`})
    }
    if(operation==="resume"||operation==="cancel"){
      role(principal,"pilot:workflow-start");workflowKeys(raw,["operation","planId","runId","expectedOccurrenceDigest"])
      workflowId(raw.runId)
      return await store.workflowControl(principal.tenantId,principal.subject,null,operation,{planId,runId:raw.runId,expectedOccurrenceDigest:raw.expectedOccurrenceDigest})
    }
    role(principal,"pilot:workflow-run")
    const service=requireWorkflowController(principal,planId)
    if(operation==="claim"){
      workflowKeys(raw,["operation","planId"])
      return await store.workflowControl(principal.tenantId,principal.subject,service,"claim",{planId,leaseToken:randomBytes(32).toString("hex")})
    }
    const lease=validateWorkflowLease(raw.lease),input={planId,lease}
    const current=await store.workflowControl<WorkflowRunView<WorkflowDefinition>>(principal.tenantId,principal.subject,service,"inspect",input)
    validateWorkflowDefinition(principal.tenantId,current.definition)
    if(current.definitionDigest!==workflowDigest(current.definition))throw new FoundationError("workflow-definition-binding","The stored exact workflow definition digest differs.",409)
    if(operation==="heartbeat"||operation==="inspect"||operation==="yield"){
      workflowKeys(raw,["operation","planId","lease"])
      return operation==="inspect"?current:await store.workflowControl(principal.tenantId,principal.subject,service,operation,input)
    }
    if(operation!=="advance")throw new FoundationError("workflow-operation","Unknown workflow operation.")
    workflowKeys(raw,["operation","planId","lease"])
    try {
      await verifyDefinition(context,{...current,revision:current.run.revision})
      return current.definition.workflow===CORRIDOR_WORKFLOW
        ? await advanceCorridorWorkflow(corridorPorts(context,current.definition,service),current as WorkflowRunView<CorridorDefinition>)
        : await advance(context,current as WorkflowRunView,service)
    } catch(error) {
      if(error instanceof FoundationError && ["object-not-found","object-integrity","workflow-definition-binding","workflow-child-contract","workflow-child-binding","workflow-handoff-binding","compute-result-integrity"].includes(error.code)) {
        return await store.workflowControl(principal.tenantId,principal.subject,service,"fail-run",{...input,reason:["object-not-found","object-integrity"].includes(error.code)?"retained-support-unavailable":"retained-result-binding-failed"})
      }
      throw error
    }
  } finally {await store.close()}
}
async function getDefinition(c:Context,planId:string):Promise<DefinitionView>{return c.store.workflowControl(c.principal.tenantId,c.principal.subject,null,"definition",{planId})}
async function verifyDefinition(c:Context,view:DefinitionView){
  validateWorkflowDefinition(c.principal.tenantId,view.definition)
  const observation=await readObservation(c,view.declaration)
  if(view.definitionDigest!==workflowDigest(view.definition)||observation.observation.contract!=="pilot.workflow-definition-observation.v1"||observation.observation.definitionDigest!==view.definitionDigest||canonical(observation.observation.definition)!==canonical(view.definition))throw new FoundationError("workflow-definition-binding","The exact retained definition does not support this revision.",409)
}
function role(principal:PilotPrincipal,required:string):void{if(!principal.roles.includes(required))throw new FoundationError("forbidden","The verified identity lacks the required workflow role.",403)}
function scope(principal:PilotPrincipal,planId:string):void{if(principal.workflowPlanId!==undefined&&principal.workflowPlanId!==planId)throw new FoundationError("workflow-scope","The signed workflow plan scope differs.",403)}
function ref(value:{observationId:string;observationDigest:string}):WorkflowReference{return{observationId:value.observationId,observationDigest:value.observationDigest}}
async function readObservation(c:Context,reference:WorkflowReference){const normalized=retainedObservationReferences([reference])[0]!;return validateRetainedObservationEnvelope(await c.objects.getJson(c.principal.tenantId,normalized.objectKey,undefined,MAX_RETAINED_OBSERVATION_BYTES),c.principal.tenantId,normalized)}
function latestCompleted(view:WorkflowRunView,index:0|1):WorkflowStep|undefined{return view.steps.find(step=>step.index===index&&step.stage==="COMPLETED")}
async function childInput(c:Context,view:WorkflowRunView,index:0|1):Promise<{payload:Record<string,unknown>;sources:WorkflowReference[];handoff:WorkflowHandoff|null}> {
  if(index===0){const payload=workflowCalibrationPayload(view.definition,view.declaration);if(!payload)throw new FoundationError("workflow-held","Calibration input remains unobserved.",409)
    const all=workflowReferences([...view.definition.sourceEvidence,view.declaration]);return{payload,sources:all.filter(reference=>(payload.inputObservationIds as string[]).includes(reference.observationId)),handoff:null}}
  const completed=latestCompleted(view,0);if(!completed)throw new FoundationError("workflow-predecessor","The exact completed calibration is unavailable.",409)
  const predecessor=await verifiedChild(c,view,completed)
  const calibration=predecessor.value as unknown as MeasurementInstrumentationReceipt,handoff=assessMassHandoff(view.definition,calibration)
  if(handoff.status!=="READY")throw new FoundationError("workflow-held","The declared calibration/estimation handoff is held.",409)
  const sources=workflowReferences([...view.definition.sourceEvidence,view.declaration,completed.body.derived!])
  return{payload:estimationFromHandoff(c.principal.tenantId,view.definition,handoff,sources.map(item=>item.observationId)),sources,handoff}
}
async function advance(c:Context,view:WorkflowRunView,service:string):Promise<WorkflowRunView|Record<string,unknown>> {
  const {store,principal,config}=c,planId=view.definition.planId,lease=view.lease!,input={planId,lease}
  if(view.definition.calibration===null)return finish(c,view,service,"held",{status:"HELD",reasons:["calibration-input-unobserved"],sourceMissingnessPreserved:true})
  for(const index of [0,1] as const){
    const completed=latestCompleted(view,index)
    if(completed){
      const verified=await verifiedChild(c,view,completed)
      if(index===0){const handoff=assessMassHandoff(view.definition,verified.value as unknown as MeasurementInstrumentationReceipt);if(handoff.status==="HELD")return finish(c,view,service,"held",{status:"HELD",handoff,completedCalibration:ref(completed.body.derived!)})}
      continue
    }
    const enqueued=view.steps.find(step=>step.index===index&&step.generation===view.run.generation&&step.stage==="ENQUEUED")
    if(!enqueued){
      const prepared=await childInput(c,view,index),identity=workflowRequestIdentity(view.run.runId,index,view.run.generation),spec=WORKFLOW_STEPS[index]
      for(const reference of prepared.sources)await readObservation(c,reference)
      const request=await retainPilotObservation(config,principal,{observation:createOperationsRequestObservation(identity.requestId,principal.tenantId,prepared.payload)})
      const submitted=await submitPilotCompute(config,principal,{contractId:spec.id,contractVersion:spec.version,idempotencyKey:identity.idempotencyKey,payload:prepared.payload,sourceEvidence:prepared.sources,requestEvidence:ref(request)})
      return store.workflowControl<WorkflowRunView>(principal.tenantId,principal.subject,service,"enqueue-step",{...input,index,generation:view.run.generation,record:{jobId:submitted.job.id,inputDigest:submitted.job.inputDigest,payloadDigest:workflowDigest(prepared.payload),request:ref(request),sourceEvidence:prepared.sources}})
    }
    const job=await store.tenantJob(principal.tenantId,enqueued.body.jobId)
    if(job.state==="dead-letter"||job.state==="cancelled")return failChild(c,view,service,enqueued,job,"COMPUTE_FAILURE","child-compute-failed")
    if(job.state!=="succeeded")return{...view,pending:true}
    let verified:{value:Record<string,unknown>;job:ComputeJob}
    try{verified=await verifiedChild(c,view,enqueued)}catch(error){
      if(error instanceof FoundationError&&["object-integrity","workflow-child-contract","workflow-child-binding","compute-result-integrity"].includes(error.code))return failChild(c,view,service,enqueued,job,"RESULT_BINDING_FAILURE","child-result-binding-failed")
      throw error
    }
    const handoff=index===0?assessMassHandoff(view.definition,verified.value as unknown as MeasurementInstrumentationReceipt):null
    const body={contract:"pilot.workflow-step-result.v1",tenantId:principal.tenantId,workflow:"calibrated-mass.v1",runId:view.run.runId,index,generation:enqueued.generation,definitionDigest:view.definitionDigest,
      producer:{jobId:job.id,inputDigest:job.inputDigest,outputDigest:job.outputDigest,methodId:WORKFLOW_STEPS[index].id,methodVersion:WORKFLOW_STEPS[index].version},methodReceipt:verified.value,handoff,standing:"UNADMITTED",authoritative:false,measurementSupportEstablished:false,executionAuthorized:false}
    const derived=await retainPilotObservation(config,principal,{observation:{id:`workflow-derived-${workflowDigest(body).slice(7)}`,...body}})
    return store.workflowControl<WorkflowRunView>(principal.tenantId,principal.subject,service,"complete-step",{...input,index,generation:enqueued.generation,record:{...enqueued.body,outputDigest:job.outputDigest,derived:ref(derived),scientificStatus:index===0?verified.value.status:"COMPUTED",handoffStatus:handoff?.status??null}})
  }
  const calibration=latestCompleted(view,0)!,estimation=latestCompleted(view,1)!,a=await verifiedChild(c,view,calibration),b=await verifiedChild(c,view,estimation)
  const handoff=assessMassHandoff(view.definition,a.value as unknown as MeasurementInstrumentationReceipt)
  if(handoff.status!=="READY")throw new FoundationError("workflow-handoff-binding","A completed estimation lost its exact semantic support.",409)
  return finish(c,view,service,"succeeded",{status:"COMPUTED",handoff,posterior:(b.value.result as Record<string,unknown>),resultEvidence:{calibration:calibration.body.derived,estimation:estimation.body.derived},sourceObservationIds:[...new Set([...a.value.sourceObservationIds as string[],...b.value.sourceObservationIds as string[]])].sort()})
}
async function verifiedChild(c:Context,view:WorkflowRunView,step:WorkflowStep):Promise<{value:Record<string,unknown>;job:ComputeJob}> {
  const index=step.index,prepared=await childInputForVerification(c,view,index),identity=workflowRequestIdentity(view.run.runId,index,step.generation),spec=WORKFLOW_STEPS[index]
  const request=await readObservation(c,step.body.request)
  if(step.body.request.observationId!==identity.requestId||canonical(request.observation)!==canonical(createOperationsRequestObservation(identity.requestId,c.principal.tenantId,prepared.payload))||canonical(workflowReferences(step.body.sourceEvidence))!==canonical(prepared.sources)||step.body.payloadDigest!==workflowDigest(prepared.payload))throw new FoundationError("workflow-child-binding","The exact retained workflow request/source handoff differs.",409)
  for(const reference of prepared.sources)await readObservation(c,reference)
  const submission=prepareGovernedComputeSubmission({tenantId:c.principal.tenantId,contractId:spec.id,contractVersion:spec.version,idempotencyKey:identity.idempotencyKey,payload:prepared.payload,sourceEvidence:prepared.sources,requestEvidence:step.body.request})
  const job=await c.store.tenantJob(c.principal.tenantId,step.body.jobId)
  if(job.contractId!==spec.id||job.contractVersion!==spec.version||job.idempotencyKey!==identity.idempotencyKey||job.inputDigest!==submission.inputDigest||job.inputDigest!==step.body.inputDigest||job.state!=="succeeded")throw new FoundationError("workflow-child-binding","The exact succeeded workflow child job differs.",409)
  const retained=await loadRetainedComputeResult(job,key=>c.objects.getJson(c.principal.tenantId,key))
  const value=validateWorkflowChild(index,c.principal.tenantId,prepared.payload,retained.value)
  if(step.stage==="COMPLETED"){
    if(step.body.outputDigest!==job.outputDigest||!step.body.derived)throw new FoundationError("workflow-child-binding","A committed workflow step differs from its output digest.",409)
    const derived=await readObservation(c,step.body.derived),producer=derived.observation.producer as Record<string,unknown>|undefined
    if(derived.observation.contract!=="pilot.workflow-step-result.v1"||derived.observation.runId!==view.run.runId||derived.observation.index!==index||derived.observation.definitionDigest!==view.definitionDigest||producer?.jobId!==job.id||producer?.outputDigest!==job.outputDigest||canonical(derived.observation.methodReceipt)!==canonical(value))throw new FoundationError("workflow-child-binding","The retained derived step observation differs from the original child result.",409)
  }
  return{value,job}
}
async function childInputForVerification(c:Context,view:WorkflowRunView,index:0|1){return childInput(c,view,index)}
async function failChild(c:Context,view:WorkflowRunView,service:string,step:WorkflowStep,job:ComputeJob,kind:"COMPUTE_FAILURE"|"RESULT_BINDING_FAILURE",errorCode:string){return c.store.workflowControl<WorkflowRunView>(c.principal.tenantId,c.principal.subject,service,"fail-step",{planId:view.definition.planId,lease:view.lease,index:step.index,generation:step.generation,record:{jobId:job.id,kind,errorCode,failedJobState:job.state}})}
async function finish(c:Context,view:WorkflowRunView,service:string,state:"succeeded"|"held",summary:Record<string,unknown>){
  const body={contract:"pilot.durable-workflow-result.v1",tenantId:c.principal.tenantId,workflow:"calibrated-mass.v1",runId:view.run.runId,definitionDigest:view.definitionDigest,revision:view.run.revision,summary,
    childSupport:view.steps.filter(step=>step.stage==="COMPLETED").map(step=>({index:step.index,generation:step.generation,jobId:step.body.jobId,outputDigest:step.body.outputDigest,result:step.body.derived})),standing:"UNADMITTED",authoritative:false,physicalCompatibilityEstablished:false,measurementSupportEstablished:false,executionAuthorized:false}
  const result=await retainPilotObservation(c.config,c.principal,{observation:{id:`workflow-result-${workflowDigest(body).slice(7)}`,...body}})
  return c.store.workflowControl<WorkflowRunView>(c.principal.tenantId,c.principal.subject,service,"finish",{planId:view.definition.planId,lease:view.lease,state,summary,result:ref(result)})
}

/** The closed profile adapts to the same queue, object store, attempt ledger and fenced workflow transitions. */
function corridorPorts(c:Context,d:CorridorDefinition,service:string|null=null):CorridorWorkflowPorts{
 const specs=configuredCapabilityRuntimeCatalog(process.cwd())
 return{tenantId:c.principal.tenantId,
  read:async reference=>(await readObservation(c,reference)).observation,
  retain:async observation=>ref(await retainPilotObservation(c.config,c.principal,{observation})),
  resolve:(index:CorridorIndex)=>{const stage=CORRIDOR_STEPS[index],spec=specs.find(s=>s.id===stage.id&&s.version===stage.version);if(!spec)throw new FoundationError("workflow-child-binding","An installed corridor stage is unavailable.",409);return registerTransformation(spec)},
  submit:async(raw,binding,fence)=>{const result=await submitPilotCompute(c.config,c.principal,raw,binding,fence);return{id:result.job.id,inputDigest:result.job.inputDigest}},
  job:id=>c.store.tenantJob(c.principal.tenantId,id),result:job=>loadRetainedComputeResult(job,key=>c.objects.getJson(c.principal.tenantId,key)),attempts:id=>c.store.tenantAttemptHistory(c.principal.tenantId,id),
  transition:(operation,raw)=>c.store.workflowControl<WorkflowRunView<CorridorDefinition>>(c.principal.tenantId,c.principal.subject,service,operation,{...raw,planId:d.planId})}
}
