import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import { Pool } from "pg"
import { acquisitionDigest, type AcquisitionPlanControl } from "../src/pilot/acquisition-control"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { FoundationError } from "../src/foundation/canonical"

const enabled = process.env.ORPHIC_ACQUISITION_TEST === "true"
test("real acquisition capabilities reject malformed control/forged fences, serialize claimants and roll back control state when its audit fails", { skip: !enabled, timeout: 30000 }, async () => {
  const ownerUrl = process.env.CLOSURE_PG_URL; assert.ok(ownerUrl); assert.equal(new URL(ownerUrl).hostname,"127.0.0.1")
  const name=`orphic_acq_store_${randomBytes(6).toString("hex")}`,admin=new Pool({connectionString:ownerUrl}),url=new URL(ownerUrl);url.pathname=`/${name}`
  const apiUrl=new URL(url);apiUrl.username="pilot_api";apiUrl.password=process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
  let owner:PostgresComputeStore|null=null,api:PostgresComputeStore|null=null
  const tenantId="tenant-acq-store",subject="test-operator",service="acquisition-controller",planId="synthetic-huron-usgs"
  const reference={observationId:"synthetic-coordination-test-only",observationDigest:`sha256:${"a".repeat(64)}`}
  const control:AcquisitionPlanControl={contract:"pilot.acquisition-plan-control.v1",controllerServiceId:service,bounds:{maxPages:2,maxItems:8,maxBytes:65536,maxDurationMs:60000,maxAttempts:3},plan:{planId,enabled:false,sourceEnabled:true,mode:"incremental",intervalSeconds:1,source:{sourceId:"synthetic-usgs",adapterId:"synthetic.usgs-pages.v1",adapterVersion:"1",configurationDigest:acquisitionDigest({portfolio:planId}),parameters:{portfolio:planId}},cursorPolicy:{kind:"opaque",parameterName:"cursor",lookbackSeconds:0},sourceObservationIds:[reference.observationId]},sourceEvidence:[reference]}
  const draft=(value:unknown,expectedRevision:number)=>{const plan=(value as AcquisitionPlanControl).plan;return {planId,control:value,controlDigest:acquisitionDigest(value),bindingDigest:acquisitionDigest({planId:plan.planId,mode:plan.mode,source:plan.source,cursorPolicy:plan.cursorPolicy}),declaration:reference,expectedRevision}}
  const code=(expected:string)=>(error:unknown)=>error instanceof FoundationError&&error.code===expected
  try {
    await admin.query(`CREATE DATABASE ${name}`);owner=new PostgresComputeStore(url.href);await owner.install();api=new PostgresComputeStore(apiUrl.href)
    await owner.setQuota({tenantId,maxQueued:8,maxActive:2,maxPayloadBytes:65536})
    for(const malformed of [ {...control,bounds:{...control.bounds,maxPages:null}}, {...control,plan:{...control.plan,enabled:null}}, {...control,plan:{...control.plan,mode:null}}, {...control,sourceEvidence:[]}, {...control,plan:{...control.plan,source:{...control.plan.source,parameters:{portfolio:"uninstalled-portfolio"}}}} ]) await assert.rejects(api.acquisitionControl(tenantId,subject,null,"configure",draft(malformed,0)),code("acquisition-input"))
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.acquisition_plan_revision")).rows[0].n,0)
    await api.acquisitionControl(tenantId,subject,null,"configure",draft(control,0));control.plan.enabled=true
    await api.acquisitionControl(tenantId,subject,null,"configure",draft(control,1))
    assert.equal((await api.acquisitionControl(tenantId,subject,null,"configure",draft(control,1))).duplicate,true,"A lost current revision reply can be recovered idempotently.")
    const nullOperation={operation:null,revision:2,runId:null,status:"configured"}
    assert.equal((await owner.pool.query("SELECT scale_runtime.valid_acquisition_audit_v1($1,$2,'acquisition.unknown',$3,'succeeded',$4::jsonb) allowed",[tenantId,subject,`acquisition/plans/${planId}`,JSON.stringify(nullOperation)])).rows[0].allowed,false)
    const permission=(e:unknown)=>Boolean(e&&typeof e==="object"&&"code"in e&&e.code==="42501")
    await assert.rejects(api.recordAudit({tenantId,actorId:subject,serviceId:"pilot-api",action:"acquisition.unknown",resource:`acquisition/plans/${planId}`,outcome:"succeeded",detail:nullOperation}),permission)

    const attempts=await Promise.allSettled(["left","right"].map(side=>api!.acquisitionControl(tenantId,"test-controller",service,"claim",{planId,runId:`acq-run-${side}`,leaseToken:(side==="left"?"a":"b").repeat(64)})))
    for(const attempt of attempts)if(attempt.status==="rejected")throw attempt.reason
    const claims=attempts.filter((attempt):attempt is PromiseFulfilledResult<Record<string,unknown>>=>attempt.status==="fulfilled").map(attempt=>attempt.value)
    assert.equal(claims.filter(value=>value.claimed).length,1)
    const active=claims.find(value=>value.claimed)!;const lease=active.lease as {runId:string;attempt:number;revision:number;leaseToken:string}
    await assert.rejects(api.acquisitionControl(tenantId,subject,"wrong-controller","heartbeat",{planId,lease}),code("acquisition-forbidden"))
    await assert.rejects(api.acquisitionControl(tenantId,subject,service,"heartbeat",{planId,lease:{...lease,leaseToken:"c".repeat(64)}}),code("acquisition-stale-lease"))
    await assert.rejects(api.acquisitionControl(tenantId,subject,service,"complete",{planId,lease,installationEvidence:reference}),code("acquisition-pending"))
    await assert.rejects(api.acquisitionControl(tenantId,subject,service,"fail",{planId,lease,errorCode:"transport",retryable:true,delayMs:999999}),code("acquisition-input"))
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.acquisition_checkpoint")).rows[0].n,0)
    const before=(await owner.pool.query("SELECT (SELECT count(*) FROM scale_runtime.acquisition_plan_revision)::int revisions,(SELECT count(*) FROM scale_runtime.audit_log)::int audits")).rows[0]
    await owner.pool.query("CREATE FUNCTION public.reject_acquisition_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='acquisition.configure' THEN RAISE EXCEPTION 'fixture-audit-rejected'; END IF; RETURN NEW; END$$;CREATE TRIGGER reject_acquisition_audit BEFORE INSERT ON scale_runtime.audit_log FOR EACH ROW EXECUTE FUNCTION public.reject_acquisition_audit()")
    control.plan.enabled=false
    await assert.rejects(api.acquisitionControl(tenantId,subject,null,"configure",draft(control,2)),/fixture-audit-rejected/)
    assert.deepEqual((await owner.pool.query("SELECT (SELECT count(*) FROM scale_runtime.acquisition_plan_revision)::int revisions,(SELECT count(*) FROM scale_runtime.audit_log)::int audits")).rows[0],before)
    assert.equal((await owner.pool.query("SELECT state FROM scale_runtime.acquisition_run")).rows[0].state,"leased","The failed audit must roll back revision fencing too.")
    await owner.pool.query("DROP TRIGGER reject_acquisition_audit ON scale_runtime.audit_log;DROP FUNCTION public.reject_acquisition_audit()")
    await api.acquisitionControl(tenantId,subject,null,"configure",draft(control,2))
    await assert.rejects(api.acquisitionControl(tenantId,subject,service,"heartbeat",{planId,lease}),code("acquisition-stale-lease"))
    assert.equal((await api.acquisitionControl(tenantId,subject,service,"claim",{planId,runId:"acq-run-disabled",leaseToken:"d".repeat(64)})).claimed,false)
    for(const role of ["pilot_worker_node","pilot_reviewer","pilot_metrics","pilot_publisher"]) assert.equal((await owner.pool.query("SELECT has_function_privilege($1,'scale_runtime.api_acquisition_control_v1(text,text,text,text,jsonb)','EXECUTE') allowed",[role])).rows[0].allowed,false)
    for(const signature of ["scale_runtime.acquisition_status_value_v1(text,text)","scale_runtime.valid_acquisition_audit_v1(text,text,text,text,text,jsonb)","scale_runtime.valid_acquisition_read_v1(text,text,text,text,text,integer)"]) assert.equal((await owner.pool.query("SELECT has_function_privilege('pilot_api',$1,'EXECUTE') allowed",[signature])).rows[0].allowed,false)
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='scale_runtime' AND c.relname LIKE 'acquisition_%' AND c.relkind='r' AND c.relrowsecurity")).rows[0].n,4)
  } catch(error) { console.error("acquisition-store-test-error",error instanceof Error?error.stack:String(error));throw error
  } finally {
    await api?.close();await owner?.close();await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1",[name])).rowCount,0);await admin.end()
  }
})
