/** Closed mass and abstract corridor workflows share the existing coordination authority. */
export function workflowSchemaSql(s:string):string {
 if(s!=="scale_runtime")throw Error("Unexpected workflow schema.")
 return `
CREATE TABLE IF NOT EXISTS ${s}.workflow_definition_revision (
 tenant_id text NOT NULL REFERENCES ${s}.tenant_quota(tenant_id),plan_id text NOT NULL,revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1024),
 definition jsonb NOT NULL,digest text NOT NULL CHECK(digest~'^sha256:[a-f0-9]{64}$'),declaration jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),created_by text NOT NULL,PRIMARY KEY(tenant_id,plan_id,revision)
);
CREATE TABLE IF NOT EXISTS ${s}.workflow_run (
 tenant_id text NOT NULL,plan_id text NOT NULL,run_id text NOT NULL,revision integer NOT NULL,idempotency_key text NOT NULL,
 state text NOT NULL CHECK(state IN ('queued','leased','succeeded','held','failed','cancelled')),
 attempt integer NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 5),generation integer NOT NULL DEFAULT 0 CHECK(generation BETWEEN 0 AND 3),
 owner_id text,lease_token text,lease_until timestamptz,deadline_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,run_id),UNIQUE(tenant_id,idempotency_key),FOREIGN KEY(tenant_id,plan_id,revision) REFERENCES ${s}.workflow_definition_revision(tenant_id,plan_id,revision)
);
CREATE INDEX IF NOT EXISTS workflow_run_plan ON ${s}.workflow_run(tenant_id,plan_id,created_at DESC);
CREATE TABLE IF NOT EXISTS ${s}.workflow_step (
 tenant_id text NOT NULL,run_id text NOT NULL,step_index integer NOT NULL CHECK(step_index IN (0,1,2,3)),generation integer NOT NULL CHECK(generation BETWEEN 0 AND 3),
 stage text NOT NULL CHECK(stage IN ('ENQUEUED','COMPLETED','FAILED')),job_id text NOT NULL REFERENCES ${s}.compute_job(id),body jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(tenant_id,run_id,step_index,generation,stage),FOREIGN KEY(tenant_id,run_id) REFERENCES ${s}.workflow_run(tenant_id,run_id)
);
ALTER TABLE ${s}.workflow_step DROP CONSTRAINT IF EXISTS workflow_step_step_index_check;
ALTER TABLE ${s}.workflow_step ADD CONSTRAINT workflow_step_step_index_check CHECK(step_index IN (0,1,2,3));
CREATE TABLE IF NOT EXISTS ${s}.workflow_occurrence (
 tenant_id text NOT NULL,run_id text NOT NULL,sequence integer NOT NULL CHECK(sequence BETWEEN 1 AND 32),kind text NOT NULL,
 value jsonb NOT NULL,digest text NOT NULL CHECK(digest~'^sha256:[a-f0-9]{64}$'),recorded_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,run_id,sequence),UNIQUE(tenant_id,run_id,digest),FOREIGN KEY(tenant_id,run_id) REFERENCES ${s}.workflow_run(tenant_id,run_id)
);
DO $workflow_policies$ DECLARE n text;BEGIN
 FOREACH n IN ARRAY ARRAY['workflow_definition_revision','workflow_run','workflow_step','workflow_occurrence'] LOOP
  EXECUTE format('ALTER TABLE ${s}.%I ENABLE ROW LEVEL SECURITY',n);
  IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='${s}' AND tablename=n AND policyname=n||'_tenant') THEN
   EXECUTE format('CREATE POLICY %I ON ${s}.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),''''))',n||'_tenant',n);
  END IF;
 END LOOP;
END $workflow_policies$;
CREATE OR REPLACE FUNCTION ${s}.workflow_append_occurrence_v1(t text,r text,k text,b jsonb,e jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $workflow_occurrence$
DECLARE owner_name text;prior ${s}.workflow_occurrence%ROWTYPE;n integer;v jsonb;h text;at_value timestamptz;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
 IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api',owner_name) OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t THEN RAISE EXCEPTION 'Workflow occurrence session denied.' USING ERRCODE='42501';END IF;
 IF k NOT IN ('STARTED','COMPLETED','HELD','FAILED','RESUMED','CANCELLED','YIELDED') OR b IS NULL OR jsonb_typeof(b)<>'object' OR octet_length(b::text)>32768 OR e IS NULL OR jsonb_typeof(e)<>'array' THEN RAISE EXCEPTION 'Invalid workflow occurrence.' USING ERRCODE='22023';END IF;
 SELECT * INTO prior FROM ${s}.workflow_occurrence WHERE tenant_id=t AND run_id=r ORDER BY sequence DESC LIMIT 1;
 n:=COALESCE(prior.sequence,0)+1;IF n>32 THEN RAISE EXCEPTION 'Workflow occurrence history bound reached.' USING ERRCODE='P1613';END IF;
 at_value:=date_trunc('milliseconds',clock_timestamp());IF prior.recorded_at>at_value THEN RAISE EXCEPTION 'Workflow recording clock regressed.' USING ERRCODE='P1614';END IF;
 v:=jsonb_build_object('contract','pilot.workflow-occurrence.v1','tenantId',t,'runId',r,'sequence',n,'kind',k,'body',b,'causalEvidence',e,'previousDigest',prior.digest,'recordedAt',to_char(at_value AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'standing','UNADMITTED','authoritative',false,'physicalCompatibilityEstablished',false,'executionAuthorized',false);
 h:='sha256:'||${s}.product_hash_v1(v);v:=v||jsonb_build_object('contentDigest',h);
 INSERT INTO ${s}.workflow_occurrence(tenant_id,run_id,sequence,kind,value,digest,recorded_at) VALUES(t,r,n,k,v,h,at_value);
 RETURN v;
END $workflow_occurrence$;
CREATE OR REPLACE FUNCTION ${s}.workflow_status_value_v1(t text,m text,i text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $workflow_status$
 SELECT CASE WHEN m='plan' THEN
 (SELECT jsonb_build_object('contract','pilot.workflow-plan-status.v1','tenantId',t,'planId',i,'revision',d.revision,'definition',d.definition,'definitionDigest',d.digest,'declaration',d.declaration,
 'runHistoryLimit',16,'totalRunCount',(SELECT count(*) FROM ${s}.workflow_run r WHERE r.tenant_id=t AND r.plan_id=i),
 'runs',COALESCE((SELECT jsonb_agg(v ORDER BY created_at DESC,run_id) FROM (SELECT r.created_at,r.run_id,jsonb_build_object('runId',r.run_id,'revision',r.revision,'state',r.state,'attempt',r.attempt,'generation',r.generation,'createdAt',r.created_at,'updatedAt',r.updated_at) v FROM ${s}.workflow_run r WHERE r.tenant_id=t AND r.plan_id=i ORDER BY r.created_at DESC,r.run_id LIMIT 16) q),'[]'::jsonb),'standing','UNADMITTED','authoritative',false,'executionAuthorized',false)
 FROM ${s}.workflow_definition_revision d WHERE d.tenant_id=t AND d.plan_id=i ORDER BY d.revision DESC LIMIT 1)
 ELSE
 (SELECT jsonb_build_object('contract','pilot.workflow-run-status.v1','tenantId',t,'planId',r.plan_id,'runId',r.run_id,
 'definition',jsonb_build_object('revision',d.revision,'value',d.definition,'contentDigest',d.digest,'declaration',d.declaration),
 'currentControl',(SELECT jsonb_build_object('revision',c.revision,'enabled',c.definition->'enabled','controllerServiceId',c.definition->'controllerServiceId') FROM ${s}.workflow_definition_revision c WHERE c.tenant_id=t AND c.plan_id=r.plan_id ORDER BY revision DESC LIMIT 1),
 'run',jsonb_build_object('runId',r.run_id,'revision',r.revision,'state',r.state,'attempt',r.attempt,'generation',r.generation,'createdAt',r.created_at,'updatedAt',r.updated_at,'deadlineAt',r.deadline_at,'leaseUntil',r.lease_until),
 'steps',COALESCE((SELECT jsonb_agg(jsonb_build_object('index',x.step_index,'generation',x.generation,'stage',x.stage,'body',x.body) ORDER BY x.step_index,x.generation,x.recorded_at,x.stage) FROM ${s}.workflow_step x WHERE x.tenant_id=t AND x.run_id=r.run_id),'[]'::jsonb),
 'childJobs',COALESCE((SELECT jsonb_agg(jsonb_build_object('jobId',j.id,'index',j.payload->'_workflow'->'index','generation',j.payload->'_workflow'->'generation','state',j.state,'attempt',j.attempt,'inputDigest',j.input_digest,'outputDigest',j.output_digest,
 'acceptance',CASE WHEN EXISTS(SELECT 1 FROM ${s}.workflow_step accepted WHERE accepted.tenant_id=t AND accepted.run_id=r.run_id AND accepted.job_id=j.id AND accepted.stage='COMPLETED') THEN 'ACCEPTED_CHILD' ELSE 'UNACCEPTED' END,
 'statusRead',jsonb_build_object('kind','compute','jobId',j.id,'include','status')) ORDER BY j.payload->'_workflow'->>'index',j.payload->'_workflow'->>'generation',j.id) FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.payload->'_workflow'->>'runId'=r.run_id AND j.payload->'_workflow'->>'definitionDigest'=d.digest),'[]'::jsonb),
 'occurrences',COALESCE((SELECT jsonb_agg(x.value ORDER BY x.sequence) FROM ${s}.workflow_occurrence x WHERE x.tenant_id=t AND x.run_id=r.run_id),'[]'::jsonb),'standing','UNADMITTED','authoritative',false,'physicalCompatibilityEstablished',false,'executionAuthorized',false)
 FROM ${s}.workflow_run r JOIN ${s}.workflow_definition_revision d ON d.tenant_id=r.tenant_id AND d.plan_id=r.plan_id AND d.revision=r.revision WHERE r.tenant_id=t AND r.run_id=i) END
$workflow_status$;
CREATE OR REPLACE FUNCTION ${s}.valid_workflow_read_v1(t text,p text,r text,d text,n integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $workflow_read$
 SELECT COALESCE(p='workflow-inspection' AND n=1 AND (
 (r~'^workflows/plans/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' AND d=${s}.product_hash_v1(${s}.workflow_status_value_v1(t,'plan',substring(r FROM char_length('workflows/plans/')+1))))
 OR(r~'^workflows/runs/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' AND d=${s}.product_hash_v1(${s}.workflow_status_value_v1(t,'run',substring(r FROM char_length('workflows/runs/')+1))))),false)
$workflow_read$;
CREATE OR REPLACE FUNCTION ${s}.valid_workflow_audit_v1(t text,u text,a text,r text,o text,v jsonb)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $workflow_audit$
 SELECT COALESCE((a='workflow.read' AND o='allowed' AND ${s}.product_keys_v1(v,ARRAY['readReceiptHash','resultDigest']) AND EXISTS(SELECT 1 FROM ${s}.read_receipt x WHERE x.tenant_id=t AND x.subject=u AND x.resource=r AND x.purpose='workflow-inspection' AND x.surface='api' AND x.decision='ALLOWED' AND x.receipt_hash=v->>'readReceiptHash' AND x.result_digest=v->>'resultDigest'))
 OR(a='workflow.'||(v->>'operation') AND o='succeeded' AND ${s}.product_keys_v1(v,ARRAY['operation','planId','revision','runId','status'])
 AND v->>'operation' IN ('configure','start','claim','heartbeat','enqueue-step','complete-step','fail-step','fail-run','finish','resume','cancel','yield')
 AND r='workflows/plans/'||(v->>'planId') AND EXISTS(SELECT 1 FROM ${s}.workflow_definition_revision d WHERE d.tenant_id=t AND d.plan_id=v->>'planId' AND d.revision=(v->>'revision')::integer)
 AND(v->>'runId' IS NULL OR EXISTS(SELECT 1 FROM ${s}.workflow_run x WHERE x.tenant_id=t AND x.plan_id=v->>'planId' AND x.run_id=v->>'runId'))),false)
$workflow_audit$;
CREATE OR REPLACE FUNCTION ${s}.api_workflow_control_v1(t text,u text,service text,op text,v jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $workflow_control$
DECLARE owner_name text;p text;d ${s}.workflow_definition_revision%ROWTYPE;w ${s}.workflow_run%ROWTYPE;prior_w ${s}.workflow_run%ROWTYPE;
 step ${s}.workflow_step%ROWTYPE;previous_step ${s}.workflow_step%ROWTYPE;existing_step ${s}.workflow_step%ROWTYPE;latest ${s}.workflow_occurrence%ROWTYPE;
 now_at timestamptz;result jsonb;record_value jsonb;definition_value jsonb;ref_value jsonb;occurrence_value jsonb;rev integer;idx integer;g integer;key_value text;state_value text;
 receipt record;audit_record record;h text;read_mode text;read_id text;field record;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
 IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api',owner_name) OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t THEN RAISE EXCEPTION 'Workflow session denied.' USING ERRCODE='42501';END IF;
 IF t IS NULL OR t!~'^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR u IS NULL OR length(u) NOT BETWEEN 1 AND 256 OR u~'[[:cntrl:]]'
 OR(service IS NOT NULL AND service!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$') OR op IS NULL OR op NOT IN ('configure','start','status','definition','claim','inspect','heartbeat','enqueue-step','complete-step','fail-step','fail-run','finish','resume','cancel','yield')
 OR v IS NULL OR jsonb_typeof(v)<>'object' OR octet_length(v::text)>131072 THEN RAISE EXCEPTION 'Invalid workflow input.' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('workflow:global'));PERFORM pg_advisory_xact_lock(hashtext('workflow:tenant:'||t));
 IF op='status' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['id','mode','planId']) OR COALESCE(v->>'mode','') NOT IN ('plan','run') OR COALESCE(v->>'id','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN RAISE EXCEPTION 'Invalid workflow read.' USING ERRCODE='22023';END IF;
  read_mode:=v->>'mode';read_id:=v->>'id';
  p:=v->>'planId';IF(read_mode='plan' AND p<>read_id) OR(read_mode='run' AND NOT EXISTS(SELECT 1 FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p AND run_id=read_id)) THEN RAISE EXCEPTION 'Workflow scoped read not found.' USING ERRCODE='P1604';END IF;
 ELSE p:=v->>'planId';END IF;
 IF p IS NULL OR p!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN RAISE EXCEPTION 'Workflow plan not found.' USING ERRCODE='P1604';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('workflow:plan:'||t||':'||p));now_at:=date_trunc('milliseconds',clock_timestamp());
 SELECT * INTO d FROM ${s}.workflow_definition_revision x WHERE x.tenant_id=t AND x.plan_id=p ORDER BY revision DESC LIMIT 1;
 rev:=COALESCE(d.revision,0);
 IF op='configure' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['declaration','definition','definitionDigest','expectedRevision','planId']) OR jsonb_typeof(v->'expectedRevision') IS DISTINCT FROM 'number' OR (v->'expectedRevision')::text!~'^[0-9]{1,4}$' THEN RAISE EXCEPTION 'Invalid workflow definition revision.' USING ERRCODE='22023';END IF;
  definition_value:=v->'definition';
  IF definition_value->>'workflow'='abstract-corridor-assessment.v1' THEN
   IF NOT ${s}.product_keys_v1(definition_value,ARRAY['acquisition','bounds','contract','controllerServiceId','enabled','implementations','mapping','planId','scenario','sourceEvidence','workflow'])
    OR definition_value->>'contract' IS DISTINCT FROM 'pilot.durable-workflow-definition.v1' OR definition_value->>'planId' IS DISTINCT FROM p
    OR jsonb_typeof(definition_value->'enabled') IS DISTINCT FROM 'boolean' OR COALESCE(definition_value->>'controllerServiceId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR v->>'definitionDigest' IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(definition_value)
    OR NOT ${s}.product_keys_v1(definition_value->'bounds',ARRAY['maxChildJobs','maxComputeAttempts','maxDurationMs','maxLeaseAttempts','maxResumes','peakMemoryMiB','reservedCpuMillis'])
    OR EXISTS(SELECT 1 FROM jsonb_each(definition_value->'bounds') x WHERE jsonb_typeof(x.value)<>'number' OR x.value::text!~'^[0-9]{1,9}$')
    OR (definition_value->'bounds'->>'maxLeaseAttempts')::integer NOT BETWEEN 1 AND 5
    OR (definition_value->'bounds'->>'maxDurationMs')::integer NOT BETWEEN 90000 AND 900000
    OR definition_value->'bounds'->>'maxResumes' IS DISTINCT FROM '1' OR definition_value->'bounds'->>'maxChildJobs' IS DISTINCT FROM '5' OR definition_value->'bounds'->>'maxComputeAttempts' IS DISTINCT FROM '15'
    OR jsonb_typeof(definition_value->'sourceEvidence') IS DISTINCT FROM 'array' OR jsonb_typeof(definition_value->'implementations') IS DISTINCT FROM 'array' OR jsonb_array_length(definition_value->'implementations')<>4
    OR NOT ${s}.product_keys_v1(v->'declaration',ARRAY['observationDigest','observationId']) OR COALESCE(v->'declaration'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$'
   THEN RAISE EXCEPTION 'Invalid closed corridor definition.' USING ERRCODE='22023';END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(definition_value->'implementations') WITH ORDINALITY b(value,n)
    WHERE NOT ${s}.product_keys_v1(b.value,ARRAY['id','imageDigest','resources','runtime','specDigest','version'])
    OR b.value->>'id' IS DISTINCT FROM (ARRAY['spatial.rtree','projection.corridor-delay.julia','routing.vehicle-routing','routing.vehicle-routing'])[b.n::integer]
    OR b.value->>'version' IS DISTINCT FROM (ARRAY['spatial.rtree.v1','projection.corridor-delay.julia.v1','routing.vehicle-routing.v1','routing.vehicle-routing.v1'])[b.n::integer]
    OR b.value->>'runtime' IS DISTINCT FROM (ARRAY['rust','julia','node','node'])[b.n::integer]
    OR NOT EXISTS(SELECT 1 FROM ${s}.transformation_contract c WHERE c.contract_id=b.value->>'id' AND c.contract_version=b.value->>'version' AND c.spec_digest=b.value->>'specDigest'
     AND c.spec->>'imageDigest'=b.value->>'imageDigest' AND c.spec->'resources'=b.value->'resources' AND c.spec->'resources'->>'gpuCount'='0' AND c.spec->>'network'='none'))
    OR (definition_value->'bounds'->>'reservedCpuMillis')::bigint IS DISTINCT FROM (SELECT 3*(sum((x->'resources'->>'cpuMillis')::bigint)+max((x->'resources'->>'cpuMillis')::bigint)) FROM jsonb_array_elements(definition_value->'implementations') x)
    OR (definition_value->'bounds'->>'peakMemoryMiB')::bigint IS DISTINCT FROM (SELECT 2*max((x->'resources'->>'memoryMiB')::bigint) FROM jsonb_array_elements(definition_value->'implementations') x)
   THEN RAISE EXCEPTION 'Unregistered corridor implementation or resource reservation.' USING ERRCODE='P1602';END IF;
   IF NOT ${s}.product_keys_v1(definition_value->'scenario',ARRAY['observationDigest','observationId'])
    OR NOT(definition_value->'sourceEvidence' @> jsonb_build_array(definition_value->'scenario'))
    OR(definition_value->'mapping'<>'null'::jsonb AND (NOT ${s}.product_keys_v1(definition_value->'mapping',ARRAY['observationDigest','observationId']) OR NOT(definition_value->'sourceEvidence' @> jsonb_build_array(definition_value->'mapping'))))
    OR(definition_value->'acquisition'<>'null'::jsonb AND (NOT ${s}.product_keys_v1(definition_value->'acquisition',ARRAY['checkpointDigest','planId','revision','runId']) OR NOT EXISTS(
     SELECT 1 FROM ${s}.acquisition_checkpoint a WHERE a.tenant_id=t AND a.plan_id=definition_value->'acquisition'->>'planId' AND a.digest=definition_value->'acquisition'->>'checkpointDigest'
     AND a.value->>'runId'=definition_value->'acquisition'->>'runId' AND a.value->'revision'=definition_value->'acquisition'->'revision')))
   THEN RAISE EXCEPTION 'Corridor scenario/mapping/acquisition custody differs.' USING ERRCODE='P1602';END IF;
  ELSE
  IF NOT ${s}.product_keys_v1(definition_value,ARRAY['bounds','calibration','contract','controllerServiceId','enabled','measurementSemantics','model','planId','sourceEvidence','workflow'])
   OR definition_value->>'contract' IS DISTINCT FROM 'pilot.durable-workflow-definition.v1' OR definition_value->>'workflow' IS DISTINCT FROM 'calibrated-mass.v1'
   OR definition_value->>'planId' IS DISTINCT FROM p OR jsonb_typeof(definition_value->'enabled') IS DISTINCT FROM 'boolean'
   OR COALESCE(definition_value->>'controllerServiceId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
   OR v->>'definitionDigest' IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(definition_value)
   OR NOT ${s}.product_keys_v1(definition_value->'bounds',ARRAY['maxDurationMs','maxLeaseAttempts','maxResumes'])
   OR EXISTS(SELECT 1 FROM jsonb_each(definition_value->'bounds') x WHERE jsonb_typeof(x.value)<>'number' OR x.value::text!~'^[0-9]{1,6}$')
   OR (definition_value->'bounds'->>'maxLeaseAttempts')::integer NOT BETWEEN 1 AND 5 OR (definition_value->'bounds'->>'maxResumes')::integer NOT BETWEEN 0 AND 3 OR (definition_value->'bounds'->>'maxDurationMs')::integer NOT BETWEEN 5000 AND 900000
   OR jsonb_typeof(definition_value->'measurementSemantics') IS DISTINCT FROM 'object' OR jsonb_typeof(definition_value->'model') IS DISTINCT FROM 'object'
   OR jsonb_typeof(definition_value->'calibration') NOT IN ('object','null') OR jsonb_typeof(definition_value->'sourceEvidence') IS DISTINCT FROM 'array'
   OR NOT ${s}.product_keys_v1(v->'declaration',ARRAY['observationDigest','observationId']) OR COALESCE(v->'declaration'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'Invalid workflow definition binding.' USING ERRCODE='22023';END IF;
  END IF;
  IF jsonb_array_length(definition_value->'sourceEvidence') NOT BETWEEN 1 AND 16 OR EXISTS(SELECT 1 FROM jsonb_array_elements(definition_value->'sourceEvidence') x WHERE NOT ${s}.product_keys_v1(x,ARRAY['observationDigest','observationId']) OR COALESCE(x->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' OR COALESCE(x->>'observationId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$') THEN RAISE EXCEPTION 'Invalid workflow sources.' USING ERRCODE='22023';END IF;
  IF rev>0 AND d.digest=v->>'definitionDigest' AND d.declaration=v->'declaration' THEN RETURN jsonb_build_object('duplicate',true,'revision',d.revision,'definitionDigest',d.digest);END IF;
  IF (v->>'expectedRevision')::integer<>rev THEN RAISE EXCEPTION 'Workflow revision changed.' USING ERRCODE='P1601';END IF;
  IF rev=0 AND definition_value->'enabled'<>'false'::jsonb THEN RAISE EXCEPTION 'A workflow starts disabled.' USING ERRCODE='22023';END IF;
  IF rev>=1024 OR(rev=0 AND(SELECT count(DISTINCT plan_id) FROM ${s}.workflow_definition_revision WHERE tenant_id=t)>=64) THEN RAISE EXCEPTION 'Workflow plan history bound reached.' USING ERRCODE='P1613';END IF;
  INSERT INTO ${s}.workflow_definition_revision(tenant_id,plan_id,revision,definition,digest,declaration,recorded_at,created_by) VALUES(t,p,rev+1,definition_value,v->>'definitionDigest',v->'declaration',now_at,u) RETURNING * INTO d;
  FOR w IN SELECT * FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p AND state IN ('queued','leased') FOR UPDATE LOOP
   UPDATE ${s}.workflow_run SET state='cancelled',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id;
   PERFORM ${s}.workflow_append_occurrence_v1(t,w.run_id,'CANCELLED',jsonb_build_object('reason','definition-revised','previousRevision',w.revision,'currentRevision',d.revision),jsonb_build_array(d.declaration));
  END LOOP;
  w:=NULL;result:=jsonb_build_object('duplicate',false,'revision',d.revision,'definitionDigest',d.digest);
 ELSIF rev=0 THEN RAISE EXCEPTION 'Workflow plan not found.' USING ERRCODE='P1604';
 ELSIF op='definition' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['planId']) THEN RAISE EXCEPTION 'Invalid workflow definition access.' USING ERRCODE='22023';END IF;
  RETURN jsonb_build_object('definition',d.definition,'definitionDigest',d.digest,'revision',d.revision,'declaration',d.declaration);
 ELSIF op='status' THEN
  IF service IS NOT NULL AND service IS DISTINCT FROM d.definition->>'controllerServiceId' THEN RAISE EXCEPTION 'Workflow controller read identity was rotated.' USING ERRCODE='42501';END IF;
  result:=${s}.workflow_status_value_v1(t,read_mode,read_id);IF result IS NULL THEN RAISE EXCEPTION 'Workflow run not found.' USING ERRCODE='P1604';END IF;
  h:=${s}.product_hash_v1(result);SELECT * INTO receipt FROM ${s}.record_read_receipt_v1(t,u,'api','workflow-inspection','workflows/'||CASE WHEN read_mode='plan' THEN 'plans/' ELSE 'runs/' END||read_id,'ALLOWED',h,1,NULL);
  SELECT * INTO audit_record FROM ${s}.api_append_audit_v1(t,u,'pilot-api','workflow.read','workflows/'||CASE WHEN read_mode='plan' THEN 'plans/' ELSE 'runs/' END||read_id,'allowed',jsonb_build_object('readReceiptHash',receipt.receipt_hash,'resultDigest',h),NULL);
  RETURN jsonb_build_object('value',result,'readReceiptHash',receipt.receipt_hash,'resultDigest',h,'auditEventHash',audit_record.event_hash);
 ELSIF op='start' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['expectedDefinitionDigest','expectedRevision','idempotencyKey','planId','runId']) OR COALESCE(v->>'runId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' OR COALESCE(v->>'expectedDefinitionDigest','')!~'^sha256:[a-f0-9]{64}$' OR COALESCE(v->>'idempotencyKey','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' OR jsonb_typeof(v->'expectedRevision') IS DISTINCT FROM 'number' OR (v->'expectedRevision')::text!~'^[1-9][0-9]{0,3}$' THEN RAISE EXCEPTION 'Invalid workflow start.' USING ERRCODE='22023';END IF;
  SELECT * INTO w FROM ${s}.workflow_run WHERE tenant_id=t AND idempotency_key=v->>'idempotencyKey';
  IF FOUND THEN IF w.plan_id<>p OR w.revision<>(v->>'expectedRevision')::integer OR NOT EXISTS(SELECT 1 FROM ${s}.workflow_definition_revision x WHERE x.tenant_id=t AND x.plan_id=p AND x.revision=w.revision AND x.digest=v->>'expectedDefinitionDigest') THEN RAISE EXCEPTION 'Workflow idempotency binding differs.' USING ERRCODE='P1602';END IF;RETURN jsonb_build_object('duplicate',true,'runId',w.run_id,'state',w.state);END IF;
  IF (v->>'expectedRevision')::integer<>d.revision OR d.digest IS DISTINCT FROM v->>'expectedDefinitionDigest' OR d.definition->'enabled'<>'true'::jsonb THEN RAISE EXCEPTION 'Workflow is revised or disabled.' USING ERRCODE='P1601';END IF;
  IF(SELECT count(*) FROM ${s}.workflow_run WHERE tenant_id=t AND state IN ('queued','leased'))>=8 OR(SELECT count(*) FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p)>=1024 THEN RAISE EXCEPTION 'Workflow admission bound reached.' USING ERRCODE='P1613';END IF;
  INSERT INTO ${s}.workflow_run(tenant_id,plan_id,run_id,revision,idempotency_key,state,deadline_at,created_at,updated_at) VALUES(t,p,v->>'runId',d.revision,v->>'idempotencyKey','queued',now_at+make_interval(secs=>(d.definition->'bounds'->>'maxDurationMs')::double precision/1000),now_at,now_at) RETURNING * INTO w;
  occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'STARTED',jsonb_build_object('workflow',d.definition->>'workflow','definitionDigest',d.digest,'revision',d.revision),jsonb_build_array(d.declaration));
  result:=jsonb_build_object('duplicate',false,'runId',w.run_id,'state',w.state,'occurrence',occurrence_value);
 ELSIF op IN ('resume','cancel') THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['expectedOccurrenceDigest','planId','runId']) OR COALESCE(v->>'runId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' OR COALESCE(v->>'expectedOccurrenceDigest','')!~'^sha256:[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid workflow transition.' USING ERRCODE='22023';END IF;
  SELECT * INTO w FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p AND run_id=v->>'runId' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workflow run not found.' USING ERRCODE='P1604';END IF;
  SELECT * INTO latest FROM ${s}.workflow_occurrence WHERE tenant_id=t AND run_id=w.run_id ORDER BY sequence DESC LIMIT 1;
  IF latest.digest IS DISTINCT FROM v->>'expectedOccurrenceDigest' OR w.revision<>d.revision THEN RAISE EXCEPTION 'Workflow occurrence or definition changed.' USING ERRCODE='P1601';END IF;
  IF op='resume' THEN
   IF w.state<>'failed' OR w.generation>=(d.definition->'bounds'->>'maxResumes')::integer OR d.definition->'enabled'<>'true'::jsonb THEN RAISE EXCEPTION 'This workflow cannot resume unchanged.' USING ERRCODE='P1605';END IF;
   IF(SELECT count(*) FROM ${s}.workflow_run WHERE tenant_id=t AND state IN ('queued','leased'))>=8 THEN RAISE EXCEPTION 'Workflow admission bound reached.' USING ERRCODE='P1613';END IF;
   IF d.definition->>'workflow'='abstract-corridor-assessment.v1' AND w.deadline_at<=now_at THEN RAISE EXCEPTION 'The absolute corridor deadline cannot reset on resume.' USING ERRCODE='P1605';END IF;
   UPDATE ${s}.workflow_run SET state='queued',generation=generation+1,attempt=0,owner_id=NULL,lease_token=NULL,lease_until=NULL,deadline_at=CASE WHEN d.definition->>'workflow'='abstract-corridor-assessment.v1' THEN deadline_at ELSE now_at+make_interval(secs=>(d.definition->'bounds'->>'maxDurationMs')::double precision/1000) END,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
   occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'RESUMED',jsonb_build_object('previousOccurrenceDigest',latest.digest,'generation',w.generation,'successfulStepsReused',true),jsonb_build_array(d.declaration));
  ELSE
   IF w.state NOT IN ('queued','leased') THEN RAISE EXCEPTION 'A terminal workflow cannot be cancelled.' USING ERRCODE='P1605';END IF;
   UPDATE ${s}.workflow_run SET state='cancelled',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
   occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'CANCELLED',jsonb_build_object('previousOccurrenceDigest',latest.digest,'reason','explicit-operator-cancellation'),jsonb_build_array(d.declaration));
  END IF;
  result:=jsonb_build_object('runId',w.run_id,'state',w.state,'generation',w.generation,'occurrence',occurrence_value);
 ELSE
  IF service IS NULL OR service IS DISTINCT FROM d.definition->>'controllerServiceId' THEN RAISE EXCEPTION 'Workflow controller identity differs.' USING ERRCODE='42501';END IF;
  IF op='claim' THEN
   IF NOT ${s}.product_keys_v1(v,ARRAY['leaseToken','planId']) OR COALESCE(v->>'leaseToken','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid workflow claim.' USING ERRCODE='22023';END IF;
   IF d.definition->'enabled'<>'true'::jsonb THEN RETURN jsonb_build_object('claimed',false,'reason','disabled');END IF;
   SELECT * INTO w FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p AND revision=d.revision AND(state='queued' OR state='leased' AND lease_until<=now_at) ORDER BY created_at,run_id LIMIT 1 FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false,'reason','no-due-workflow');END IF;
   IF w.attempt>=(d.definition->'bounds'->>'maxLeaseAttempts')::integer OR w.deadline_at<=now_at THEN
    UPDATE ${s}.workflow_run SET state='failed',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
    occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'FAILED',jsonb_build_object('reason','lease-or-duration-budget-exhausted','completedStepHistoryPreserved',true),jsonb_build_array(d.declaration));
   ELSE
    IF(SELECT count(*) FROM ${s}.workflow_run WHERE state='leased' AND lease_until>now_at)>=8 OR(SELECT count(*) FROM ${s}.workflow_run WHERE tenant_id=t AND state='leased' AND lease_until>now_at)>=1 THEN RETURN jsonb_build_object('claimed',false,'reason','backpressure');END IF;
    UPDATE ${s}.workflow_run SET state='leased',attempt=attempt+1,owner_id=service,lease_token=v->>'leaseToken',lease_until=LEAST(now_at+interval '60 seconds',deadline_at),updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
   END IF;
  ELSE
   IF NOT ${s}.product_keys_v1(v->'lease',ARRAY['attempt','leaseToken','revision','runId']) OR jsonb_typeof(v->'lease'->'attempt') IS DISTINCT FROM 'number' OR (v->'lease'->'attempt')::text!~'^[1-5]$' OR jsonb_typeof(v->'lease'->'revision') IS DISTINCT FROM 'number' OR (v->'lease'->'revision')::text!~'^[1-9][0-9]{0,3}$' OR COALESCE(v->'lease'->>'leaseToken','')!~'^[a-f0-9]{64}$' OR COALESCE(v->'lease'->>'runId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN RAISE EXCEPTION 'Invalid workflow fence.' USING ERRCODE='22023';END IF;
   SELECT * INTO w FROM ${s}.workflow_run WHERE tenant_id=t AND plan_id=p AND run_id=v->'lease'->>'runId' FOR UPDATE;
   IF NOT FOUND OR w.state<>'leased' OR w.revision<>d.revision OR w.owner_id<>service OR w.attempt<>(v->'lease'->>'attempt')::integer OR w.revision<>(v->'lease'->>'revision')::integer OR w.lease_token IS DISTINCT FROM v->'lease'->>'leaseToken' OR w.lease_until<=now_at OR w.deadline_at<=now_at OR d.definition->'enabled'<>'true'::jsonb THEN RAISE EXCEPTION 'Workflow lease is stale, expired or revised.' USING ERRCODE='P1603';END IF;
   IF op IN ('heartbeat','inspect','yield') THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['lease','planId']) THEN RAISE EXCEPTION 'Invalid workflow driver shape.' USING ERRCODE='22023';END IF;
    IF op='heartbeat' THEN UPDATE ${s}.workflow_run SET lease_until=LEAST(now_at+interval '60 seconds',deadline_at),updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
    ELSIF op='yield' THEN UPDATE ${s}.workflow_run SET state='queued',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;PERFORM ${s}.workflow_append_occurrence_v1(t,w.run_id,'YIELDED',jsonb_build_object('reason','bounded-driver-yield','completedStepHistoryPreserved',true),jsonb_build_array(d.declaration));END IF;
   ELSIF op IN ('enqueue-step','complete-step','fail-step') THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['generation','index','lease','planId','record']) OR jsonb_typeof(v->'index') IS DISTINCT FROM 'number' OR (v->>'index' NOT IN ('0','1','2','3') OR(d.definition->>'workflow'<>'abstract-corridor-assessment.v1' AND v->>'index' NOT IN ('0','1'))) OR jsonb_typeof(v->'generation') IS DISTINCT FROM 'number' OR (v->>'generation')::integer<>w.generation THEN RAISE EXCEPTION 'Invalid workflow step identity.' USING ERRCODE='22023';END IF;
    idx:=(v->>'index')::integer;g:=(v->>'generation')::integer;record_value:=v->'record';
    IF record_value IS NULL OR jsonb_typeof(record_value)<>'object' OR octet_length(record_value::text)>16384 OR COALESCE(record_value->>'jobId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$' THEN RAISE EXCEPTION 'Invalid workflow child record.' USING ERRCODE='22023';END IF;
    IF op='enqueue-step' THEN
     IF NOT ${s}.product_keys_v1(record_value,ARRAY['inputDigest','jobId','payloadDigest','request','sourceEvidence']) OR COALESCE(record_value->>'payloadDigest','')!~'^sha256:[a-f0-9]{64}$' OR COALESCE(record_value->>'inputDigest','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid workflow enqueue custody.' USING ERRCODE='22023';END IF;
     IF NOT ${s}.product_keys_v1(record_value->'request',ARRAY['observationDigest','observationId']) OR COALESCE(record_value->'request'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' OR jsonb_typeof(record_value->'sourceEvidence') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid workflow retained request support.' USING ERRCODE='22023';END IF;
     IF jsonb_array_length(record_value->'sourceEvidence') NOT BETWEEN 1 AND (CASE WHEN d.definition->>'workflow'='abstract-corridor-assessment.v1' THEN 20 ELSE 18 END) OR EXISTS(SELECT 1 FROM jsonb_array_elements(record_value->'sourceEvidence') x WHERE NOT ${s}.product_keys_v1(x,ARRAY['observationDigest','observationId']) OR COALESCE(x->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$') THEN RAISE EXCEPTION 'Invalid workflow child source set.' USING ERRCODE='22023';END IF;
     IF EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=idx AND stage='COMPLETED') THEN RAISE EXCEPTION 'A committed successful child cannot rerun.' USING ERRCODE='P1602';END IF;
     IF d.definition->>'workflow'<>'abstract-corridor-assessment.v1' AND idx=1 AND NOT EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=0 AND stage='COMPLETED' AND body->>'scientificStatus'='COMPUTED' AND body->>'handoffStatus'='READY') THEN RAISE EXCEPTION 'The source calibration/semantic handoff is held.' USING ERRCODE='P1605';END IF;
     IF d.definition->>'workflow'='abstract-corridor-assessment.v1' THEN
      IF idx>0 AND NOT EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=idx-1 AND stage='COMPLETED' AND body->>'handoffStatus'='READY') THEN RAISE EXCEPTION 'Corridor predecessor is unavailable or held.' USING ERRCODE='P1605';END IF;
      key_value:=${s}.product_hash_v1(jsonb_build_object('runId',w.run_id,'name',(ARRAY['abstract-spatial-selection','sampled-delay','routing-search','routing-candidate-check'])[idx+1],'generation',g));
      IF record_value->'request'->>'observationId' IS DISTINCT FROM 'workflow-request-'||key_value OR NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=record_value->>'jobId'
       AND j.idempotency_key='workflow-'||key_value AND j.payload->'_workflow'->>'runId'=w.run_id AND j.payload->'_workflow'->>'definitionDigest'=d.digest
       AND j.payload->'_workflow'->>'index'=idx::text AND j.payload->'_workflow'->>'generation'=g::text
       AND j.input_digest=record_value->>'inputDigest' AND record_value->>'payloadDigest'='sha256:'||${s}.product_hash_v1(j.payload-'_workflow')
       AND j.input_observation_ids=ARRAY(SELECT x->>'observationId' FROM jsonb_array_elements(record_value->'sourceEvidence') x ORDER BY (x->>'observationId') COLLATE "C")) THEN RAISE EXCEPTION 'The exact corridor child binding differs.' USING ERRCODE='P1602';END IF;
     ELSE
     key_value:=${s}.product_hash_v1(jsonb_build_object('runId',w.run_id,'name',CASE WHEN idx=0 THEN 'calibrate' ELSE 'estimate' END,'generation',g));
     IF record_value->'request'->>'observationId' IS DISTINCT FROM 'workflow-request-'||key_value OR NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=record_value->>'jobId' AND j.contract_id=CASE WHEN idx=0 THEN 'measurement.calibration-affine' ELSE 'estimation.linear-gaussian' END AND j.contract_version=CASE WHEN idx=0 THEN 'measurement.calibration-affine.v1' ELSE 'estimation.linear-gaussian.v1' END AND j.idempotency_key='workflow-'||key_value AND j.input_digest=record_value->>'inputDigest' AND record_value->>'payloadDigest'='sha256:'||${s}.product_hash_v1(j.payload) AND j.input_observation_ids=ARRAY(SELECT x->>'observationId' FROM jsonb_array_elements(record_value->'sourceEvidence') x ORDER BY (x->>'observationId') COLLATE "C")) THEN RAISE EXCEPTION 'The exact child queue job binding differs.' USING ERRCODE='P1602';END IF;
     END IF;
     SELECT * INTO existing_step FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=idx AND generation=g AND stage='ENQUEUED';
     IF FOUND AND existing_step.body<>record_value THEN RAISE EXCEPTION 'A workflow child identity conflicts.' USING ERRCODE='P1602';END IF;
     INSERT INTO ${s}.workflow_step(tenant_id,run_id,step_index,generation,stage,job_id,body) VALUES(t,w.run_id,idx,g,'ENQUEUED',record_value->>'jobId',record_value) ON CONFLICT DO NOTHING;
    ELSE
     SELECT * INTO step FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=idx AND generation=g AND stage='ENQUEUED';
     IF NOT FOUND OR step.job_id<>record_value->>'jobId' THEN RAISE EXCEPTION 'The workflow child enqueue is absent.' USING ERRCODE='P1604';END IF;
     IF EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=idx AND generation=g AND stage<> 'ENQUEUED') THEN RAISE EXCEPTION 'This child attempt already has an immutable outcome.' USING ERRCODE='P1602';END IF;
     IF op='complete-step' THEN
      IF NOT ${s}.product_keys_v1(record_value,ARRAY['derived','handoffStatus','inputDigest','jobId','outputDigest','payloadDigest','request','scientificStatus','sourceEvidence']) OR record_value-'derived'-'handoffStatus'-'outputDigest'-'scientificStatus'<>step.body OR COALESCE(record_value->>'outputDigest','')!~'^[a-f0-9]{64}$'
       OR NOT ${s}.product_keys_v1(record_value->'derived',ARRAY['observationDigest','observationId']) OR COALESCE(record_value->'derived'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$'
       OR COALESCE(record_value->>'scientificStatus','') NOT IN ('COMPUTED','HELD') OR(d.definition->>'workflow'<>'abstract-corridor-assessment.v1' AND idx=1 AND record_value->>'scientificStatus'<>'COMPUTED') OR((d.definition->>'workflow'='abstract-corridor-assessment.v1' OR idx=0) AND(COALESCE(record_value->>'handoffStatus','') NOT IN ('READY','HELD') OR record_value->>'scientificStatus'='HELD' AND record_value->>'handoffStatus'<>'HELD'))
       OR NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=step.job_id AND j.state='succeeded' AND j.output_digest=record_value->>'outputDigest') THEN RAISE EXCEPTION 'Validated workflow result support differs.' USING ERRCODE='P1602';END IF;
      INSERT INTO ${s}.workflow_step(tenant_id,run_id,step_index,generation,stage,job_id,body) VALUES(t,w.run_id,idx,g,'COMPLETED',step.job_id,record_value);
     ELSE
      IF NOT ${s}.product_keys_v1(record_value,ARRAY['errorCode','failedJobState','jobId','kind']) OR COALESCE(record_value->>'errorCode','')!~'^[a-z][a-z0-9-]{0,63}$' OR record_value->>'kind' NOT IN ('COMPUTE_FAILURE','RESULT_BINDING_FAILURE') OR NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=step.job_id AND j.state=record_value->>'failedJobState' AND((record_value->>'kind'='COMPUTE_FAILURE' AND j.state IN ('dead-letter','cancelled')) OR(record_value->>'kind'='RESULT_BINDING_FAILURE' AND j.state='succeeded'))) THEN RAISE EXCEPTION 'Workflow child failure binding differs.' USING ERRCODE='P1602';END IF;
      INSERT INTO ${s}.workflow_step(tenant_id,run_id,step_index,generation,stage,job_id,body) VALUES(t,w.run_id,idx,g,'FAILED',step.job_id,record_value);
      UPDATE ${s}.workflow_run SET state='failed',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
      occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'FAILED',jsonb_build_object('stepIndex',idx,'generation',g,'child',record_value,'completedStepHistoryPreserved',true),jsonb_build_array(d.declaration,step.body->'request'));
     END IF;
    END IF;
   ELSIF op='fail-run' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['lease','planId','reason']) OR COALESCE(v->>'reason','') NOT IN ('retained-support-unavailable','retained-result-binding-failed') THEN RAISE EXCEPTION 'Invalid workflow support failure.' USING ERRCODE='22023';END IF;
    UPDATE ${s}.workflow_run SET state='failed',lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
    occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,'FAILED',jsonb_build_object('reason',v->>'reason','completedStepHistoryPreserved',true),jsonb_build_array(d.declaration));
   ELSIF op='finish' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['lease','planId','result','state','summary']) OR COALESCE(v->>'state','') NOT IN ('succeeded','held') OR NOT ${s}.product_keys_v1(v->'result',ARRAY['observationDigest','observationId']) OR COALESCE(v->'result'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' OR jsonb_typeof(v->'summary') IS DISTINCT FROM 'object' OR octet_length((v->'summary')::text)>32768 THEN RAISE EXCEPTION 'Invalid workflow completion.' USING ERRCODE='22023';END IF;
    state_value:=v->>'state';
    IF d.definition->>'workflow'='abstract-corridor-assessment.v1' THEN
     IF(state_value='succeeded' AND((SELECT count(DISTINCT step_index) FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND stage='COMPLETED' AND body->>'handoffStatus'='READY')<>4 OR v->'summary'->>'status' IS DISTINCT FROM 'ENGINEERING_ASSESSMENT_COMPUTED')) OR v->'summary'->>'independentValidation' IS DISTINCT FROM 'UNRESOLVED' OR v->'summary'->>'domainQualification' IS DISTINCT FROM 'UNRESOLVED' OR v->'summary'->>'admission' IS DISTINCT FROM 'UNADMITTED' THEN RAISE EXCEPTION 'Corridor assessment cannot claim unsupported validation or authority.' USING ERRCODE='P1605';END IF;
    ELSE
    IF(state_value='succeeded' AND(SELECT count(DISTINCT step_index) FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND stage='COMPLETED')<>2)
     OR(state_value='held' AND NOT(d.definition->'calibration'='null'::jsonb OR EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=0 AND stage='COMPLETED' AND body->>'handoffStatus'='HELD')))
     OR(state_value='held' AND EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=t AND run_id=w.run_id AND step_index=1)) THEN RAISE EXCEPTION 'A workflow cannot finish without its exact predecessor support.' USING ERRCODE='P1605';END IF;
    END IF;
    UPDATE ${s}.workflow_run SET state=state_value,lease_token=NULL,lease_until=NULL,updated_at=now_at WHERE tenant_id=t AND run_id=w.run_id RETURNING * INTO w;
    occurrence_value:=${s}.workflow_append_occurrence_v1(t,w.run_id,CASE WHEN state_value='succeeded' THEN 'COMPLETED' ELSE 'HELD' END,jsonb_build_object('result',v->'result','summary',v->'summary'),jsonb_build_array(d.declaration,v->'result'));
   ELSE RAISE EXCEPTION 'Unsupported workflow operation.' USING ERRCODE='22023';END IF;
  END IF;
  SELECT * INTO latest FROM ${s}.workflow_occurrence WHERE tenant_id=t AND run_id=w.run_id ORDER BY sequence DESC LIMIT 1;
  result:=jsonb_build_object('claimed',op='claim' AND w.state='leased','definition',d.definition,'definitionDigest',d.digest,'declaration',d.declaration,
   'run',jsonb_build_object('runId',w.run_id,'revision',w.revision,'attempt',w.attempt,'generation',w.generation,'state',w.state,'latestOccurrenceDigest',latest.digest,'deadlineAt',to_char(w.deadline_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
   'lease',CASE WHEN w.state='leased' THEN jsonb_build_object('runId',w.run_id,'revision',w.revision,'attempt',w.attempt,'leaseToken',w.lease_token) ELSE NULL END,
   'steps',COALESCE((SELECT jsonb_agg(jsonb_build_object('index',x.step_index,'generation',x.generation,'stage',x.stage,'body',x.body) ORDER BY x.step_index,x.generation,x.stage) FROM ${s}.workflow_step x WHERE x.tenant_id=t AND x.run_id=w.run_id),'[]'::jsonb));
  IF op='inspect' THEN RETURN result;END IF;
 END IF;
 SELECT * INTO audit_record FROM ${s}.api_append_audit_v1(t,u,'pilot-api','workflow.'||op,'workflows/plans/'||p,'succeeded',jsonb_build_object('operation',op,'planId',p,'revision',d.revision,'runId',w.run_id,'status',COALESCE(w.state,'configured')),NULL);
 RETURN result||jsonb_build_object('auditEventHash',audit_record.event_hash);
END $workflow_control$;
`
}
