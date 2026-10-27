/** Additive state-claim persistence inside the existing coordination authority.
 * Rows are unadmitted assertions; no canonical-state or publication capability. */
export function temporalSchemaSql(schema: string): string {
  // The schema comes from the fixed installer constant, never request data.
  if (schema !== "scale_runtime") throw new Error("Unexpected temporal schema.")
  return `
CREATE TABLE IF NOT EXISTS ${schema}.temporal_claim (
  tenant_id text NOT NULL REFERENCES ${schema}.tenant_quota(tenant_id),
  claim_id text NOT NULL,
  entity_id text NOT NULL,
  draft jsonb NOT NULL,
  recorded_at timestamptz NOT NULL,
  created_by text NOT NULL,
  PRIMARY KEY (tenant_id, claim_id)
);
CREATE INDEX IF NOT EXISTS temporal_claim_entity_time ON ${schema}.temporal_claim (tenant_id, entity_id, recorded_at, claim_id);
ALTER TABLE ${schema}.temporal_claim ENABLE ROW LEVEL SECURITY;
DO $temporal_policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='${schema}' AND tablename='temporal_claim' AND policyname='temporal_claim_isolation') THEN
    CREATE POLICY temporal_claim_isolation ON ${schema}.temporal_claim
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
END
$temporal_policy$;

CREATE OR REPLACE FUNCTION ${schema}.api_append_temporal_claim_v1(tenant_value text, subject_value text, draft_value jsonb)
RETURNS TABLE(draft jsonb, recorded_at timestamptz, was_duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $append_temporal$
DECLARE
  owner_name text;
  existing ${schema}.temporal_claim%ROWTYPE;
  predecessor ${schema}.temporal_claim%ROWTYPE;
  effective_at timestamptz;
  latest_at timestamptz;
  clock_attempts integer := 0;
  from_at timestamptz;
  to_at timestamptz;
BEGIN
  SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${schema}';
  IF owner_name IS NULL OR current_user::text <> owner_name OR session_user::text NOT IN ('pilot_api', owner_name)
    OR NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_value THEN
    RAISE EXCEPTION 'The authenticated session cannot append this tenant claim.' USING ERRCODE='42501';
  END IF;
  IF tenant_value IS NULL OR tenant_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR subject_value IS NULL OR length(subject_value) NOT BETWEEN 1 AND 256 OR subject_value ~ '[[:cntrl:]]'
    OR draft_value IS NULL OR jsonb_typeof(draft_value) <> 'object' OR octet_length(draft_value::text) > 65536
  THEN RAISE EXCEPTION 'Invalid temporal input.' USING ERRCODE='22023'; END IF;
  IF ARRAY(SELECT jsonb_object_keys(draft_value) ORDER BY 1) <> ARRAY['corrects','entityId','id','predicate','sourceEvidence','status','valid','value']
    OR COALESCE(draft_value->>'id','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR COALESCE(draft_value->>'entityId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR COALESCE(draft_value->>'predicate','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR jsonb_typeof(draft_value->'id') <> 'string' OR jsonb_typeof(draft_value->'entityId') <> 'string' OR jsonb_typeof(draft_value->'predicate') <> 'string'
    OR jsonb_typeof(draft_value->'status') <> 'string' OR COALESCE(draft_value->>'status','') NOT IN ('ASSERTED','RETRACTED')
    OR jsonb_typeof(draft_value->'corrects') NOT IN ('null','string')
    OR (draft_value->>'corrects' IS NOT NULL AND (draft_value->>'corrects' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$' OR draft_value->>'corrects'=draft_value->>'id'))
    OR (draft_value->>'status'='RETRACTED' AND draft_value->>'corrects' IS NULL)
    OR jsonb_typeof(draft_value->'valid') <> 'object' OR jsonb_typeof(draft_value->'sourceEvidence') <> 'array'
  THEN RAISE EXCEPTION 'Invalid temporal draft shape or identity.' USING ERRCODE='22023'; END IF;
  IF ARRAY(SELECT jsonb_object_keys(draft_value->'valid') ORDER BY 1) <> ARRAY['from','to']
    OR jsonb_typeof(draft_value->'valid'->'from') <> 'string' OR jsonb_typeof(draft_value->'valid'->'to') NOT IN ('null','string')
    OR jsonb_array_length(draft_value->'sourceEvidence') NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'Invalid temporal interval or source set.' USING ERRCODE='22023'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(draft_value->'sourceEvidence') entry
    WHERE jsonb_typeof(entry) <> 'object'
  ) THEN RAISE EXCEPTION 'Invalid temporal source reference.' USING ERRCODE='22023'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(draft_value->'sourceEvidence') entry
    WHERE ARRAY(SELECT jsonb_object_keys(entry) ORDER BY 1) <> ARRAY['observationDigest','observationId']
      OR jsonb_typeof(entry->'observationId') <> 'string' OR jsonb_typeof(entry->'observationDigest') <> 'string'
      OR COALESCE(entry->>'observationId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
      OR COALESCE(entry->>'observationDigest','') !~ '^sha256:[a-f0-9]{64}$'
  ) OR (SELECT count(DISTINCT entry->>'observationId') FROM jsonb_array_elements(draft_value->'sourceEvidence') entry) <> jsonb_array_length(draft_value->'sourceEvidence')
  THEN RAISE EXCEPTION 'Invalid or duplicate temporal source reference.' USING ERRCODE='22023'; END IF;
  BEGIN
    from_at := (draft_value->'valid'->>'from')::timestamptz;
    to_at := (draft_value->'valid'->>'to')::timestamptz;
    IF from_at IS NULL OR NOT isfinite(from_at) OR (to_at IS NOT NULL AND (NOT isfinite(to_at) OR to_at <= from_at))
      OR draft_value->'valid'->>'from' <> to_char(from_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      OR (to_at IS NOT NULL AND draft_value->'valid'->>'to' <> to_char(to_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    THEN RAISE EXCEPTION 'Invalid temporal interval.'; END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid temporal interval.' USING ERRCODE='22023'; END;
  PERFORM pg_advisory_xact_lock(hashtext('temporal:' || tenant_value));
  SELECT claim.* INTO existing FROM ${schema}.temporal_claim claim WHERE claim.tenant_id=tenant_value AND claim.claim_id=draft_value->>'id';
  IF FOUND THEN
    IF existing.draft <> draft_value THEN RAISE EXCEPTION 'Temporal claim identity conflicts with different content.' USING ERRCODE='P1102'; END IF;
    RETURN QUERY SELECT existing.draft, existing.recorded_at, true; RETURN;
  END IF;
  IF (SELECT count(*) FROM ${schema}.temporal_claim claim WHERE claim.tenant_id=tenant_value AND claim.entity_id=draft_value->>'entityId') >= 1000
  THEN RAISE EXCEPTION 'Temporal entity history exceeds its 1000-claim bound.' USING ERRCODE='P1103'; END IF;
  effective_at := date_trunc('milliseconds', clock_timestamp());
  SELECT max(claim.recorded_at) INTO latest_at FROM ${schema}.temporal_claim claim
    WHERE claim.tenant_id=tenant_value AND claim.entity_id=draft_value->>'entityId';
  -- Preserve old known-at views even for rapid successive appends. Wait for
  -- actual server-clock progress rather than inventing a future timestamp.
  WHILE latest_at IS NOT NULL AND effective_at <= latest_at LOOP
    IF clock_attempts >= 8 THEN RAISE EXCEPTION 'The temporal recording clock did not progress.' USING ERRCODE='P1104'; END IF;
    PERFORM pg_sleep(0.001);
    effective_at := date_trunc('milliseconds', clock_timestamp());
    clock_attempts := clock_attempts + 1;
  END LOOP;
  IF draft_value->>'corrects' IS NOT NULL THEN
    SELECT claim.* INTO predecessor FROM ${schema}.temporal_claim claim
    WHERE claim.tenant_id=tenant_value AND claim.claim_id=draft_value->>'corrects';
    IF NOT FOUND OR predecessor.entity_id <> draft_value->>'entityId' OR predecessor.draft->>'predicate' <> draft_value->>'predicate'
      OR predecessor.recorded_at > effective_at THEN
      RAISE EXCEPTION 'Invalid temporal correction edge.' USING ERRCODE='P1101';
    END IF;
  END IF;
  INSERT INTO ${schema}.temporal_claim (tenant_id, claim_id, entity_id, draft, recorded_at, created_by)
  VALUES (tenant_value, draft_value->>'id', draft_value->>'entityId', draft_value, effective_at, subject_value);
  PERFORM ${schema}.api_append_audit_v1(tenant_value, subject_value, 'pilot-api', 'state.claim.append',
    'state/claims/' || (draft_value->>'id'), 'succeeded',
    jsonb_build_object('entityId',draft_value->>'entityId','standing','UNADMITTED','authoritative',false), NULL);
  RETURN QUERY SELECT draft_value, effective_at, false;
END
$append_temporal$;
`
}
