/** Alert coordination shares the existing scale authority. No SQL runtime role
 * receives direct table grants; receipts and attempt history remain append-only. */
export function alertSchemaSql(s: string): string {
 if(s!=="scale_runtime")throw Error("Unexpected alert schema")
 return `
CREATE TABLE IF NOT EXISTS ${s}.alert_rule_revision (
 tenant_id text NOT NULL REFERENCES ${s}.tenant_quota(tenant_id),rule_id text NOT NULL,revision integer NOT NULL,
 value jsonb NOT NULL,digest text NOT NULL,declaration jsonb NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,rule_id,revision)
);
CREATE TABLE IF NOT EXISTS ${s}.alert_occurrence (
 tenant_id text NOT NULL,rule_id text NOT NULL,revision integer NOT NULL,occurrence_id text NOT NULL,
 sequence bigint NOT NULL,prefix_digest text NOT NULL,observation_ref jsonb NOT NULL,sample jsonb NOT NULL,finding text NOT NULL CHECK(finding IN ('ALERT','HELD','NO_ALERT')),
 reasons jsonb NOT NULL,recorded_at timestamptz NOT NULL,deadline_at timestamptz NOT NULL,retain_until timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,occurrence_id),UNIQUE(tenant_id,rule_id,revision,sequence),
 FOREIGN KEY(tenant_id,rule_id,revision) REFERENCES ${s}.alert_rule_revision(tenant_id,rule_id,revision)
);
CREATE TABLE IF NOT EXISTS ${s}.alert_delivery (
 tenant_id text NOT NULL,occurrence_id text NOT NULL,state text NOT NULL CHECK(state IN ('PENDING','LEASED','UNKNOWN','ACKNOWLEDGED','EXPIRED','EXHAUSTED')),
 attempt integer NOT NULL DEFAULT 0,lease_token text,lease_until timestamptz,next_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,occurrence_id),FOREIGN KEY(tenant_id,occurrence_id) REFERENCES ${s}.alert_occurrence(tenant_id,occurrence_id)
);
CREATE TABLE IF NOT EXISTS ${s}.alert_delivery_event (
 tenant_id text NOT NULL,occurrence_id text NOT NULL,ordinal integer NOT NULL,kind text NOT NULL,value jsonb NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,occurrence_id,ordinal)
);
ALTER TABLE ${s}.alert_rule_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${s}.alert_occurrence ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${s}.alert_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${s}.alert_delivery_event ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION ${s}.api_alert_control_v1(t text,u text,service text,op text,v jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $alerts$
DECLARE
 p text;now_at timestamptz; r ${s}.alert_rule_revision%ROWTYPE;o ${s}.alert_occurrence%ROWTYPE;d ${s}.alert_delivery%ROWTYPE;
 rule jsonb;sample jsonb;ref jsonb;result jsonb;reasons jsonb:='[]';finding text;current_rev integer;expected integer;seq bigint;next_seq bigint;prefix text;id text;hash text;removed integer;remaining integer;
BEGIN
 IF session_user::text<>'pilot_api' AND session_user::text<>(SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='${s}') THEN RAISE EXCEPTION 'Alert capability caller refused.' USING ERRCODE='42501';END IF;
 IF NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t OR COALESCE(t,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR COALESCE(u,'')='' OR length(u)>256 OR jsonb_typeof(v) IS DISTINCT FROM 'object' OR octet_length(v::text)>16384 OR COALESCE(v->>'ruleId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN RAISE EXCEPTION 'Invalid alert boundary.' USING ERRCODE='22023';END IF;
 p:=v->>'ruleId';now_at:=date_trunc('milliseconds',clock_timestamp());
 PERFORM pg_advisory_xact_lock(hashtext('alerts:tenant:'||t));
 SELECT * INTO r FROM ${s}.alert_rule_revision WHERE tenant_id=t AND rule_id=p ORDER BY revision DESC LIMIT 1;current_rev:=COALESCE(r.revision,0);
 IF op='configure' THEN
  IF NOT ${s}.product_keys_v1(v,ARRAY['declaration','expectedRevision','rule','ruleId']) OR jsonb_typeof(v->'expectedRevision') IS DISTINCT FROM 'number' OR (v->'expectedRevision')::text!~'^[0-9]{1,6}$' THEN RAISE EXCEPTION 'Invalid revision.' USING ERRCODE='22023';END IF;
  rule:=v->'rule';expected:=(v->>'expectedRevision')::integer;hash:='sha256:'||${s}.product_hash_v1(rule);
  IF NOT ${s}.product_keys_v1(rule,ARRAY['backoffMs','comparison','contract','controllerServiceId','deliveryDeadlineMs','enabled','maxAgeMs','maxAttempts','metric','receiverServiceId','retentionMs','ruleId','sourceId','threshold','unit']) OR rule->>'contract' IS DISTINCT FROM 'pilot.alert-rule.v1' OR rule->>'ruleId' IS DISTINCT FROM p OR jsonb_typeof(rule->'enabled') IS DISTINCT FROM 'boolean' OR COALESCE(rule->>'comparison','') NOT IN ('ABOVE','BELOW')
   OR EXISTS(SELECT 1 FROM jsonb_each(rule) x WHERE x.key=ANY(ARRAY['sourceId','metric','unit','controllerServiceId','receiverServiceId']) AND (jsonb_typeof(x.value)<>'string' OR x.value#>>'{}'!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'))
   OR rule->>'controllerServiceId'=rule->>'receiverServiceId' OR jsonb_typeof(rule->'threshold') IS DISTINCT FROM 'number' OR abs((rule->>'threshold')::numeric)>1e12
   OR EXISTS(SELECT 1 FROM jsonb_each(rule) x WHERE x.key=ANY(ARRAY['backoffMs','deliveryDeadlineMs','maxAgeMs','maxAttempts','retentionMs']) AND (jsonb_typeof(x.value)<>'number' OR x.value::text!~'^[0-9]{1,10}$'))
   OR (rule->>'maxAgeMs')::bigint NOT BETWEEN 1 AND 86400000 OR (rule->>'deliveryDeadlineMs')::bigint NOT BETWEEN 1000 AND 3600000 OR (rule->>'maxAttempts')::integer NOT BETWEEN 1 AND 8 OR (rule->>'backoffMs')::bigint NOT BETWEEN 100 AND 60000 OR (rule->>'retentionMs')::bigint NOT BETWEEN 60000 AND 7776000000 OR (rule->>'retentionMs')::bigint<(rule->>'deliveryDeadlineMs')::bigint
   OR NOT ${s}.product_keys_v1(v->'declaration',ARRAY['observationDigest','observationId']) OR COALESCE(v->'declaration'->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$' OR COALESCE(v->'declaration'->>'observationId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
  THEN RAISE EXCEPTION 'Invalid threshold rule.' USING ERRCODE='22023';END IF;
  IF r.digest=hash AND r.declaration=v->'declaration' THEN RETURN jsonb_build_object('duplicate',true,'revision',r.revision);END IF;
  IF expected<>current_rev OR current_rev=0 AND rule->'enabled'<>'false' THEN RAISE EXCEPTION 'Stale revision or initial enablement.' USING ERRCODE='P1701';END IF;
  IF (SELECT count(*) FROM ${s}.alert_rule_revision WHERE tenant_id=t)>=1024 THEN RAISE EXCEPTION 'Rule budget exhausted.' USING ERRCODE='P1701';END IF;
  INSERT INTO ${s}.alert_rule_revision VALUES(t,p,current_rev+1,rule,hash,v->'declaration',now_at);
  result:=jsonb_build_object('revision',current_rev+1,'duplicate',false);
 ELSE
  IF current_rev=0 THEN RAISE EXCEPTION 'Missing alert rule.' USING ERRCODE='P1704';END IF;rule:=r.value;
  IF op='status' THEN
   IF NOT ${s}.product_keys_v1(v,ARRAY['ruleId']) THEN RAISE EXCEPTION 'Invalid status shape.' USING ERRCODE='22023';END IF;
   SELECT COALESCE(max(sequence)+1,0) INTO next_seq FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p AND revision=current_rev;
   SELECT count(*) INTO remaining FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p;
   result:=jsonb_build_object('rule',rule,'revision',current_rev,'nextSequence',next_seq,'prefixDigest',(SELECT prefix_digest FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p AND revision=current_rev ORDER BY sequence DESC LIMIT 1),'occurrences',remaining,'recent',(SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT a.occurrence_id,a.revision,a.sequence,a.finding,a.reasons,b.state,b.attempt FROM ${s}.alert_occurrence a LEFT JOIN ${s}.alert_delivery b USING(tenant_id,occurrence_id) WHERE a.tenant_id=t AND a.rule_id=p ORDER BY a.recorded_at DESC,a.occurrence_id LIMIT 100) x),'historyBound',100);
  ELSIF op='ingest' THEN
   IF NOT ${s}.product_keys_v1(v,ARRAY['observation','revision','ruleId','sample']) OR jsonb_typeof(v->'revision') IS DISTINCT FROM 'number' OR COALESCE(v->>'revision','')!~'^[1-9][0-9]{0,5}$' OR (v->>'revision')::integer<>current_rev OR rule->'enabled'<>'true' THEN RAISE EXCEPTION 'Inactive or stale telemetry rule.' USING ERRCODE='P1701';END IF;
   sample:=v->'sample';ref:=v->'observation';
   IF NOT ${s}.product_keys_v1(sample,ARRAY['conflictsWith','contract','id','metric','observedAt','partial','receivedAt','sequence','sourceId','tenantId','unit','value']) OR sample->>'contract' IS DISTINCT FROM 'pilot.telemetry-sample.v1' OR COALESCE(sample->>'id','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' OR sample->>'tenantId' IS DISTINCT FROM t OR sample->>'sourceId' IS DISTINCT FROM rule->>'sourceId' OR sample->>'metric' IS DISTINCT FROM rule->>'metric' OR sample->>'unit' IS DISTINCT FROM rule->>'unit' OR jsonb_typeof(sample->'partial') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(sample->'sequence') IS DISTINCT FROM 'number' OR (sample->'sequence')::text!~'^[0-9]{1,10}$' OR (sample->>'sequence')::bigint>1000000000 OR jsonb_typeof(sample->'value') NOT IN ('number','null') OR (sample->'value'<>'null' AND abs((sample->>'value')::numeric)>1e12)
    OR jsonb_typeof(sample->'conflictsWith') IS DISTINCT FROM 'array' OR jsonb_array_length(sample->'conflictsWith')>16
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(sample->'conflictsWith') x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}'!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$')
    OR COALESCE(sample->>'observedAt','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' OR COALESCE(sample->>'receivedAt','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' OR (sample->>'observedAt')::timestamptz>(sample->>'receivedAt')::timestamptz
    OR NOT ${s}.product_keys_v1(ref,ARRAY['observationDigest','observationId']) OR ref->>'observationId' IS DISTINCT FROM sample->>'id' OR COALESCE(ref->>'observationDigest','')!~'^sha256:[a-f0-9]{64}$'
   THEN RAISE EXCEPTION 'Invalid telemetry binding.' USING ERRCODE='22023';END IF;
   IF (SELECT count(DISTINCT x) FROM jsonb_array_elements(sample->'conflictsWith') x)<>jsonb_array_length(sample->'conflictsWith') THEN RAISE EXCEPTION 'Duplicate conflict.' USING ERRCODE='22023';END IF;
   seq:=(sample->>'sequence')::bigint;id:='alert-'||${s}.product_hash_v1(jsonb_build_object('ruleId',p,'revision',current_rev,'observation',ref));
   SELECT * INTO o FROM ${s}.alert_occurrence WHERE tenant_id=t AND occurrence_id=id;
   IF FOUND THEN IF o.sample<>sample THEN RAISE EXCEPTION 'Changed telemetry occurrence.' USING ERRCODE='P1702';END IF;RETURN jsonb_build_object('duplicate',true,'occurrenceId',id,'finding',o.finding);END IF;
   SELECT COALESCE(max(sequence)+1,0) INTO next_seq FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p AND revision=current_rev;
   IF seq<>next_seq THEN RAISE EXCEPTION 'Telemetry sequence gap or reuse.' USING ERRCODE='P1702';END IF;
   IF (SELECT count(*) FROM ${s}.alert_occurrence WHERE tenant_id=t)>=10000 THEN RAISE EXCEPTION 'Telemetry retention budget exhausted.' USING ERRCODE='P1701';END IF;
   IF sample->'value'='null' THEN reasons:=reasons||'"MISSING_VALUE"'::jsonb;END IF;
   IF sample->'partial'='true' THEN reasons:=reasons||'"PARTIAL_SUPPORT"'::jsonb;END IF;
   IF jsonb_array_length(sample->'conflictsWith')>0 THEN reasons:=reasons||'"CONFLICTING_SUPPORT"'::jsonb;END IF;
   IF (sample->>'receivedAt')::timestamptz>now_at THEN reasons:=reasons||'"FUTURE_RECEIPT"'::jsonb;END IF;
   IF extract(epoch FROM(now_at-(sample->>'observedAt')::timestamptz))*1000>(rule->>'maxAgeMs')::numeric THEN reasons:=reasons||'"STALE_SUPPORT"'::jsonb;END IF;
   finding:=CASE WHEN jsonb_array_length(reasons)>0 THEN 'HELD' WHEN (rule->>'comparison'='ABOVE' AND (sample->>'value')::numeric>(rule->>'threshold')::numeric) OR (rule->>'comparison'='BELOW' AND (sample->>'value')::numeric<(rule->>'threshold')::numeric) THEN 'ALERT' ELSE 'NO_ALERT' END;
   SELECT prefix_digest INTO prefix FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p AND revision=current_rev ORDER BY sequence DESC LIMIT 1;
   prefix:='sha256:'||${s}.product_hash_v1(jsonb_build_object('previous',prefix,'sample',sample));
   INSERT INTO ${s}.alert_occurrence VALUES(t,p,current_rev,id,seq,prefix,ref,sample,finding,reasons,now_at,now_at+(rule->>'deliveryDeadlineMs')::bigint*interval '1 millisecond',now_at+(rule->>'retentionMs')::bigint*interval '1 millisecond');
   IF finding<>'NO_ALERT' THEN INSERT INTO ${s}.alert_delivery VALUES(t,id,'PENDING',0,null,null,now_at);END IF;
   result:=jsonb_build_object('duplicate',false,'occurrenceId',id,'finding',finding,'reasons',reasons);
  ELSIF op='claim' THEN
   <<claim_delivery>> BEGIN
   IF NOT ${s}.product_keys_v1(v,ARRAY['leaseToken','ruleId']) OR COALESCE(v->>'leaseToken','')!~'^[a-f0-9]{64}$' OR service IS DISTINCT FROM rule->>'controllerServiceId' THEN RAISE EXCEPTION 'Invalid dispatcher.' USING ERRCODE='42501';END IF;
   -- Every prior revision is retained, but changes fence delivery until explicit operator reconciliation.
   INSERT INTO ${s}.alert_delivery_event SELECT t,a.occurrence_id,(SELECT COALESCE(max(ev.ordinal),0)+1 FROM ${s}.alert_delivery_event ev WHERE ev.tenant_id=t AND ev.occurrence_id=a.occurrence_id),'EXPIRED',jsonb_build_object('attempt',pending.attempt,'reason',CASE WHEN a.revision<>current_rev THEN 'RULE_REVISION_CHANGED' ELSE 'DEADLINE' END),now_at
    FROM ${s}.alert_occurrence a JOIN ${s}.alert_delivery pending USING(tenant_id,occurrence_id) WHERE a.tenant_id=t AND a.rule_id=p AND pending.state NOT IN ('ACKNOWLEDGED','EXPIRED','EXHAUSTED') AND (a.deadline_at<=now_at OR a.revision<>current_rev);
   UPDATE ${s}.alert_delivery x SET state='EXPIRED',lease_token=null,lease_until=null FROM ${s}.alert_occurrence a WHERE x.tenant_id=t AND a.tenant_id=t AND x.occurrence_id=a.occurrence_id AND a.rule_id=p AND x.state NOT IN ('ACKNOWLEDGED','EXPIRED','EXHAUSTED') AND (a.deadline_at<=now_at OR a.revision<>current_rev);
   IF rule->'enabled'<>'true' THEN result:=jsonb_build_object('claimed',false);EXIT claim_delivery;END IF;
   SELECT a.* INTO o FROM ${s}.alert_occurrence a JOIN ${s}.alert_delivery b USING(tenant_id,occurrence_id) WHERE a.tenant_id=t AND a.rule_id=p AND a.revision=current_rev AND a.deadline_at>now_at AND b.state IN ('PENDING','UNKNOWN','LEASED') AND b.next_at<=now_at AND (b.lease_until IS NULL OR b.lease_until<=now_at) ORDER BY a.sequence LIMIT 1;
   IF NOT FOUND THEN result:=jsonb_build_object('claimed',false);EXIT claim_delivery;END IF;
   SELECT * INTO d FROM ${s}.alert_delivery WHERE tenant_id=t AND occurrence_id=o.occurrence_id FOR UPDATE;
   IF d.state='LEASED' THEN INSERT INTO ${s}.alert_delivery_event SELECT t,o.occurrence_id,COALESCE(max(ordinal),0)+1,'UNKNOWN',jsonb_build_object('attempt',d.attempt,'reason','LEASE_EXPIRED'),now_at FROM ${s}.alert_delivery_event WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    UPDATE ${s}.alert_delivery SET state='UNKNOWN',lease_until=null,next_at=now_at+(rule->>'backoffMs')::integer*interval '1 millisecond' WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    result:=jsonb_build_object('claimed',false,'recoveredAmbiguousAttempt',true);EXIT claim_delivery;
   END IF;
   IF d.attempt>=(rule->>'maxAttempts')::integer THEN UPDATE ${s}.alert_delivery SET state='EXHAUSTED',lease_token=null,lease_until=null WHERE tenant_id=t AND occurrence_id=o.occurrence_id;INSERT INTO ${s}.alert_delivery_event SELECT t,o.occurrence_id,COALESCE(max(ordinal),0)+1,'EXHAUSTED',jsonb_build_object('attempt',d.attempt),now_at FROM ${s}.alert_delivery_event WHERE tenant_id=t AND occurrence_id=o.occurrence_id;result:=jsonb_build_object('claimed',false,'exhausted',true);EXIT claim_delivery;END IF;
   UPDATE ${s}.alert_delivery SET state='LEASED',attempt=attempt+1,lease_token=v->>'leaseToken',lease_until=LEAST(o.deadline_at,now_at+interval '5 seconds'),next_at=now_at WHERE tenant_id=t AND occurrence_id=o.occurrence_id RETURNING * INTO d;
   INSERT INTO ${s}.alert_delivery_event SELECT t,o.occurrence_id,COALESCE(max(ordinal),0)+1,'STARTED',jsonb_build_object('attempt',d.attempt),now_at FROM ${s}.alert_delivery_event WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
   result:=jsonb_build_object('claimed',true,'occurrenceId',o.occurrence_id,'revision',o.revision,'attempt',d.attempt,'leaseToken',d.lease_token,'deadlineAt',o.deadline_at,'receiverServiceId',rule->>'receiverServiceId','observation',o.observation_ref,'finding',o.finding,'reasons',o.reasons,'messageDigest','sha256:'||${s}.product_hash_v1(jsonb_build_object('occurrenceId',o.occurrence_id,'observation',o.observation_ref,'finding',o.finding,'reasons',o.reasons)));
   END claim_delivery;
  ELSIF op IN ('outcome','ack') THEN
   IF NOT ${s}.product_keys_v1(v,CASE WHEN op='ack' THEN ARRAY['attempt','leaseToken','messageDigest','occurrenceId','ruleId'] ELSE ARRAY['attempt','leaseToken','occurrenceId','ruleId'] END) OR COALESCE(v->>'occurrenceId','')!~'^alert-[a-f0-9]{64}$' OR COALESCE(v->>'leaseToken','')!~'^[a-f0-9]{64}$' OR COALESCE(v->>'attempt','')!~'^[1-8]$' THEN RAISE EXCEPTION 'Invalid delivery binding.' USING ERRCODE='22023';END IF;
   SELECT * INTO o FROM ${s}.alert_occurrence WHERE tenant_id=t AND rule_id=p AND occurrence_id=v->>'occurrenceId';
   SELECT * INTO d FROM ${s}.alert_delivery WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
   IF o.occurrence_id IS NULL OR d.occurrence_id IS NULL THEN RAISE EXCEPTION 'No delivery.' USING ERRCODE='P1704';END IF;
   IF o.revision<>current_rev OR d.attempt<>(v->>'attempt')::integer OR d.lease_token IS DISTINCT FROM v->>'leaseToken' THEN RAISE EXCEPTION 'Stale delivery fence.' USING ERRCODE='P1703';END IF;
   IF op='ack' THEN
    IF service IS DISTINCT FROM rule->>'receiverServiceId' THEN RAISE EXCEPTION 'Receiver identity refused.' USING ERRCODE='42501';END IF;
    hash:='sha256:'||${s}.product_hash_v1(jsonb_build_object('occurrenceId',o.occurrence_id,'observation',o.observation_ref,'finding',o.finding,'reasons',o.reasons));
    IF v->>'messageDigest' IS DISTINCT FROM hash THEN RAISE EXCEPTION 'Changed acknowledgement message.' USING ERRCODE='P1702';END IF;
    IF d.state='ACKNOWLEDGED' THEN RETURN jsonb_build_object('duplicate',true,'acknowledged',true);END IF;
    IF o.deadline_at<=now_at OR d.state NOT IN ('LEASED','UNKNOWN') THEN RAISE EXCEPTION 'Late acknowledgement.' USING ERRCODE='P1703';END IF;
    UPDATE ${s}.alert_delivery SET state='ACKNOWLEDGED',lease_until=null WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    INSERT INTO ${s}.alert_delivery_event SELECT t,o.occurrence_id,COALESCE(max(ordinal),0)+1,'ACKNOWLEDGED',jsonb_build_object('attempt',d.attempt,'actorId',u,'serviceId',service,'messageDigest',hash),now_at FROM ${s}.alert_delivery_event WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    result:=jsonb_build_object('acknowledged',true,'duplicate',false,'physicalActionAuthorized',false);
   ELSE
    IF service IS DISTINCT FROM rule->>'controllerServiceId' THEN RAISE EXCEPTION 'Dispatcher identity refused.' USING ERRCODE='42501';END IF;
    IF d.state='ACKNOWLEDGED' THEN RETURN jsonb_build_object('acknowledged',true);END IF;
    IF d.state='UNKNOWN' THEN RETURN jsonb_build_object('duplicate',true,'state','UNKNOWN');END IF;
    UPDATE ${s}.alert_delivery SET state='UNKNOWN',lease_until=null,next_at=now_at+LEAST(60000,(rule->>'backoffMs')::integer*power(2,d.attempt-1))::integer*interval '1 millisecond' WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    INSERT INTO ${s}.alert_delivery_event SELECT t,o.occurrence_id,COALESCE(max(ordinal),0)+1,'UNKNOWN',jsonb_build_object('attempt',d.attempt,'reason','NO_AUTHENTICATED_ACK'),now_at FROM ${s}.alert_delivery_event WHERE tenant_id=t AND occurrence_id=o.occurrence_id;
    result:=jsonb_build_object('state','UNKNOWN');
   END IF;
  ELSIF op='prune' THEN
   IF NOT ${s}.product_keys_v1(v,ARRAY['ruleId']) THEN RAISE EXCEPTION 'Invalid prune shape.' USING ERRCODE='22023';END IF;
   -- Retain the latest source sequence as a cursor/tombstone; deletion cannot permit replay as a new occurrence.
   DELETE FROM ${s}.alert_delivery_event e USING ${s}.alert_occurrence a WHERE e.tenant_id=t AND a.tenant_id=t AND e.occurrence_id=a.occurrence_id AND a.rule_id=p AND a.retain_until<now_at AND a.sequence<(SELECT max(sequence) FROM ${s}.alert_occurrence z WHERE z.tenant_id=t AND z.rule_id=p AND z.revision=a.revision);
   DELETE FROM ${s}.alert_delivery pending USING ${s}.alert_occurrence a WHERE pending.tenant_id=t AND a.tenant_id=t AND pending.occurrence_id=a.occurrence_id AND a.rule_id=p AND a.retain_until<now_at AND a.sequence<(SELECT max(sequence) FROM ${s}.alert_occurrence z WHERE z.tenant_id=t AND z.rule_id=p AND z.revision=a.revision);
   DELETE FROM ${s}.alert_occurrence a WHERE a.tenant_id=t AND a.rule_id=p AND a.retain_until<now_at AND a.sequence<(SELECT max(sequence) FROM ${s}.alert_occurrence z WHERE z.tenant_id=t AND z.rule_id=p AND z.revision=a.revision);GET DIAGNOSTICS removed=ROW_COUNT;
   result:=jsonb_build_object('removedOccurrences',removed,'latestCursorPreserved',true,'retainedSourceArtifactsDeleted',false);
  ELSE RAISE EXCEPTION 'Unknown alert operation.' USING ERRCODE='22023';END IF;
 END IF;
 hash:=${s}.append_service_audit_v1(t,u,COALESCE(service,'pilot-api'),'alerts.'||op,'alerts/rules/'||p,'succeeded',jsonb_build_object('operation',op,'result',result-'leaseToken'),now_at);
 RETURN result||jsonb_build_object('auditEventHash',hash,'authoritative',false,'physicalActionAuthorized',false);
END $alerts$;
REVOKE ALL ON FUNCTION ${s}.api_alert_control_v1(text,text,text,text,jsonb) FROM PUBLIC;
`
}
