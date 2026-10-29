import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { prepareGovernedComputeSubmission, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { GOVERNED_COMPUTE_CONTRACTS } from "../src/pilot/governed-compute"

import { computeRequestProfile } from "../src/pilot/catalog-request-profile"
import { setup, tenantId, ids, catalog } from "./catalog-public-fixture"

test("every catalogued exact method identity has a governed public submission/read profile",()=>{
  assert.equal(catalog.length,115)
  assert.equal(Object.keys(GOVERNED_COMPUTE_CONTRACTS).length,115)
  for(const spec of catalog) assert.equal(GOVERNED_COMPUTE_CONTRACTS[spec.id as keyof typeof GOVERNED_COMPUTE_CONTRACTS],spec.version,spec.id)
  const profiles=catalog.map(spec=>computeRequestProfile(spec.id,spec.inputSchema))
  assert.deepEqual(Object.fromEntries([...new Set(profiles.map(profile=>profile.kind))].map(kind=>[kind,profiles.filter(profile=>profile.kind===kind).length])),{OPERATIONAL:103,CATALOG_INPUT:6,COVARIANCE:2,AFFINE:1,GRAPH:2,SETTLEMENT:1})
})
for(const id of ids) test(`${id}: public preparation verifies exact request and complete retained source custody`,async()=>{
  const f=setup(id), submission=prepareGovernedComputeSubmission(f.submissionInput)
  const verified=await verifyRetainedSourceEvidence(submission,tenantId,async key=>f.objects.get(key))
  assert.equal(verified.length,submission.inputObservationIds.length+1)
  assert.equal(submission.payload.tenantId,tenantId)
  assert.deepEqual(submission.payload.input,f.input)
  assert.equal(submission.inputDigest,hashCanonical({payload:submission.payload,sourceEvidence:submission.parameters.sourceEvidence,requestEvidence:submission.parameters.requestEvidence}))
  assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,requestEvidence:undefined}),/request|object/i)
  assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,payload:{...f.payload,inputObservationIds:f.payload.inputObservationIds.slice(1)}}),/source|lineage|inputObservationIds/i)
  assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,requestEvidence:f.submissionInput.sourceEvidence[0]}),/distinct observation identity/)
  await assert.rejects(verifyRetainedSourceEvidence(submission,tenantId,async key=>({...f.objects.get(key),tenantId:"foreign"})),/not bound|different tenant/i)
  await assert.rejects(verifyRetainedSourceEvidence(submission,tenantId,async key=>{const value=structuredClone(f.objects.get(key))!;value.observation.changedAfterRetention=true;return value}),/not bound/i)
  await assert.rejects(verifyRetainedSourceEvidence(submission,tenantId,async key=>key===f.request.objectKey?undefined:f.objects.get(key)),/object/i)
  await assert.rejects(verifyRetainedSourceEvidence(prepareGovernedComputeSubmission({...f.submissionInput,sourceEvidence:f.submissionInput.sourceEvidence.slice(1)}),tenantId,async key=>f.objects.get(key)),/Every source observation/)
  const altered=structuredClone(f.submissionInput);altered.payload.input.auditDifferentClaim="not retained"
  await assert.rejects(async()=>verifyRetainedSourceEvidence(prepareGovernedComputeSubmission(altered),tenantId,async key=>f.objects.get(key)),/immutable retained request|STAC|unexpected/i)
  assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,payload:{...f.payload,tenantId:"foreign"}}),/tenant/i)
  assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,contractVersion:"unregistered"}),/approved governed/)
})

test("zero-volume costs preserve an exact zero without fabricated tier consumption; positive forged-empty costs fail",async()=>{
  const {projectVolumeCost}=await import("../src/decision/nonlinear-cost")
  const {validateTransformationOutput}=await import("../src/pilot/runtime-handlers")
  const {TransformationRegistry}=await import("../src/scaling/contracts")
  const f=setup("cost.volume-breakpoint")
  const spec=new TransformationRegistry().register(f.candidate).spec
  const payload=structuredClone(f.payload);payload.input.volume=0
  const job={tenantId,contractId:spec.id,contractVersion:spec.version,inputObservationIds:payload.inputObservationIds,payload} as import("../src/scaling/queue").ComputeJob
  const zero=projectVolumeCost(payload.input as Parameters<typeof projectVolumeCost>[0])
  assert.equal(zero.amount,0);assert.deepEqual(zero.sourceObservationIds,[])
  assert.deepEqual(validateTransformationOutput(job,spec,zero),zero)
  assert.throws(()=>validateTransformationOutput({...job,payload:f.payload},spec,zero),/invalid cost|output lineage|recomputed leased request/)
  const positive=projectVolumeCost(f.input as Parameters<typeof projectVolumeCost>[0])
  assert.throws(()=>validateTransformationOutput({...job,payload:f.payload},spec,{...positive,sourceObservationIds:[]}),/invalid cost|output lineage/)
  assert.throws(()=>validateTransformationOutput(job,spec,{...zero,amount:1}),/invalid cost|output lineage|recomputed leased request/)
  assert.throws(()=>validateTransformationOutput(job,spec,{...zero,sourceObservationIds:[f.payload.inputObservationIds[0]]}),/recomputed leased request/)
})

test("public cost admission refuses unknown tier coverage instead of treating it as complete",()=>{
  const f=setup("cost.volume-breakpoint")
  const payload=structuredClone(f.payload)
  const tiers=payload.input.tiers as {coverage:string}[]
  for(const value of ["UNKNOWN_COVERAGE",null,undefined]) {
    if(value===undefined) delete (tiers[1] as Partial<{coverage:string}>).coverage
    else (tiers[1] as {coverage:unknown}).coverage=value
    assert.throws(()=>prepareGovernedComputeSubmission({...f.submissionInput,payload}),/coverage/i)
  }
})
