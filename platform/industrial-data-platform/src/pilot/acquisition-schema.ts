/** Operational acquisition coordination in the existing scale authority.
 * Checkpoints attest bounded local processing, never scientific completeness. */
export function acquisitionSchemaSql(s: string): string {
  if (s !== "scale_runtime") throw new Error("Unexpected acquisition schema.")
  return `
CREATE TABLE IF NOT EXISTS ${s}.acquisition_plan_revision (
 tenant_id text NOT NULL REFERENCES ${s}.tenant_quota(tenant_id), plan_id text NOT NULL,
 revision integer NOT NULL CHECK(revision>0), control jsonb NOT NULL,
 control_digest text NOT NULL CHECK(control_digest~'^sha256:[a-f0-9]{64}$'),
 binding_digest text NOT NULL CHECK(binding_digest~'^sha256:[a-f0-9]{64}$'),
 declaration jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), created_by text NOT NULL,
 PRIMARY KEY(tenant_id,plan_id,revision)
);
CREATE TABLE IF NOT EXISTS ${s}.acquisition_run (
 tenant_id text NOT NULL, plan_id text NOT NULL, run_id text NOT NULL,
 revision integer NOT NULL, attempt integer NOT NULL CHECK(attempt BETWEEN 1 AND 5),
 state text NOT NULL CHECK(state IN ('leased','retry','succeeded','partial','dead-letter','cancelled')),
 owner_id text NOT NULL, lease_token text, lease_until timestamptz,
 started_at timestamptz NOT NULL, deadline_at timestamptz NOT NULL, finished_at timestamptz,
 next_retry_at timestamptz, base_sequence bigint NOT NULL, base_digest text, previous_position text,
 error_code text, PRIMARY KEY(tenant_id,run_id),
 FOREIGN KEY(tenant_id,plan_id,revision) REFERENCES ${s}.acquisition_plan_revision(tenant_id,plan_id,revision)
);
CREATE INDEX IF NOT EXISTS acquisition_run_plan ON ${s}.acquisition_run(tenant_id,plan_id,started_at DESC);
CREATE TABLE IF NOT EXISTS ${s}.acquisition_page (
 tenant_id text NOT NULL, run_id text NOT NULL, page_index integer NOT NULL CHECK(page_index BETWEEN 0 AND 15),
 stage text NOT NULL CHECK(stage IN ('CAPTURED','VERIFIED')), body jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(tenant_id,run_id,page_index,stage),
 FOREIGN KEY(tenant_id,run_id) REFERENCES ${s}.acquisition_run(tenant_id,run_id)
);
CREATE TABLE IF NOT EXISTS ${s}.acquisition_checkpoint (
 tenant_id text NOT NULL, plan_id text NOT NULL, sequence bigint NOT NULL CHECK(sequence>0),
 run_id text NOT NULL, revision integer NOT NULL, value jsonb NOT NULL, digest text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,plan_id,sequence), UNIQUE(tenant_id,run_id), UNIQUE(tenant_id,plan_id,digest),
 FOREIGN KEY(tenant_id,run_id) REFERENCES ${s}.acquisition_run(tenant_id,run_id)
);
DO $acquisition_policies$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['acquisition_plan_revision','acquisition_run','acquisition_page','acquisition_checkpoint'] LOOP
  EXECUTE format('ALTER TABLE ${s}.%I ENABLE ROW LEVEL SECURITY',name);
  IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='${s}' AND tablename=name AND policyname=name||'_tenant') THEN
   EXECUTE format('CREATE POLICY %I ON ${s}.%I USING(tenant_id=NULLIF(current_setting(''app.tenant_id'',true),''''))',name||'_tenant',name);
  END IF;
 END LOOP;
END $acquisition_policies$;
CREATE OR REPLACE FUNCTION ${s}.acquisition_status_value_v1(t text,p text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $acquisition_status$
 SELECT jsonb_build_object('contract','pilot.acquisition-status.v1','tenantId',t,'planId',p,
 'control',(SELECT jsonb_build_object('revision',r.revision,'control',r.control,'controlDigest',r.control_digest,'bindingDigest',r.binding_digest,'declaration',r.declaration,'recordedAt',r.recorded_at) FROM ${s}.acquisition_plan_revision r WHERE r.tenant_id=t AND r.plan_id=p ORDER BY r.revision DESC LIMIT 1),
 'checkpoint',(SELECT c.value FROM ${s}.acquisition_checkpoint c WHERE c.tenant_id=t AND c.plan_id=p ORDER BY c.sequence DESC LIMIT 1),
 'runs',COALESCE((SELECT jsonb_agg(value ORDER BY started_at DESC,run_id) FROM (SELECT r.started_at,r.run_id,jsonb_build_object('runId',r.run_id,'revision',r.revision,'attempt',r.attempt,'state',r.state,'startedAt',r.started_at,'finishedAt',r.finished_at,'leaseUntil',r.lease_until,'errorCode',r.error_code,'baseSequence',r.base_sequence,'baseDigest',r.base_digest,
  'pages',COALESCE((SELECT jsonb_agg(jsonb_build_object('index',x.page_index,'stage',x.stage,'body',x.body) ORDER BY x.page_index,x.stage) FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=r.run_id),'[]'::jsonb)) AS value
  FROM ${s}.acquisition_run r WHERE r.tenant_id=t AND r.plan_id=p ORDER BY r.started_at DESC,r.run_id LIMIT 16) q),'[]'::jsonb),
 'standing','UNADMITTED','authoritative',false,'sourceAuthenticityEstablished',false,'scientificCompletenessEstablished',false,'executionAuthorized',false)
$acquisition_status$;
CREATE OR REPLACE FUNCTION ${s}.valid_acquisition_read_v1(t text,u text,p text,r text,d text,n integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $acquisition_read$
 SELECT COALESCE(p='acquisition-status-inspection' AND n=1 AND r~'^acquisition/plans/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
 AND EXISTS(SELECT 1 FROM ${s}.acquisition_plan_revision x WHERE x.tenant_id=t AND r='acquisition/plans/'||x.plan_id)
 AND d=${s}.product_hash_v1(${s}.acquisition_status_value_v1(t,substring(r FROM 19))),false)
$acquisition_read$;
CREATE OR REPLACE FUNCTION ${s}.valid_acquisition_audit_v1(t text,u text,a text,r text,o text,v jsonb)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $acquisition_audit$
 SELECT COALESCE((a='acquisition.read' AND o='allowed' AND ${s}.product_keys_v1(v,ARRAY['readReceiptHash','resultDigest'])
 AND EXISTS(SELECT 1 FROM ${s}.read_receipt x WHERE x.tenant_id=t AND x.subject=u AND x.resource=r AND x.surface='api' AND x.purpose='acquisition-status-inspection' AND x.decision='ALLOWED' AND x.receipt_hash=v->>'readReceiptHash' AND x.result_digest=v->>'resultDigest'))
 OR (a='acquisition.'||(v->>'operation') AND o='succeeded'
 AND ${s}.product_keys_v1(v,ARRAY['operation','revision','runId','status'])
 AND v->>'operation' IN ('configure','claim','heartbeat','page','confirm','complete','fail')
 AND EXISTS(SELECT 1 FROM ${s}.acquisition_plan_revision x WHERE x.tenant_id=t AND r='acquisition/plans/'||x.plan_id AND x.revision=(v->>'revision')::integer)
 AND (v->>'runId' IS NULL OR EXISTS(SELECT 1 FROM ${s}.acquisition_run x WHERE x.tenant_id=t AND x.run_id=v->>'runId' AND r='acquisition/plans/'||x.plan_id))),false)
$acquisition_audit$;
CREATE OR REPLACE FUNCTION ${s}.api_acquisition_control_v1(t text,u text,service text,op text,v jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $acquisition_control$
DECLARE
 owner_name text;p text;r ${s}.acquisition_plan_revision%ROWTYPE;old_r ${s}.acquisition_plan_revision%ROWTYPE;
 run ${s}.acquisition_run%ROWTYPE;head ${s}.acquisition_checkpoint%ROWTYPE;
 last_page ${s}.acquisition_page%ROWTYPE; existing_page ${s}.acquisition_page%ROWTYPE;
 now_at timestamptz; result jsonb;receipt record;audit_record record;h text;payload_body jsonb;control_value jsonb;control_hash text;binding_hash text;
 current_revision integer;expected_revision integer;page_count integer;items integer;bytes bigint;position_value text;page_value jsonb;next_run text;token text;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
 IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api',owner_name)
 OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t
 THEN RAISE EXCEPTION 'Acquisition session denied.' USING ERRCODE='42501'; END IF;
 IF t IS NULL OR t!~'^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR u IS NULL OR length(u) NOT BETWEEN 1 AND 256 OR u~'[[:cntrl:]]'
 OR service IS NOT NULL AND service!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
 OR op IS NULL OR op NOT IN ('configure','status','claim','heartbeat','page','confirm','complete','fail','inspect')
 OR v IS NULL OR jsonb_typeof(v)<>'object' OR octet_length(v::text)>131072
 OR COALESCE(v->>'planId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
 THEN RAISE EXCEPTION 'Invalid acquisition input.' USING ERRCODE='22023'; END IF;
 p:=v->>'planId';
 -- One lock order for all operations and global admission; compute admission
 -- remains an independent authority and is checked again by enqueue.
 PERFORM pg_advisory_xact_lock(hashtext('acquisition:global'));
 PERFORM pg_advisory_xact_lock(hashtext('acquisition:tenant:'||t));
 PERFORM pg_advisory_xact_lock(hashtext('acquisition:plan:'||t||':'||p));
 now_at:=date_trunc('milliseconds',clock_timestamp());
 SELECT * INTO r FROM ${s}.acquisition_plan_revision x WHERE x.tenant_id=t AND x.plan_id=p ORDER BY revision DESC LIMIT 1;
 current_revision:=COALESCE(r.revision,0);
 SELECT * INTO head FROM ${s}.acquisition_checkpoint x WHERE x.tenant_id=t AND x.plan_id=p ORDER BY sequence DESC LIMIT 1;
 IF op='configure' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['bindingDigest','control','controlDigest','declaration','expectedRevision','planId'])
  THEN RAISE EXCEPTION 'Invalid acquisition control shape.' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(v->'expectedRevision') IS DISTINCT FROM 'number' OR (v->'expectedRevision')::text!~'^[0-9]{1,7}$' THEN RAISE EXCEPTION 'Invalid prior control revision.' USING ERRCODE='22023'; END IF;
  expected_revision:=(v->>'expectedRevision')::integer;control_value:=v->'control';control_hash:=v->>'controlDigest';binding_hash:=v->>'bindingDigest';
  IF NOT ${s}.product_keys_v1(control_value,ARRAY['bounds','contract','controllerServiceId','plan','sourceEvidence'])
   OR control_value->>'contract' IS DISTINCT FROM 'pilot.acquisition-plan-control.v1' OR control_value->'plan'->>'planId' IS DISTINCT FROM p
   OR NOT ${s}.product_keys_v1(control_value->'plan',ARRAY['cursorPolicy','enabled','intervalSeconds','mode','planId','source','sourceEnabled','sourceObservationIds'])
   OR NOT ${s}.product_keys_v1(control_value->'plan'->'source',ARRAY['adapterId','adapterVersion','configurationDigest','parameters','sourceId'])
   OR NOT ${s}.product_keys_v1(control_value->'plan'->'source'->'parameters',ARRAY['portfolio'])
   OR control_value->'plan'->'source'->'parameters'->>'portfolio' IS DISTINCT FROM 'synthetic-huron-usgs'
   OR COALESCE(control_value->'plan'->'source'->>'sourceId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
   OR COALESCE(control_value->'plan'->'source'->>'configurationDigest','')!~'^sha256:[a-f0-9]{64}$'
   OR NOT ${s}.product_keys_v1(control_value->'plan'->'cursorPolicy',ARRAY['kind','lookbackSeconds','parameterName'])
   OR control_value->'plan'->'cursorPolicy'->'lookbackSeconds' IS DISTINCT FROM '0'::jsonb
   OR NOT ((control_value->'plan'->>'mode'='snapshot' AND control_value->'plan'->'cursorPolicy'->>'kind'='none' AND control_value->'plan'->'cursorPolicy'->'parameterName'='null'::jsonb)
    OR (control_value->'plan'->>'mode'='incremental' AND control_value->'plan'->'cursorPolicy'->>'kind'='opaque' AND control_value->'plan'->'cursorPolicy'->>'parameterName'='cursor'))
   OR COALESCE(control_value->>'controllerServiceId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
   OR control_hash IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(control_value)
   OR binding_hash IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(jsonb_build_object('planId',p,'mode',control_value->'plan'->'mode','source',control_value->'plan'->'source','cursorPolicy',control_value->'plan'->'cursorPolicy'))
   OR jsonb_typeof(control_value->'plan'->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(control_value->'plan'->'sourceEnabled') IS DISTINCT FROM 'boolean'
   OR COALESCE(control_value->'plan'->>'mode','') NOT IN ('snapshot','incremental')
   OR control_value->'plan'->'source'->>'adapterId' IS DISTINCT FROM 'synthetic.usgs-pages.v1' OR control_value->'plan'->'source'->>'adapterVersion' IS DISTINCT FROM '1'
   OR NOT ${s}.product_keys_v1(control_value->'bounds',ARRAY['maxAttempts','maxBytes','maxDurationMs','maxItems','maxPages'])
   OR EXISTS(SELECT 1 FROM jsonb_each(control_value->'bounds') field WHERE jsonb_typeof(field.value)<>'number' OR field.value::text!~'^[1-9][0-9]{0,6}$')
   OR jsonb_typeof(control_value->'plan'->'intervalSeconds') NOT IN ('number','null')
   OR (control_value->'plan'->'intervalSeconds'<>'null'::jsonb AND (control_value->'plan'->'intervalSeconds')::text!~'^[1-9][0-9]{0,7}$')
   OR (control_value->'bounds'->>'maxPages')::integer NOT BETWEEN 1 AND 16
   OR (control_value->'bounds'->>'maxItems')::integer NOT BETWEEN 1 AND 128
   OR (control_value->'bounds'->>'maxBytes')::integer NOT BETWEEN 1 AND 524288
   OR (control_value->'bounds'->>'maxDurationMs')::integer NOT BETWEEN 1000 AND 300000
   OR (control_value->'bounds'->>'maxAttempts')::integer NOT BETWEEN 1 AND 5
   OR (control_value->'plan'->>'intervalSeconds' IS NOT NULL AND (control_value->'plan'->>'intervalSeconds')::integer NOT BETWEEN 1 AND 31536000)
   OR NOT ${s}.product_keys_v1(v->'declaration',ARRAY['observationDigest','observationId'])
   OR COALESCE(v->'declaration'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$'
   OR COALESCE(v->'declaration'->>'observationId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
  THEN RAISE EXCEPTION 'Invalid acquisition control binding.' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(control_value->'sourceEvidence') IS DISTINCT FROM 'array' OR jsonb_typeof(control_value->'plan'->'sourceObservationIds') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'Invalid acquisition declaration sources.' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(control_value->'sourceEvidence') NOT BETWEEN 1 AND 16
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(control_value->'sourceEvidence') x WHERE NOT ${s}.product_keys_v1(x,ARRAY['observationDigest','observationId']) OR COALESCE(x->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' OR COALESCE(x->>'observationId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$')
   OR (SELECT count(DISTINCT x->>'observationId') FROM jsonb_array_elements(control_value->'sourceEvidence') x)<>jsonb_array_length(control_value->'sourceEvidence')
   OR (SELECT jsonb_agg(x->>'observationId' ORDER BY x->>'observationId') FROM jsonb_array_elements(control_value->'sourceEvidence') x) IS DISTINCT FROM (SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements(control_value->'plan'->'sourceObservationIds') x)
   OR current_revision=0 AND control_value->'plan'->'enabled'<>'false'::jsonb
  THEN RAISE EXCEPTION 'Invalid acquisition declaration lineage or enablement.' USING ERRCODE='22023'; END IF;
  IF current_revision>0 AND r.binding_digest<>binding_hash THEN RAISE EXCEPTION 'A changed stream requires a new plan identity.' USING ERRCODE='P1502'; END IF;
  IF current_revision>0 AND r.control_digest=control_hash AND r.declaration=v->'declaration' THEN
   RETURN jsonb_build_object('duplicate',true,'revision',r.revision,'controlDigest',r.control_digest);
  END IF;
  IF expected_revision<0 OR expected_revision<>current_revision THEN RAISE EXCEPTION 'Stale control revision.' USING ERRCODE='P1501'; END IF;
  IF current_revision>=1024 OR (current_revision=0 AND (SELECT count(DISTINCT plan_id) FROM ${s}.acquisition_plan_revision WHERE tenant_id=t)>=64)
  THEN RAISE EXCEPTION 'Acquisition control history bound reached.' USING ERRCODE='P1513'; END IF;
  INSERT INTO ${s}.acquisition_plan_revision(tenant_id,plan_id,revision,control,control_digest,binding_digest,declaration,recorded_at,created_by)
  VALUES(t,p,current_revision+1,control_value,control_hash,binding_hash,v->'declaration',now_at,u) RETURNING * INTO r;
  UPDATE ${s}.acquisition_run SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now_at,error_code='control-revised'
  WHERE tenant_id=t AND plan_id=p AND state IN ('leased','retry');
  result:=jsonb_build_object('duplicate',false,'revision',r.revision,'controlDigest',r.control_digest);
 ELSIF current_revision=0 THEN RAISE EXCEPTION 'Acquisition plan not found.' USING ERRCODE='P1504';
 ELSIF op='status' THEN
  IF service IS NOT NULL AND service IS DISTINCT FROM r.control->>'controllerServiceId' THEN RAISE EXCEPTION 'Controller read identity was rotated.' USING ERRCODE='42501'; END IF;
  IF NOT ${s}.product_keys_v1(v,ARRAY['planId']) THEN RAISE EXCEPTION 'Invalid acquisition read.' USING ERRCODE='22023'; END IF;
  result:=${s}.acquisition_status_value_v1(t,p);h:=${s}.product_hash_v1(result);
  SELECT * INTO receipt FROM ${s}.record_read_receipt_v1(t,u,'api','acquisition-status-inspection','acquisition/plans/'||p,'ALLOWED',h,1,NULL);
  SELECT * INTO audit_record FROM ${s}.api_append_audit_v1(t,u,'pilot-api','acquisition.read','acquisition/plans/'||p,'allowed',jsonb_build_object('readReceiptHash',receipt.receipt_hash,'resultDigest',h),NULL);
  RETURN jsonb_build_object('value',result,'readReceiptHash',receipt.receipt_hash,'resultDigest',h,'auditEventHash',audit_record.event_hash);
 ELSE
  IF service IS NULL OR service IS DISTINCT FROM r.control->>'controllerServiceId' THEN RAISE EXCEPTION 'Controller service does not match this plan.' USING ERRCODE='42501'; END IF;
  IF op='claim' THEN
   IF NOT ${s}.product_keys_v1(v,ARRAY['leaseToken','planId','runId']) OR COALESCE(v->>'leaseToken','')!~'^[a-f0-9]{64}$' OR COALESCE(v->>'runId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
   THEN RAISE EXCEPTION 'Invalid acquisition claim.' USING ERRCODE='22023'; END IF;
   IF NOT (r.control->'plan'->>'enabled')::boolean OR NOT (r.control->'plan'->>'sourceEnabled')::boolean OR r.control->'plan'->>'intervalSeconds' IS NULL
   THEN RETURN jsonb_build_object('claimed',false,'reason','disabled-or-manual'); END IF;
   SELECT * INTO run FROM ${s}.acquisition_run x WHERE x.tenant_id=t AND x.plan_id=p AND x.revision=r.revision AND x.state IN ('leased','retry') ORDER BY started_at DESC LIMIT 1 FOR UPDATE;
   IF FOUND THEN
    IF (run.state='leased' AND run.lease_until>now_at) OR (run.state='retry' AND run.next_retry_at>now_at) THEN RETURN jsonb_build_object('claimed',false,'reason','busy-or-backoff'); END IF;
    IF run.attempt>=(r.control->'bounds'->>'maxAttempts')::integer OR now_at>=run.deadline_at THEN
     UPDATE ${s}.acquisition_run SET state='partial',finished_at=now_at,lease_token=NULL,lease_until=NULL,error_code='lease-or-duration-exhausted' WHERE tenant_id=t AND run_id=run.run_id RETURNING * INTO run;
     PERFORM ${s}.api_append_audit_v1(t,u,'pilot-api','acquisition.fail','acquisition/plans/'||p,'succeeded',jsonb_build_object('operation','fail','revision',r.revision,'runId',run.run_id,'status',run.state),NULL);
     RETURN jsonb_build_object('claimed',false,'reason','partial-budget-exhausted');
    END IF;
    next_run:=run.run_id;
   ELSE
    IF head.recorded_at IS NOT NULL AND head.recorded_at+make_interval(secs=>(r.control->'plan'->>'intervalSeconds')::integer)>now_at
     OR EXISTS(SELECT 1 FROM ${s}.acquisition_run x WHERE x.tenant_id=t AND x.plan_id=p AND x.state IN ('partial','dead-letter','cancelled') AND x.finished_at+make_interval(secs=>GREATEST(30,(r.control->'plan'->>'intervalSeconds')::integer))>now_at)
    THEN RETURN jsonb_build_object('claimed',false,'reason','not-due'); END IF;
    IF (SELECT count(*) FROM ${s}.acquisition_run WHERE tenant_id=t AND plan_id=p)>=1024 THEN RAISE EXCEPTION 'Acquisition run history bound reached.' USING ERRCODE='P1513'; END IF;
    next_run:=v->>'runId';
   END IF;
   IF (SELECT count(*) FROM ${s}.acquisition_run WHERE state='leased' AND lease_until>now_at)>=8
    OR (SELECT count(*) FROM ${s}.acquisition_run WHERE tenant_id=t AND state='leased' AND lease_until>now_at)>=1
    OR (SELECT count(*) FROM ${s}.compute_job WHERE tenant_id=t AND state IN ('queued','retry','leased')) >= (SELECT max_queued FROM ${s}.tenant_quota WHERE tenant_id=t)
   THEN RETURN jsonb_build_object('claimed',false,'reason','backpressure'); END IF;
   token:=v->>'leaseToken';
   IF run.run_id IS NOT NULL THEN
    UPDATE ${s}.acquisition_run SET state='leased',attempt=attempt+1,owner_id=service,lease_token=token,lease_until=LEAST(now_at+interval '60 seconds',deadline_at),next_retry_at=NULL,error_code=NULL
    WHERE tenant_id=t AND run_id=next_run RETURNING * INTO run;
   ELSE
    INSERT INTO ${s}.acquisition_run(tenant_id,plan_id,run_id,revision,attempt,state,owner_id,lease_token,lease_until,started_at,deadline_at,base_sequence,base_digest,previous_position)
    VALUES(t,p,next_run,r.revision,1,'leased',service,token,LEAST(now_at+interval '60 seconds',now_at+make_interval(secs=>(r.control->'bounds'->>'maxDurationMs')::double precision/1000)),now_at,now_at+make_interval(secs=>(r.control->'bounds'->>'maxDurationMs')::double precision/1000),COALESCE(head.sequence,0),head.digest,head.value->>'position') RETURNING * INTO run;
   END IF;
  ELSE
   IF NOT v?'lease' OR NOT ${s}.product_keys_v1(v->'lease',ARRAY['attempt','leaseToken','revision','runId']) THEN RAISE EXCEPTION 'Invalid acquisition fence.' USING ERRCODE='22023'; END IF;
   SELECT * INTO run FROM ${s}.acquisition_run x WHERE x.tenant_id=t AND x.plan_id=p AND x.run_id=v->'lease'->>'runId' FOR UPDATE;
   IF NOT FOUND OR run.state<>'leased' OR run.revision<>r.revision OR run.owner_id<>service OR run.attempt<>(v->'lease'->>'attempt')::integer OR run.revision<>(v->'lease'->>'revision')::integer OR run.lease_token IS DISTINCT FROM v->'lease'->>'leaseToken' OR run.lease_until<=now_at OR run.deadline_at<=now_at
   THEN RAISE EXCEPTION 'Acquisition lease is expired, revised or mismatched.' USING ERRCODE='P1503'; END IF;
   IF op='heartbeat' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['lease','planId']) THEN RAISE EXCEPTION 'Invalid heartbeat shape.' USING ERRCODE='22023'; END IF;
    UPDATE ${s}.acquisition_run SET lease_until=LEAST(now_at+interval '60 seconds',deadline_at) WHERE tenant_id=t AND run_id=run.run_id RETURNING * INTO run;
   ELSIF op='inspect' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['lease','planId']) THEN RAISE EXCEPTION 'Invalid inspect shape.' USING ERRCODE='22023'; END IF;
   ELSIF op='page' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['capture','lease','manifest','planId']) OR NOT ${s}.product_keys_v1(v->'capture',ARRAY['jobId','request','source'])
     OR NOT ${s}.product_keys_v1(v->'manifest',ARRAY['bytes','capture','index','itemCount','listingId','manifestDigest','nextPageToken','nextPosition','positionRelation','rawUtf8Digest','requestToken'])
    THEN RAISE EXCEPTION 'Invalid captured page.' USING ERRCODE='22023'; END IF;
    payload_body:=v->'manifest';
    IF payload_body->>'manifestDigest' IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(payload_body-'manifestDigest') OR COALESCE(payload_body->>'rawUtf8Digest','')!~'^sha256:[a-f0-9]{64}$'
     OR (payload_body->>'index')::integer NOT BETWEEN 0 AND (r.control->'bounds'->>'maxPages')::integer-1 OR (payload_body->>'bytes')::integer NOT BETWEEN 1 AND 40960
     OR (payload_body->>'itemCount')::integer NOT BETWEEN 0 AND (r.control->'bounds'->>'maxItems')::integer
     OR payload_body->>'positionRelation' NOT IN ('ADVANCE','UNCHANGED') OR payload_body->>'nextPageToken' IS NOT NULL AND payload_body->>'nextPageToken'=payload_body->>'requestToken'
    THEN RAISE EXCEPTION 'Page digest, count or token binding differs.' USING ERRCODE='P1502'; END IF;
    IF NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=v->'capture'->>'jobId' AND j.contract_id='acquisition.extract-usgs' AND j.idempotency_key=payload_body->'capture'->>'idempotencyKey' AND j.input_observation_ids=ARRAY[payload_body->'capture'->>'sourceId'])
    THEN RAISE EXCEPTION 'Page is not backed by the exact queued extraction.' USING ERRCODE='P1502'; END IF;
    page_value:=jsonb_build_object('manifest',payload_body,'capture',v->'capture');
    SELECT * INTO existing_page FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.page_index=(payload_body->>'index')::integer AND x.stage='CAPTURED';
    IF FOUND THEN IF existing_page.body<>page_value THEN RAISE EXCEPTION 'Page identity conflicts.' USING ERRCODE='P1502'; END IF;
    ELSE
     SELECT * INTO last_page FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='VERIFIED' ORDER BY page_index DESC LIMIT 1;
     IF (payload_body->>'index')::integer<>COALESCE(last_page.page_index+1,0) OR payload_body->>'requestToken' IS DISTINCT FROM last_page.body->'manifest'->>'nextPageToken'
      OR last_page.page_index IS NOT NULL AND (last_page.body->'manifest'->>'nextPageToken' IS NULL OR payload_body->>'listingId'<>last_page.body->'manifest'->>'listingId')
      OR EXISTS(SELECT 1 FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='CAPTURED' AND (x.body->'manifest'->>'requestToken'=payload_body->>'nextPageToken' OR x.page_index>(COALESCE(last_page.page_index,-1))))
     THEN RAISE EXCEPTION 'Page order, listing or token cycle differs.' USING ERRCODE='P1502'; END IF;
     SELECT COALESCE(sum((x.body->'manifest'->>'itemCount')::integer),0),COALESCE(sum((x.body->'manifest'->>'bytes')::integer),0) INTO items,bytes FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='CAPTURED';
     IF items+(payload_body->>'itemCount')::integer>(r.control->'bounds'->>'maxItems')::integer OR bytes+(payload_body->>'bytes')::integer>(r.control->'bounds'->>'maxBytes')::integer THEN RAISE EXCEPTION 'Page budget exhausted; prior head retained.' USING ERRCODE='P1513'; END IF;
     INSERT INTO ${s}.acquisition_page(tenant_id,run_id,page_index,stage,body) VALUES(t,run.run_id,(payload_body->>'index')::integer,'CAPTURED',page_value);
    END IF;
   ELSIF op='confirm' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['index','lease','outputDigest','planId']) OR COALESCE(v->>'outputDigest','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid page verification.' USING ERRCODE='22023'; END IF;
    SELECT * INTO last_page FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.page_index=(v->>'index')::integer AND x.stage='CAPTURED';
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND j.id=last_page.body->'capture'->>'jobId' AND j.state='succeeded' AND j.output_digest=v->>'outputDigest') THEN RAISE EXCEPTION 'Validated retained extraction is unavailable.' USING ERRCODE='P1505'; END IF;
    page_value:=last_page.body||jsonb_build_object('outputDigest',v->>'outputDigest');
    SELECT * INTO existing_page FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.page_index=last_page.page_index AND x.stage='VERIFIED';
    IF FOUND AND existing_page.body<>page_value THEN RAISE EXCEPTION 'Verified page conflicts.' USING ERRCODE='P1502'; END IF;
    INSERT INTO ${s}.acquisition_page(tenant_id,run_id,page_index,stage,body) VALUES(t,run.run_id,last_page.page_index,'VERIFIED',page_value) ON CONFLICT DO NOTHING;
   ELSIF op='complete' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['installationEvidence','lease','planId']) OR NOT ${s}.product_keys_v1(v->'installationEvidence',ARRAY['observationDigest','observationId'])
     OR COALESCE(v->'installationEvidence'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid installation support.' USING ERRCODE='22023'; END IF;
    IF COALESCE(head.sequence,0)<>run.base_sequence OR head.digest IS DISTINCT FROM run.base_digest THEN RAISE EXCEPTION 'Checkpoint head has changed.' USING ERRCODE='P1501'; END IF;
    SELECT count(*),COALESCE(sum((x.body->'manifest'->>'itemCount')::integer),0) INTO page_count,items FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='VERIFIED';
    SELECT * INTO last_page FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='VERIFIED' ORDER BY page_index DESC LIMIT 1;
    IF page_count=0 OR page_count<>last_page.page_index+1 OR page_count<>(SELECT count(*) FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='CAPTURED') OR last_page.body->'manifest'->>'nextPageToken' IS NOT NULL
    THEN RAISE EXCEPTION 'Incomplete or unverified listing cannot install a checkpoint.' USING ERRCODE='P1505'; END IF;
    position_value:=CASE WHEN r.control->'plan'->>'mode'='snapshot' OR items=0 THEN run.previous_position ELSE last_page.body->'manifest'->>'nextPosition' END;
    IF r.control->'plan'->>'mode'='incremental' AND items>0 AND (position_value IS NULL OR position_value IS DISTINCT FROM run.previous_position AND last_page.body->'manifest'->>'positionRelation'<>'ADVANCE') THEN RAISE EXCEPTION 'Incremental cursor progress is not supported.' USING ERRCODE='P1502'; END IF;
    payload_body:=jsonb_build_object('contract','pilot.acquisition-checkpoint.v1','tenantId',t,'planId',p,'revision',r.revision,'bindingDigest',r.binding_digest,'sequence',run.base_sequence+1,'previousCheckpointDigest',run.base_digest,'runId',run.run_id,'position',position_value,'completedAt',to_char(now_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'installationEvidence',v->'installationEvidence',
     'pageSupport',(SELECT jsonb_agg(jsonb_build_object('index',x.page_index,'manifestDigest',x.body->'manifest'->>'manifestDigest','jobId',x.body->'capture'->>'jobId','outputDigest',x.body->>'outputDigest') ORDER BY x.page_index) FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id AND x.stage='VERIFIED'),
     'storageSupport','LOCAL_AUTHENTICATED_REREAD','checkpointInstalled',true,'bucketPolicyEnforcementVerified',false,'sourceAuthenticityEstablished',false,'scientificCompletenessEstablished',false,'listingCompletenessSupport','ADAPTER_DECLARED_ONLY','standing','UNADMITTED','authoritative',false,'executionAuthorized',false);
    h:='sha256:'||${s}.product_hash_v1(payload_body);payload_body:=payload_body||jsonb_build_object('contentDigest',h);
    INSERT INTO ${s}.acquisition_checkpoint(tenant_id,plan_id,sequence,run_id,revision,value,digest,recorded_at) VALUES(t,p,run.base_sequence+1,run.run_id,r.revision,payload_body,h,now_at);
    UPDATE ${s}.acquisition_run SET state='succeeded',lease_token=NULL,lease_until=NULL,finished_at=now_at WHERE tenant_id=t AND run_id=run.run_id RETURNING * INTO run;
   ELSIF op='fail' THEN
    IF NOT ${s}.product_keys_v1(v,ARRAY['delayMs','errorCode','lease','planId','retryable']) OR v->>'errorCode' NOT IN ('transport','rate-limited','source-invalid','budget-exhausted','capture-failed','cancelled') OR jsonb_typeof(v->'retryable')<>'boolean' OR (v->>'delayMs')::integer NOT BETWEEN 1000 AND 30000
    THEN RAISE EXCEPTION 'Invalid acquisition failure.' USING ERRCODE='22023'; END IF;
    UPDATE ${s}.acquisition_run SET state=CASE WHEN (v->>'retryable')::boolean AND attempt<(r.control->'bounds'->>'maxAttempts')::integer THEN 'retry' WHEN v->>'errorCode'='budget-exhausted' THEN 'partial' ELSE 'dead-letter' END,
     lease_token=NULL,lease_until=NULL,next_retry_at=now_at+make_interval(secs=>(v->>'delayMs')::double precision/1000),finished_at=CASE WHEN (v->>'retryable')::boolean AND attempt<(r.control->'bounds'->>'maxAttempts')::integer THEN NULL ELSE now_at END,error_code=v->>'errorCode'
    WHERE tenant_id=t AND run_id=run.run_id RETURNING * INTO run;
   ELSE RAISE EXCEPTION 'Unsupported acquisition operation.' USING ERRCODE='22023'; END IF;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('index',x.page_index,'stage',x.stage,'body',x.body) ORDER BY x.page_index,x.stage),'[]'::jsonb) INTO page_value FROM ${s}.acquisition_page x WHERE x.tenant_id=t AND x.run_id=run.run_id;
  result:=jsonb_build_object('claimed',op='claim','control',r.control,'bindingDigest',r.binding_digest,'baseCheckpoint',head.value,'run',jsonb_build_object('runId',run.run_id,'revision',run.revision,'attempt',run.attempt,'state',run.state,'startedAt',run.started_at,'deadlineAt',run.deadline_at,'leaseUntil',run.lease_until,'previousPosition',run.previous_position,'baseSequence',run.base_sequence,'baseDigest',run.base_digest),'lease',CASE WHEN run.state='leased' THEN jsonb_build_object('runId',run.run_id,'revision',run.revision,'attempt',run.attempt,'leaseToken',run.lease_token) ELSE NULL END,'pages',page_value);
  IF op='inspect' THEN RETURN result; END IF;
 END IF;
 SELECT * INTO audit_record FROM ${s}.api_append_audit_v1(t,u,'pilot-api','acquisition.'||op,'acquisition/plans/'||p,'succeeded',jsonb_build_object('operation',op,'revision',r.revision,'runId',run.run_id,'status',COALESCE(run.state,'configured')),NULL);
 RETURN result||jsonb_build_object('auditEventHash',audit_record.event_hash);
END $acquisition_control$;
`
}
