import assert from "node:assert/strict"
import test from "node:test"
import { executeMeasurementInstrumentation } from "../src/scientific/measurement-instrumentation"
import { executeEstimationInstrumentation } from "../src/scientific/estimation-instrumentation"
import { assessMassHandoff, estimationFromHandoff, validateWorkflowChild, validateWorkflowDefinition, workflowDigest, workflowRequestIdentity, type MassWorkflowDefinition } from "../src/pilot/durable-workflow"
import { massWorkflowFixture } from "./fixtures/durable-workflow"

const tenant="tenant-workflow"
test("fixed workflow actually feeds retained affine correction and full variance into the existing Joseph estimator",()=>{
  const definition=validateWorkflowDefinition(tenant,massWorkflowFixture()),calibration=executeMeasurementInstrumentation(definition.calibration)
  validateWorkflowChild(0,tenant,definition.calibration as unknown as Record<string,unknown>,calibration)
  const handoff=assessMassHandoff(definition,calibration);assert.equal(handoff.status,"READY");assert.equal(handoff.correctedValue,7);assert.ok(Math.abs(handoff.correctedCovariance![0][0]-431/20)<1e-12)
  const request=estimationFromHandoff(tenant,definition,handoff,[...definition.calibration!.inputObservationIds,"derived-calibration-observation"])
  const result=validateWorkflowChild(1,tenant,request,executeEstimationInstrumentation("estimation.linear-gaussian",request))
  const posterior=result.result as {posteriorMean:number[];posteriorCovariance:number[][]}
  assert.ok(Math.abs(posterior.posteriorMean[0]-3146/511)<1e-12);assert.ok(Math.abs(posterior.posteriorCovariance[0][0]-1724/511)<1e-12)
  assert.equal(handoff.physicalCompatibilityEstablished,false);assert.equal(handoff.measurementSupportEstablished,false)
})
test("missing/unknown unit, frame, clock, time, model and covariance semantics HOLD without creating an estimator request",()=>{
  const changes:((definition:MassWorkflowDefinition)=>void)[]=[
    d=>{delete d.measurementSemantics.unit},d=>{d.model.state.frame=null},d=>{d.model.state.clock="other-clock"},d=>{d.measurementSemantics.timeS=21},d=>{delete d.model.version},d=>{d.model.prior.variance=null},d=>{delete d.model.processVariance},d=>{d.model.noisePolicy="unknown"},d=>{d.model.state.unit="lb"},
  ]
  for(const change of changes){const definition=massWorkflowFixture();change(definition);validateWorkflowDefinition(tenant,definition);const result=executeMeasurementInstrumentation(definition.calibration),handoff=assessMassHandoff(definition,result);assert.equal(handoff.status,"HELD");assert.ok(handoff.reasons.length);assert.throws(()=>estimationFromHandoff(tenant,definition,handoff,["source"]))}
})
test("calibration partiality, unknown inputs and explicit zero covariance remain retained and conservatively held",()=>{
  const partial=massWorkflowFixture();partial.calibration!.source.partial=true
  const value=executeMeasurementInstrumentation(partial.calibration),held=assessMassHandoff(partial,value)
  assert.equal(held.status,"HELD");assert.equal(held.correctedValue,7)
  const unknown=massWorkflowFixture();unknown.calibration!.rawValue=null;unknown.calibration!.jointCovariance=null
  assert.equal(assessMassHandoff(unknown,executeMeasurementInstrumentation(unknown.calibration)).status,"HELD");assert.equal(unknown.calibration!.rawValue,null)
  const zero=massWorkflowFixture();zero.calibration!.jointCovariance=[[0,0,0],[0,0,0],[0,0,0]];zero.calibration!.profile.coefficientCovariance=[[0,0],[0,0]]
  const zeroHandoff=assessMassHandoff(zero,executeMeasurementInstrumentation(zero.calibration));assert.equal(zeroHandoff.status,"HELD");assert.deepEqual(zeroHandoff.correctedCovariance,[[0]])
  assert.equal(assessMassHandoff({...zero,calibration:null},null).status,"HELD")
})
test("a handoff cannot be reused after its exact definition changes and receipts cannot replace source/result bindings",()=>{
  const definition=massWorkflowFixture(),calibration=executeMeasurementInstrumentation(definition.calibration),handoff=assessMassHandoff(definition,calibration)
  const changed=structuredClone(definition);changed.model.state.frame="other-frame"
  assert.throws(()=>estimationFromHandoff(tenant,changed,handoff,["source"]))
  for(const change of [ {tenantId:"foreign"},{inputDigest:`sha256:${"b".repeat(64)}`},{authoritative:true} ])assert.throws(()=>validateWorkflowChild(0,tenant,definition.calibration as unknown as Record<string,unknown>,{...calibration,...change}))
  const counterfeit=structuredClone(calibration);counterfeit.result.rawValue=99;const {contentDigest:_,...body}=counterfeit;void _;counterfeit.contentDigest=workflowDigest(body)
  assert.throws(()=>validateWorkflowChild(0,tenant,definition.calibration as unknown as Record<string,unknown>,counterfeit))
})
test("child custody identities survive lease restarts and distinguish only explicit failed-step retry generations",()=>{
  const first=workflowRequestIdentity("run-1",0,0);assert.deepEqual(workflowRequestIdentity("run-1",0,0),first)
  assert.notDeepEqual(workflowRequestIdentity("run-1",1,0),workflowRequestIdentity("run-1",1,1));assert.throws(()=>workflowRequestIdentity("run-1",1,4))
})
test("definitions reject arbitrary child graphs, foreign tenants, unrelated inputs and oversized structures",()=>{
  const d=massWorkflowFixture();assert.throws(()=>validateWorkflowDefinition(tenant,{...d,steps:["arbitrary"]}));assert.throws(()=>validateWorkflowDefinition(tenant,{...d,workflow:"generic-dag"}));assert.throws(()=>validateWorkflowDefinition("foreign",d))
  const foreign=massWorkflowFixture();foreign.calibration!.inputObservationIds=["unretained"];assert.throws(()=>validateWorkflowDefinition(tenant,foreign))
})
