-- Frozen schema 0004 fixture used to exercise the real 0004 -> 0005 migration path.
CREATE SCHEMA IF NOT EXISTS scale_runtime;

CREATE TABLE IF NOT EXISTS scale_runtime.schema_version (
  version text PRIMARY KEY,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS scale_runtime.transformation_contract (
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  spec_digest text NOT NULL CHECK (spec_digest ~ '^[0-9a-f]{64}$'),
  spec jsonb NOT NULL,
  runtime text NOT NULL CHECK (runtime IN ('node', 'python', 'rust', 'julia')),
  deterministic boolean NOT NULL,
  cacheable boolean NOT NULL,
  max_concurrency integer NOT NULL CHECK (max_concurrency > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (contract_id, contract_version)
);

CREATE TABLE IF NOT EXISTS scale_runtime.tenant_quota (
  tenant_id text PRIMARY KEY,
  max_queued integer NOT NULL CHECK (max_queued > 0),
  max_active integer NOT NULL CHECK (max_active > 0),
  max_payload_bytes integer NOT NULL CHECK (max_payload_bytes > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS scale_runtime.compute_job (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  idempotency_key text NOT NULL,
  input_digest text NOT NULL CHECK (input_digest ~ '^[0-9a-f]{64}$'),
  parameter_digest text NOT NULL CHECK (parameter_digest ~ '^[0-9a-f]{64}$'),
  input_observation_ids text[] NOT NULL CHECK (cardinality(input_observation_ids) > 0),
  payload jsonb NOT NULL,
  payload_bytes integer NOT NULL CHECK (payload_bytes >= 0),
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
  state text NOT NULL CHECK (state IN ('queued', 'leased', 'retry', 'succeeded', 'dead-letter', 'cancelled')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL CHECK (max_attempts > 0),
  available_at timestamptz NOT NULL,
  lease_owner text,
  lease_until timestamptz,
  output_digest text CHECK (output_digest IS NULL OR output_digest ~ '^[0-9a-f]{64}$'),
  output_observation_ids text[] NOT NULL DEFAULT '{}',
  output_admission text NOT NULL DEFAULT 'UNADMITTED' CHECK (output_admission = 'UNADMITTED'),
  error_code text,
  error_detail text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES scale_runtime.transformation_contract(contract_id, contract_version),
  UNIQUE (tenant_id, idempotency_key),
  CHECK ((state = 'leased') = (lease_owner IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK (state <> 'succeeded' OR (output_digest IS NOT NULL AND cardinality(output_observation_ids) > 0))
);

CREATE INDEX IF NOT EXISTS compute_job_ready_idx
  ON scale_runtime.compute_job (priority DESC, available_at, created_at)
  WHERE state IN ('queued', 'retry');
CREATE INDEX IF NOT EXISTS compute_job_tenant_state_idx
  ON scale_runtime.compute_job (tenant_id, state);
CREATE INDEX IF NOT EXISTS compute_job_expired_lease_idx
  ON scale_runtime.compute_job (lease_until)
  WHERE state = 'leased';

CREATE TABLE IF NOT EXISTS scale_runtime.compute_lineage (
  job_id text NOT NULL REFERENCES scale_runtime.compute_job(id) ON DELETE RESTRICT,
  input_observation_id text NOT NULL,
  output_observation_id text NOT NULL,
  PRIMARY KEY (job_id, input_observation_id, output_observation_id)
);

CREATE TABLE IF NOT EXISTS scale_runtime.transformation_cache (
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  input_digest text NOT NULL,
  parameter_digest text NOT NULL,
  output_digest text NOT NULL,
  output_observation_ids text[] NOT NULL CHECK (cardinality(output_observation_ids) > 0),
  source_job_id text NOT NULL REFERENCES scale_runtime.compute_job(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, contract_id, contract_version, input_digest, parameter_digest),
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES scale_runtime.transformation_contract(contract_id, contract_version)
);

-- Upgrade a 0001 cache in place. Cache rows inherit the tenant of their source
-- job; no cross-tenant key is retained during the primary-key replacement.
ALTER TABLE scale_runtime.transformation_cache ADD COLUMN IF NOT EXISTS tenant_id text;
UPDATE scale_runtime.transformation_cache cache
SET tenant_id = job.tenant_id
FROM scale_runtime.compute_job job
WHERE cache.source_job_id = job.id AND cache.tenant_id IS NULL;
DO $cache_upgrade$
BEGIN
  IF EXISTS (SELECT 1 FROM scale_runtime.transformation_cache WHERE tenant_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot migrate transformation_cache: a source job has no tenant.';
  END IF;
  ALTER TABLE scale_runtime.transformation_cache ALTER COLUMN tenant_id SET NOT NULL;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint constraint_row
    JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
    JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
    WHERE namespace_row.nspname = 'scale_runtime'
      AND table_row.relname = 'transformation_cache'
      AND constraint_row.contype = 'p'
      AND pg_get_constraintdef(constraint_row.oid) LIKE 'PRIMARY KEY (tenant_id,%'
  ) THEN
    ALTER TABLE scale_runtime.transformation_cache DROP CONSTRAINT IF EXISTS transformation_cache_pkey;
    ALTER TABLE scale_runtime.transformation_cache
      ADD CONSTRAINT transformation_cache_pkey PRIMARY KEY (tenant_id, contract_id, contract_version, input_digest, parameter_digest);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'scale_runtime.transformation_cache'::regclass
      AND conname = 'transformation_cache_tenant_id_fkey'
  ) THEN
    ALTER TABLE scale_runtime.transformation_cache
      ADD CONSTRAINT transformation_cache_tenant_id_fkey FOREIGN KEY (tenant_id)
      REFERENCES scale_runtime.tenant_quota(tenant_id);
  END IF;
END
$cache_upgrade$;

CREATE TABLE IF NOT EXISTS scale_runtime.compute_outbox (
  event_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  job_id text NOT NULL REFERENCES scale_runtime.compute_job(id) ON DELETE RESTRICT,
  topic text NOT NULL CHECK (topic IN ('compute.completed', 'compute.dead-letter')),
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL,
  publisher_id text,
  lease_until timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((publisher_id IS NULL) = (lease_until IS NULL))
);
CREATE INDEX IF NOT EXISTS compute_outbox_ready_idx
  ON scale_runtime.compute_outbox (available_at, created_at)
  WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS scale_runtime.tenant_budget (
  tenant_id text PRIMARY KEY REFERENCES scale_runtime.tenant_quota(tenant_id),
  monthly_limit_microusd bigint NOT NULL CHECK (monthly_limit_microusd > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS scale_runtime.compute_cost (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  job_id text NOT NULL UNIQUE REFERENCES scale_runtime.compute_job(id) ON DELETE RESTRICT,
  runtime text NOT NULL CHECK (runtime IN ('node', 'python', 'rust', 'julia')),
  estimated_microusd bigint NOT NULL CHECK (estimated_microusd >= 0),
  actual_microusd bigint CHECK (actual_microusd IS NULL OR actual_microusd >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS scale_runtime.audit_log (
  seq bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  actor_id text NOT NULL,
  service_id text,
  action text NOT NULL,
  resource text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('allowed', 'denied', 'succeeded', 'failed')),
  detail jsonb NOT NULL,
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  event_hash text NOT NULL CHECK (event_hash ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL,
  UNIQUE (tenant_id, event_hash)
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_time_idx
  ON scale_runtime.audit_log (tenant_id, occurred_at, seq);

CREATE TABLE IF NOT EXISTS scale_runtime.action_proposal (
  action_digest text PRIMARY KEY CHECK (action_digest ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  action_type text NOT NULL,
  resource text NOT NULL,
  scope text NOT NULL,
  purpose text NOT NULL,
  input_digest text NOT NULL CHECK (input_digest ~ '^[0-9a-f]{64}$'),
  requested_by text NOT NULL,
  requested_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'HELD' CHECK (state IN ('HELD', 'REFUSED', 'CANCELLED')),
  payload jsonb NOT NULL,
  UNIQUE (action_digest, tenant_id),
  UNIQUE (tenant_id, action_type, resource, input_digest)
);
CREATE INDEX IF NOT EXISTS action_proposal_tenant_time_idx
  ON scale_runtime.action_proposal (tenant_id, requested_at, action_digest);

CREATE TABLE IF NOT EXISTS scale_runtime.action_review (
  seq bigserial PRIMARY KEY,
  action_digest text NOT NULL,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  kind text NOT NULL CHECK (kind IN ('source-rights', 'security-review', 'recovery-exercise', 'operations-readiness')),
  decision text NOT NULL CHECK (decision IN ('APPROVED', 'REFUSED')),
  approved_by text NOT NULL,
  approver_role text NOT NULL,
  evidence_digest text NOT NULL CHECK (evidence_digest ~ '^[0-9a-f]{64}$'),
  scope text NOT NULL,
  purpose text NOT NULL,
  reviewed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (reviewed_at < expires_at),
  FOREIGN KEY (action_digest, tenant_id)
    REFERENCES scale_runtime.action_proposal(action_digest, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT action_review_seq_tenant_key UNIQUE (seq, tenant_id),
  UNIQUE (action_digest, kind, approved_by, reviewed_at)
);
CREATE INDEX IF NOT EXISTS action_review_action_time_idx
  ON scale_runtime.action_review (action_digest, reviewed_at, seq);

DO $action_review_upgrade$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'scale_runtime.action_review'::regclass
      AND conname = 'action_review_seq_tenant_key'
  ) THEN
    ALTER TABLE scale_runtime.action_review
      ADD CONSTRAINT action_review_seq_tenant_key UNIQUE (seq, tenant_id);
  END IF;
END
$action_review_upgrade$;

CREATE TABLE IF NOT EXISTS scale_runtime.action_review_revocation (
  seq bigserial PRIMARY KEY,
  review_seq bigint NOT NULL UNIQUE REFERENCES scale_runtime.action_review(seq) ON DELETE RESTRICT,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  revoked_by text NOT NULL,
  reason text NOT NULL,
  revoked_at timestamptz NOT NULL,
  FOREIGN KEY (review_seq, tenant_id)
    REFERENCES scale_runtime.action_review(seq, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS action_review_revocation_tenant_time_idx
  ON scale_runtime.action_review_revocation (tenant_id, revoked_at, seq);

CREATE TABLE IF NOT EXISTS scale_runtime.read_receipt (
  seq bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES scale_runtime.tenant_quota(tenant_id),
  subject text NOT NULL,
  surface text NOT NULL CHECK (surface IN ('api', 'ui', 'export', 'dossier', 'graph', 'object', 'mcp')),
  purpose text NOT NULL,
  resource text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('ALLOWED', 'DENIED')),
  result_digest text CHECK (result_digest IS NULL OR result_digest ~ '^[0-9a-f]{64}$'),
  result_count integer CHECK (result_count IS NULL OR result_count >= 0),
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  receipt_hash text NOT NULL CHECK (receipt_hash ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL,
  UNIQUE (tenant_id, receipt_hash)
);
CREATE INDEX IF NOT EXISTS read_receipt_tenant_time_idx
  ON scale_runtime.read_receipt (tenant_id, occurred_at, seq);

ALTER TABLE scale_runtime.tenant_quota ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.compute_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.compute_lineage ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.transformation_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.compute_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.tenant_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.compute_cost ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.action_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.action_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.action_review_revocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE scale_runtime.read_receipt ENABLE ROW LEVEL SECURITY;

DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'scale_runtime' AND policyname = 'tenant_quota_isolation') THEN
    CREATE POLICY tenant_quota_isolation ON scale_runtime.tenant_quota
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_job_isolation ON scale_runtime.compute_job
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_lineage_isolation ON scale_runtime.compute_lineage
      USING (EXISTS (SELECT 1 FROM scale_runtime.compute_job job WHERE job.id = job_id AND job.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')));
    CREATE POLICY transformation_cache_isolation ON scale_runtime.transformation_cache
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_outbox_isolation ON scale_runtime.compute_outbox
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY tenant_budget_isolation ON scale_runtime.tenant_budget
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_cost_isolation ON scale_runtime.compute_cost
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY audit_log_isolation ON scale_runtime.audit_log
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY action_proposal_isolation ON scale_runtime.action_proposal
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY action_review_isolation ON scale_runtime.action_review
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'scale_runtime' AND policyname = 'action_proposal_isolation') THEN
    CREATE POLICY action_proposal_isolation ON scale_runtime.action_proposal
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'scale_runtime' AND policyname = 'action_review_isolation') THEN
    CREATE POLICY action_review_isolation ON scale_runtime.action_review
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'scale_runtime' AND policyname = 'action_review_revocation_isolation') THEN
    CREATE POLICY action_review_revocation_isolation ON scale_runtime.action_review_revocation
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'scale_runtime' AND policyname = 'read_receipt_isolation') THEN
    CREATE POLICY read_receipt_isolation ON scale_runtime.read_receipt
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
END
$policy$;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    GRANT USAGE ON SCHEMA scale_runtime TO pilot_worker;
    GRANT SELECT, INSERT, UPDATE ON
      scale_runtime.transformation_contract,
      scale_runtime.tenant_quota,
      scale_runtime.compute_job,
      scale_runtime.compute_lineage,
      scale_runtime.transformation_cache,
      scale_runtime.compute_outbox,
      scale_runtime.tenant_budget,
      scale_runtime.compute_cost,
      scale_runtime.audit_log
      TO pilot_worker;
    REVOKE ALL ON scale_runtime.action_proposal, scale_runtime.action_review FROM pilot_worker;
    REVOKE ALL ON scale_runtime.action_review_revocation, scale_runtime.read_receipt FROM pilot_worker;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA scale_runtime TO pilot_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_publisher') THEN
    GRANT USAGE ON SCHEMA scale_runtime TO pilot_publisher;
    GRANT SELECT, INSERT, UPDATE ON scale_runtime.compute_outbox, scale_runtime.tenant_quota, scale_runtime.audit_log TO pilot_publisher;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA scale_runtime TO pilot_publisher;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_api') THEN
    GRANT USAGE ON SCHEMA scale_runtime TO pilot_api;
    GRANT SELECT ON scale_runtime.transformation_contract TO pilot_api;
    GRANT SELECT, INSERT ON scale_runtime.tenant_quota, scale_runtime.compute_job, scale_runtime.audit_log, scale_runtime.action_proposal TO pilot_api;
    GRANT SELECT ON scale_runtime.action_review TO pilot_api;
    GRANT SELECT, INSERT ON scale_runtime.read_receipt TO pilot_api;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA scale_runtime TO pilot_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_metrics') THEN
    GRANT USAGE ON SCHEMA scale_runtime TO pilot_metrics;
    GRANT SELECT ON
      scale_runtime.transformation_contract,
      scale_runtime.tenant_quota,
      scale_runtime.compute_job,
      scale_runtime.compute_outbox,
      scale_runtime.tenant_budget,
      scale_runtime.compute_cost
      TO pilot_metrics;
    REVOKE ALL ON scale_runtime.action_proposal, scale_runtime.action_review FROM pilot_metrics;
    REVOKE ALL ON scale_runtime.action_review_revocation, scale_runtime.read_receipt FROM pilot_metrics;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_reviewer') THEN
    GRANT USAGE ON SCHEMA scale_runtime TO pilot_reviewer;
    GRANT SELECT ON scale_runtime.action_proposal, scale_runtime.action_review, scale_runtime.action_review_revocation TO pilot_reviewer;
    GRANT SELECT, INSERT ON scale_runtime.read_receipt TO pilot_reviewer;
    GRANT INSERT ON scale_runtime.action_review, scale_runtime.action_review_revocation TO pilot_reviewer;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA scale_runtime TO pilot_reviewer;
  END IF;
END
$grants$;

INSERT INTO scale_runtime.schema_version (version)
VALUES ('0004')
ON CONFLICT (version) DO NOTHING;
