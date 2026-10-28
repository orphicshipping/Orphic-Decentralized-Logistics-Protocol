/** Derive surface custody from a fresh, exact, authenticated API read. This
 * extends the existing receipt/audit chain; it grants no resource authority. */
export function surfaceReadSchemaSql(s: string): string {
  if (s !== "scale_runtime") throw new Error("Unexpected read schema.")
  return `
CREATE OR REPLACE FUNCTION ${s}.valid_surface_read_v1(t text,u text,f text,p text,r text,d text,n integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $surface_check$
 SELECT f IN ('ui','export','dossier','graph','object','mcp') AND p='read-surface:'||f
 AND EXISTS(SELECT 1 FROM ${s}.read_receipt b
   WHERE b.tenant_id=t AND b.subject=u AND b.surface='api' AND b.decision='ALLOWED'
   AND b.receipt_hash=NULLIF(current_setting('app.surface_read_witness',true),'')
   AND b.resource=r AND b.result_digest=d AND b.result_count=n
   AND (session_user::text<>'pilot_reviewer' OR b.purpose='review-action-status')
   AND (b.purpose IN ('compute-status','compute-result-inspection','temporal-state-inspection','instrumentation-catalog-inspection','twin-inspection','review-action-status','acquisition-status-inspection','workflow-inspection')
     OR (b.purpose='observation-inspection' AND n=1 AND ${s}.valid_observation_read_v1(t,r,d))
     OR ${s}.valid_product_read_v1(t,u,b.purpose,r,d))
   AND b.occurred_at<=clock_timestamp() AND b.occurred_at>=clock_timestamp()-interval '10 seconds'
   AND (f IN ('ui','export','mcp')
     OR (f='dossier' AND ${s}.valid_product_read_v1(t,u,b.purpose,r,d))
     OR (f='object' AND b.purpose='observation-inspection' AND n=1 AND ${s}.valid_observation_read_v1(t,r,d))
     OR (f IN ('object','graph') AND b.purpose='compute-result-inspection' AND EXISTS(
       SELECT 1 FROM ${s}.compute_job j WHERE j.tenant_id=t AND r='compute/'||j.id
       AND j.state='succeeded' AND j.output_digest=d
       AND (f='object' OR j.contract_id IN ('graph.import-graphify','graph.retrieve-bounded'))))))
$surface_check$;

CREATE OR REPLACE FUNCTION ${s}.valid_surface_audit_v1(t text,u text,a text,r text,o text,v jsonb)
-- A fresh statement snapshot is needed: the derived receipt was inserted by
-- the enclosing capability in this same SQL statement, before this audit.
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $surface_audit$
 SELECT a='read.surface' AND o='allowed'
 AND ${s}.product_keys_v1(v,ARRAY['readReceiptHash','sourcePurpose','sourceReadReceiptHash','surface'])
 AND EXISTS(SELECT 1 FROM ${s}.read_receipt x JOIN ${s}.read_receipt b
   ON b.tenant_id=x.tenant_id AND b.subject=x.subject AND b.resource=x.resource
   AND b.result_digest=x.result_digest AND b.result_count=x.result_count
   WHERE x.tenant_id=t AND x.subject=u AND x.resource=r AND x.decision='ALLOWED'
   AND x.receipt_hash=v->>'readReceiptHash' AND x.surface=v->>'surface'
   AND x.purpose='read-surface:'||x.surface AND x.surface<>'api'
   AND b.receipt_hash=v->>'sourceReadReceiptHash' AND b.surface='api' AND b.decision='ALLOWED'
   AND b.purpose=v->>'sourcePurpose' AND b.occurred_at<=x.occurred_at)
$surface_audit$;

CREATE OR REPLACE FUNCTION ${s}.project_read_receipt_v1(t text,u text,w text,f text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $project_read$
DECLARE owner_name name; b ${s}.read_receipt%ROWTYPE; projected record; prior_witness text;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
 IF owner_name IS NULL OR current_user::text<>owner_name::text
   OR session_user::text NOT IN ('pilot_api','pilot_reviewer',owner_name::text)
   OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t
 THEN RAISE EXCEPTION 'Surface receipt session denied.' USING ERRCODE='42501'; END IF;
 IF t IS NULL OR u IS NULL OR w IS NULL OR w!~'^[0-9a-f]{64}$'
   OR f IS NULL OR f NOT IN ('ui','export','dossier','graph','object','mcp')
 THEN RAISE EXCEPTION 'Invalid surface read witness.' USING ERRCODE='22023'; END IF;
 SELECT * INTO b FROM ${s}.read_receipt WHERE tenant_id=t AND subject=u AND receipt_hash=w AND surface='api' AND decision='ALLOWED';
 IF NOT FOUND OR b.result_digest IS NULL OR b.result_count IS NULL
 THEN RAISE EXCEPTION 'No exact source receipt.' USING ERRCODE='42501'; END IF;
 IF session_user::text='pilot_reviewer' AND b.purpose<>'review-action-status'
 THEN RAISE EXCEPTION 'Reviewer surface scope denied.' USING ERRCODE='42501'; END IF;
 prior_witness:=current_setting('app.surface_read_witness',true);
 PERFORM set_config('app.surface_read_witness',w,true);
 IF NOT ${s}.valid_surface_read_v1(t,u,f,'read-surface:'||f,b.resource,b.result_digest,b.result_count)
 THEN RAISE EXCEPTION 'Source receipt expired or surface does not match the resource.' USING ERRCODE='42501'; END IF;
 SELECT * INTO projected FROM ${s}.record_read_receipt_v1(t,u,f,'read-surface:'||f,b.resource,'ALLOWED',b.result_digest,b.result_count,NULL);
 PERFORM ${s}.api_append_audit_v1(t,u,CASE WHEN session_user::text='pilot_reviewer' THEN 'pilot-reviewer' ELSE 'pilot-api' END,
   'read.surface',b.resource,'allowed',jsonb_build_object('readReceiptHash',projected.receipt_hash,'sourceReadReceiptHash',w,'surface',f,'sourcePurpose',b.purpose),NULL);
 PERFORM set_config('app.surface_read_witness',COALESCE(prior_witness,''),true);
 RETURN jsonb_build_object('seq',projected.receipt_seq,'receiptHash',projected.receipt_hash,'sourceReadReceiptHash',w,
   'surface',f,'purpose','read-surface:'||f,'sourcePurpose',b.purpose,'resource',b.resource,'resultDigest',b.result_digest,'resultCount',b.result_count);
END
$project_read$;
REVOKE ALL ON FUNCTION ${s}.valid_surface_read_v1(text,text,text,text,text,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.valid_surface_audit_v1(text,text,text,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.project_read_receipt_v1(text,text,text,text) FROM PUBLIC;
`
}
