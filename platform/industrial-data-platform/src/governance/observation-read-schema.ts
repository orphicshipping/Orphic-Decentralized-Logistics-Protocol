/** Observation reads use the original retention audit and exact immutable
 * observation identity. No object-listing or new source-admission authority. */
export function observationReadSchemaSql(s:string):string {
  if(s!=="scale_runtime") throw new Error("Unexpected observation schema.")
  return `
CREATE OR REPLACE FUNCTION ${s}.valid_observation_read_v1(t text,r text,d text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $observation_read$
 SELECT r~'^observations/[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}/[a-f0-9]{64}$'
 AND d~'^[a-f0-9]{64}$' AND right(r,64)=d
 AND EXISTS(SELECT 1 FROM ${s}.audit_log a WHERE a.tenant_id=t AND a.action='observation.retain' AND a.outcome='succeeded'
   AND a.resource='observations/by-digest/'||d||'.json'
   AND a.detail->>'observationId'=split_part(r,'/',2) AND a.detail->>'observationDigest'='sha256:'||d)
$observation_read$;
CREATE OR REPLACE FUNCTION ${s}.valid_observation_read_audit_v1(t text,u text,a text,r text,o text,v jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $observation_audit$
 SELECT a='observation.read' AND o='allowed'
 AND v=jsonb_build_object('resultDigest',v->>'resultDigest','readReceiptHash',v->>'readReceiptHash')
 AND ${s}.valid_observation_read_v1(t,r,v->>'resultDigest')
 AND EXISTS(SELECT 1 FROM ${s}.read_receipt x WHERE x.tenant_id=t AND x.subject=u AND x.surface='api'
   AND x.purpose='observation-inspection' AND x.resource=r AND x.decision='ALLOWED' AND x.result_count=1
   AND x.result_digest=v->>'resultDigest' AND x.receipt_hash=v->>'readReceiptHash')
$observation_audit$;
REVOKE ALL ON FUNCTION ${s}.valid_observation_read_v1(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.valid_observation_read_audit_v1(text,text,text,text,text,jsonb) FROM PUBLIC;
`
}
