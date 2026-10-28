/** Bounded authenticated refused-read custody extends the same receipt/audit
 * chain. A denial can never be projected as an allowed source witness. */
export function readDenialSchemaSql(s:string):string {
  if(s!=="scale_runtime") throw new Error("Unexpected read denial schema.")
  return `
CREATE INDEX IF NOT EXISTS read_receipt_denied_subject_time_idx ON ${s}.read_receipt(tenant_id,subject,occurred_at) WHERE decision='DENIED';
CREATE OR REPLACE FUNCTION ${s}.valid_read_denial_v1(t text,u text,f text,p text,r text,d text,n integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $denial_guard$
 SELECT f IN ('api','ui','export','dossier','object','graph','mcp') AND d IS NULL AND n IS NULL
 AND r~'^read-requests/[a-f0-9]{64}$'
 AND p~'^read-denied:(observations|compute|instruments|twin|state|packages|review|read|review-read|mcp|acquisition|workflows):(400|403|404|409|413|422):[a-z][a-z0-9-]{0,63}$'
 AND current_setting('app.read_denial_witness',true)=${s}.product_hash_v1(jsonb_build_array(t,u,f,p,r))
$denial_guard$;

CREATE OR REPLACE FUNCTION ${s}.valid_read_denial_audit_v1(t text,u text,a text,r text,o text,v jsonb)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $denial_audit$
 SELECT a='read.denied' AND o='denied'
 AND ${s}.product_keys_v1(v,ARRAY['errorCode','readReceiptHash','requestDigest','route','status','surface'])
 AND EXISTS(SELECT 1 FROM ${s}.read_receipt x WHERE x.tenant_id=t AND x.subject=u AND x.resource=r AND x.decision='DENIED'
   AND x.result_digest IS NULL AND x.result_count IS NULL AND x.receipt_hash=v->>'readReceiptHash'
   AND x.surface=v->>'surface' AND r='read-requests/'||(v->>'requestDigest')
   AND x.purpose='read-denied:'||(v->>'route')||':'||(v->>'status')||':'||(v->>'errorCode'))
$denial_audit$;

CREATE OR REPLACE FUNCTION ${s}.record_read_denial_v1(t text,u text,f text,k text,h text,c integer,e text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $record_denial$
DECLARE owner_name text;p text;r text;prior_witness text;receipt record;audit_record record;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
 IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api','pilot_reviewer',owner_name)
   OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM t
 THEN RAISE EXCEPTION 'Read denial session denied.' USING ERRCODE='42501'; END IF;
 IF t IS NULL OR t!~'^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR u IS NULL OR length(u) NOT BETWEEN 1 AND 256 OR u~'[[:cntrl:]]'
   OR f IS NULL OR f NOT IN ('api','ui','export','dossier','object','graph','mcp')
   OR k IS NULL OR k NOT IN ('observations','compute','instruments','twin','state','packages','review','read','review-read','mcp','acquisition','workflows')
   OR h IS NULL OR h!~'^[a-f0-9]{64}$' OR c IS NULL OR c NOT IN (400,403,404,409,413,422)
   OR e IS NULL OR e!~'^[a-z][a-z0-9-]{0,63}$'
 THEN RAISE EXCEPTION 'Invalid bounded read denial.' USING ERRCODE='22023'; END IF;
 IF (session_user::text='pilot_reviewer' AND k NOT IN ('review','review-read'))
   OR (session_user::text='pilot_api' AND k IN ('review','review-read'))
 THEN RAISE EXCEPTION 'Read denial service scope mismatch.' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ${s}.tenant_quota WHERE tenant_id=t)
 THEN RAISE EXCEPTION 'No provisioned tenant custody.' USING ERRCODE='23503'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('read-receipt:'||t));
 IF (SELECT count(*) FROM ${s}.read_receipt WHERE tenant_id=t AND subject=u AND decision='DENIED' AND occurred_at>clock_timestamp()-interval '1 minute')>=120
   OR (SELECT count(*) FROM ${s}.read_receipt WHERE tenant_id=t AND decision='DENIED' AND occurred_at>clock_timestamp()-interval '1 minute')>=1200
 THEN RAISE EXCEPTION 'Bounded read denial budget exhausted.' USING ERRCODE='P2901'; END IF;
 p:='read-denied:'||k||':'||c::text||':'||e;r:='read-requests/'||h;
 prior_witness:=current_setting('app.read_denial_witness',true);
 PERFORM set_config('app.read_denial_witness',${s}.product_hash_v1(jsonb_build_array(t,u,f,p,r)),true);
 SELECT * INTO receipt FROM ${s}.append_read_receipt_v1(t,u,f,p,r,'DENIED',NULL,NULL,NULL);
 SELECT * INTO audit_record FROM ${s}.api_append_audit_v1(t,u,CASE WHEN session_user::text='pilot_reviewer' THEN 'pilot-reviewer' ELSE 'pilot-api' END,
   'read.denied',r,'denied',jsonb_build_object('errorCode',e,'readReceiptHash',receipt.receipt_hash,'requestDigest',h,'route',k,'status',c,'surface',f),NULL);
 PERFORM set_config('app.read_denial_witness',COALESCE(prior_witness,''),true);
 RETURN jsonb_build_object('seq',receipt.receipt_seq,'receiptHash',receipt.receipt_hash,'auditEventHash',audit_record.event_hash,'decision','DENIED','surface',f,'purpose',p);
END
$record_denial$;
REVOKE ALL ON FUNCTION ${s}.valid_read_denial_v1(text,text,text,text,text,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.valid_read_denial_audit_v1(text,text,text,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.record_read_denial_v1(text,text,text,text,text,integer,text) FROM PUBLIC;
`
}
