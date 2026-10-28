import type { ComputeAttemptHistory } from "../src/scaling/attempt-history"
import assert from "node:assert/strict"
import test from "node:test"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { Pool } from "pg"
import { FoundationError } from "../src/foundation/canonical"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { corridorFixture } from "./fixtures/corridor-workflow"
import { corridorDigest, type CorridorDefinition, type CorridorIndex } from "../src/pilot/corridor-workflow"
import { type WorkflowRunView } from "../src/pilot/durable-workflow"
import { advanceCorridorWorkflow, type CorridorWorkflowPorts } from "../src/pilot/corridor-workflow-broker"
import { createRetainedObservationEnvelope, prepareGovernedComputeSubmission, retainedComputeResultDigest, validateRetainedComputeResult, type RetainedComputeResult } from "../src/pilot/governed-compute"
import { bindWorkflowSubmission } from "../src/pilot/workflow-compute-binding"
import { startKernelExecutor, executeTransformationViaKernelExecutor } from "../src/pilot/kernel-executor"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"

/** Explicitly gated: requires the parent's exclusive DB slot and cached host native runtimes.
 * Object custody here is an immutable in-memory port; this is not an S3/image/signed HTTP qualification. */
test("schema0013 shared owner enforces actual corridor retries/resume/deadline/source reservations and retains0012 attempts",{skip:process.env.ORPHIC_CORRIDOR_STORE_TEST!=="true",timeout:180000},async()=>{
 const ownerUrl=process.env.CLOSURE_PG_URL!;assert.equal(new URL(ownerUrl).hostname,"127.0.0.1")
 const suffix=randomBytes(6).toString("hex"),database=`orphic_workflow_store_${suffix}`,admin=new Pool({connectionString:ownerUrl}),dbUrl=new URL(ownerUrl);dbUrl.pathname=`/${database}`
 const apiUrl=new URL(dbUrl);apiUrl.username="pilot_api";apiUrl.password=process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"corridor-store-")),servers:Awaited<ReturnType<typeof startKernelExecutor>>[]=[],f=corridorFixture(),subject="corridor-test-operator",service=f.definition.controllerServiceId
 let owner:PostgresComputeStore|null=null,api:PostgresComputeStore|null=null
 try{
  await admin.query(`CREATE DATABASE ${database}`);owner=new PostgresComputeStore(dbUrl.href);await owner.install();api=new PostgresComputeStore(apiUrl.href)
  assert.equal(SCALE_SCHEMA_VERSION,"0013");await owner.setQuota({tenantId:f.tenantId,maxQueued:16,maxActive:2,maxPayloadBytes:65536});await owner.setBudget(f.tenantId,1000000)
  const registry=new TransformationRegistry();for(const spec of f.specs.filter(s=>["spatial.rtree","projection.corridor-delay.julia","routing.vehicle-routing"].includes(s.id))){registry.register(spec);await owner.registerTransformation(spec)}
  await owner.replaceWorkerContractBindings(registry.list())
  const sockets=new Map<RuntimeKind,string>();for(const runtime of ["rust","julia","node"]as const){const socketPath=path.join(directory,runtime+".sock");servers.push(await startKernelExecutor({socketPath,runtime,specs:registry.list().filter(s=>s.runtime===runtime)}));sockets.set(runtime,socketPath)}
  const objects=new Map<string,ReturnType<typeof createRetainedObservationEnvelope>>(),results=new Map<string,RetainedComputeResult>(),counts=new Map<string,number>()
  const retain:CorridorWorkflowPorts["retain"]=async observation=>{const envelope=createRetainedObservationEnvelope(f.tenantId,observation),prior=objects.get(envelope.observationId);if(prior)assert.deepEqual(prior,envelope);objects.set(envelope.observationId,envelope);return{observationId:envelope.observationId,observationDigest:envelope.observationDigest}}
  for(const observation of [...f.raw,f.scenario,f.mapping])await retain(observation as unknown as Record<string,unknown>)
  f.definition.enabled=false
  const configure=async(expectedRevision:number)=>{const declaration=await retain({id:`definition-${corridorDigest(f.definition).slice(7)}`,tenantId:f.tenantId,contract:"pilot.workflow-definition-observation.v1",definition:f.definition,definitionDigest:corridorDigest(f.definition)});return api!.workflowControl(f.tenantId,subject,null,"configure",{planId:f.definition.planId,definition:f.definition,definitionDigest:corridorDigest(f.definition),declaration,expectedRevision})}
  await configure(0);f.definition.enabled=true;await configure(1)
  for(const table of ["workflow_run","workflow_step","transformation_contract"])await assert.rejects(api.pool.query(`SELECT * FROM scale_runtime.${table}`),(e:unknown)=>Boolean(e&&typeof e==="object"&&"code"in e&&e.code==="42501"))
  const start={planId:f.definition.planId,expectedRevision:2,expectedDefinitionDigest:corridorDigest(f.definition),idempotencyKey:"corridor-exact-run",runId:"corridor-store-run"}
  await api.workflowControl(f.tenantId,subject,null,"start",start);assert.equal((await api.workflowControl(f.tenantId,subject,null,"start",start)).duplicate,true)
  await assert.rejects(api.workflowControl(f.tenantId,subject,null,"start",{...start,expectedDefinitionDigest:`sha256:${"f".repeat(64)}`}))
  let view=await api.workflowControl<WorkflowRunView<CorridorDefinition>>(f.tenantId,subject,service,"claim",{planId:f.definition.planId,leaseToken:"a".repeat(64)})
  const originalDeadline=view.run.deadlineAt;assert.ok(originalDeadline)
  const ports:CorridorWorkflowPorts={tenantId:f.tenantId,retain,read:async ref=>{const envelope=objects.get(ref.observationId);assert.equal(envelope?.observationDigest,ref.observationDigest);return envelope!.observation},resolve:index=>registry.resolve(f.definition.implementations[index]!.id,f.definition.implementations[index]!.version),
   submit:async(raw,b,fence)=>{const s=bindWorkflowSubmission(prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:raw.contractId,contractVersion:raw.contractVersion,idempotencyKey:raw.idempotencyKey,payload:raw.payload,sourceEvidence:raw.sourceEvidence,requestEvidence:raw.requestEvidence}),b);return(await api!.enqueue({tenantId:f.tenantId,...s,workflowFence:fence})).job},
   job:id=>api!.tenantJob(f.tenantId,id),result:async job=>validateRetainedComputeResult(results.get(job.id),job),attempts:id=>api!.tenantAttemptHistory(f.tenantId,id),transition:(op,raw)=>api!.workflowControl(f.tenantId,subject,service,op,raw)}
  const workerFor=(index:CorridorIndex,fail=false)=>{const runtime=f.definition.implementations[index]!.runtime as RuntimeKind,specs=registry.list().filter(s=>s.runtime===runtime),workerId=`pilot-worker-${runtime}:corridor-test`
   const worker=new ComputeWorker({lease:()=>owner!.lease(workerId,{runtime,transformations:specs,leaseMs:30000}),heartbeat:(id,w,t)=>owner!.heartbeat(id,w,t,{leaseMs:30000}),complete:(id,w,t,o)=>owner!.complete(id,w,t,o),fail:(id,w,t,e)=>owner!.fail(id,w,t,{...e,retryBaseMs:10})},registry,workerId)
   for(const spec of specs)worker.register(spec.id,spec.version,async({job,spec,signal})=>{counts.set(job.id,(counts.get(job.id)??0)+1);if(fail)throw new FoundationError("synthetic-corridor-failure","Deliberate isolated child failure fixture.");const output=await executeTransformationViaKernelExecutor(job,spec,signal,sockets.get(runtime)!),result={jobId:job.id,contractId:spec.id,contractVersion:spec.version,imageDigest:spec.imageDigest,admission:"UNADMITTED"as const,value:output.value};results.set(job.id,result);return{digest:retainedComputeResultDigest(result),observationIds:output.observationIds,artifactIds:output.artifactIds}})
   return worker}
  // First Rust child commits. Julia then actually fails all three allowed queue attempts.
  view=await advanceCorridorWorkflow(ports,view) as typeof view;assert.equal((await workerFor(0).runOnce()).status,"succeeded");view=await advanceCorridorWorkflow(ports,view)as typeof view
  const preserved=view.steps.find(s=>s.index===0&&s.stage==="COMPLETED")!;view=await advanceCorridorWorkflow(ports,view)as typeof view
  const failedJob=view.steps.find(s=>s.index===1&&s.stage==="ENQUEUED")!.body.jobId
  for(let n=0;n<3;n++){await delay(75);const outcome=await workerFor(1,true).runOnce();assert.equal(outcome.status,n===2?"dead-letter":"retry")}
  view=await advanceCorridorWorkflow(ports,view)as typeof view;assert.equal(view.run.state,"failed")
  const actualFailure=await api.tenantAttemptHistory(f.tenantId,failedJob);assert.equal(actualFailure.unrecordedThroughGeneration,0);assert.equal(actualFailure.events.length,6);assert.equal(actualFailure.events.filter(e=>e.phase==="terminal"&&e.outcome==="failed").length,3)
  await api.workflowControl(f.tenantId,subject,null,"resume",{planId:f.definition.planId,runId:view.run.runId,expectedOccurrenceDigest:view.run.latestOccurrenceDigest})
  view=await api.workflowControl(f.tenantId,subject,service,"claim",{planId:f.definition.planId,leaseToken:"b".repeat(64)});assert.equal(view.run.deadlineAt,originalDeadline);assert.equal(view.run.generation,1)
  // A reclaimed generation keeps immutable input identity but cannot borrow another lease's enqueue authority.
  const legitimateSubmit=ports.submit
  for(const wrong of [{leaseToken:"a".repeat(64)},{attempt:2},{ownerId:"wrong-controller"}]){
   ports.submit=(raw,b,fence)=>legitimateSubmit(raw,b,{...fence,...wrong})
   await assert.rejects(advanceCorridorWorkflow(ports,view),/parent lease|fence|stale/i)
  }
  // Installer-only explicit-now insertion traverses the same trigger and cannot omit/forge that fence.
  ports.submit=async(raw,b,fence)=>{const s=bindWorkflowSubmission(prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:raw.contractId,contractVersion:raw.contractVersion,idempotencyKey:raw.idempotencyKey,payload:raw.payload,sourceEvidence:raw.sourceEvidence,requestEvidence:raw.requestEvidence}),b);return(await owner!.enqueue({tenantId:f.tenantId,...s,now:new Date(),workflowFence:{...fence,leaseToken:"a".repeat(64)}})).job}
  await assert.rejects(advanceCorridorWorkflow(ports,view),/parent lease|fence|stale/i)
  ports.submit=async(raw,b,fence)=>{const s=bindWorkflowSubmission(prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:raw.contractId,contractVersion:raw.contractVersion,idempotencyKey:raw.idempotencyKey,payload:raw.payload,sourceEvidence:raw.sourceEvidence,requestEvidence:raw.requestEvidence}),b);return(await api!.enqueue({tenantId:f.tenantId,...s,workflowFence:fence,maxAttempts:4})).job}
  await assert.rejects(advanceCorridorWorkflow(ports,view),/selection|binding|commitment/i)
  ports.submit=legitimateSubmit
  // A real insert followed by a controller interruption must remain visible as UNACCEPTED,
  // count against the reservation, and recover the same job through idempotency.
  const ownedTransition=ports.transition
  ports.transition=async(op,raw)=>{if(op==="enqueue-step")throw new FoundationError("fixture-interrupted","Interrupted after actual child enqueue, before parent step acceptance.");return ownedTransition(op,raw)}
  await assert.rejects(advanceCorridorWorkflow(ports,view),/Interrupted after actual child enqueue/)
  const orphanStatus=await api.workflowControl<{value:{childJobs:{jobId:string;index:number;generation:number;acceptance:string}[]}}>(f.tenantId,subject,null,"status",{planId:f.definition.planId,mode:"run",id:view.run.runId})
  const orphan=orphanStatus.value.childJobs.find(j=>j.index===1&&j.generation===1)!;assert.ok(orphan);assert.equal(orphan.acceptance,"UNACCEPTED")
  assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job WHERE tenant_id=$1 AND payload->'_workflow'->>'runId'=$2",[f.tenantId,view.run.runId])).rows[0].n,3)
  ports.transition=ownedTransition
  for(let n=0;n<16&&view.run.state==="leased";n++){view=await advanceCorridorWorkflow(ports,view)as typeof view;const waiting=view.steps.find(s=>s.stage==="ENQUEUED"&&s.generation===view.run.generation&&!view.steps.some(v=>v.index===s.index&&v.generation===s.generation&&v.stage!=="ENQUEUED"));if(waiting)assert.equal((await workerFor(waiting.index).runOnce()).status,"succeeded")}
  assert.equal(view.run.state,"succeeded");assert.equal(view.steps.find(s=>s.index===1&&s.generation===1&&s.stage==="COMPLETED")!.body.jobId,orphan.jobId);assert.equal(counts.get(preserved.body.jobId),1);assert.ok(view.steps.some(s=>s.index===1&&s.generation===0&&s.stage==="FAILED"));assert.ok(view.steps.some(s=>s.index===1&&s.generation===1&&s.stage==="COMPLETED"))
  const status=await api.workflowControl<{value:{occurrences:{kind:string}[];steps:unknown[]}}>(f.tenantId,subject,null,"status",{planId:f.definition.planId,mode:"run",id:view.run.runId});assert.deepEqual(status.value.occurrences.map(v=>v.kind),["STARTED","FAILED","RESUMED","COMPLETED"])
  for(const step of view.steps.filter(s=>s.stage==="COMPLETED")){const history:ComputeAttemptHistory=await api.tenantAttemptHistory(f.tenantId,step.body.jobId);assert.equal(history.events.length,2);assert.equal(history.events[1]!.outcome,"succeeded");assert.equal(history.events[1]!.admission,"UNADMITTED")}
  await assert.rejects(api.workflowControl(f.tenantId,subject,service,"heartbeat",{planId:f.definition.planId,lease:{runId:view.run.runId,revision:2,attempt:1,leaseToken:"a".repeat(64)}}))
  const successfulRun=view.run.runId
  assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job WHERE tenant_id=$1 AND payload->'_workflow'->>'runId'=$2",[f.tenantId,successfulRun])).rows[0].n,5)
  const original=await api.tenantJob(f.tenantId,preserved.body.jobId),originalBinding=(original.payload as {_workflow:import("../src/pilot/workflow-compute-binding").WorkflowComputeBinding})._workflow,originalPayload={...(original.payload as Record<string,unknown>)};delete originalPayload._workflow
  const originalBase=prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:original.contractId,contractVersion:original.contractVersion,idempotencyKey:original.idempotencyKey,payload:originalPayload,sourceEvidence:originalBinding.parameters.sourceEvidence.map(({observationId,observationDigest})=>({observationId,observationDigest})),requestEvidence:{observationId:originalBinding.parameters.requestEvidence!.observationId,observationDigest:originalBinding.parameters.requestEvidence!.observationDigest}}),originalBound=bindWorkflowSubmission(originalBase,originalBinding)
  const sixth=await api.enqueue({tenantId:f.tenantId,...originalBound,workflowFence:{runId:successfulRun,revision:2,attempt:1,leaseToken:"a".repeat(64),ownerId:service}});assert.equal(sixth.duplicate,true);assert.equal(sixth.job.id,preserved.body.jobId)
  await assert.rejects(api.enqueue({tenantId:f.tenantId,...originalBound,idempotencyKey:"force-sixth-new-child",workflowFence:{runId:successfulRun,revision:2,attempt:1,leaseToken:"a".repeat(64),ownerId:service}}),/parent lease|stale|expired|cancelled/i)
  assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job WHERE tenant_id=$1 AND payload->'_workflow'->>'runId'=$2",[f.tenantId,successfulRun])).rows[0].n,5)
  // Retained corruption discovered after a committed child fails the parent, never overwrites its immutable step.
  f.definition.planId="abstract-corridor-corruption";f.definition.enabled=false;await configure(0);f.definition.enabled=true;await configure(1)
  await api.workflowControl(f.tenantId,subject,null,"start",{...start,planId:f.definition.planId,expectedDefinitionDigest:corridorDigest(f.definition),idempotencyKey:"committed-corruption",runId:"corridor-committed-corruption"})
  let corruptView=await api.workflowControl<WorkflowRunView<CorridorDefinition>>(f.tenantId,subject,service,"claim",{planId:f.definition.planId,leaseToken:"e".repeat(64)})
  corruptView=await advanceCorridorWorkflow(ports,corruptView)as typeof corruptView;assert.equal((await workerFor(0).runOnce()).status,"succeeded");corruptView=await advanceCorridorWorkflow(ports,corruptView)as typeof corruptView
  const committedRust=corruptView.steps.find(s=>s.stage==="COMPLETED")!,originalCompletedSteps=structuredClone(corruptView.steps)
  results.set(committedRust.body.jobId,{...results.get(committedRust.body.jobId)!,imageDigest:`sha256:${"f".repeat(64)}`})
  corruptView=await advanceCorridorWorkflow(ports,corruptView)as typeof corruptView;assert.equal(corruptView.run.state,"failed");assert.deepEqual(corruptView.steps,originalCompletedSteps)
  // Real elapsed cutoff: no timestamp/lease mutation, SQL owner-state seeding or accelerated clock.
  f.definition.planId="abstract-corridor-real-deadline";f.definition.bounds.maxDurationMs=90000;f.definition.enabled=false;await configure(0);f.definition.enabled=true;await configure(1)
  await api.workflowControl(f.tenantId,subject,null,"start",{...start,planId:f.definition.planId,expectedDefinitionDigest:corridorDigest(f.definition),idempotencyKey:"real-elapsed-cutoff",runId:"corridor-real-elapsed-cutoff"})
  let expiredView=await api.workflowControl<WorkflowRunView<CorridorDefinition>>(f.tenantId,subject,service,"claim",{planId:f.definition.planId,leaseToken:"c".repeat(64)})
  expiredView=await advanceCorridorWorkflow(ports,expiredView)as typeof expiredView
  const pendingChild=expiredView.steps.find(s=>s.index===0&&s.stage==="ENQUEUED")!.body.jobId,deadline=expiredView.run.deadlineAt!,startedAt=Date.now()
  for(;;){const remaining=Date.parse(deadline)-Date.now();if(remaining<=0)break;await delay(Math.min(30000,remaining+100));console.log(JSON.stringify({case:"corridor-real-deadline-wait",elapsedMs:Date.now()-startedAt,remainingMs:Math.max(0,Date.parse(deadline)-Date.now()),databaseTimestampsModified:false}));if(Date.now()<Date.parse(deadline))await api.workflowControl(f.tenantId,subject,service,"heartbeat",{planId:f.definition.planId,lease:expiredView.lease})}
  await assert.rejects(api.workflowControl(f.tenantId,subject,service,"inspect",{planId:f.definition.planId,lease:expiredView.lease}))
  for(let n=0;n<3;n++){await delay(75);const expired=await workerFor(0).runOnce();assert.equal(expired.status,n===2?"dead-letter":"retry")}
  assert.equal(counts.get(pendingChild),undefined)
  const expiredHistory=await api.tenantAttemptHistory(f.tenantId,pendingChild);assert.equal(expiredHistory.events.length,6);assert.ok(expiredHistory.events.filter(e=>e.phase==="terminal").every(e=>e.errorCode==="workflow-deadline"&&e.outputDigest===null))
  expiredView=await api.workflowControl(f.tenantId,subject,service,"claim",{planId:f.definition.planId,leaseToken:"d".repeat(64)});assert.equal(expiredView.run.state,"failed");assert.equal(expiredView.run.deadlineAt,deadline)
  await assert.rejects(api.workflowControl(f.tenantId,subject,null,"resume",{planId:f.definition.planId,runId:expiredView.run.runId,expectedOccurrenceDigest:expiredView.run.latestOccurrenceDigest}),(e:unknown)=>e instanceof FoundationError&&e.code==="workflow-held")
  const expiredStatus=await api.workflowControl<{value:{childJobs:{jobId:string;acceptance:string}[];occurrences:{kind:string}[]}}>(f.tenantId,subject,null,"status",{planId:f.definition.planId,mode:"run",id:expiredView.run.runId});assert.equal(expiredStatus.value.childJobs.find(j=>j.jobId===pendingChild)!.acceptance,"UNACCEPTED");assert.deepEqual(expiredStatus.value.occurrences.map(o=>o.kind),["STARTED","FAILED"])
  assert.ok(Date.now()-startedAt>=89000)
  assert.ok([null,""].includes((await api.pool.query("SELECT current_setting('app.workflow_enqueue_fence',true) value")).rows[0].value))
  const rawJob=(await owner.pool.query("SELECT * FROM scale_runtime.compute_job WHERE tenant_id=$1 ORDER BY created_at LIMIT 1",[f.tenantId])).rows[0],unwrapped={...rawJob.payload};delete unwrapped._workflow
  const ordinary=prepareGovernedComputeSubmission({tenantId:f.tenantId,contractId:rawJob.contract_id,contractVersion:rawJob.contract_version,idempotencyKey:"ordinary-no-workflow-fence",payload:unwrapped,sourceEvidence:rawJob.payload._workflow.parameters.sourceEvidence.map(({observationId,observationDigest}:{observationId:string;observationDigest:string})=>({observationId,observationDigest})),requestEvidence:{observationId:rawJob.payload._workflow.parameters.requestEvidence.observationId,observationDigest:rawJob.payload._workflow.parameters.requestEvidence.observationDigest}})
  await api.enqueue({tenantId:f.tenantId,...ordinary});assert.ok([null,""].includes((await api.pool.query("SELECT current_setting('app.workflow_enqueue_fence',true) value")).rows[0].value))
  console.log(JSON.stringify({contract:"corridor-store-proof.v1",schema:"0013",result:"passed",guardedRuntimes:["rust","julia","node"],realFailedAttempts:3,failedEvents:actualFailure.events.length,completedRustReruns:0,absoluteDeadlinePreservedAcrossResume:true,staleEnqueueFencesRefused:4,expandedAttemptsRefused:true,orphanStatus:"UNACCEPTED",orphanJobReused:true,distinctChildJobs:5,sixthRequest:"IDEMPOTENCY_DUPLICATE_OR_TERMINAL_PARENT_FENCE_NOT_COUNTER_SATURATION",genuinelyElapsedDeadlineMs:Date.now()-startedAt,expiredResumeRefused:true,expiredChildHandlersInvoked:0,expiredChildStanding:"UNACCEPTED",committedCorruption:"FAILED_PARENT_PRESERVED_COMPLETED_STEP",independentValidation:"UNRESOLVED",objectCustody:"IN_MEMORY_IMMUTABLE_PORT_NOT_S3_OR_HTTP"}))
 }finally{for(const server of servers)await server.close();await api?.close();await owner?.close();await dropLocalRehearsalDatabase(admin,database);await admin.end();fs.rmSync(directory,{recursive:true,force:true})}
})
