import { randomUUID } from "node:crypto"

import { Pool, type PoolClient } from "pg"

import { FoundationError, hashCanonical } from "../foundation/canonical"
import type { ReadSurface } from "../governance/read"
import { PILOT_APPROVALS, type PilotApprovalKind } from "../pilot/approval"
import { registerTransformation, type RegisteredTransformation, type RuntimeKind, type TransformationSpec } from "./contracts"
import type { ComputeJob, ComputeJobState, ComputeOutboxEvent, TenantQuota } from "./queue"

export const SCALE_SCHEMA = "scale_runtime"
export const SCALE_SCHEMA_VERSION = "0004"

export type ActionReviewDecision = "APPROVED" | "REFUSED"

export type ActionReviewStatus = {
  actionDigest: string
  tenantId: string
  scope: string
  purpose: string
  ready: boolean
  approved: PilotApprovalKind[]
  refused: PilotApprovalKind[]
  missing: PilotApprovalKind[]
}

export const SCALE_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS ${SCALE_SCHEMA};

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.schema_version (
  version text PRIMARY KEY,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.transformation_contract (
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

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.tenant_quota (
  tenant_id text PRIMARY KEY,
  max_queued integer NOT NULL CHECK (max_queued > 0),
  max_active integer NOT NULL CHECK (max_active > 0),
  max_payload_bytes integer NOT NULL CHECK (max_payload_bytes > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_job (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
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
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version),
  UNIQUE (tenant_id, idempotency_key),
  CHECK ((state = 'leased') = (lease_owner IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK (state <> 'succeeded' OR (output_digest IS NOT NULL AND cardinality(output_observation_ids) > 0))
);

CREATE INDEX IF NOT EXISTS compute_job_ready_idx
  ON ${SCALE_SCHEMA}.compute_job (priority DESC, available_at, created_at)
  WHERE state IN ('queued', 'retry');
CREATE INDEX IF NOT EXISTS compute_job_tenant_state_idx
  ON ${SCALE_SCHEMA}.compute_job (tenant_id, state);
CREATE INDEX IF NOT EXISTS compute_job_expired_lease_idx
  ON ${SCALE_SCHEMA}.compute_job (lease_until)
  WHERE state = 'leased';

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_lineage (
  job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id) ON DELETE RESTRICT,
  input_observation_id text NOT NULL,
  output_observation_id text NOT NULL,
  PRIMARY KEY (job_id, input_observation_id, output_observation_id)
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.transformation_cache (
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  input_digest text NOT NULL,
  parameter_digest text NOT NULL,
  output_digest text NOT NULL,
  output_observation_ids text[] NOT NULL CHECK (cardinality(output_observation_ids) > 0),
  source_job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, contract_id, contract_version, input_digest, parameter_digest),
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version)
);

-- Upgrade a 0001 cache in place. Cache rows inherit the tenant of their source
-- job; no cross-tenant key is retained during the primary-key replacement.
ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ADD COLUMN IF NOT EXISTS tenant_id text;
UPDATE ${SCALE_SCHEMA}.transformation_cache cache
SET tenant_id = job.tenant_id
FROM ${SCALE_SCHEMA}.compute_job job
WHERE cache.source_job_id = job.id AND cache.tenant_id IS NULL;
DO $cache_upgrade$
BEGIN
  IF EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.transformation_cache WHERE tenant_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot migrate transformation_cache: a source job has no tenant.';
  END IF;
  ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ALTER COLUMN tenant_id SET NOT NULL;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint constraint_row
    JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
    JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
    WHERE namespace_row.nspname = '${SCALE_SCHEMA}'
      AND table_row.relname = 'transformation_cache'
      AND constraint_row.contype = 'p'
      AND pg_get_constraintdef(constraint_row.oid) LIKE 'PRIMARY KEY (tenant_id,%'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.transformation_cache DROP CONSTRAINT IF EXISTS transformation_cache_pkey;
    ALTER TABLE ${SCALE_SCHEMA}.transformation_cache
      ADD CONSTRAINT transformation_cache_pkey PRIMARY KEY (tenant_id, contract_id, contract_version, input_digest, parameter_digest);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.transformation_cache'::regclass
      AND conname = 'transformation_cache_tenant_id_fkey'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.transformation_cache
      ADD CONSTRAINT transformation_cache_tenant_id_fkey FOREIGN KEY (tenant_id)
      REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id);
  END IF;
END
$cache_upgrade$;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_outbox (
  event_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id) ON DELETE RESTRICT,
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
  ON ${SCALE_SCHEMA}.compute_outbox (available_at, created_at)
  WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.tenant_budget (
  tenant_id text PRIMARY KEY REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  monthly_limit_microusd bigint NOT NULL CHECK (monthly_limit_microusd > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_cost (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  job_id text NOT NULL UNIQUE REFERENCES ${SCALE_SCHEMA}.compute_job(id) ON DELETE RESTRICT,
  runtime text NOT NULL CHECK (runtime IN ('node', 'python', 'rust', 'julia')),
  estimated_microusd bigint NOT NULL CHECK (estimated_microusd >= 0),
  actual_microusd bigint CHECK (actual_microusd IS NULL OR actual_microusd >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.audit_log (
  seq bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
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
  ON ${SCALE_SCHEMA}.audit_log (tenant_id, occurred_at, seq);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.action_proposal (
  action_digest text PRIMARY KEY CHECK (action_digest ~ '^[0-9a-f]{64}$'),
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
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
  ON ${SCALE_SCHEMA}.action_proposal (tenant_id, requested_at, action_digest);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.action_review (
  seq bigserial PRIMARY KEY,
  action_digest text NOT NULL,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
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
    REFERENCES ${SCALE_SCHEMA}.action_proposal(action_digest, tenant_id) ON DELETE RESTRICT,
  CONSTRAINT action_review_seq_tenant_key UNIQUE (seq, tenant_id),
  UNIQUE (action_digest, kind, approved_by, reviewed_at)
);
CREATE INDEX IF NOT EXISTS action_review_action_time_idx
  ON ${SCALE_SCHEMA}.action_review (action_digest, reviewed_at, seq);

DO $action_review_upgrade$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.action_review'::regclass
      AND conname = 'action_review_seq_tenant_key'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.action_review
      ADD CONSTRAINT action_review_seq_tenant_key UNIQUE (seq, tenant_id);
  END IF;
END
$action_review_upgrade$;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.action_review_revocation (
  seq bigserial PRIMARY KEY,
  review_seq bigint NOT NULL UNIQUE REFERENCES ${SCALE_SCHEMA}.action_review(seq) ON DELETE RESTRICT,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  revoked_by text NOT NULL,
  reason text NOT NULL,
  revoked_at timestamptz NOT NULL,
  FOREIGN KEY (review_seq, tenant_id)
    REFERENCES ${SCALE_SCHEMA}.action_review(seq, tenant_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS action_review_revocation_tenant_time_idx
  ON ${SCALE_SCHEMA}.action_review_revocation (tenant_id, revoked_at, seq);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.read_receipt (
  seq bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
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
  ON ${SCALE_SCHEMA}.read_receipt (tenant_id, occurred_at, seq);

ALTER TABLE ${SCALE_SCHEMA}.tenant_quota ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_lineage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.tenant_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.action_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.action_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.action_review_revocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.read_receipt ENABLE ROW LEVEL SECURITY;

DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'tenant_quota_isolation') THEN
    CREATE POLICY tenant_quota_isolation ON ${SCALE_SCHEMA}.tenant_quota
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_job_isolation ON ${SCALE_SCHEMA}.compute_job
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_lineage_isolation ON ${SCALE_SCHEMA}.compute_lineage
      USING (EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job WHERE job.id = job_id AND job.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')));
    CREATE POLICY transformation_cache_isolation ON ${SCALE_SCHEMA}.transformation_cache
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_outbox_isolation ON ${SCALE_SCHEMA}.compute_outbox
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY tenant_budget_isolation ON ${SCALE_SCHEMA}.tenant_budget
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_cost_isolation ON ${SCALE_SCHEMA}.compute_cost
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY audit_log_isolation ON ${SCALE_SCHEMA}.audit_log
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY action_proposal_isolation ON ${SCALE_SCHEMA}.action_proposal
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY action_review_isolation ON ${SCALE_SCHEMA}.action_review
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'action_proposal_isolation') THEN
    CREATE POLICY action_proposal_isolation ON ${SCALE_SCHEMA}.action_proposal
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'action_review_isolation') THEN
    CREATE POLICY action_review_isolation ON ${SCALE_SCHEMA}.action_review
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'action_review_revocation_isolation') THEN
    CREATE POLICY action_review_revocation_isolation ON ${SCALE_SCHEMA}.action_review_revocation
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'read_receipt_isolation') THEN
    CREATE POLICY read_receipt_isolation ON ${SCALE_SCHEMA}.read_receipt
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
END
$policy$;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_worker;
    GRANT SELECT, INSERT, UPDATE ON
      ${SCALE_SCHEMA}.transformation_contract,
      ${SCALE_SCHEMA}.tenant_quota,
      ${SCALE_SCHEMA}.compute_job,
      ${SCALE_SCHEMA}.compute_lineage,
      ${SCALE_SCHEMA}.transformation_cache,
      ${SCALE_SCHEMA}.compute_outbox,
      ${SCALE_SCHEMA}.tenant_budget,
      ${SCALE_SCHEMA}.compute_cost,
      ${SCALE_SCHEMA}.audit_log
      TO pilot_worker;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review FROM pilot_worker;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_review_revocation, ${SCALE_SCHEMA}.read_receipt FROM pilot_worker;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} TO pilot_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_publisher') THEN
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_publisher;
    GRANT SELECT, INSERT, UPDATE ON ${SCALE_SCHEMA}.compute_outbox, ${SCALE_SCHEMA}.tenant_quota, ${SCALE_SCHEMA}.audit_log TO pilot_publisher;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} TO pilot_publisher;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_api') THEN
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_api;
    GRANT SELECT ON ${SCALE_SCHEMA}.transformation_contract TO pilot_api;
    GRANT SELECT, INSERT ON ${SCALE_SCHEMA}.tenant_quota, ${SCALE_SCHEMA}.compute_job, ${SCALE_SCHEMA}.audit_log, ${SCALE_SCHEMA}.action_proposal TO pilot_api;
    GRANT SELECT ON ${SCALE_SCHEMA}.action_review TO pilot_api;
    GRANT SELECT, INSERT ON ${SCALE_SCHEMA}.read_receipt TO pilot_api;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} TO pilot_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_metrics') THEN
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_metrics;
    GRANT SELECT ON
      ${SCALE_SCHEMA}.transformation_contract,
      ${SCALE_SCHEMA}.tenant_quota,
      ${SCALE_SCHEMA}.compute_job,
      ${SCALE_SCHEMA}.compute_outbox,
      ${SCALE_SCHEMA}.tenant_budget,
      ${SCALE_SCHEMA}.compute_cost
      TO pilot_metrics;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review FROM pilot_metrics;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_review_revocation, ${SCALE_SCHEMA}.read_receipt FROM pilot_metrics;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_reviewer') THEN
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_reviewer;
    GRANT SELECT ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review, ${SCALE_SCHEMA}.action_review_revocation TO pilot_reviewer;
    GRANT SELECT, INSERT ON ${SCALE_SCHEMA}.read_receipt TO pilot_reviewer;
    GRANT INSERT ON ${SCALE_SCHEMA}.action_review, ${SCALE_SCHEMA}.action_review_revocation TO pilot_reviewer;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} TO pilot_reviewer;
  END IF;
END
$grants$;

INSERT INTO ${SCALE_SCHEMA}.schema_version (version)
VALUES ('${SCALE_SCHEMA_VERSION}')
ON CONFLICT (version) DO NOTHING;
`

export class PostgresComputeStore {
  readonly pool: Pool

  constructor(connectionString: string | Pool) {
    this.pool = typeof connectionString === "string" ? new Pool({ connectionString, max: 10 }) : connectionString
  }

  async install(): Promise<void> {
    await this.pool.query(SCALE_SCHEMA_SQL)
  }

  async resetForRehearsal(): Promise<void> {
    await this.pool.query(`DROP SCHEMA IF EXISTS ${SCALE_SCHEMA} CASCADE`)
    await this.install()
  }

  async close(): Promise<void> {
    await this.pool.end()
  }

  async registerTransformation(input: TransformationSpec): Promise<{ duplicate: boolean; spec: RegisteredTransformation }> {
    const spec = registerTransformation(input)
    const result = await this.pool.query(
      `INSERT INTO ${SCALE_SCHEMA}.transformation_contract
        (contract_id, contract_version, spec_digest, spec, runtime, deterministic, cacheable, max_concurrency)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
       ON CONFLICT (contract_id, contract_version) DO NOTHING
       RETURNING spec_digest`,
      [spec.id, spec.version, spec.specDigest, JSON.stringify(spec), spec.runtime, spec.deterministic, spec.cacheable, spec.resources.maxConcurrency],
    )
    if (result.rowCount === 1) return { duplicate: false, spec }
    const prior = await this.pool.query<{ spec_digest: string }>(
      `SELECT spec_digest FROM ${SCALE_SCHEMA}.transformation_contract WHERE contract_id = $1 AND contract_version = $2`,
      [spec.id, spec.version],
    )
    if (prior.rows[0]?.spec_digest !== spec.specDigest) {
      throw new FoundationError("transformation-version-conflict", "One transformation version cannot name different specifications.")
    }
    return { duplicate: true, spec }
  }

  async setQuota(input: TenantQuota): Promise<TenantQuota> {
    validateQuota(input)
    await this.pool.query(
      `INSERT INTO ${SCALE_SCHEMA}.tenant_quota (tenant_id, max_queued, max_active, max_payload_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET
         max_queued = EXCLUDED.max_queued,
         max_active = EXCLUDED.max_active,
         max_payload_bytes = EXCLUDED.max_payload_bytes,
         updated_at = clock_timestamp()`,
      [input.tenantId, input.maxQueued, input.maxActive, input.maxPayloadBytes],
    )
    return { ...input }
  }

  async enqueue(input: {
    id?: string
    tenantId: string
    contractId: string
    contractVersion: string
    idempotencyKey: string
    inputDigest: string
    parameters: unknown
    inputObservationIds: string[]
    payload: unknown
    priority?: number
    maxAttempts?: number
    now?: Date
  }): Promise<{ duplicate: boolean; job: ComputeJob }> {
    if (!input.tenantId || !input.idempotencyKey || !/^[a-f0-9]{64}$/i.test(input.inputDigest) || input.inputObservationIds.length === 0) {
      throw new FoundationError("compute-job", "A compute job needs tenant, idempotency, input digest, and observation lineage.")
    }
    const payloadJson = JSON.stringify(input.payload)
    const payloadBytes = Buffer.byteLength(payloadJson, "utf8")
    const priority = input.priority ?? 0
    const maxAttempts = input.maxAttempts ?? 3
    if (!Number.isInteger(priority) || priority < -100 || priority > 100 || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new FoundationError("compute-job", "Compute priority and maximum attempts are outside their configured bounds.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [input.tenantId])
      const prior = await client.query(
        `SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE tenant_id = $1 AND idempotency_key = $2`,
        [input.tenantId, input.idempotencyKey],
      )
      if (prior.rows[0]) {
        const job = rowToJob(prior.rows[0])
        if (job.inputDigest !== input.inputDigest.toLowerCase() || job.contractId !== input.contractId || job.contractVersion !== input.contractVersion) {
          throw new FoundationError("idempotency", "The same compute idempotency key names a different request.")
        }
        return { duplicate: true, job }
      }
      const quota = await client.query<{ max_queued: number; max_payload_bytes: number }>(
        `SELECT max_queued, max_payload_bytes FROM ${SCALE_SCHEMA}.tenant_quota WHERE tenant_id = $1`,
        [input.tenantId],
      )
      if (!quota.rows[0]) throw new FoundationError("tenant-quota", `Tenant ${input.tenantId} has no compute quota.`)
      if (payloadBytes > quota.rows[0].max_payload_bytes) throw new FoundationError("payload-limit", "The compute payload exceeds the tenant limit.", 413)
      const queued = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM ${SCALE_SCHEMA}.compute_job WHERE tenant_id = $1 AND state IN ('queued', 'retry')`,
        [input.tenantId],
      )
      if (Number(queued.rows[0]?.count ?? 0) >= quota.rows[0].max_queued) {
        throw new FoundationError("backpressure", "The tenant compute queue is at its configured bound.", 429)
      }
      const registered = await client.query(
        `SELECT 1 FROM ${SCALE_SCHEMA}.transformation_contract WHERE contract_id = $1 AND contract_version = $2`,
        [input.contractId, input.contractVersion],
      )
      if (registered.rowCount !== 1) throw new FoundationError("transformation-missing", `Transformation ${input.contractId}@${input.contractVersion} is not registered.`)
      const now = input.now ?? new Date()
      const id = input.id ?? randomUUID()
      const inserted = await client.query(
        `INSERT INTO ${SCALE_SCHEMA}.compute_job
          (id, tenant_id, contract_id, contract_version, idempotency_key, input_digest, parameter_digest,
           input_observation_ids, payload, payload_bytes, priority, state, attempt, max_attempts,
           available_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, 'queued', 0, $12, $13, $13, $13)
         RETURNING *`,
        [id, input.tenantId, input.contractId, input.contractVersion, input.idempotencyKey, input.inputDigest.toLowerCase(), hashCanonical(input.parameters), [...new Set(input.inputObservationIds)], payloadJson, payloadBytes, priority, maxAttempts, now],
      )
      return { duplicate: false, job: rowToJob(inserted.rows[0]) }
    })
  }

  async lease(workerId: string, options: { now?: Date; leaseMs?: number; runtime?: RuntimeKind } = {}): Promise<ComputeJob | null> {
    if (!workerId) throw new FoundationError("worker", "A compute lease needs a worker ID.")
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    return this.transaction(async (client) => {
      await this.recoverExpiredWith(client, now)
      const candidate = await client.query<{ id: string }>(
        `SELECT job.id
         FROM ${SCALE_SCHEMA}.compute_job job
         JOIN ${SCALE_SCHEMA}.tenant_quota quota ON quota.tenant_id = job.tenant_id
         JOIN ${SCALE_SCHEMA}.transformation_contract spec
           ON spec.contract_id = job.contract_id AND spec.contract_version = job.contract_version
         WHERE job.state IN ('queued', 'retry')
           AND job.available_at <= $1
           AND ($2::text IS NULL OR spec.runtime = $2)
           AND (
             SELECT COUNT(*) FROM ${SCALE_SCHEMA}.compute_job active
             WHERE active.tenant_id = job.tenant_id AND active.state = 'leased'
           ) < quota.max_active
           AND (
             SELECT COUNT(*) FROM ${SCALE_SCHEMA}.compute_job same_contract
             WHERE same_contract.contract_id = job.contract_id
               AND same_contract.contract_version = job.contract_version
               AND same_contract.state = 'leased'
           ) < spec.max_concurrency
         ORDER BY job.priority DESC, job.available_at, job.created_at, job.id
         FOR UPDATE OF job SKIP LOCKED
         LIMIT 1`,
        [now, options.runtime ?? null],
      )
      if (!candidate.rows[0]) return null
      const leased = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = 'leased', attempt = attempt + 1, lease_owner = $2,
             lease_until = $3, updated_at = $1
         WHERE id = $4
         RETURNING *`,
        [now, workerId, new Date(now.getTime() + leaseMs), candidate.rows[0].id],
      )
      return rowToJob(leased.rows[0])
    })
  }

  async heartbeat(jobId: string, workerId: string, options: { now?: Date; leaseMs?: number } = {}): Promise<ComputeJob> {
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    const result = await this.pool.query(
      `UPDATE ${SCALE_SCHEMA}.compute_job
       SET lease_until = $3, updated_at = $1
       WHERE id = $2 AND state = 'leased' AND lease_owner = $4 AND lease_until > $1
       RETURNING *`,
      [now, jobId, new Date(now.getTime() + leaseMs), workerId],
    )
    if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
    return rowToJob(result.rows[0])
  }

  async complete(jobId: string, workerId: string, output: { digest: string; observationIds: string[]; now?: Date }): Promise<ComputeJob> {
    if (!/^[a-f0-9]{64}$/i.test(output.digest) || output.observationIds.length === 0) {
      throw new FoundationError("compute-output", "A compute result needs a SHA-256 digest and observation lineage.")
    }
    return this.transaction(async (client) => {
      const now = output.now ?? new Date()
      const current = await lockedJob(client, jobId)
      assertOwnedLease(current, workerId, now)
      const observationIds = [...new Set(output.observationIds)]
      const result = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = 'succeeded', lease_owner = NULL, lease_until = NULL,
             output_digest = $2, output_observation_ids = $3,
             output_admission = 'UNADMITTED', error_code = NULL, error_detail = NULL, updated_at = $4
         WHERE id = $1 RETURNING *`,
        [jobId, output.digest.toLowerCase(), observationIds, now],
      )
      for (const inputId of current.inputObservationIds) {
        for (const outputId of observationIds) {
          await client.query(
            `INSERT INTO ${SCALE_SCHEMA}.compute_lineage (job_id, input_observation_id, output_observation_id)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [jobId, inputId, outputId],
          )
        }
      }
      const payload = { jobId, outputDigest: output.digest.toLowerCase(), outputObservationIds: observationIds, admission: "UNADMITTED" }
      await client.query(
        `INSERT INTO ${SCALE_SCHEMA}.compute_outbox
          (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
         VALUES ($1, $2, $3, 'compute.completed', $4::jsonb, $5, $5)
         ON CONFLICT (event_id) DO NOTHING`,
        [`${jobId}:completed`, current.tenantId, jobId, JSON.stringify(payload), now],
      )
      const spec = await client.query<{ deterministic: boolean; cacheable: boolean }>(
        `SELECT deterministic, cacheable FROM ${SCALE_SCHEMA}.transformation_contract WHERE contract_id = $1 AND contract_version = $2`,
        [current.contractId, current.contractVersion],
      )
      if (spec.rows[0]?.deterministic && spec.rows[0].cacheable) {
        await client.query(
          `INSERT INTO ${SCALE_SCHEMA}.transformation_cache
            (tenant_id, contract_id, contract_version, input_digest, parameter_digest, output_digest, output_observation_ids, source_job_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (tenant_id, contract_id, contract_version, input_digest, parameter_digest) DO NOTHING`,
          [current.tenantId, current.contractId, current.contractVersion, current.inputDigest, current.parameterDigest, output.digest.toLowerCase(), observationIds, jobId],
        )
      }
      return rowToJob(result.rows[0])
    })
  }

  async fail(jobId: string, workerId: string, error: { code: string; detail: string; now?: Date; retryBaseMs?: number }): Promise<ComputeJob> {
    if (!error.code || !error.detail) throw new FoundationError("compute-error", "A failed compute attempt needs a code and detail.")
    return this.transaction(async (client) => {
      const now = error.now ?? new Date()
      const current = await lockedJob(client, jobId)
      assertOwnedLease(current, workerId, now)
      const dead = current.attempt >= current.maxAttempts
      const retryBaseMs = positiveInteger(error.retryBaseMs ?? 1_000, "retry base")
      const availableAt = dead ? current.availableAt : new Date(now.getTime() + Math.min(60_000, retryBaseMs * (2 ** Math.max(0, current.attempt - 1))))
      const result = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = $2, available_at = $3, lease_owner = NULL, lease_until = NULL,
             error_code = $4, error_detail = $5, updated_at = $6
         WHERE id = $1 RETURNING *`,
        [jobId, dead ? "dead-letter" : "retry", availableAt, error.code, error.detail, now],
      )
      if (dead) await insertDeadLetter(client, rowToJob(result.rows[0]), now)
      return rowToJob(result.rows[0])
    })
  }

  async recoverExpired(now = new Date()): Promise<ComputeJob[]> {
    return this.transaction(async (client) => this.recoverExpiredWith(client, now))
  }

  async leaseOutbox(publisherId: string, options: { now?: Date; leaseMs?: number; limit?: number } = {}): Promise<ComputeOutboxEvent[]> {
    if (!publisherId) throw new FoundationError("outbox", "An outbox lease needs a publisher ID.")
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "outbox lease duration")
    const limit = positiveInteger(options.limit ?? 100, "outbox lease limit")
    const result = await this.pool.query(
      `WITH selected AS (
         SELECT event_id FROM ${SCALE_SCHEMA}.compute_outbox
         WHERE published_at IS NULL AND available_at <= $1
           AND (publisher_id IS NULL OR lease_until <= $1)
         ORDER BY created_at, event_id
         FOR UPDATE SKIP LOCKED
         LIMIT $2
       )
       UPDATE ${SCALE_SCHEMA}.compute_outbox event
       SET publisher_id = $3, lease_until = $4, attempts = event.attempts + 1
       FROM selected
       WHERE event.event_id = selected.event_id
       RETURNING event.*`,
      [now, limit, publisherId, new Date(now.getTime() + leaseMs)],
    )
    return result.rows.map(rowToOutbox)
  }

  async markPublished(eventId: string, publisherId: string, now = new Date()): Promise<ComputeOutboxEvent> {
    const result = await this.pool.query(
      `UPDATE ${SCALE_SCHEMA}.compute_outbox
       SET published_at = $3, publisher_id = NULL, lease_until = NULL
       WHERE event_id = $1 AND publisher_id = $2 AND published_at IS NULL AND lease_until > $3
       RETURNING *`,
      [eventId, publisherId, now],
    )
    if (!result.rows[0]) {
      const prior = await this.pool.query(`SELECT * FROM ${SCALE_SCHEMA}.compute_outbox WHERE event_id = $1 AND published_at IS NOT NULL`, [eventId])
      if (prior.rows[0]) return rowToOutbox(prior.rows[0])
      throw new FoundationError("outbox-lease", "The publisher does not hold the active outbox lease.", 409)
    }
    return rowToOutbox(result.rows[0])
  }

  async job(id: string): Promise<ComputeJob> {
    const result = await this.pool.query(`SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE id = $1`, [id])
    if (!result.rows[0]) throw new FoundationError("compute-job", `Compute job ${id} does not exist.`)
    return rowToJob(result.rows[0])
  }

  async stateCounts(): Promise<Record<ComputeJobState, number>> {
    const result = await this.pool.query<{ state: ComputeJobState; count: string }>(`SELECT state, COUNT(*)::text AS count FROM ${SCALE_SCHEMA}.compute_job GROUP BY state`)
    const counts: Record<ComputeJobState, number> = { queued: 0, leased: 0, retry: 0, succeeded: 0, "dead-letter": 0, cancelled: 0 }
    for (const row of result.rows) counts[row.state] = Number(row.count)
    return counts
  }

  async setBudget(tenantId: string, monthlyLimitMicrousd: number): Promise<void> {
    if (!tenantId || !Number.isSafeInteger(monthlyLimitMicrousd) || monthlyLimitMicrousd < 1) {
      throw new FoundationError("cost-budget", "A tenant budget needs a positive integer micro-USD limit.")
    }
    await this.pool.query(
      `INSERT INTO ${SCALE_SCHEMA}.tenant_budget (tenant_id, monthly_limit_microusd)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET monthly_limit_microusd = EXCLUDED.monthly_limit_microusd, updated_at = clock_timestamp()`,
      [tenantId, monthlyLimitMicrousd],
    )
  }

  async recordCost(input: { tenantId: string; jobId: string; runtime: "node" | "python" | "rust" | "julia"; estimatedMicrousd: number; actualMicrousd?: number | null }): Promise<void> {
    if (!Number.isSafeInteger(input.estimatedMicrousd) || input.estimatedMicrousd < 0 || (input.actualMicrousd != null && (!Number.isSafeInteger(input.actualMicrousd) || input.actualMicrousd < 0))) {
      throw new FoundationError("cost-control", "Compute costs must be non-negative integer micro-USD values.")
    }
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cost:${input.tenantId}`])
      const existing = await client.query<{ charge: string }>(
        `SELECT COALESCE(actual_microusd, estimated_microusd)::text AS charge
         FROM ${SCALE_SCHEMA}.compute_cost
         WHERE job_id = $1
         FOR UPDATE`,
        [input.jobId],
      )
      const budget = await client.query<{ monthly_limit_microusd: string; used: string }>(
        `SELECT budget.monthly_limit_microusd::text,
                COALESCE(SUM(COALESCE(cost.actual_microusd, cost.estimated_microusd)), 0)::text AS used
         FROM ${SCALE_SCHEMA}.tenant_budget budget
         LEFT JOIN ${SCALE_SCHEMA}.compute_cost cost ON cost.tenant_id = budget.tenant_id
           AND cost.created_at >= date_trunc('month', clock_timestamp())
         WHERE budget.tenant_id = $1
         GROUP BY budget.monthly_limit_microusd`,
        [input.tenantId],
      )
      if (!budget.rows[0]) throw new FoundationError("cost-budget", `Tenant ${input.tenantId} has no pilot budget.`)
      const charge = input.actualMicrousd ?? input.estimatedMicrousd
      const priorCharge = Number(existing.rows[0]?.charge ?? 0)
      if (Number(budget.rows[0].used) - priorCharge + charge > Number(budget.rows[0].monthly_limit_microusd)) {
        throw new FoundationError("cost-budget", "The tenant monthly pilot budget would be exceeded.", 429)
      }
      await client.query(
        `INSERT INTO ${SCALE_SCHEMA}.compute_cost (tenant_id, job_id, runtime, estimated_microusd, actual_microusd)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (job_id) DO UPDATE SET
           estimated_microusd = EXCLUDED.estimated_microusd,
           actual_microusd = COALESCE(EXCLUDED.actual_microusd, ${SCALE_SCHEMA}.compute_cost.actual_microusd)`,
        [input.tenantId, input.jobId, input.runtime, input.estimatedMicrousd, input.actualMicrousd ?? null],
      )
    })
  }

  async recordAudit(input: { tenantId: string; actorId: string; serviceId?: string | null; action: string; resource: string; outcome: "allowed" | "denied" | "succeeded" | "failed"; detail: unknown; at?: Date }): Promise<{ seq: number; eventHash: string }> {
    if (!input.tenantId || !input.actorId || !input.action || !input.resource) throw new FoundationError("audit", "Audit events require tenant, actor, action, and resource.")
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`audit:${input.tenantId}`])
      const prior = await client.query<{ event_hash: string }>(
        `SELECT event_hash FROM ${SCALE_SCHEMA}.audit_log WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1`,
        [input.tenantId],
      )
      const previousHash = prior.rows[0]?.event_hash ?? "0".repeat(64)
      const at = input.at ?? new Date()
      const event = { tenantId: input.tenantId, actorId: input.actorId, serviceId: input.serviceId ?? null, action: input.action, resource: input.resource, outcome: input.outcome, detail: input.detail, previousHash, occurredAt: at.toISOString() }
      const eventHash = hashCanonical(event)
      const result = await client.query<{ seq: string }>(
        `INSERT INTO ${SCALE_SCHEMA}.audit_log
          (tenant_id, actor_id, service_id, action, resource, outcome, detail, previous_hash, event_hash, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
         RETURNING seq::text`,
        [input.tenantId, input.actorId, input.serviceId ?? null, input.action, input.resource, input.outcome, JSON.stringify(input.detail), previousHash, eventHash, at],
      )
      return { seq: Number(result.rows[0]?.seq), eventHash }
    })
  }

  async recordActionProposal(input: {
    actionDigest: string
    tenantId: string
    actionType: string
    resource: string
    scope: string
    purpose: string
    inputDigest: string
    requestedBy: string
    payload: unknown
    at?: Date
  }): Promise<{ duplicate: boolean }> {
    if (
      !digest(input.actionDigest)
      || !digest(input.inputDigest)
      || !bounded(input.tenantId, 128)
      || !bounded(input.actionType, 128)
      || !bounded(input.resource, 512)
      || !bounded(input.scope, 512)
      || !bounded(input.purpose, 256)
      || !bounded(input.requestedBy, 256)
    ) {
      throw new FoundationError("action-proposal", "An action proposal requires exact tenant, action, resource, scope, purpose, input, and requester bindings.")
    }
    const at = input.at ?? new Date()
    if (!Number.isFinite(at.getTime())) throw new FoundationError("action-proposal", "An action proposal requires a valid request time.")
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      const result = await client.query(
        `INSERT INTO ${SCALE_SCHEMA}.action_proposal
          (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest, requested_by, requested_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         ON CONFLICT (action_digest) DO NOTHING
         RETURNING action_digest`,
        [input.actionDigest.toLowerCase(), input.tenantId, input.actionType, input.resource, input.scope, input.purpose, input.inputDigest.toLowerCase(), input.requestedBy, at, JSON.stringify(input.payload)],
      )
      if (result.rowCount === 1) return { duplicate: false }
      const existing = await client.query<{ tenant_id: string; action_type: string; resource: string; scope: string; purpose: string; input_digest: string }>(
        `SELECT tenant_id, action_type, resource, scope, purpose, input_digest
         FROM ${SCALE_SCHEMA}.action_proposal WHERE action_digest = $1`,
        [input.actionDigest.toLowerCase()],
      )
      const prior = existing.rows[0]
      if (!prior || prior.tenant_id !== input.tenantId || prior.action_type !== input.actionType || prior.resource !== input.resource || prior.scope !== input.scope || prior.purpose !== input.purpose || prior.input_digest !== input.inputDigest.toLowerCase()) {
        throw new FoundationError("action-proposal-conflict", "One action digest cannot identify a different proposal.", 409)
      }
      return { duplicate: true }
    })
  }

  async recordActionReview(input: {
    tenantId: string
    actionDigest: string
    kind: PilotApprovalKind
    decision: ActionReviewDecision
    approvedBy: string
    approverRole: string
    evidenceDigest: string
    reviewedAt?: Date
    expiresAt: Date
  }): Promise<{ seq: number }> {
    const reviewedAt = input.reviewedAt ?? new Date()
    if (
      !bounded(input.tenantId, 128)
      || !digest(input.actionDigest)
      || !PILOT_APPROVALS.includes(input.kind)
      || !(["APPROVED", "REFUSED"] as const).includes(input.decision)
      || !bounded(input.approvedBy, 256)
      || !bounded(input.approverRole, 256)
      || !digest(input.evidenceDigest)
      || !Number.isFinite(reviewedAt.getTime())
      || !Number.isFinite(input.expiresAt.getTime())
      || reviewedAt >= input.expiresAt
    ) {
      throw new FoundationError("action-review", "An action review requires an exact action, recognized review kind and decision, named reviewer, evidence digest, and valid interval.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      const proposal = await client.query<{ scope: string; purpose: string }>(
        `SELECT scope, purpose FROM ${SCALE_SCHEMA}.action_proposal
         WHERE action_digest = $1 AND tenant_id = $2`,
        [input.actionDigest.toLowerCase(), input.tenantId],
      )
      if (!proposal.rows[0]) throw new FoundationError("action-review", "The exact tenant-bound action proposal does not exist.", 404)
      const result = await client.query<{ seq: string }>(
        `INSERT INTO ${SCALE_SCHEMA}.action_review
          (action_digest, tenant_id, kind, decision, approved_by, approver_role, evidence_digest, scope, purpose, reviewed_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING seq::text`,
        [
          input.actionDigest.toLowerCase(),
          input.tenantId,
          input.kind,
          input.decision,
          input.approvedBy,
          input.approverRole,
          input.evidenceDigest.toLowerCase(),
          proposal.rows[0].scope,
          proposal.rows[0].purpose,
          reviewedAt,
          input.expiresAt,
        ],
      )
      return { seq: Number(result.rows[0]?.seq) }
    })
  }

  async revokeActionReview(input: {
    tenantId: string
    reviewSeq: number
    revokedBy: string
    reason: string
    at?: Date
  }): Promise<{ seq: number; duplicate: boolean }> {
    const at = input.at ?? new Date()
    if (
      !bounded(input.tenantId, 128)
      || !Number.isSafeInteger(input.reviewSeq)
      || input.reviewSeq < 1
      || !bounded(input.revokedBy, 256)
      || !bounded(input.reason, 2_000)
      || !Number.isFinite(at.getTime())
    ) {
      throw new FoundationError("action-review-revocation", "A review revocation requires an exact review, named reviewer, bounded reason, and valid time.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      const review = await client.query<{ seq: string }>(
        `SELECT seq::text FROM ${SCALE_SCHEMA}.action_review
         WHERE seq = $1 AND tenant_id = $2`,
        [input.reviewSeq, input.tenantId],
      )
      if (!review.rows[0]) throw new FoundationError("action-review-revocation", "The tenant-bound review does not exist.", 404)
      const inserted = await client.query<{ seq: string }>(
        `INSERT INTO ${SCALE_SCHEMA}.action_review_revocation
          (review_seq, tenant_id, revoked_by, reason, revoked_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (review_seq) DO NOTHING
         RETURNING seq::text`,
        [input.reviewSeq, input.tenantId, input.revokedBy, input.reason, at],
      )
      if (inserted.rows[0]) return { seq: Number(inserted.rows[0].seq), duplicate: false }
      const prior = await client.query<{ seq: string }>(
        `SELECT seq::text FROM ${SCALE_SCHEMA}.action_review_revocation
         WHERE review_seq = $1 AND tenant_id = $2`,
        [input.reviewSeq, input.tenantId],
      )
      if (!prior.rows[0]) throw new FoundationError("action-review-revocation", "The review was revoked outside the current tenant boundary.", 409)
      return { seq: Number(prior.rows[0].seq), duplicate: true }
    })
  }

  async actionReviewStatus(tenantId: string, actionDigest: string, now = new Date()): Promise<ActionReviewStatus> {
    if (!bounded(tenantId, 128) || !digest(actionDigest) || !Number.isFinite(now.getTime())) {
      throw new FoundationError("action-review", "Review status requires a tenant, action digest, and valid evaluation time.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const proposal = await client.query<{ scope: string; purpose: string }>(
        `SELECT scope, purpose FROM ${SCALE_SCHEMA}.action_proposal
         WHERE action_digest = $1 AND tenant_id = $2`,
        [actionDigest.toLowerCase(), tenantId],
      )
      if (!proposal.rows[0]) throw new FoundationError("action-review", "The exact tenant-bound action proposal does not exist.", 404)
      const reviews = await client.query<{ kind: PilotApprovalKind; decision: ActionReviewDecision }>(
        `SELECT review.kind, review.decision
         FROM ${SCALE_SCHEMA}.action_review review
         LEFT JOIN ${SCALE_SCHEMA}.action_review_revocation revocation
           ON revocation.review_seq = review.seq AND revocation.tenant_id = review.tenant_id
         WHERE review.action_digest = $1 AND review.tenant_id = $2
           AND review.reviewed_at <= $3 AND review.expires_at > $3
           AND revocation.seq IS NULL
         ORDER BY review.reviewed_at, review.seq`,
        [actionDigest.toLowerCase(), tenantId, now],
      )
      const latest = new Map<PilotApprovalKind, ActionReviewDecision>()
      for (const review of reviews.rows) latest.set(review.kind, review.decision)
      const approved = PILOT_APPROVALS.filter((kind) => latest.get(kind) === "APPROVED")
      const refused = PILOT_APPROVALS.filter((kind) => latest.get(kind) === "REFUSED")
      const missing = PILOT_APPROVALS.filter((kind) => latest.get(kind) !== "APPROVED")
      return {
        actionDigest: actionDigest.toLowerCase(),
        tenantId,
        scope: proposal.rows[0].scope,
        purpose: proposal.rows[0].purpose,
        ready: missing.length === 0,
        approved,
        refused,
        missing,
      }
    })
  }

  async recordReadReceipt(input: {
    tenantId: string
    subject: string
    surface: ReadSurface
    purpose: string
    resource: string
    decision: "ALLOWED" | "DENIED"
    resultDigest?: string | null
    resultCount?: number | null
    at?: Date
  }): Promise<{ seq: number; receiptHash: string }> {
    const at = input.at ?? new Date()
    if (
      !bounded(input.tenantId, 128)
      || !bounded(input.subject, 256)
      || !(["api", "ui", "export", "dossier", "graph", "object", "mcp"] as const).includes(input.surface)
      || !bounded(input.purpose, 256)
      || !bounded(input.resource, 1_024)
      || !(["ALLOWED", "DENIED"] as const).includes(input.decision)
      || (input.resultDigest != null && !digest(input.resultDigest))
      || (input.resultCount != null && (!Number.isSafeInteger(input.resultCount) || input.resultCount < 0))
      || !Number.isFinite(at.getTime())
    ) {
      throw new FoundationError("read-receipt", "A read receipt requires an exact tenant, subject, surface, purpose, resource, decision, result, and valid time.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`read-receipt:${input.tenantId}`])
      const prior = await client.query<{ receipt_hash: string }>(
        `SELECT receipt_hash FROM ${SCALE_SCHEMA}.read_receipt
         WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1`,
        [input.tenantId],
      )
      const previousHash = prior.rows[0]?.receipt_hash ?? "0".repeat(64)
      const event = {
        tenantId: input.tenantId,
        subject: input.subject,
        surface: input.surface,
        purpose: input.purpose,
        resource: input.resource,
        decision: input.decision,
        resultDigest: input.resultDigest?.toLowerCase() ?? null,
        resultCount: input.resultCount ?? null,
        previousHash,
        occurredAt: at.toISOString(),
      }
      const receiptHash = hashCanonical(event)
      const result = await client.query<{ seq: string }>(
        `INSERT INTO ${SCALE_SCHEMA}.read_receipt
          (tenant_id, subject, surface, purpose, resource, decision, result_digest, result_count, previous_hash, receipt_hash, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING seq::text`,
        [input.tenantId, input.subject, input.surface, input.purpose, input.resource, input.decision, event.resultDigest, event.resultCount, previousHash, receiptHash, at],
      )
      return { seq: Number(result.rows[0]?.seq), receiptHash }
    })
  }

  private async recoverExpiredWith(client: PoolClient, now: Date): Promise<ComputeJob[]> {
    const expired = await client.query(
      `SELECT * FROM ${SCALE_SCHEMA}.compute_job
       WHERE state = 'leased' AND lease_until <= $1
       FOR UPDATE SKIP LOCKED`,
      [now],
    )
    const recovered: ComputeJob[] = []
    for (const row of expired.rows) {
      const current = rowToJob(row)
      const dead = current.attempt >= current.maxAttempts
      const result = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = $2, available_at = $3, lease_owner = NULL, lease_until = NULL,
             error_code = 'lease-expired', error_detail = 'The worker lease expired before completion.', updated_at = $3
         WHERE id = $1 RETURNING *`,
        [current.id, dead ? "dead-letter" : "retry", now],
      )
      const job = rowToJob(result.rows[0])
      if (dead) await insertDeadLetter(client, job, now)
      recovered.push(job)
    }
    return recovered
  }

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query("BEGIN")
      const result = await fn(client)
      await client.query("COMMIT")
      return result
    } catch (error) {
      await client.query("ROLLBACK")
      throw error
    } finally {
      client.release()
    }
  }
}

async function lockedJob(client: PoolClient, id: string): Promise<ComputeJob> {
  const result = await client.query(`SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE id = $1 FOR UPDATE`, [id])
  if (!result.rows[0]) throw new FoundationError("compute-job", `Compute job ${id} does not exist.`)
  return rowToJob(result.rows[0])
}

function assertOwnedLease(job: ComputeJob, workerId: string, now: Date) {
  if (job.state !== "leased" || job.leaseOwner !== workerId || !job.leaseUntil || Date.parse(job.leaseUntil) <= now.getTime()) {
    throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
  }
}

async function insertDeadLetter(client: PoolClient, job: ComputeJob, now: Date) {
  await client.query(
    `INSERT INTO ${SCALE_SCHEMA}.compute_outbox
      (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
     VALUES ($1, $2, $3, 'compute.dead-letter', $4::jsonb, $5, $5)
     ON CONFLICT (event_id) DO NOTHING`,
    [`${job.id}:dead-letter`, job.tenantId, job.id, JSON.stringify({ jobId: job.id, errorCode: job.errorCode, attempts: job.attempt }), now],
  )
}

function validateQuota(input: TenantQuota) {
  if (!input.tenantId || !Number.isInteger(input.maxQueued) || input.maxQueued < 1 || !Number.isInteger(input.maxActive) || input.maxActive < 1 || !Number.isInteger(input.maxPayloadBytes) || input.maxPayloadBytes < 1) {
    throw new FoundationError("tenant-quota", "A tenant quota needs positive queued, active, and payload limits.")
  }
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) throw new FoundationError("scale-config", `${label} must be a positive integer.`)
  return value
}

function bounded(value: string, maximum: number): boolean {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum
}

function digest(value: string): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value)
}

function rowToJob(row: Record<string, unknown>): ComputeJob {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    contractId: String(row.contract_id),
    contractVersion: String(row.contract_version),
    idempotencyKey: String(row.idempotency_key),
    inputDigest: String(row.input_digest),
    parameterDigest: String(row.parameter_digest),
    inputObservationIds: [...(row.input_observation_ids as string[])],
    payload: structuredClone(row.payload),
    payloadBytes: Number(row.payload_bytes),
    priority: Number(row.priority),
    state: row.state as ComputeJobState,
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    availableAt: iso(row.available_at),
    leaseOwner: row.lease_owner == null ? null : String(row.lease_owner),
    leaseUntil: row.lease_until == null ? null : iso(row.lease_until),
    outputDigest: row.output_digest == null ? null : String(row.output_digest),
    outputObservationIds: [...(row.output_observation_ids as string[])],
    outputAdmission: "UNADMITTED",
    errorCode: row.error_code == null ? null : String(row.error_code),
    errorDetail: row.error_detail == null ? null : String(row.error_detail),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

function rowToOutbox(row: Record<string, unknown>): ComputeOutboxEvent {
  return {
    id: String(row.event_id),
    tenantId: String(row.tenant_id),
    jobId: String(row.job_id),
    topic: row.topic as ComputeOutboxEvent["topic"],
    payload: structuredClone(row.payload as Record<string, unknown>),
    publishedAt: row.published_at == null ? null : iso(row.published_at),
    attempts: Number(row.attempts),
  }
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  const date = new Date(String(value))
  if (!Number.isFinite(date.getTime())) throw new FoundationError("postgres-time", "PostgreSQL returned an invalid timestamp.")
  return date.toISOString()
}
