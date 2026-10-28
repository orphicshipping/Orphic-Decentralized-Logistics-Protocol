import assert from "node:assert/strict"
import { covarianceInterchangeFixture,JULIA_IMPL,NODE_IMPL } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/tests/covariance-interchange-fixture.ts"
import { capabilityAttemptTimeout,projectCapabilityKernelJob } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/capabilities/execution.ts"
import { capabilityDefinition,capabilityImplementation } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/capabilities/catalog.ts"
import { executeTransformation,validateTransformationResult } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/pilot/runtime-handlers.ts"
import { createComputeSubmissionCustody,validateComputeSubmissionCustody } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/pilot/instrument-replay.ts"
import { retainedComputeResultDigest,validateRetainedComputeResult } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/pilot/governed-compute.ts"
import { hashCanonical,canonical } from "/workspace/orphic-capability-platform/platform/industrial-data-platform/src/foundation/canonical.ts"
let refused=0;const deny=(fn:()=>unknown)=>{assert.throws(fn);refused++}
const f=covarianceInterchangeFixture(),n=await f.prepare(NODE_IMPL),j=await f.prepare(JULIA_IMPL)
assert.deepEqual(n.raw.requestEvidence,j.raw.requestEvidence)
const custody=createComputeSubmissionCustody(j.job,j.submission)
assert.deepEqual(validateComputeSubmissionCustody(custody,j.job).payload,j.job.payload)
for(const field of ['inputDigest','parameterDigest','contractId','contractVersion','tenantId']){const p=structuredClone(j.job) as any;p[field]='forged';deny(()=>capabilityAttemptTimeout(p,j.spec))}
for(const field of ['bindingDigest','specDigest','runtime','id','version']){const p=structuredClone(j.job) as any;p.payload._capability.request.implementation[field]='forged';p.payload._capability.requestDigest=hashCanonical(p.payload._capability.request);deny(()=>capabilityAttemptTimeout(p,j.spec))}
for(const field of ['inputSchema','outputSchema','acceptsPartial','preserves','invalidWhen']){const s=structuredClone(j.spec) as any;s[field]=field==='acceptsPartial'?false:field==='preserves'||field==='invalidWhen'?[]:'forged';deny(()=>capabilityImplementation(s))}
const variant={...j.spec,version:'hypothetical.v2',resources:{...j.spec.resources,cpuMillis:7999},sourceDigest:'c'.repeat(64)}
assert.equal(capabilityDefinition(variant).definitionDigest,capabilityDefinition(j.spec).definitionDigest)
deny(()=>projectCapabilityKernelJob(j.job,n.spec));deny(()=>projectCapabilityKernelJob(n.job,j.spec))
const bad=structuredClone(custody) as any;bad.payload.input.matrix[0][0]=.6;deny(()=>validateComputeSubmissionCustody(bad,j.job))
const output=await executeTransformation(j.job,j.spec,new AbortController().signal)
assert.deepEqual(validateTransformationResult(j.job,j.spec,output),output)
const mutations=[
(e:any)=>e.implementationSpecDigest='f'.repeat(64),
(e:any)=>e.kernelOutput.requestCanonicalDigest='f'.repeat(64),
(e:any)=>e.kernelOutput.juliaVersion='1.13.1',
(e:any)=>e.kernelOutput.jsonVersion='1.12.1',
(e:any)=>e.kernelOutput.extra=true,
(e:any)=>e.modelEnvironment.projectDigest='f'.repeat(64),
(e:any)=>e.modelEnvironment.manifestDigest='f'.repeat(64),
(e:any)=>e.validator.referenceReceiptDigest='f'.repeat(64),
(e:any)=>e.validator.referenceSourceDigest='f'.repeat(64),
(e:any)=>e.fieldAccuracyEstablished=true,
(e:any)=>e.domainQualification='APPROVED',
(e:any)=>e.extra=true,
]
for(const change of mutations){const v=structuredClone(output);change(v.implementationEvidence);v.implementationEvidence!.kernelOutputCanonicalDigest=hashCanonical(v.implementationEvidence!.kernelOutput);deny(()=>validateTransformationResult(j.job,j.spec,v))}
deny(()=>validateTransformationResult(n.job,n.spec,output))
const retained={jobId:j.job.id,contractId:j.spec.id,contractVersion:j.spec.version,imageDigest:j.spec.imageDigest,admission:'UNADMITTED',value:output.value,implementationEvidence:output.implementationEvidence}
const completed={...j.job,state:'succeeded' as const,outputDigest:retainedComputeResultDigest(retained)}
assert.deepEqual(validateRetainedComputeResult(retained,completed),retained)
for(const field of ['value','implementationEvidence','contractId']){const v=structuredClone(retained) as any;if(field==='value')v.value.output.matrix[0][0]=.6;else if(field==='implementationEvidence')v.implementationEvidence.modelEnvironment.projectDigest='f'.repeat(64);else v.contractId=n.spec.id;deny(()=>validateRetainedComputeResult(v,completed))}
const repeated=await executeTransformation(j.job,j.spec,new AbortController().signal)
assert.equal(canonical(repeated),canonical(output))
const expired=structuredClone(j.job) as any;expired.payload._capability.request.deadline=new Date(Date.now()-1).toISOString();expired.payload._capability.requestDigest=hashCanonical(expired.payload._capability.request);deny(()=>capabilityAttemptTimeout(expired,j.spec))
for(const variance of [Number.MIN_VALUE,Number.MAX_VALUE]){
 const edge=covarianceInterchangeFixture(request=>{request.input.quantityIds=['x'];request.input.units=['m'];request.input.referenceValues=[0];request.input.matrix=[[variance]];request.jacobian=[[1]];request.linearizationPoint=[0];request.output.quantityIds=['u'];request.output.units=['declared-u'];request.output.referenceValues=[0]})
 const prepared=await edge.prepare(JULIA_IMPL), result=await executeTransformation(prepared.job,prepared.spec,new AbortController().signal)
 assert.equal((result.value as any).output.matrix[0][0],variance);assert.deepEqual(validateTransformationResult(prepared.job,prepared.spec,result),result)
}
console.log(JSON.stringify({contract:'independent.covariance-interchange-probes.v1',passed:true,refusals:refused,actualJuliaExecutions:4,subnormalAndMaximumFiniteIdentityPreserved:true,submissionCustodyRoundtrip:true,repeatedExactOutput:true,sharedRequest:true,coreInvariant:true,scope:'CPU_GUARDED_PROCESS_AND_PURE_CUSTODY_NO_DOMAIN_OR_DEPLOYMENT_AUTHORITY'},null,2))
