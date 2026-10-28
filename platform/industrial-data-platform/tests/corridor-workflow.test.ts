import { buildSpatialIndex, type SpatialIndexItem, type Bounds } from "../src/decision/spatial-index"
import { validateTransformationOutput } from "../src/pilot/runtime-handlers"
import assert from "node:assert/strict"
import test from "node:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { hashCanonical, FoundationError } from "../src/foundation/canonical"
import { validateWorkflowDefinition, type WorkflowRunView } from "../src/pilot/durable-workflow"
import { corridorDigest, corridorRequestIdentity, corridorStageInput, validateCorridorEvidence, type CorridorDefinition, type CorridorIndex } from "../src/pilot/corridor-workflow"
import { advanceCorridorWorkflow, type CorridorWorkflowPorts } from "../src/pilot/corridor-workflow-broker"
import { bindWorkflowSubmission, workflowAttemptTimeout, WORKFLOW_MARKER } from "../src/pilot/workflow-compute-binding"
import { createRetainedObservationEnvelope, prepareGovernedComputeSubmission, retainedComputeResultDigest, validateRetainedComputeResult, verifyRetainedSourceEvidence, type RetainedComputeResult } from "../src/pilot/governed-compute"
import { startKernelExecutor, executeTransformationViaKernelExecutor } from "../src/pilot/kernel-executor"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { corridorFixture } from "./fixtures/corridor-workflow"
import { massWorkflowFixture } from "./fixtures/durable-workflow"

function rebind(f:ReturnType<typeof corridorFixture>){
 f.definition.scenario.observationDigest=corridorDigest(f.scenario)
 f.mapping.scenarioDigest=f.definition.scenario.observationDigest
 if(f.definition.mapping)f.definition.mapping.observationDigest=corridorDigest(f.mapping)
 f.definition.sourceEvidence=f.definition.sourceEvidence.map(r=>r.observationId===f.scenario.id?{...f.definition.scenario}:r.observationId===f.mapping.id?{...f.definition.mapping!}:r)
}
test("closed corridor retains compatible mass contract, exact scenario/mapping support and bounded installed stages",()=>{
 const f=corridorFixture();assert.deepEqual(validateWorkflowDefinition(f.tenantId,f.definition),f.definition);assert.equal(validateWorkflowDefinition(f.tenantId,massWorkflowFixture(f.tenantId)).workflow,"calibrated-mass.v1")
 assert.deepEqual(validateCorridorEvidence(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping}),{scenario:f.scenario,mapping:f.mapping})
 for(const mutate of [(d:CorridorDefinition)=>{d.bounds.maxChildJobs=6 as 5},(d:CorridorDefinition)=>{d.bounds.maxResumes=2 as 1},(d:CorridorDefinition)=>{d.implementations[0]!.id="arbitrary"},(d:CorridorDefinition)=>{d.implementations[1]!.resources.gpuCount=1},(d:CorridorDefinition)=>{d.bounds.reservedCpuMillis=1}]){const d=structuredClone(f.definition);mutate(d);assert.throws(()=>validateWorkflowDefinition(f.tenantId,d))}
 for(const mutate of [(x:typeof f)=>{x.mapping.scenarioDigest=`sha256:${"f".repeat(64)}`},(x:typeof f)=>{x.mapping.datum="EPSG:4326" as "UNKNOWN"},(x:typeof f)=>{x.mapping.spatialFrame="ABSTRACT-2D:OTHER"},(x:typeof f)=>{x.mapping.source.partial=true}]){const x=corridorFixture();mutate(x);if(x.definition.mapping)x.definition.mapping.observationDigest=corridorDigest(x.mapping);x.definition.sourceEvidence=x.definition.sourceEvidence.map(r=>r.observationId===x.mapping.id?x.definition.mapping!:r);assert.throws(()=>validateCorridorEvidence(x.tenantId,x.definition,{scenario:x.scenario,mapping:x.mapping}))}
 const wrongUnit=corridorFixture();(wrongUnit.scenario.corridorSemantics as {delayUnit:string}).delayUnit="s";rebind(wrongUnit);assert.throws(()=>validateCorridorEvidence(wrongUnit.tenantId,wrongUnit.definition,{scenario:wrongUnit.scenario,mapping:wrongUnit.mapping}))
})
test("missing or incomplete explicit mappings hold without manufacturing samples, coordinates or route durations",()=>{
 const f=corridorFixture();f.definition.mapping=null;f.definition.sourceEvidence=f.definition.sourceEvidence.filter(r=>r.observationId!==f.mapping.id)
 const held=corridorStageInput(f.tenantId,f.definition,{scenario:f.scenario,mapping:null},0,[],[],f.definition.sourceEvidence.map(r=>r.observationId));assert.equal(held.payload,null);assert.equal(held.handoff.status,"HELD")
 const x=corridorFixture();x.mapping.targetArcs.pop();rebind(x);assert.equal(corridorStageInput(x.tenantId,x.definition,{scenario:x.scenario,mapping:x.mapping},0,[],[],[]).handoff.status,"HELD")
 const y=corridorFixture();const next=corridorStageInput(y.tenantId,y.definition,{scenario:y.scenario,mapping:y.mapping},1,[{items:[{id:"item-0"},{id:"item-1"}]}],["a".repeat(64)],["context-not-a-sample"])
 assert.deepEqual((next.payload!.input as Record<string,unknown>).observations,y.scenario.corridor.observations)
 assert.deepEqual(next.payload!.inputObservationIds,["sample-left","sample-right"])
})

test("partial/conflicting source claims survive the mapped routing handoff and cannot yield whole-model admission",()=>{
 const f=corridorFixture();f.scenario.source.partial=true;f.scenario.source.conflictsWith=["sample-right"];f.scenario.routing.evidence=structuredClone({partial:true,conflictsWith:["sample-right"]});f.mapping.source=structuredClone(f.scenario.source);rebind(f)
 const next=corridorStageInput(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping},2,[{items:[{id:"item-0"},{id:"item-1"}]},{results:[{position:5,status:"projected",delayP10Hours:1,delayP90Hours:1},{position:10,status:"projected",delayP10Hours:1,delayP90Hours:1}]}],["a".repeat(64),"b".repeat(64)],f.definition.sourceEvidence.map(r=>r.observationId))
 assert.deepEqual(next.payload!.evidence,{partial:true,conflictsWith:["sample-right"]});assert.equal(next.handoff.source.partial,true);assert.deepEqual(next.handoff.source.conflictsWith,["sample-right"]);assert.equal(next.handoff.physicalCompatibilityEstablished,false)
 const unknownClock=corridorFixture();(unknownClock.scenario.corridorSemantics as {time:string}).time="UTC";rebind(unknownClock);assert.throws(()=>validateCorridorEvidence(unknownClock.tenantId,unknownClock.definition,{scenario:unknownClock.scenario,mapping:unknownClock.mapping}))
})

test("actual native projection partiality remains distinct from caller declarations and holds the parent",()=>{
 const f=corridorFixture(),prior=[{items:[{id:"item-0"},{id:"item-1"}]},{results:[{position:5,status:"projected",delayP10Hours:1,delayP90Hours:1},{position:10,status:"projected",delayP10Hours:1,delayP90Hours:1}],coverage:{status:"partial"},missingSourceIds:["sample-middle"]}]
 const next=corridorStageInput(f.tenantId,f.definition,{scenario:f.scenario,mapping:f.mapping},2,prior,["a".repeat(64),"b".repeat(64)],f.definition.sourceEvidence.map(r=>r.observationId))
 assert.equal(f.scenario.source.partial,false);assert.equal((next.payload!.evidence as {partial:boolean}).partial,true);assert.equal(next.handoff.source.partial,false);assert.deepEqual(next.handoff.upstreamPartiality,{projectionCoverage:"partial",missingSourceIds:["sample-middle"]})
})

/** The reference queue has no SQL attempt ledger. This test explicitly reports all host generations unrecorded;
 * it never manufactures a database witness. Actual0012 custody is exercised by the separately gated store test. */
async function hostHarness(f=corridorFixture()){
 const objects=new Map<string,ReturnType<typeof createRetainedObservationEnvelope>>(),results=new Map<string,RetainedComputeResult>(),registry=new TransformationRegistry()
 for(const spec of f.specs.filter(s=>["spatial.rtree","projection.corridor-delay.julia","routing.vehicle-routing"].includes(s.id)))registry.register(spec)
 const queue=new ReferenceComputeQueue({registry,retryBaseMs:1});queue.setQuota({tenantId:f.tenantId,maxQueued:16,maxActive:1,maxPayloadBytes:64*1024})
 const retain:CorridorWorkflowPorts["retain"]=async observation=>{const e=createRetainedObservationEnvelope(f.tenantId,observation);objects.set(e.observationId,e);return{observationId:e.observationId,observationDigest:e.observationDigest}}
 for(const raw of [...f.raw,f.scenario,f.mapping])await retain(raw as unknown as Record<string,unknown>)
 const declaration=await retain({id:"corridor-definition",tenantId:f.tenantId,definition:f.definition})
 const view:WorkflowRunView<CorridorDefinition>={definition:f.definition,definitionDigest:corridorDigest(f.definition),declaration,lease:{runId:"corridor-run",revision:2,attempt:1,leaseToken:"a".repeat(64)},run:{runId:"corridor-run",revision:2,attempt:1,generation:0,state:"leased",latestOccurrenceDigest:null,deadlineAt:new Date(Date.now()+180000).toISOString()},steps:[]}
 const calls:string[]=[],p:CorridorWorkflowPorts={tenantId:f.tenantId,retain,
  read:async ref=>{const e=objects.get(ref.observationId);assert.equal(e?.observationDigest,ref.observationDigest);return e!.observation},resolve:index=>registry.resolve(f.definition.implementations[index]!.id,f.definition.implementations[index]!.version),
  submit:async(raw,b)=>{const s=prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:raw.contractId,contractVersion:raw.contractVersion,idempotencyKey:raw.idempotencyKey,payload:raw.payload,sourceEvidence:raw.sourceEvidence,requestEvidence:raw.requestEvidence});await verifyRetainedSourceEvidence(s,f.tenantId,async key=>[...objects.values()].find(e=>e.objectKey===key));const bound=bindWorkflowSubmission(s,b);await verifyRetainedSourceEvidence(bound,f.tenantId,async key=>[...objects.values()].find(e=>e.objectKey===key));const enqueued=queue.enqueue({tenantId:f.tenantId,...bound});return enqueued.job},
  job:async id=>queue.job(id),result:async job=>validateRetainedComputeResult(results.get(job.id),job),attempts:async id=>({contract:"scale.compute-attempt-history.v1",unrecordedThroughGeneration:queue.job(id).attempt,latestGenerationsLimit:50,truncated:false,events:[]}),
  transition:async(op,raw)=>{calls.push(op);if(Date.parse(view.run.deadlineAt!)<=Date.now())throw new FoundationError("workflow-stale-lease","Expired parent cannot accept a child",409);if(op==="enqueue-step"||op==="complete-step")view.steps.push({index:raw.index as CorridorIndex,generation:raw.generation as number,stage:op==="enqueue-step"?"ENQUEUED":"COMPLETED",body:raw.record as typeof view.steps[number]["body"]});if(op==="fail-step"){view.steps.push({index:raw.index as CorridorIndex,generation:raw.generation as number,stage:"FAILED",body:raw.record as typeof view.steps[number]["body"]});view.run.state="failed"}if(op==="fail-run")view.run.state="failed";if(op==="finish"){view.run.state=raw.state as "held"|"succeeded";view.lease=null}return structuredClone(view)}}
 return{f,p,view,queue,registry,objects,results,calls}
}
test("missing mapping reaches a retained parent HELD outcome with no compute children and unresolved validation/admission",async()=>{
 const f=corridorFixture();f.definition.mapping=null;f.definition.sourceEvidence=f.definition.sourceEvidence.filter(r=>r.observationId!==f.mapping.id);const h=await hostHarness(f)
 await advanceCorridorWorkflow(h.p,h.view);assert.equal(h.view.run.state,"held");assert.equal(h.queue.jobs().length,0)
 const result=[...h.objects.values()].find(e=>e.observation.contract==="pilot.abstract-corridor-assessment-result.v1")!.observation
 assert.equal((result.summary as Record<string,unknown>).independentValidation,"UNRESOLVED");assert.equal(result.standing,"UNADMITTED");assert.equal(result.executionAuthorized,false)
})
test("absolute deadline and all immutable child/runtime/support commitments refuse rebinding before numerical execution",async()=>{
 const h=await hostHarness();await advanceCorridorWorkflow(h.p,h.view);const job=h.queue.jobs()[0]!,spec=h.p.resolve(0)
 assert.ok(workflowAttemptTimeout(job,spec)>0)
 for(const mutate of [(j:typeof job)=>{j.tenantId="wrong-tenant"},(j:typeof job)=>{j.idempotencyKey="different"},(j:typeof job)=>{j.maxAttempts=4},(j:typeof job)=>{j.inputDigest="f".repeat(64)},(j:typeof job)=>{(j.payload as Record<string,Record<string,unknown>>)[WORKFLOW_MARKER]!.deadline="2000-01-01T00:00:00.000Z"},(j:typeof job)=>{(j.payload as Record<string,Record<string,unknown>>)[WORKFLOW_MARKER]!.specDigest="f".repeat(64)},(j:typeof job)=>{(j.payload as Record<string,Record<string,unknown>>)[WORKFLOW_MARKER]!.supportingEvidence=[]}]){const j=structuredClone(job);mutate(j);assert.throws(()=>workflowAttemptTimeout(j,spec))}
 assert.throws(()=>workflowAttemptTimeout(job,{...spec,specDigest:"f".repeat(64)}))
 const binding=(job.payload as Record<string,{deadline:string}>)[WORKFLOW_MARKER]!;assert.throws(()=>workflowAttemptTimeout(job,spec,new Date(binding.deadline)),(e:unknown)=>e instanceof FoundationError&&e.code==="workflow-deadline")
 h.view.run.deadlineAt="2000-01-01T00:00:00.000Z";await assert.rejects(advanceCorridorWorkflow(h.p,h.view),/deadline expired/)
 assert.deepEqual(corridorRequestIdentity("run",2,0),corridorRequestIdentity("run",2,0));assert.notDeepEqual(corridorRequestIdentity("run",2,0),corridorRequestIdentity("run",2,1));assert.throws(()=>corridorRequestIdentity("run",2,2))
})
test("a validly retained envelope must declare exactly the selected implementation image before its parent accepts the child",async()=>{
 for(const wrongImage of [false,true,"null"]as const){const h=await hostHarness();await advanceCorridorWorkflow(h.p,h.view);const leased=h.queue.lease("image-envelope-fixture")!,spec=h.p.resolve(0),input=h.f.scenario.spatial as {items:SpatialIndexItem[];query:{bounds:Bounds;frame:string}}
  const value={...buildSpatialIndex(input.items).search(input.query.bounds,input.query.frame),kernel:{name:"rstar",version:spec.libraries.rstar}}
  validateTransformationOutput(leased,spec,value)
  const retained={jobId:leased.id,contractId:spec.id,contractVersion:spec.version,imageDigest:wrongImage==="null"?null:wrongImage?`sha256:${"f".repeat(64)}`:spec.imageDigest,admission:"UNADMITTED"as const,value}
  h.results.set(leased.id,retained);const completed=h.queue.complete(leased.id,"image-envelope-fixture",leased.leaseToken!,{digest:retainedComputeResultDigest(retained),observationIds:[],artifactIds:["spatial-envelope-fixture"]})
  assert.deepEqual(validateRetainedComputeResult(retained,completed),retained)
  await advanceCorridorWorkflow(h.p,h.view)
  assert.equal(h.view.run.state,wrongImage?"failed":"leased");assert.equal(h.view.steps.some(s=>s.stage==="COMPLETED"),!wrongImage)
  if(!wrongImage){const priorSteps=structuredClone(h.view.steps);h.results.set(leased.id,{...retained,imageDigest:`sha256:${"f".repeat(64)}`});await advanceCorridorWorkflow(h.p,h.view);assert.equal(h.calls.at(-1),"fail-run");assert.equal(h.view.run.state,"failed");assert.deepEqual(h.view.steps,priorSteps)}
 }
})

test("an actually expired queued child never reaches a numerical handler; cancelled parents cannot advance",async()=>{
 const h=await hostHarness();h.view.run.deadlineAt=new Date(Date.now()+250).toISOString();await advanceCorridorWorkflow(h.p,h.view)
 await new Promise(resolve=>setTimeout(resolve,300));let invoked=0
 const worker=new ComputeWorker(h.queue,h.registry,"expired-corridor-worker");const spec=h.p.resolve(0);worker.register(spec.id,spec.version,async()=>{invoked++;throw Error("must not execute")})
 const result=await worker.runOnce();assert.equal(invoked,0);assert.ok("job" in result);assert.equal(result.job.errorCode,"workflow-deadline")
 h.view.run.state="cancelled";h.view.lease=null;await assert.rejects(advanceCorridorWorkflow(h.p,h.view),/active parent lease/)
})

test("real guarded Rust/Julia/Node children produce one exact abstract parent assessment and retained candidate-check trail",{skip:process.env.ORPHIC_CAPABILITY_NATIVE_TEST!=="true",timeout:120000},async()=>{
 const h=await hostHarness(),directory=fs.mkdtempSync(path.join(os.tmpdir(),"corridor-guarded-")),servers:Awaited<ReturnType<typeof startKernelExecutor>>[]=[]
 try{
  const sockets=new Map<RuntimeKind,string>()
  for(const runtime of ["rust","julia","node"]as const){const specs=h.registry.list().filter(s=>s.runtime===runtime),socketPath=path.join(directory,runtime+".sock");servers.push(await startKernelExecutor({socketPath,runtime,specs}));sockets.set(runtime,socketPath)}
  const worker=new ComputeWorker(h.queue,h.registry,"corridor-host-worker")
  for(const spec of h.registry.list())worker.register(spec.id,spec.version,async({job,spec,signal})=>{const output=await executeTransformationViaKernelExecutor(job,spec,signal,sockets.get(spec.runtime)!);const result={jobId:job.id,contractId:spec.id,contractVersion:spec.version,imageDigest:spec.imageDigest,admission:"UNADMITTED" as const,value:output.value};h.results.set(job.id,result);return{digest:retainedComputeResultDigest(result),observationIds:output.observationIds,artifactIds:output.artifactIds}})
  for(let count=0;count<16&&h.view.run.state==="leased";count++){await advanceCorridorWorkflow(h.p,h.view);if(h.queue.jobs().some(j=>j.state==="queued")){const execution=await worker.runOnce();assert.equal(execution.status,"succeeded",JSON.stringify(execution))}}
  assert.equal(h.view.run.state,"succeeded");assert.equal(h.queue.jobs().length,4);assert.equal(h.view.steps.filter(s=>s.stage==="COMPLETED").length,4)
  const result=[...h.objects.values()].find(e=>e.observation.contract==="pilot.abstract-corridor-assessment-result.v1")!.observation,summary=result.summary as Record<string,unknown>
  assert.equal(summary.solver,"CANDIDATE_FEASIBLE");assert.equal(summary.candidateCheck,"CANDIDATE_FEASIBLE");assert.equal(summary.independentValidation,"UNRESOLVED");assert.equal(summary.domainQualification,"UNRESOLVED");assert.equal(summary.admission,"UNADMITTED")
  const check=h.results.get(h.view.steps.find(s=>s.index===3&&s.stage==="COMPLETED")!.body.jobId)!.value as Record<string,unknown>
  assert.equal((check.assessment as Record<string,unknown>).worstCaseTravelSeconds,7200)
  assert.equal((result.childSupport as unknown[]).length,4)
  for(const entry of h.view.steps.filter(s=>s.stage==="COMPLETED")){const derived=await h.p.read(entry.body.derived!);assert.equal((derived.attemptHistory as {unrecordedThroughGeneration:number}).unrecordedThroughGeneration,1);assert.deepEqual((derived.attemptHistory as {events:unknown[]}).events,[]);assert.equal(derived.executionAuthorized,false)}
  assert.equal(hashCanonical(h.f.scenario.corridor),hashCanonical((h.queue.jobs().find(j=>j.contractId==="projection.corridor-delay.julia")!.payload as {input:unknown}).input))
 }finally{for(const server of servers)await server.close();fs.rmSync(directory,{recursive:true,force:true})}
})
