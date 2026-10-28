import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import type { GovernedComputeSubmission } from "./governed-compute"
import { CORRIDOR_STEPS, CORRIDOR_WORKFLOW, corridorRequestIdentity, type CorridorIndex } from "./corridor-workflow"
import { createOperationsRequestObservation, retainedObservationReferences } from "./governed-compute"

export type WorkflowEnqueueFence = {runId:string;revision:number;attempt:number;leaseToken:string;ownerId:string}
export const WORKFLOW_MARKER = "_workflow"
export type WorkflowComputeBinding = {
  contract: "pilot.workflow-compute-binding.v1"; workflow: typeof CORRIDOR_WORKFLOW; tenantId: string
  runId: string; revision: number; generation: number; index: CorridorIndex; definitionDigest: string; deadline: string
  specDigest: string; payloadDigest: string; parameters: GovernedComputeSubmission["parameters"]
  supportingEvidence: { observationId: string; observationDigest: string }[]; upstreamOutputDigests: string[]
}
function fail(message:string):never{throw new FoundationError("workflow-compute-binding",message,409)}
export function bindWorkflowSubmission(submission:GovernedComputeSubmission,binding:WorkflowComputeBinding):GovernedComputeSubmission {
  if(Object.hasOwn(submission.payload,WORKFLOW_MARKER)||Object.hasOwn(submission.payload,"_capability"))fail("Nested workflow/capability bindings are not supported.")
  const payload={...submission.payload,[WORKFLOW_MARKER]:structuredClone(binding)}
  return{...submission,payload,inputDigest:hashCanonical({payload,sourceEvidence:submission.parameters.sourceEvidence,...(submission.parameters.requestEvidence?{requestEvidence:submission.parameters.requestEvidence}:{})})}
}
export function workflowComputeBinding(job:Pick<ComputeJob,"payload">):WorkflowComputeBinding|null{
  if(!job.payload||typeof job.payload!=="object"||Array.isArray(job.payload)||!Object.hasOwn(job.payload,WORKFLOW_MARKER))return null
  const b=(job.payload as Record<string,unknown>)[WORKFLOW_MARKER]
  if(!b||typeof b!=="object"||Array.isArray(b))fail("Malformed workflow compute binding.")
  return b as WorkflowComputeBinding
}
/** Parent cancellation fences acceptance; the child may finish under its original absolute deadline.
 * Deadline expiry terminates each actual attempt through the existing worker guardian. */
export function workflowAttemptTimeout(job:ComputeJob,spec:RegisteredTransformation,now=new Date()):number{
  const b=workflowComputeBinding(job);if(!b)return spec.resources.timeoutMs
  if(canonical(Object.keys(b).sort())!==canonical(["contract","workflow","tenantId","runId","revision","generation","index","definitionDigest","deadline","specDigest","payloadDigest","parameters","supportingEvidence","upstreamOutputDigests"].sort())
    ||b.contract!=="pilot.workflow-compute-binding.v1"||b.workflow!==CORRIDOR_WORKFLOW||b.tenantId!==job.tenantId||!Number.isInteger(b.index)||b.index<0||b.index>3||!Number.isInteger(b.revision)||b.revision<1||b.revision>1024||!/^sha256:[a-f0-9]{64}$/.test(b.definitionDigest))fail("The closed workflow identity changed.")
  const stage=CORRIDOR_STEPS[b.index],identity=corridorRequestIdentity(b.runId,b.index,b.generation)
  if(job.contractId!==stage.id||job.contractVersion!==stage.version||spec.id!==stage.id||spec.version!==stage.version||spec.runtime!==stage.runtime||spec.specDigest!==b.specDigest||spec.resources.gpuCount!==0||spec.network!=="none"||!spec.imageDigest||job.idempotencyKey!==identity.idempotencyKey||job.maxAttempts!==3)fail("The leased workflow implementation/attempt selection changed.")
  const payload={...(job.payload as Record<string,unknown>)};delete payload[WORKFLOW_MARKER]
  const {parameters}=b
  const sources=retainedObservationReferences(parameters.sourceEvidence.map(({observationId,observationDigest})=>({observationId,observationDigest})))
  const supporting=retainedObservationReferences(b.supportingEvidence)
  if(supporting.length>21||sources.some(s=>!supporting.some(v=>v.observationId===s.observationId&&v.observationDigest===s.observationDigest))||!Array.isArray(b.upstreamOutputDigests)||b.upstreamOutputDigests.length!==b.index||b.upstreamOutputDigests.some(v=>!/^[a-f0-9]{64}$/.test(v)))fail("Workflow support or upstream commitments changed.")
  const request=parameters.requestEvidence
  if(canonical(parameters.sourceEvidence)!==canonical(sources)||parameters.tenantBound!==true)fail("Workflow source object custody changed.")
  if(request&&canonical(request)!==canonical(retainedObservationReferences([{observationId:request.observationId,observationDigest:request.observationDigest}])[0]))fail("Workflow request object custody changed.")
  if(!request||request.observationId!==identity.requestId||request.observationDigest!==`sha256:${hashCanonical(createOperationsRequestObservation(identity.requestId,job.tenantId,payload))}`)fail("Workflow request custody changed.")
  if(b.payloadDigest!==`sha256:${hashCanonical(payload)}`||job.parameterDigest!==hashCanonical(parameters)||canonical([...job.inputObservationIds].sort())!==canonical(sources.map(s=>s.observationId).sort())
    ||job.inputDigest!==hashCanonical({payload:job.payload,sourceEvidence:parameters.sourceEvidence,requestEvidence:request}))fail("Workflow immutable input/parameter commitments changed.")
  if(typeof b.deadline!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(b.deadline)||!Number.isFinite(Date.parse(b.deadline))||new Date(b.deadline).toISOString()!==b.deadline)fail("An exact absolute workflow deadline is required.")
  const remaining=Date.parse(b.deadline)-now.getTime();if(remaining<1||remaining>900000)throw new FoundationError("workflow-deadline","The absolute corridor execution deadline expired or exceeds15minutes.",409)
  return Math.min(remaining,spec.resources.timeoutMs)
}
export function projectWorkflowKernelJob(job:ComputeJob,spec:RegisteredTransformation):ComputeJob{
  if(!workflowComputeBinding(job))return job
  workflowAttemptTimeout(job,spec)
  const payload={...(job.payload as Record<string,unknown>)};delete payload[WORKFLOW_MARKER]
  return{...job,payload}
}
