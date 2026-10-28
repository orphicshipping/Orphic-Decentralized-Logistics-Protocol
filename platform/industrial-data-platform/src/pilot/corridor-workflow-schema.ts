/** Schema0013 adds enforcement to the existing workflow/compute authorities; no second queue or attempt ledger. */
export function corridorWorkflowSchemaSql(s:string):string{
 if(s!=="scale_runtime")throw Error("Unexpected corridor schema.")
 return `
CREATE OR REPLACE FUNCTION ${s}.guard_corridor_child_enqueue_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $corridor_child$
DECLARE f jsonb;b jsonb;d ${s}.workflow_definition_revision%ROWTYPE;w ${s}.workflow_run%ROWTYPE;binding jsonb;idx integer;g integer;key_value text;refs jsonb;
BEGIN
 IF NOT NEW.payload?'_workflow' THEN RETURN NEW;END IF;
 b:=NEW.payload->'_workflow';
 IF NOT ${s}.product_keys_v1(b,ARRAY['contract','deadline','definitionDigest','generation','index','parameters','payloadDigest','revision','runId','specDigest','supportingEvidence','tenantId','upstreamOutputDigests','workflow'])
  OR b->>'contract' IS DISTINCT FROM 'pilot.workflow-compute-binding.v1' OR b->>'workflow' IS DISTINCT FROM 'abstract-corridor-assessment.v1' OR b->>'tenantId' IS DISTINCT FROM NEW.tenant_id
  OR COALESCE(b->>'runId','')!~'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' OR COALESCE(b->>'revision','')!~'^[1-9][0-9]{0,3}$'
  OR COALESCE(b->>'index','') NOT IN ('0','1','2','3') OR COALESCE(b->>'generation','') NOT IN ('0','1')
  OR COALESCE(b->>'deadline','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
 THEN RAISE EXCEPTION 'Invalid server-owned corridor child binding.' USING ERRCODE='22023';END IF;
 SELECT * INTO w FROM ${s}.workflow_run WHERE tenant_id=NEW.tenant_id AND run_id=b->>'runId' FOR UPDATE;
 IF NOT FOUND OR w.state<>'leased' OR w.lease_until<=clock_timestamp() OR w.deadline_at<=clock_timestamp() OR w.deadline_at IS DISTINCT FROM (b->>'deadline')::timestamptz OR w.revision<>(b->>'revision')::integer OR w.generation<>(b->>'generation')::integer
 THEN RAISE EXCEPTION 'Corridor parent is stale, expired or cancelled.' USING ERRCODE='P1603';END IF;
 f:=NULLIF(current_setting('app.workflow_enqueue_fence',true),'')::jsonb;
 IF f IS NULL OR NOT ${s}.product_keys_v1(f,ARRAY['attempt','leaseToken','ownerId','revision','runId']) OR f->>'runId' IS DISTINCT FROM w.run_id OR f->>'revision' IS DISTINCT FROM w.revision::text OR f->>'attempt' IS DISTINCT FROM w.attempt::text OR f->>'ownerId' IS DISTINCT FROM w.owner_id OR f->>'leaseToken' IS DISTINCT FROM w.lease_token
 THEN RAISE EXCEPTION 'The exact current parent lease cannot authorize this child insertion.' USING ERRCODE='P1603';END IF;
 SELECT * INTO d FROM ${s}.workflow_definition_revision WHERE tenant_id=w.tenant_id AND plan_id=w.plan_id AND revision=w.revision;
 IF d.definition->>'workflow'<>'abstract-corridor-assessment.v1' OR d.digest IS DISTINCT FROM b->>'definitionDigest' OR d.definition->'enabled'<>'true'::jsonb
  OR EXISTS(SELECT 1 FROM ${s}.workflow_definition_revision newer WHERE newer.tenant_id=d.tenant_id AND newer.plan_id=d.plan_id AND newer.revision>d.revision)
 THEN RAISE EXCEPTION 'The immutable corridor definition differs.' USING ERRCODE='P1602';END IF;
 idx:=(b->>'index')::integer;g:=(b->>'generation')::integer;binding:=d.definition->'implementations'->idx;
 key_value:=${s}.product_hash_v1(jsonb_build_object('runId',w.run_id,'name',(ARRAY['abstract-spatial-selection','sampled-delay','routing-search','routing-candidate-check'])[idx+1],'generation',g));
 IF NEW.contract_id IS DISTINCT FROM binding->>'id' OR NEW.contract_version IS DISTINCT FROM binding->>'version' OR b->>'specDigest' IS DISTINCT FROM binding->>'specDigest' OR NEW.idempotency_key IS DISTINCT FROM 'workflow-'||key_value OR NEW.max_attempts<>3
  OR b->>'payloadDigest' IS DISTINCT FROM 'sha256:'||${s}.product_hash_v1(NEW.payload-'_workflow')
  OR NEW.parameter_digest IS DISTINCT FROM ${s}.product_hash_v1(b->'parameters')
  OR b->'parameters'->'requestEvidence'->>'observationId' IS DISTINCT FROM 'workflow-request-'||key_value
  OR NEW.input_digest IS DISTINCT FROM ${s}.product_hash_v1(jsonb_build_object('payload',NEW.payload,'sourceEvidence',b->'parameters'->'sourceEvidence','requestEvidence',b->'parameters'->'requestEvidence'))
  OR NOT EXISTS(SELECT 1 FROM ${s}.transformation_contract c WHERE c.contract_id=NEW.contract_id AND c.contract_version=NEW.contract_version AND c.spec_digest=binding->>'specDigest' AND c.spec->>'imageDigest'=binding->>'imageDigest' AND c.spec->'resources'=binding->'resources')
 THEN RAISE EXCEPTION 'Corridor child selection/input commitment differs.' USING ERRCODE='P1602';END IF;
 IF EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=w.tenant_id AND run_id=w.run_id AND step_index=idx AND stage='COMPLETED') THEN RAISE EXCEPTION 'A committed successful corridor child cannot be enqueued again.' USING ERRCODE='P1602';END IF;
 IF idx>0 AND NOT EXISTS(SELECT 1 FROM ${s}.workflow_step WHERE tenant_id=w.tenant_id AND run_id=w.run_id AND step_index=idx-1 AND stage='COMPLETED' AND body->>'handoffStatus'='READY') THEN RAISE EXCEPTION 'Corridor prerequisite remains held.' USING ERRCODE='P1605';END IF;
 IF b->'upstreamOutputDigests' IS DISTINCT FROM COALESCE((SELECT jsonb_agg(body->>'outputDigest' ORDER BY step_index) FROM ${s}.workflow_step WHERE tenant_id=w.tenant_id AND run_id=w.run_id AND step_index<idx AND stage='COMPLETED'),'[]'::jsonb)
 THEN RAISE EXCEPTION 'The exact upstream output commitments differ.' USING ERRCODE='P1602';END IF;
 refs:=d.definition->'sourceEvidence'||jsonb_build_array(d.declaration)||COALESCE((SELECT jsonb_agg(body->'derived' ORDER BY step_index) FROM ${s}.workflow_step WHERE tenant_id=w.tenant_id AND run_id=w.run_id AND step_index<idx AND stage='COMPLETED'),'[]'::jsonb);
 IF jsonb_typeof(b->'supportingEvidence') IS DISTINCT FROM 'array' OR NOT((b->'supportingEvidence') @> refs AND refs @> (b->'supportingEvidence'))
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(b->'parameters'->'sourceEvidence') x WHERE NOT(b->'supportingEvidence' @> jsonb_build_array(x-'objectKey')))
 THEN RAISE EXCEPTION 'The retained corridor context/source union differs.' USING ERRCODE='P1602';END IF;
 IF(SELECT count(*) FROM ${s}.compute_job WHERE tenant_id=w.tenant_id AND payload->'_workflow'->>'runId'=w.run_id)>=5 THEN RAISE EXCEPTION 'The absolute corridor child reservation is exhausted.' USING ERRCODE='P1613';END IF;
 RETURN NEW;
END $corridor_child$;
REVOKE ALL ON FUNCTION ${s}.guard_corridor_child_enqueue_v1() FROM PUBLIC;
DROP TRIGGER IF EXISTS corridor_child_enqueue ON ${s}.compute_job;
CREATE TRIGGER corridor_child_enqueue BEFORE INSERT ON ${s}.compute_job FOR EACH ROW EXECUTE FUNCTION ${s}.guard_corridor_child_enqueue_v1();
`
}
