/** Custody follows actual queue transitions, inside the caller's transaction.
 * Runtime roles have no append capability and cannot rewrite an earlier attempt.
 */
export function computeAttemptSchemaSql(s: string): string {
  return `
LOCK TABLE ${s}.compute_job IN EXCLUSIVE MODE;
DO $attempt_cutover$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='${s}' AND table_name='compute_job' AND column_name='attempt_unrecorded_through') THEN
  ALTER TABLE ${s}.compute_job ADD COLUMN attempt_unrecorded_through integer NOT NULL DEFAULT 0 CHECK(attempt_unrecorded_through BETWEEN 0 AND attempt);
  -- Existing generations have no retained execution witness. Never invent one,
  -- including for a lease already active when this migration acquired its lock.
  UPDATE ${s}.compute_job SET attempt_unrecorded_through=attempt;
 END IF;
END
$attempt_cutover$;
CREATE TABLE IF NOT EXISTS ${s}.compute_attempt_event (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 attempt_id uuid NOT NULL,
 tenant_id text NOT NULL REFERENCES ${s}.tenant_quota(tenant_id),
 job_id text NOT NULL REFERENCES ${s}.compute_job(id) ON DELETE RESTRICT,
 generation integer NOT NULL CHECK(generation>0),
 phase text NOT NULL CHECK(phase IN ('started','terminal')),
 lease_token_hash text NOT NULL CHECK(lease_token_hash ~ '^[0-9a-f]{64}$'),
 input_digest text NOT NULL CHECK(input_digest ~ '^[0-9a-f]{64}$'),
 parameter_digest text NOT NULL CHECK(parameter_digest ~ '^[0-9a-f]{64}$'),
 contract_id text NOT NULL,
 contract_version text NOT NULL,
 spec_digest text NOT NULL CHECK(spec_digest ~ '^[0-9a-f]{64}$'),
 runtime text NOT NULL CHECK(runtime IN ('node','python','rust','julia')),
 source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
 image_digest text CHECK(image_digest IS NULL OR image_digest ~ '^sha256:[0-9a-f]{64}$'),
 resources jsonb NOT NULL CHECK(jsonb_typeof(resources)='object'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 outcome text CHECK(outcome IN ('succeeded','failed','timeout','lease-expired','cancelled')),
 error_code text CHECK(error_code IS NULL OR length(error_code) BETWEEN 1 AND 128),
 output_digest text CHECK(output_digest IS NULL OR output_digest ~ '^[0-9a-f]{64}$'),
 output_observation_ids text[] NOT NULL DEFAULT '{}',
 output_artifact_ids text[] NOT NULL DEFAULT '{}',
 result_key text,
 partial_result text NOT NULL DEFAULT 'none-retained' CHECK(partial_result='none-retained'),
 admission text NOT NULL DEFAULT 'UNADMITTED' CHECK(admission='UNADMITTED'),
 authoritative boolean NOT NULL DEFAULT false CHECK(NOT authoritative),
 UNIQUE(job_id,generation,phase),
 UNIQUE(attempt_id,phase),
 CHECK((phase='started' AND outcome IS NULL AND error_code IS NULL AND output_digest IS NULL AND result_key IS NULL)
    OR (phase='terminal' AND outcome IS NOT NULL)),
 CHECK((outcome='succeeded' AND output_digest IS NOT NULL AND result_key='compute/'||job_id||'/results/'||output_digest||'.json'
      AND cardinality(output_observation_ids)+cardinality(output_artifact_ids)>0)
    OR (outcome IS DISTINCT FROM 'succeeded' AND output_digest IS NULL AND result_key IS NULL
      AND cardinality(output_observation_ids)=0 AND cardinality(output_artifact_ids)=0))
);
CREATE INDEX IF NOT EXISTS compute_attempt_event_job_idx ON ${s}.compute_attempt_event(tenant_id,job_id,generation DESC,phase);

CREATE OR REPLACE FUNCTION ${s}.guard_compute_attempt_event_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard_attempt$
BEGIN
 IF TG_OP<>'INSERT' OR pg_trigger_depth()<>2 THEN
  RAISE EXCEPTION 'Compute attempt custody is append-only through queue transitions.' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END
$guard_attempt$;
DROP TRIGGER IF EXISTS compute_attempt_event_immutable ON ${s}.compute_attempt_event;
CREATE TRIGGER compute_attempt_event_immutable BEFORE INSERT OR UPDATE OR DELETE ON ${s}.compute_attempt_event
 FOR EACH ROW EXECUTE FUNCTION ${s}.guard_compute_attempt_event_v1();
DROP TRIGGER IF EXISTS compute_attempt_event_no_truncate ON ${s}.compute_attempt_event;
CREATE TRIGGER compute_attempt_event_no_truncate BEFORE TRUNCATE ON ${s}.compute_attempt_event
 FOR EACH STATEMENT EXECUTE FUNCTION ${s}.guard_compute_attempt_event_v1();

CREATE OR REPLACE FUNCTION ${s}.retain_compute_attempt_transition_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $retain_attempt$
DECLARE
 selected ${s}.transformation_contract%ROWTYPE;
 started ${s}.compute_attempt_event%ROWTYPE;
 terminal_outcome text;
BEGIN
 IF NEW.attempt_unrecorded_through<>OLD.attempt_unrecorded_through THEN
  RAISE EXCEPTION 'The compute attempt custody cutover is immutable.';
 END IF;
 IF OLD.state='leased' AND (
  ROW(NEW.id,NEW.tenant_id,NEW.contract_id,NEW.contract_version,NEW.input_digest,NEW.parameter_digest,NEW.attempt)
   IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.contract_id,OLD.contract_version,OLD.input_digest,OLD.parameter_digest,OLD.attempt)
  OR (NEW.state='leased' AND ROW(NEW.lease_owner,NEW.lease_token) IS DISTINCT FROM ROW(OLD.lease_owner,OLD.lease_token))
 ) THEN RAISE EXCEPTION 'An active compute attempt identity cannot change.'; END IF;
 IF NEW.state='leased' AND OLD.state<>'leased' THEN
  IF NEW.attempt<>OLD.attempt+1 THEN RAISE EXCEPTION 'A compute lease must advance one generation.'; END IF;
  SELECT * INTO STRICT selected FROM ${s}.transformation_contract WHERE contract_id=NEW.contract_id AND contract_version=NEW.contract_version;
  INSERT INTO ${s}.compute_attempt_event(attempt_id,tenant_id,job_id,generation,phase,lease_token_hash,input_digest,parameter_digest,
   contract_id,contract_version,spec_digest,runtime,source_digest,image_digest,resources)
  VALUES(gen_random_uuid(),NEW.tenant_id,NEW.id,NEW.attempt,'started',encode(sha256(convert_to(NEW.lease_token,'UTF8')),'hex'),NEW.input_digest,NEW.parameter_digest,
   selected.contract_id,selected.contract_version,selected.spec_digest,selected.runtime,lower(selected.spec->>'sourceDigest'),lower(selected.spec->>'imageDigest'),selected.spec->'resources');
 ELSIF OLD.state='leased' AND NEW.state<>'leased' THEN
  SELECT * INTO started FROM ${s}.compute_attempt_event WHERE job_id=OLD.id AND generation=OLD.attempt AND phase='started';
  IF NOT FOUND THEN
   IF OLD.attempt<=OLD.attempt_unrecorded_through THEN RETURN NEW; END IF;
   RAISE EXCEPTION 'The compute lease has no retained attempt identity.';
  END IF;
  IF started.lease_token_hash<>encode(sha256(convert_to(OLD.lease_token,'UTF8')),'hex') THEN RAISE EXCEPTION 'The retained compute lease fence differs.'; END IF;
  terminal_outcome:=CASE WHEN NEW.state='succeeded' THEN 'succeeded' WHEN NEW.state='cancelled' THEN 'cancelled'
   WHEN NEW.error_code='lease-expired' AND OLD.lease_until<=clock_timestamp() THEN 'lease-expired'
   WHEN NEW.error_code='worker-timeout' THEN 'timeout' ELSE 'failed' END;
  INSERT INTO ${s}.compute_attempt_event(attempt_id,tenant_id,job_id,generation,phase,lease_token_hash,input_digest,parameter_digest,
   contract_id,contract_version,spec_digest,runtime,source_digest,image_digest,resources,outcome,error_code,output_digest,output_observation_ids,output_artifact_ids,result_key)
  VALUES(started.attempt_id,started.tenant_id,started.job_id,started.generation,'terminal',started.lease_token_hash,started.input_digest,started.parameter_digest,
   started.contract_id,started.contract_version,started.spec_digest,started.runtime,started.source_digest,started.image_digest,started.resources,terminal_outcome,NEW.error_code,
   CASE WHEN terminal_outcome='succeeded' THEN NEW.output_digest END,
   CASE WHEN terminal_outcome='succeeded' THEN NEW.output_observation_ids ELSE '{}'::text[] END,
   CASE WHEN terminal_outcome='succeeded' THEN NEW.output_artifact_ids ELSE '{}'::text[] END,
   CASE WHEN terminal_outcome='succeeded' THEN 'compute/'||NEW.id||'/results/'||NEW.output_digest||'.json' END);
 END IF;
 RETURN NEW;
END
$retain_attempt$;
DROP TRIGGER IF EXISTS compute_job_attempt_custody ON ${s}.compute_job;
CREATE TRIGGER compute_job_attempt_custody AFTER UPDATE ON ${s}.compute_job
 FOR EACH ROW EXECUTE FUNCTION ${s}.retain_compute_attempt_transition_v1();
ALTER TABLE ${s}.compute_attempt_event ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS compute_attempt_event_tenant ON ${s}.compute_attempt_event;
CREATE POLICY compute_attempt_event_tenant ON ${s}.compute_attempt_event USING (
 tenant_id=NULLIF(current_setting('app.tenant_id',true),'')
 AND EXISTS(SELECT 1 FROM ${s}.compute_job job WHERE job.id=job_id AND job.tenant_id=compute_attempt_event.tenant_id)
);
REVOKE ALL ON FUNCTION ${s}.guard_compute_attempt_event_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION ${s}.retain_compute_attempt_transition_v1() FROM PUBLIC;
`
}
