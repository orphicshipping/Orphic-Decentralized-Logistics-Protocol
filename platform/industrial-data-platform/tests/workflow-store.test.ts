import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { Pool } from "pg"
import { FoundationError } from "../src/foundation/canonical"
import { workflowDigest, type MassWorkflowDefinition, type WorkflowRunView } from "../src/pilot/durable-workflow"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { massWorkflowFixture } from "./fixtures/durable-workflow"

const enabled=process.env.ORPHIC_WORKFLOW_TEST==="true"
test("workflow capabilities enforce real fences, fixed method order, budget/shape refusal, atomic audit and complete backup quiescence",{skip:!enabled,timeout:30000},async()=>{
 const ownerUrl=process.env.CLOSURE_PG_URL!;assert.equal(new URL(ownerUrl).hostname,"127.0.0.1")
 const database=`orphic_workflow_store_${randomBytes(6).toString("hex")}`,admin=new Pool({connectionString:ownerUrl}),url=new URL(ownerUrl);url.pathname=`/${database}`
 const apiUrl=new URL(url);apiUrl.username="pilot_api";apiUrl.password=process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
 let owner:PostgresComputeStore|null=null,api:PostgresComputeStore|null=null
 const tenantId="tenant-workflow-store",subject="test-operator",service="workflow-controller",definition=massWorkflowFixture(tenantId),planId=definition.planId,reference={observationId:"synthetic-capability-test-only",observationDigest:`sha256:${"a".repeat(64)}`}
 const draft=(value:MassWorkflowDefinition,expectedRevision:number)=>({planId,definition:value,definitionDigest:workflowDigest(value),declaration:reference,expectedRevision})
 const code=(expected:string)=>(e:unknown)=>e instanceof FoundationError&&e.code===expected
 try{
  await admin.query(`CREATE DATABASE ${database}`);owner=new PostgresComputeStore(url.href);await owner.install();api=new PostgresComputeStore(apiUrl.href);await owner.setQuota({tenantId,maxQueued:8,maxActive:2,maxPayloadBytes:65536})
  for(const value of[{...definition,bounds:{...definition.bounds,maxLeaseAttempts:null}},{...definition,workflow:"caller-defined-dag"},{...definition,enabled:null},{...definition,sourceEvidence:[]},{...definition,model:null}])await assert.rejects(api.workflowControl(tenantId,subject,null,"configure",draft(value as MassWorkflowDefinition,0)),code("workflow-input"))
  assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.workflow_definition_revision")).rows[0].n,0)
  await api.workflowControl(tenantId,subject,null,"configure",draft(definition,0));definition.enabled=true;await api.workflowControl(tenantId,subject,null,"configure",draft(definition,1))
  // Optional SQL witnesses must return false, never NULL: the aggregate
  // capability guard cannot treat unknown support as permission.
  assert.equal((await owner.pool.query("SELECT scale_runtime.valid_workflow_read_v1($1,'workflow-inspection','workflows/runs/nonexistent',$2,1) allowed",[tenantId,"a".repeat(64)])).rows[0].allowed,false)
  assert.equal((await owner.pool.query("SELECT scale_runtime.valid_workflow_audit_v1($1,$2,'workflow.unknown',$3,'succeeded',$4::jsonb) allowed",[tenantId,subject,`workflows/plans/${planId}`,JSON.stringify({operation:null,planId,revision:2,runId:null,status:"configured"})])).rows[0].allowed,false)
  const permission=(e:unknown)=>Boolean(e&&typeof e==="object"&&"code"in e&&e.code==="42501")
  await assert.rejects(api.recordReadReceipt({tenantId,subject,surface:"api",purpose:"workflow-inspection",resource:"workflows/runs/nonexistent",decision:"ALLOWED",resultDigest:"a".repeat(64),resultCount:1}),permission)
  await assert.rejects(api.recordAudit({tenantId,actorId:subject,serviceId:"pilot-api",action:"workflow.unknown",resource:`workflows/plans/${planId}`,outcome:"succeeded",detail:{operation:null,planId,revision:2,runId:null,status:"configured"}}),permission)
  // Exercise the shared guard itself even if an optional helper returns SQL NULL.
  // Function changes and capability attempts stay inside rolled-back transactions.
  const guardClient=await owner.pool.connect()
  try{
   for(const [role,helper,attempt]of[
    ["pilot_api","valid_workflow_audit_v1(t text,u text,a text,r text,o text,v jsonb)","SELECT * FROM scale_runtime.api_append_audit_v1($1,$2,'pilot-api','workflow.unknown','workflows/runs/nonexistent','succeeded','{}'::jsonb,NULL)"],
    ["pilot_api","valid_workflow_read_v1(t text,p text,r text,d text,n integer)","SELECT * FROM scale_runtime.record_read_receipt_v1($1,$2,'api','workflow-inspection','workflows/runs/nonexistent','ALLOWED',repeat('a',64),1,NULL)"],
    ["pilot_reviewer","valid_surface_audit_v1(t text,u text,a text,r text,o text,v jsonb)","SELECT * FROM scale_runtime.api_append_audit_v1($1,$2,'pilot-reviewer','read.surface','workflows/runs/nonexistent','allowed','{}'::jsonb,NULL)"],
    ["pilot_reviewer","valid_surface_read_v1(t text,u text,f text,p text,r text,d text,n integer)","SELECT * FROM scale_runtime.record_read_receipt_v1($1,$2,'api','workflow-inspection','workflows/runs/nonexistent','ALLOWED',repeat('a',64),1,NULL)"],
   ]){
    await guardClient.query("BEGIN")
    try{
     await guardClient.query(`CREATE OR REPLACE FUNCTION scale_runtime.${helper} RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT NULL::boolean'`)
     await guardClient.query(`SET LOCAL SESSION AUTHORIZATION ${role}`)
     await guardClient.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId])
     await assert.rejects(guardClient.query(attempt,[tenantId,subject]),permission)
    }finally{await guardClient.query("ROLLBACK")}
   }
  }finally{guardClient.release()}
  const start={planId,expectedRevision:2,expectedDefinitionDigest:workflowDigest(definition),idempotencyKey:"fixed-run",runId:"run-1"};await api.workflowControl(tenantId,subject,null,"start",start)
  assert.equal((await api.workflowControl(tenantId,subject,null,"start",start)).duplicate,true)
  await assert.rejects(api.workflowControl(tenantId,subject,null,"start",{...start,expectedDefinitionDigest:`sha256:${"b".repeat(64)}`}),code("workflow-conflict"))
  const claims=await Promise.all(["a","b"].map(side=>api!.workflowControl<WorkflowRunView>(tenantId,"test-controller",service,"claim",{planId,leaseToken:side.repeat(64)})));assert.equal(claims.filter(x=>x.claimed).length,1);const active=claims.find(x=>x.claimed)!,lease=active.lease
  await assert.rejects(api.workflowControl(tenantId,subject,"wrong-controller","heartbeat",{planId,lease}),code("workflow-forbidden"))
  await assert.rejects(api.workflowControl(tenantId,subject,service,"heartbeat",{planId,lease:{...lease,leaseToken:"c".repeat(64)}}),code("workflow-stale-lease"))
  await assert.rejects(api.workflowControl(tenantId,subject,service,"finish",{planId,lease,state:"succeeded",summary:{},result:reference}),code("workflow-held"))
  await assert.rejects(api.workflowControl(tenantId,subject,service,"finish",{planId,lease,state:"held",summary:{},result:reference}),code("workflow-held"))
  const record={jobId:"nonexistent-job",inputDigest:"a".repeat(64),payloadDigest:`sha256:${"b".repeat(64)}`,request:reference,sourceEvidence:[reference]}
  await assert.rejects(api.workflowControl(tenantId,subject,service,"enqueue-step",{planId,lease,index:1,generation:0,record}),code("workflow-held"))
  await assert.rejects(api.workflowControl(tenantId,subject,service,"enqueue-step",{planId,lease,index:0,generation:0,record}),code("workflow-conflict"))
  const backupSource=await readFile(new URL("../scripts/pilot-backup.sh",import.meta.url),"utf8"),checkpointSql=backupSource.match(/checkpoint_sql="([\s\S]*?)"\n\ncapture_checkpoint/)?.[1]!.replaceAll('\\"','"');assert.ok(checkpointSql)
  const checkpoint=(await owner.pool.query(checkpointSql)).rows[0].json_build_object;assert.equal(checkpoint.contract,"pilot.backup-checkpoint.v5");assert.equal(checkpoint.schemaVersion,SCALE_SCHEMA_VERSION);assert.equal(checkpoint.activeWorkflows,1);assert.equal(checkpoint.workflowDefinitionCount,2);assert.equal(checkpoint.workflowRunCount,1);assert.equal(checkpoint.workflowStepCount,0);assert.equal(checkpoint.workflowOccurrenceCount,1);assert.ok(checkpoint.workflowWatermark)
  const before=(await owner.pool.query("SELECT (SELECT count(*) FROM scale_runtime.workflow_definition_revision)::int definitions,(SELECT count(*) FROM scale_runtime.workflow_occurrence)::int occurrences,(SELECT count(*) FROM scale_runtime.audit_log)::int audits")).rows[0]
  await owner.pool.query("CREATE FUNCTION public.reject_workflow_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='workflow.configure' THEN RAISE EXCEPTION 'fixture-audit-rejected';END IF;RETURN NEW;END$$;CREATE TRIGGER reject_workflow_audit BEFORE INSERT ON scale_runtime.audit_log FOR EACH ROW EXECUTE FUNCTION public.reject_workflow_audit()")
  definition.enabled=false;await assert.rejects(api.workflowControl(tenantId,subject,null,"configure",draft(definition,2)),/fixture-audit-rejected/)
  assert.deepEqual((await owner.pool.query("SELECT (SELECT count(*) FROM scale_runtime.workflow_definition_revision)::int definitions,(SELECT count(*) FROM scale_runtime.workflow_occurrence)::int occurrences,(SELECT count(*) FROM scale_runtime.audit_log)::int audits")).rows[0],before);assert.equal((await owner.pool.query("SELECT state FROM scale_runtime.workflow_run")).rows[0].state,"leased")
  await owner.pool.query("DROP TRIGGER reject_workflow_audit ON scale_runtime.audit_log;DROP FUNCTION public.reject_workflow_audit()")
  await api.workflowControl(tenantId,subject,null,"configure",draft(definition,2));await assert.rejects(api.workflowControl(tenantId,subject,service,"heartbeat",{planId,lease}),code("workflow-stale-lease"))
  const drained=(await owner.pool.query(checkpointSql)).rows[0].json_build_object;assert.equal(drained.activeWorkflows,0);assert.equal(drained.workflowDefinitionCount,3);assert.equal(drained.workflowOccurrenceCount,2)
  for(const role of["pilot_worker_node","pilot_reviewer","pilot_metrics","pilot_publisher"])assert.equal((await owner.pool.query("SELECT has_function_privilege($1,'scale_runtime.api_workflow_control_v1(text,text,text,text,jsonb)','EXECUTE') allowed",[role])).rows[0].allowed,false)
  for(const signature of["scale_runtime.workflow_status_value_v1(text,text,text)","scale_runtime.workflow_append_occurrence_v1(text,text,text,jsonb,jsonb)","scale_runtime.valid_workflow_audit_v1(text,text,text,text,text,jsonb)","scale_runtime.valid_workflow_read_v1(text,text,text,text,integer)"])assert.equal((await owner.pool.query("SELECT has_function_privilege('pilot_api',$1,'EXECUTE') allowed",[signature])).rows[0].allowed,false)
  assert.equal((await owner.pool.query("SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='scale_runtime' AND c.relname LIKE 'workflow_%' AND c.relkind='r' AND c.relrowsecurity")).rows[0].n,4)
  console.log(JSON.stringify({case:"workflow-capability-and-quiescence",result:"passed",auditFailureRolledBackControlFenceAndOccurrence:true,activeWritersDetected:1,coordinationSourceReferencesOnly:true}))
 }finally{await api?.close();await owner?.close();await dropLocalRehearsalDatabase(admin,database);assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1",[database])).rowCount,0);await admin.end();console.log(JSON.stringify({case:"owned-workflow-capability-cleanup",databaseRemoved:true}))}
})


test("failed workflow resume shares the tenant active-run admission bound and refuses atomically",{skip:!enabled,timeout:30000},async()=>{
 const ownerUrl=process.env.CLOSURE_PG_URL!;assert.equal(new URL(ownerUrl).hostname,"127.0.0.1")
 const database=`orphic_workflow_store_${randomBytes(6).toString("hex")}`,admin=new Pool({connectionString:ownerUrl}),url=new URL(ownerUrl);url.pathname=`/${database}`
 const apiUrl=new URL(url);apiUrl.username="pilot_api";apiUrl.password=process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
 let owner:PostgresComputeStore|null=null,api:PostgresComputeStore|null=null
 const tenantId="tenant-workflow-bound",subject="test-operator",service="workflow-controller",definition=massWorkflowFixture(tenantId),planId=definition.planId
 const declaration={observationId:"synthetic-capability-test-only",observationDigest:`sha256:${"a".repeat(64)}`}
 try{
  await admin.query(`CREATE DATABASE ${database}`);owner=new PostgresComputeStore(url.href);await owner.install();api=new PostgresComputeStore(apiUrl.href);await owner.setQuota({tenantId,maxQueued:8,maxActive:2,maxPayloadBytes:65536})
  for(const expectedRevision of[0,1]){definition.enabled=expectedRevision===1;await api.workflowControl(tenantId,subject,null,"configure",{planId,definition,definitionDigest:workflowDigest(definition),declaration,expectedRevision})}
  const start=(runId:string)=>api!.workflowControl(tenantId,subject,null,"start",{planId,runId,idempotencyKey:runId,expectedRevision:2,expectedDefinitionDigest:workflowDigest(definition)})
  await start("failed-run")
  const claimed=await api.workflowControl<WorkflowRunView>(tenantId,subject,service,"claim",{planId,leaseToken:"a".repeat(64)})
  const failed=await api.workflowControl<WorkflowRunView>(tenantId,subject,service,"fail-run",{planId,lease:claimed.lease,reason:"retained-support-unavailable"})
  const resume={planId,runId:"failed-run",expectedOccurrenceDigest:failed.run.latestOccurrenceDigest}
  for(let i=0;i<8;i++)await start(`queued-${i}`)
  const snapshot=async()=>(await owner!.pool.query("SELECT (SELECT count(*) FROM scale_runtime.workflow_run WHERE state IN ('queued','leased'))::int active,(SELECT count(*) FROM scale_runtime.workflow_occurrence)::int occurrences,(SELECT count(*) FROM scale_runtime.audit_log)::int audits,(SELECT generation FROM scale_runtime.workflow_run WHERE run_id='failed-run') generation")).rows[0]
  const before=await snapshot();assert.equal(before.active,8)
  await assert.rejects(start("ninth-start"),e=>e instanceof FoundationError&&e.code==="workflow-budget")
  await assert.rejects(api.workflowControl(tenantId,subject,null,"resume",resume),e=>e instanceof FoundationError&&e.code==="workflow-budget")
  assert.deepEqual(await snapshot(),before,"Admission refusal must preserve the failed run, occurrence history and audit.")
  const queued=(await owner.pool.query("SELECT digest FROM scale_runtime.workflow_occurrence WHERE run_id='queued-0' ORDER BY sequence DESC LIMIT 1")).rows[0]
  await api.workflowControl(tenantId,subject,null,"cancel",{planId,runId:"queued-0",expectedOccurrenceDigest:queued.digest})
  const resumed=await api.workflowControl(tenantId,subject,null,"resume",resume);assert.equal(resumed.state,"queued");assert.equal(resumed.generation,1);assert.equal((await snapshot()).active,8)
  console.log(JSON.stringify({case:"workflow-resume-admission-bound",result:"passed",activeLimit:8,refusalAtomic:true,resumeAfterCapacityReleased:true}))
 }finally{await api?.close();await owner?.close();await dropLocalRehearsalDatabase(admin,database);await admin.end()}
})
