import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { Pool } from "pg"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, HeadBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { POST as workflowPost, GET as workflowGet } from "../src/app/api/pilot/workflows/route"
import { POST as readPost } from "../src/app/api/pilot/read/route"
import { POST as mcpPost } from "../src/app/api/pilot/mcp/route"
import { POST as observationPost } from "../src/app/api/pilot/observations/route"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { FoundationError } from "../src/foundation/canonical"
import { workflowDigest, type MassWorkflowDefinition, type WorkflowRunView } from "../src/pilot/durable-workflow"
import { WorkflowController, type WorkflowControllerConfig } from "../src/pilot/workflow-controller"
import { callPilotService } from "../src/pilot/acquisition-controller"
import { loadPilotConfig } from "../src/pilot/config"
import { computeResultObjectKey, retainedComputeResultDigest, type RetainedComputeResult, retainedObservationReferences } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore } from "../src/pilot/object-store"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"
import { massWorkflowFixture } from "./fixtures/durable-workflow"

const enabled=process.env.ORPHIC_WORKFLOW_TEST==="true", crashRecovery=process.env.ORPHIC_WORKFLOW_FAST_CHECK!=="true"

test("fixed semantic workflow uses real signed API, PostgreSQL queue, isolated children, encrypted retained evidence and durable failure/resume",{skip:!enabled,timeout:230000},async()=>{
 const priorEnv={...process.env}, ownerUrl=process.env.CLOSURE_PG_URL!,endpoint=process.env.CLOSURE_E2E_S3_ENDPOINT!
 assert.equal(new URL(ownerUrl).hostname,"127.0.0.1");assert.equal(new URL(endpoint).hostname,"127.0.0.1")
 const suffix=randomBytes(6).toString("hex"),database=`orphic_workflow_${suffix}`,bucket=`orphic-workflow-${suffix}`,directory=await mkdtemp(path.join(tmpdir(),"orphic-workflow-e2e-"))
 const admin=new Pool({connectionString:ownerUrl}),url=new URL(ownerUrl);url.pathname=`/${database}`
 const apiUrl=new URL(url);apiUrl.username="pilot_api";apiUrl.password=process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
 const s3=new S3Client({endpoint,region:"us-east-1",forcePathStyle:true,credentials:{accessKeyId:process.env.CLOSURE_E2E_S3_ACCESS_KEY!,secretAccessKey:process.env.CLOSURE_E2E_S3_SECRET_KEY!}})
 const tenantId="tenant-workflow-local",planId="synthetic-loadcell-mass"
 let owner:PostgresComputeStore|null=null,api:PostgresComputeStore|null=null,workerPromise:Promise<void>|null=null,stopWorker=false,workerFailure:unknown=null,failEstimation=false,misbindEstimation=false
 const executionCounts=new Map<string,number>()
 const{privateKey,publicKey}=await generateKeyPair("RS256"),jwk={...await exportJWK(publicKey),kid:`workflow-${suffix}`,alg:"RS256",use:"sig"}
 const jwks=createServer((_q,r)=>r.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({keys:[jwk]})))
 await new Promise<void>(r=>jwks.listen(0,"127.0.0.1",r));const jwksAddress=jwks.address();assert.ok(jwksAddress&&typeof jwksAddress!=="string");const issuer=`http://127.0.0.1:${jwksAddress.port}/`
 const broker=createServer(async(req,res)=>{try{const parts:Buffer[]=[];let bytes=0;for await(const part of req){bytes+=part.length;if(bytes>65536)throw Error("request bound");parts.push(part)}const headers=new Headers();for(const[k,v]of Object.entries(req.headers))if(typeof v==="string")headers.set(k,v)
 const request=new Request(`http://127.0.0.1${req.url}`,{method:req.method,headers,...(req.method==="POST"?{body:Buffer.concat(parts)}:{})});const reply=req.method==="GET"?await workflowGet(request):await workflowPost(request);res.writeHead(reply.status,Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()))}catch(e){console.error("workflow-fixture-boundary",e);res.writeHead(500,{"content-type":"application/json"}).end(JSON.stringify({error:"fixture-boundary"}))}})
 await new Promise<void>(r=>broker.listen(0,"127.0.0.1",r));const brokerAddress=broker.address();assert.ok(brokerAddress&&typeof brokerAddress!=="string")
 try{
  await admin.query(`CREATE DATABASE ${database}`);owner=new PostgresComputeStore(url.href);await owner.install();api=new PostgresComputeStore(apiUrl.href);await s3.send(new CreateBucketCommand({Bucket:bucket}))
  Object.assign(process.env,{PILOT_DATABASE_URL:apiUrl.href,PILOT_METRICS_TOKEN:"workflow-test-metrics",PILOT_SERVICE_ID:"pilot-api",PILOT_OIDC_ISSUER:issuer,PILOT_OIDC_AUDIENCE:"orphic-pilot",PILOT_OIDC_JWKS_URL:`${issuer}jwks`,PILOT_OBJECT_PROVIDER:"r2",PILOT_OBJECT_ENDPOINT:endpoint,PILOT_OBJECT_REGION:"us-east-1",PILOT_OBJECT_BUCKET:bucket,PILOT_OBJECT_ACCESS_KEY:process.env.CLOSURE_E2E_S3_ACCESS_KEY!,PILOT_OBJECT_SECRET_KEY:process.env.CLOSURE_E2E_S3_SECRET_KEY!,PILOT_OBJECT_ENCRYPTION_KEY:randomBytes(32).toString("base64"),PILOT_OBJECT_RETENTION_MODE:"bucket-lock",PILOT_OBJECT_RETENTION_POLICY_ID:"synthetic-local-only",PILOT_RETENTION_DAYS:"1",PILOT_OBJECT_FORCE_PATH_STYLE:"true",PILOT_LOCAL_REHEARSAL:"true",PILOT_WORKFLOW_LOCAL:"true"})
  await owner.setQuota({tenantId,maxQueued:8,maxActive:2,maxPayloadBytes:65536});await owner.setBudget(tenantId,1000000)
  async function sign(roles:string[],scope?:unknown,service="workflow-controller",tenant=tenantId){const now=Math.floor(Date.now()/1000);return new SignJWT({tenant_id:tenant,roles,client_id:service,...(scope===undefined?{}:{workflow_plan:scope})}).setProtectedHeader({alg:"RS256",kid:jwk.kid}).setSubject(scope===undefined?"local-operator":"local-controller").setIssuer(issuer).setAudience("orphic-pilot").setIssuedAt(now).setExpirationTime(now+600).sign(privateKey)}
  const operator=await sign(["pilot:workflow-manage","pilot:workflow-start","pilot:workflow-read","pilot:observation-retain","pilot:export","pilot:agent-read"]),controllerToken=await sign(["pilot:workflow-run","pilot:workflow-read"],planId)
  const request=(body:unknown,token=operator)=>new Request("http://127.0.0.1/api/pilot/workflows",{method:"POST",headers:{authorization:`Bearer ${token}`,"x-tenant-id":tenantId,"content-type":"application/json"},body:JSON.stringify(body)})
  async function post<T=Record<string,unknown>>(body:unknown,token=operator):Promise<T>{const response=await workflowPost(request(body,token));assert.equal(response.status,200,JSON.stringify(await response.clone().json()));return await response.json() as T}
  const sourceResponse=await observationPost(new Request("http://127.0.0.1/api/pilot/observations",{method:"POST",headers:{authorization:`Bearer ${operator}`,"x-tenant-id":tenantId,"content-type":"application/json"},body:JSON.stringify({observation:{id:"synthetic-workflow-evidence",tenantId,synthetic:true,partial:true,sourceRightsEstablished:false}})}));assert.equal(sourceResponse.status,201)
  const source=await sourceResponse.json() as{observationId:string;observationDigest:string},definition=massWorkflowFixture(tenantId,[{observationId:source.observationId,observationDigest:source.observationDigest}],planId)
  assert.equal((await workflowPost(request({operation:"configure",expectedRevision:0,definition:{...definition,enabled:true}}))).status,409)
  assert.equal((await post({operation:"configure",expectedRevision:0,definition})).revision,1)
  definition.enabled=true;assert.equal((await post({operation:"configure",expectedRevision:1,definition})).revision,2)
  assert.equal((await post({operation:"configure",expectedRevision:1,definition})).duplicate,true)
  for(const table of["workflow_definition_revision","workflow_run","workflow_step","workflow_occurrence"])await assert.rejects(api.pool.query(`SELECT * FROM scale_runtime.${table}`),(e:unknown)=>Boolean(e&&typeof e==="object"&&"code"in e&&e.code==="42501"))
  await assert.rejects(api.pool.query("SELECT scale_runtime.workflow_status_value_v1($1,'plan',$2)",[tenantId,planId]),(e:unknown)=>Boolean(e&&typeof e==="object"&&"code"in e&&e.code==="42501"))
  assert.equal((await workflowPost(request({operation:"claim",planId},operator))).status,403)
  assert.equal((await workflowPost(request({operation:"claim",planId},await sign(["pilot:workflow-run"],"foreign-plan")))).status,403)
  assert.equal((await workflowPost(request({operation:"claim",planId},await sign(["pilot:workflow-run"],planId,"foreign-controller")))).status,403)
  for(const scope of["",null,7,[],"bad/plan"])assert.equal((await workflowPost(request({operation:"claim",planId},await sign(["pilot:workflow-run"],scope)))).status,403)
  const specs:RegisteredTransformation[]=[];for(const id of["measurement.calibration-affine","estimation.linear-gaussian"]){const reg=await owner.registerTransformation({...scalingTransformationCatalog(repoRoot).find(v=>v.id===id)!,deployment:"immutable-image",imageDigest:`sha256:${"8".repeat(64)}`});specs.push(reg.spec)}
  await owner.replaceWorkerContractBindings(specs);const registry=new TransformationRegistry();for(const spec of specs)registry.register(spec)
  const objects=new PilotObjectStore(loadPilotConfig().objectStore),workerId="pilot-worker-node:workflow-local"
  const worker=new ComputeWorker({lease:()=>owner!.lease(workerId,{runtime:"node",transformations:specs,leaseMs:30000}),heartbeat:(id,w,t)=>owner!.heartbeat(id,w,t,{leaseMs:30000}),complete:(id,w,t,o)=>owner!.complete(id,w,t,o),fail:(id,w,t,e)=>owner!.fail(id,w,t,{...e,retryBaseMs:250})},registry,workerId)
  for(const spec of specs)worker.register(spec.id,spec.version,async({job,spec,signal})=>{executionCounts.set(job.id,(executionCounts.get(job.id)??0)+1);if(failEstimation&&spec.id==="estimation.linear-gaussian")throw new FoundationError("synthetic-worker-failure","Explicit local failure fixture; no physical authority.")
   const output=validateTransformationResult(job,spec,await executeNodeTransformationIsolated(job,spec,signal));const retained:RetainedComputeResult={jobId:misbindEstimation&&spec.id==="estimation.linear-gaussian"?"synthetic-wrong-retained-job":job.id,contractId:spec.id,contractVersion:spec.version,imageDigest:spec.imageDigest,admission:"UNADMITTED",value:output.value},digest=retainedComputeResultDigest(retained);const saved=await objects.putJson(job.tenantId,computeResultObjectKey(job.id,digest),retained,new Date(),signal);return{digest:saved.digest,observationIds:output.observationIds,artifactIds:output.artifactIds}})
  workerPromise=(async()=>{while(!stopWorker){await worker.runOnce();await delay(50)}})().catch(e=>{workerFailure=e;console.error("workflow-worker-test-error",e)})
  const tokenFile=path.join(directory,"controller.jwt");await writeFile(tokenFile,controllerToken,{mode:0o600})
  const config:WorkflowControllerConfig={api:`http://127.0.0.1:${brokerAddress.port}/api/pilot/workflows`,tokenFile,tenantId,planId,pollMs:1000}
  const runStart=(key:string,def=definition,revision=2)=>post<{runId:string;duplicate:boolean}>({operation:"start",planId:def.planId,expectedRevision:revision,expectedDefinitionDigest:workflowDigest(def),idempotencyKey:key})
  const start=await runStart("first-exact-run");assert.equal((await runStart("first-exact-run")).runId,start.runId)
  const cancellation=new AbortController();let committedCalibration=false,staleLease:unknown=null
  if(crashRecovery){const interrupted=new WorkflowController(config,{call:async(body,signal)=>{const response=await callPilotService(config,body,signal);if(body.operation==="advance"&&(response.steps as WorkflowRunView["steps"]|undefined)?.some(s=>s.index===0&&s.stage==="COMPLETED")){committedCalibration=true;staleLease=body.lease;cancellation.abort(Error("owned controller interrupted after calibration COMMITTED"))}return response}})
   await assert.rejects(interrupted.runOnce(cancellation.signal));assert.equal(committedCalibration,true)
   const before=await owner.pool.query("SELECT lease_until,attempt FROM scale_runtime.workflow_run WHERE tenant_id=$1 AND run_id=$2",[tenantId,start.runId]);assert.equal(before.rows[0].attempt,1)
   assert.equal((await post({operation:"claim",planId},controllerToken)).claimed,false)
   const waitMs=Math.max(0,new Date(before.rows[0].lease_until).getTime()-Date.now())+1000;console.log(JSON.stringify({case:"workflow-genuine-lease-expiry",waitMs:Math.round(waitMs),sqlStateModified:false}));await delay(waitMs)
  }
  assert.deepEqual(await new WorkflowController(config).runOnce(new AbortController().signal),{state:"succeeded",runId:start.runId})
  if(staleLease)assert.equal((await workflowPost(request({operation:"heartbeat",planId,lease:staleLease},controllerToken))).status,409)
  const rows=await owner.pool.query("SELECT step_index,generation,stage,job_id,body FROM scale_runtime.workflow_step WHERE tenant_id=$1 AND run_id=$2 ORDER BY step_index,stage",[tenantId,start.runId]);assert.equal(rows.rowCount,4)
  const calibrated=rows.rows.find(x=>x.step_index===0&&x.stage==="COMPLETED")!,estimated=rows.rows.find(x=>x.step_index===1&&x.stage==="COMPLETED")!
  assert.equal(executionCounts.get(calibrated.job_id),1,"completed calibration never reruns after controller restart")
  const estimateJob=await owner.tenantJob(tenantId,estimated.job_id),payload=estimateJob.payload as{measurement:{values:number[];covariance:number[][]}}
  assert.deepEqual(payload.measurement.values,[7]);assert.ok(Math.abs(payload.measurement.covariance[0]![0]!-431/20)<1e-12)
  assert.ok(estimateJob.inputObservationIds.includes(calibrated.body.derived.observationId))
  const resultRef=retainedObservationReferences([estimated.body.derived])[0]!,result=await objects.getJson(tenantId,resultRef.objectKey) as{observation:{methodReceipt:{result:{posteriorMean:number[];posteriorCovariance:number[][]}}}}
  const posterior=result.observation.methodReceipt.result;assert.ok(Math.abs(posterior.posteriorMean[0]!-3146/511)<1e-12);assert.ok(Math.abs(posterior.posteriorCovariance[0]![0]!-1724/511)<1e-12)
  const get=(runId?:string,token=operator,purpose="workflow-inspection",plan=planId)=>workflowGet(new Request(`http://127.0.0.1/api/pilot/workflows?planId=${plan}${runId?`&runId=${runId}`:""}`,{headers:{authorization:`Bearer ${token}`,"x-tenant-id":tenantId,"x-read-purpose":purpose}}))
  const read=await get(start.runId);assert.equal(read.status,200,JSON.stringify(await read.clone().json()));assert.match(read.headers.get("x-read-receipt-hash")!,/^[a-f0-9]{64}$/)
  const status=await read.json() as{occurrences:{kind:string;contentDigest:string;previousDigest:string|null}[];run:{attempt:number;state:string}};assert.equal(status.run.attempt,crashRecovery?2:1);assert.equal(status.run.state,"succeeded");assert.deepEqual(status.occurrences.map(o=>o.kind),["STARTED","COMPLETED"]);assert.equal(status.occurrences[1]!.previousDigest,status.occurrences[0]!.contentDigest)
  const refused=await get(start.runId,operator,"wrong-purpose");assert.equal(refused.status,403);assert.match(refused.headers.get("x-denied-read-receipt-hash")!,/^[a-f0-9]{64}$/)
  for(const surface of["ui","export"] as const){const response=await readPost(new Request("http://127.0.0.1/api/pilot/read",{method:"POST",headers:{authorization:`Bearer ${operator}`,"x-tenant-id":tenantId,"x-read-purpose":`read-surface:${surface}`,"content-type":"application/json"},body:JSON.stringify({surface,source:{kind:"workflow",mode:"run",planId,runId:start.runId}})}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()));assert.notEqual(response.headers.get("x-read-receipt-hash"),response.headers.get("x-source-read-receipt-hash"))}
  const mcp=await mcpPost(new Request("http://127.0.0.1/api/pilot/mcp",{method:"POST",headers:{authorization:`Bearer ${operator}`,"x-tenant-id":tenantId,"x-read-purpose":"read-surface:mcp","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:"workflow-run",method:"tools/call",params:{name:"inspect_retained",arguments:{source:{kind:"workflow",mode:"run",planId,runId:start.runId}}}})}));assert.equal(mcp.status,200);assert.equal((await mcp.json() as{result:{isError:boolean}}).result.isError,false)
  // Missing unit is retained and HELD after real calibration; no estimate is enqueued.
  const heldDefinition=structuredClone(definition);heldDefinition.planId="held-missing-unit";heldDefinition.enabled=false;delete heldDefinition.measurementSemantics.unit
  await post({operation:"configure",expectedRevision:0,definition:heldDefinition});heldDefinition.enabled=true;await post({operation:"configure",expectedRevision:1,definition:heldDefinition})
  const heldStart=await runStart("held-missing-unit-run",heldDefinition),heldToken=await sign(["pilot:workflow-run"],heldDefinition.planId);await writeFile(tokenFile,heldToken,{mode:0o600})
  assert.deepEqual(await new WorkflowController({...config,planId:heldDefinition.planId}).runOnce(new AbortController().signal),{state:"held",runId:heldStart.runId})
  const heldRows=await owner.pool.query("SELECT step_index,stage FROM scale_runtime.workflow_step WHERE run_id=$1",[heldStart.runId]);assert.equal(heldRows.rowCount,2);assert.ok(heldRows.rows.every(s=>s.step_index===0))
  const heldRead=await get(heldStart.runId,operator,"workflow-inspection",heldDefinition.planId);assert.equal(heldRead.status,200);assert.ok(!Object.hasOwn((await heldRead.json() as{definition:{value:MassWorkflowDefinition}}).definition.value.measurementSemantics,"unit"))
  await writeFile(tokenFile,controllerToken,{mode:0o600})
  // A child really dead-letters through existing worker retry; explicit resume
  // adds a distinct occurrence/generation while reusing completed calibration.
  failEstimation=true;const failedStart=await runStart("actual-estimate-failure")
  assert.deepEqual(await new WorkflowController(config).runOnce(new AbortController().signal),{state:"failed",runId:failedStart.runId})
  const failedView=await(await get(failedStart.runId)).json() as{run:{generation:number};steps:WorkflowRunView["steps"];occurrences:{kind:string;contentDigest:string}[]};assert.deepEqual(failedView.occurrences.map(o=>o.kind),["STARTED","FAILED"])
  const preservedCalibration=failedView.steps.find(s=>s.index===0&&s.stage==="COMPLETED")!,failedEstimate=failedView.steps.find(s=>s.index===1&&s.stage==="FAILED")!;assert.equal(executionCounts.get(failedEstimate.body.jobId),3)
  assert.equal((await workflowPost(request({operation:"resume",planId,runId:failedStart.runId,expectedOccurrenceDigest:failedView.occurrences[0]!.contentDigest}))).status,409)
  failEstimation=false;await post({operation:"resume",planId,runId:failedStart.runId,expectedOccurrenceDigest:failedView.occurrences[1]!.contentDigest})
  assert.deepEqual(await new WorkflowController(config).runOnce(new AbortController().signal),{state:"succeeded",runId:failedStart.runId});assert.equal(executionCounts.get(preservedCalibration.body.jobId),1)
  const recovered=await(await get(failedStart.runId)).json() as{steps:WorkflowRunView["steps"];occurrences:{kind:string}[]};assert.deepEqual(recovered.occurrences.map(o=>o.kind),["STARTED","FAILED","RESUMED","COMPLETED"]);assert.ok(recovered.steps.some(s=>s.body.jobId===failedEstimate.body.jobId&&s.stage==="FAILED"));assert.ok(recovered.steps.some(s=>s.index===1&&s.generation===1&&s.stage==="COMPLETED"))
  // The isolated method really executes, but the synthetic worker retains a
  // result with a wrong job binding. SQL success alone must not install a step.
  misbindEstimation=true;const invalidResultStart=await runStart("actual-retained-binding-failure")
  assert.deepEqual(await new WorkflowController(config).runOnce(new AbortController().signal),{state:"failed",runId:invalidResultStart.runId})
  misbindEstimation=false
  const invalidResultView=await(await get(invalidResultStart.runId)).json() as{run:{attempt:number};steps:WorkflowRunView["steps"];occurrences:{kind:string}[]}
  assert.equal(invalidResultView.run.attempt,1);assert.deepEqual(invalidResultView.occurrences.map(o=>o.kind),["STARTED","FAILED"])
  const invalidResultStep=invalidResultView.steps.find(s=>s.index===1&&s.stage==="FAILED")!;assert.ok(invalidResultStep);assert.ok("kind" in invalidResultStep.body);assert.equal(invalidResultStep.body.kind,"RESULT_BINDING_FAILURE");assert.equal(invalidResultStep.body.errorCode,"child-result-binding-failed")
  assert.equal((await owner.tenantJob(tenantId,invalidResultStep.body.jobId)).state,"succeeded");assert.equal(executionCounts.get(invalidResultStep.body.jobId),1)
  assert.ok(invalidResultView.steps.some(s=>s.index===0&&s.stage==="COMPLETED"));assert.ok(!invalidResultView.steps.some(s=>s.index===1&&s.stage==="COMPLETED"))
  // Real configuration revision cancels active work and rotates read custody.
  const cancelStart=await runStart("revise-active-run"),claims=await Promise.all([0,1].map(()=>post<WorkflowRunView>({operation:"claim",planId},controllerToken)));assert.equal(claims.filter(v=>v.claimed).length,1);const active=claims.find(v=>v.claimed)!
  definition.enabled=false;definition.controllerServiceId="replacement-workflow-controller";await post({operation:"configure",expectedRevision:2,definition})
  assert.equal((await workflowPost(request({operation:"heartbeat",planId,lease:active.lease},controllerToken))).status,403)
  const cancelled=await(await get(cancelStart.runId)).json() as{run:{state:string};occurrences:{kind:string}[]};assert.equal(cancelled.run.state,"cancelled");assert.deepEqual(cancelled.occurrences.map(o=>o.kind),["STARTED","CANCELLED"])
  const revoked=await get(start.runId,controllerToken);assert.equal(revoked.status,403);assert.match(revoked.headers.get("x-denied-read-receipt-hash")!,/^[a-f0-9]{64}$/)
  const replacement=await sign(["pilot:workflow-read"],planId,"replacement-workflow-controller");assert.equal((await get(start.runId,replacement)).status,200)
  assert.equal((await get(heldStart.runId,replacement,"workflow-inspection",planId)).status,404,"same service must not widen a signed plan scope")
  assert.equal(workerFailure,null);assert.ok((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.audit_log WHERE action LIKE 'workflow.%'")).rows[0].n>=20)
  console.log(JSON.stringify({case:"workflow-real-local-integration",schema:"0011",actualIsolatedMethods:2,realLeaseExpiry:crashRecovery,completedCalibrationReruns:0,failedChildAttempts:3,failureHistoryPreserved:true,retainedBindingFailureRecorded:true,heldMissingUnitPreserved:true,completedRuns:2,authority:"UNADMITTED",result:"passed",limits:"Synthetic source/model/image binding. Immutable controller image, private Compose transport and populated encrypted restore remain separate qualification."}))
 }catch(error){console.error("workflow-test-error",error instanceof Error?error.stack:String(error));throw error}
 finally{
  stopWorker=true;await workerPromise?.catch(()=>undefined);await api?.close();await owner?.close()
  for(const key of Object.keys(process.env))if(!Object.hasOwn(priorEnv,key))delete process.env[key];Object.assign(process.env,priorEnv)
  await new Promise<void>(r=>broker.close(()=>r()));await new Promise<void>(r=>jwks.close(()=>r()))
  let continuation:string|undefined;do{const page=await s3.send(new ListObjectsV2Command({Bucket:bucket,ContinuationToken:continuation})).catch(()=>null);if(!page)break;for(const object of page.Contents??[])await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:object.Key}));continuation=page.NextContinuationToken}while(continuation)
  await s3.send(new DeleteBucketCommand({Bucket:bucket})).catch(e=>{if(e?.$metadata?.httpStatusCode!==404)throw e});await assert.rejects(s3.send(new HeadBucketCommand({Bucket:bucket})),(e:unknown)=>Boolean(e&&typeof e==="object"&&"$metadata"in e&&(e.$metadata as{httpStatusCode?:number}).httpStatusCode===404));s3.destroy()
  await dropLocalRehearsalDatabase(admin,database);assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1",[database])).rowCount,0);await admin.end();await rm(directory,{recursive:true,force:true})
  console.log(JSON.stringify({case:"owned-workflow-fixture-cleanup",databaseRemoved:true,bucketRemoved:true,privateDirectoryRemoved:true}))
 }
})
