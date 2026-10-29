import type { WorkflowEnqueueFence } from "../pilot/workflow-compute-binding"
import { corridorWorkflowSchemaSql } from "../pilot/corridor-workflow-schema"
import { workflowSchemaSql } from "../pilot/workflow-schema"
import { computeAttemptSchemaSql } from "./attempt-schema"
import type { ComputeAttemptEvent, ComputeAttemptHistory } from "./attempt-history"
import { alertSchemaSql } from "../pilot/alert-schema"
import { acquisitionSchemaSql } from "../pilot/acquisition-schema"
import { randomUUID } from "node:crypto"

import { Pool, type PoolClient } from "pg"

import { FoundationError, hashCanonical } from "../foundation/canonical"
import { actionReviewStateSql } from "../pilot/review-state-sql"
import { surfaceReadSchemaSql } from "../governance/surface-schema"
import { observationReadSchemaSql } from "../governance/observation-read-schema"
import { readDenialSchemaSql } from "../governance/read-denial-schema"
import { productSchemaSql } from "../products/schema"
import { validateDeliveryPackage, validateDeliveryGrant, validateDeliveryReceipt, type DeliveryPackage, type DeliveryGrant, type DeliveryReceipt } from "../products/delivery"
import { validateProductCorrection, validateCorrectionNotice, validateCorrectionAcknowledgement, productCorrectionView, type ProductCorrection, type ProductCorrectionDetails } from "../products/corrections"
import type { ResolvedPackageDraft, PackageGrantDraft, PackageCorrectionDraft } from "../products/package-custody"
import { temporalSchemaSql } from "../state/temporal-schema"
import { prepareTemporalDraft, temporalRecordFromRow, type TemporalDraft, type TemporalRecord } from "../state/temporal-draft"
import { temporalIdentifier, type TemporalClaim } from "../state/bitemporal"
import type { ReadSurface } from "../governance/read"
import { PILOT_APPROVALS, type PilotApprovalKind } from "../pilot/approval"
import { registerTransformation, transformationKey, type RegisteredTransformation, type RuntimeKind, type TransformationSpec } from "./contracts"
import { normalizeComputeOutputIds, type ComputeJob, type ComputeJobState, type ComputeOutboxEvent, type TenantQuota } from "./queue"

export const SCALE_SCHEMA = "scale_runtime"
export const SCALE_SCHEMA_VERSION = "0014"
const MAX_COMPUTE_LINEAGE_EDGES = 100_000
const WORKER_DATABASE_ROLE_BY_RUNTIME: Record<RuntimeKind, string> = {
  node: "pilot_worker_node",
  python: "pilot_worker_python",
  rust: "pilot_worker_rust",
  julia: "pilot_worker_julia",
}

export type ActionReviewDecision = "APPROVED" | "REFUSED"

export type AuditEventInput = {
  tenantId: string
  actorId: string
  serviceId?: string | null
  action: string
  resource: string
  outcome: "allowed" | "denied" | "succeeded" | "failed"
  detail: unknown
  at?: Date
}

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

-- SECURITY DEFINER capabilities treat the schema owner as the installer-only
-- administrative principal. Fail closed before replacing any object if a
-- prior deployment transferred schema or object ownership to a runtime role;
-- ordinary REVOKE cannot remove an owner's implicit privileges or RLS bypass.
DO $ownership_guard$
DECLARE
  expected_owner oid;
  runtime_namespace oid;
BEGIN
  SELECT role_row.oid INTO expected_owner FROM pg_roles role_row WHERE role_row.rolname = current_user;
  IF current_user::text = ANY(ARRAY[
    'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
    'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
  ]) THEN
    RAISE EXCEPTION 'Runtime service roles cannot install or own scale_runtime.' USING ERRCODE = '42501';
  END IF;
  SELECT namespace_row.oid INTO runtime_namespace
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  IF expected_owner IS NULL OR runtime_namespace IS NULL
    OR (SELECT namespace_row.nspowner FROM pg_namespace namespace_row WHERE namespace_row.oid = runtime_namespace) <> expected_owner
  THEN
    RAISE EXCEPTION 'scale_runtime must be owned by the authenticated installer role.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class object_row
    WHERE object_row.relnamespace = runtime_namespace AND object_row.relowner <> expected_owner
  ) OR EXISTS (
    SELECT 1 FROM pg_proc function_row
    WHERE function_row.pronamespace = runtime_namespace AND function_row.proowner <> expected_owner
  ) OR EXISTS (
    SELECT 1 FROM pg_type type_row
    WHERE type_row.typnamespace = runtime_namespace AND type_row.typowner <> expected_owner
  ) THEN
    RAISE EXCEPTION 'Every scale_runtime object must be owned by the authenticated installer role.' USING ERRCODE = '42501';
  END IF;
END
$ownership_guard$;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.schema_version (
  version text PRIMARY KEY,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

DO $schema_compatibility$
BEGIN
  IF EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.schema_version WHERE version > '${SCALE_SCHEMA_VERSION}') THEN
    RAISE EXCEPTION 'Cannot install schema ${SCALE_SCHEMA_VERSION} over a newer scale_runtime schema.';
  END IF;
END
$schema_compatibility$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.valid_compute_output_ids(ids text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $valid_compute_output_ids$
  SELECT ids IS NOT NULL
    AND cardinality(ids) <= 1000
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(ids) AS item(value)
      WHERE value IS NULL
        OR length(value) < 1
        OR length(value) > 512
        OR btrim(value) <> value
        OR value ~ '[[:cntrl:]]'
    )
    AND cardinality(ids) = (
      SELECT count(DISTINCT value)
      FROM unnest(ids) AS item(value)
    )
$valid_compute_output_ids$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.valid_compute_input_ids(ids text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $valid_compute_input_ids$
  SELECT cardinality(ids) BETWEEN 1 AND 1000
    AND ${SCALE_SCHEMA}.valid_compute_output_ids(ids)
$valid_compute_input_ids$;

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

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.worker_principal (
  db_role text PRIMARY KEY,
  runtime text NOT NULL UNIQUE CHECK (runtime IN ('node', 'python', 'rust', 'julia')),
  service_id text NOT NULL UNIQUE CHECK (
    length(service_id) BETWEEN 1 AND 128
    AND btrim(service_id) = service_id
    AND service_id !~ '[[:cntrl:]]'
  )
);
INSERT INTO ${SCALE_SCHEMA}.worker_principal (db_role, runtime, service_id)
VALUES
  ('pilot_worker_node', 'node', 'pilot-worker-node'),
  ('pilot_worker_python', 'python', 'pilot-worker-python'),
  ('pilot_worker_rust', 'rust', 'pilot-worker-rust'),
  ('pilot_worker_julia', 'julia', 'pilot-worker-julia')
ON CONFLICT (db_role) DO UPDATE SET
  runtime = EXCLUDED.runtime,
  service_id = EXCLUDED.service_id;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.worker_contract_binding (
  db_role text NOT NULL REFERENCES ${SCALE_SCHEMA}.worker_principal(db_role) ON DELETE RESTRICT,
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  spec_digest text NOT NULL CHECK (spec_digest ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (db_role, contract_id, contract_version),
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS worker_contract_binding_contract_idx
  ON ${SCALE_SCHEMA}.worker_contract_binding (contract_id, contract_version, spec_digest);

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
  input_observation_ids text[] NOT NULL,
  payload jsonb NOT NULL,
  payload_bytes integer NOT NULL CHECK (payload_bytes >= 0),
  input_ready boolean NOT NULL DEFAULT true,
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
  state text NOT NULL CHECK (state IN ('queued', 'leased', 'retry', 'succeeded', 'dead-letter', 'cancelled')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL CHECK (max_attempts > 0),
  available_at timestamptz NOT NULL,
  lease_owner text,
  lease_token text,
  lease_until timestamptz,
  output_digest text CHECK (output_digest IS NULL OR output_digest ~ '^[0-9a-f]{64}$'),
  output_observation_ids text[] NOT NULL DEFAULT '{}',
  output_artifact_ids text[] NOT NULL DEFAULT '{}',
  output_admission text NOT NULL DEFAULT 'UNADMITTED' CHECK (output_admission = 'UNADMITTED'),
  error_code text,
  error_detail text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version),
  UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT compute_job_lease_identity_check CHECK (
    (state = 'leased' AND lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
    OR (state <> 'leased' AND lease_owner IS NULL AND lease_token IS NULL AND lease_until IS NULL)
  ),
  CONSTRAINT compute_job_input_ids_valid_check CHECK (
    ${SCALE_SCHEMA}.valid_compute_input_ids(input_observation_ids)
  ),
  CONSTRAINT compute_job_input_ready_contract_check CHECK (
    input_ready OR (
      contract_id = 'decision.settlement-capture'
      AND contract_version = 'decision.settlement-capture.v1'
    )
  ),
  CONSTRAINT compute_job_succeeded_output_check CHECK (
    state <> 'succeeded' OR (output_digest IS NOT NULL AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) > 0)
  ),
  CONSTRAINT compute_job_output_ids_valid_check CHECK (
    ${SCALE_SCHEMA}.valid_compute_output_ids(output_observation_ids)
    AND ${SCALE_SCHEMA}.valid_compute_output_ids(output_artifact_ids)
    AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) <= 1000
    AND NOT (output_observation_ids && output_artifact_ids)
  ),
  CONSTRAINT compute_job_lineage_edge_count_check CHECK (
    cardinality(input_observation_ids)::bigint
      * (cardinality(output_observation_ids) + cardinality(output_artifact_ids))::bigint
      <= ${MAX_COMPUTE_LINEAGE_EDGES}
  )
);

ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD COLUMN IF NOT EXISTS lease_token text;
DO $input_ready_upgrade_guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = '${SCALE_SCHEMA}' AND table_name = 'compute_job' AND column_name = 'input_ready'
  ) AND EXISTS (
    SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job
    WHERE job.contract_id = 'decision.settlement-capture'
      AND job.contract_version = 'decision.settlement-capture.v1'
      AND job.state IN ('queued', 'leased', 'retry')
  ) THEN
    RAISE EXCEPTION 'Cannot add retained-input readiness while legacy settlement jobs are nonterminal.' USING ERRCODE = 'P2023';
  END IF;
END
$input_ready_upgrade_guard$;
ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD COLUMN IF NOT EXISTS input_ready boolean NOT NULL DEFAULT true;
UPDATE ${SCALE_SCHEMA}.compute_job
SET lease_token = gen_random_uuid()::text
WHERE state = 'leased' AND lease_token IS NULL;
UPDATE ${SCALE_SCHEMA}.compute_job
SET lease_owner = NULL, lease_token = NULL, lease_until = NULL
WHERE state <> 'leased' AND (lease_owner IS NOT NULL OR lease_token IS NOT NULL OR lease_until IS NOT NULL);
DO $lease_identity_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass
      AND conname = 'compute_job_lease_identity_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_lease_identity_check CHECK (
      (state = 'leased' AND lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
      OR (state <> 'leased' AND lease_owner IS NULL AND lease_token IS NULL AND lease_until IS NULL)
    );
  END IF;
END
$lease_identity_constraint$;

DO $input_ready_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass
      AND conname = 'compute_job_input_ready_contract_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_input_ready_contract_check CHECK (
      input_ready OR (
        contract_id = 'decision.settlement-capture'
        AND contract_version = 'decision.settlement-capture.v1'
      )
    );
  END IF;
END
$input_ready_constraint$;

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

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_artifact_lineage (
  job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id) ON DELETE RESTRICT,
  input_observation_id text NOT NULL,
  output_artifact_id text NOT NULL,
  PRIMARY KEY (job_id, input_observation_id, output_artifact_id)
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.transformation_cache (
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  input_digest text NOT NULL,
  parameter_digest text NOT NULL,
  output_digest text NOT NULL,
  output_observation_ids text[] NOT NULL DEFAULT '{}',
  output_artifact_ids text[] NOT NULL DEFAULT '{}',
  source_job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, contract_id, contract_version, input_digest, parameter_digest),
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version),
  CONSTRAINT transformation_cache_output_ids_check CHECK (cardinality(output_observation_ids) + cardinality(output_artifact_ids) > 0),
  CONSTRAINT transformation_cache_output_ids_valid_check CHECK (
    ${SCALE_SCHEMA}.valid_compute_output_ids(output_observation_ids)
    AND ${SCALE_SCHEMA}.valid_compute_output_ids(output_artifact_ids)
    AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) <= 1000
    AND NOT (output_observation_ids && output_artifact_ids)
  )
);

ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD COLUMN IF NOT EXISTS output_artifact_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ADD COLUMN IF NOT EXISTS output_artifact_ids text[] NOT NULL DEFAULT '{}';

-- Schema 0005 separates computed artifacts from observations. Historical compute
-- results used the observation column generically; migrate known artifact
-- contracts to a deterministic result identity and remove the false lineage.
DO $typed_output_constraints_drop$
DECLARE constraint_row record;
BEGIN
  IF EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.schema_version WHERE version = '0004')
    AND NOT EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.schema_version WHERE version = '0005') THEN
    FOR constraint_row IN
      SELECT conrelid::regclass AS table_name, conname
      FROM pg_constraint
      WHERE contype = 'c'
        AND conrelid IN ('${SCALE_SCHEMA}.compute_job'::regclass, '${SCALE_SCHEMA}.transformation_cache'::regclass)
        AND pg_get_constraintdef(oid) LIKE '%output_observation_ids%'
        AND conname NOT IN (
          'compute_job_succeeded_output_check', 'compute_job_output_ids_valid_check',
          'compute_job_input_ids_valid_check', 'compute_job_lineage_edge_count_check',
          'transformation_cache_output_ids_check', 'transformation_cache_output_ids_valid_check'
        )
    LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', constraint_row.table_name, constraint_row.conname);
    END LOOP;
  END IF;
END
$typed_output_constraints_drop$;

CREATE TEMP TABLE scale_runtime_0005_migrated_jobs (
  job_id text PRIMARY KEY,
  old_output_observation_ids text[] NOT NULL,
  output_artifact_id text NOT NULL
) ON COMMIT DROP;

INSERT INTO scale_runtime_0005_migrated_jobs (job_id, old_output_observation_ids, output_artifact_id)
SELECT job.id, job.output_observation_ids,
       'compute-result:legacy:' || encode(sha256(convert_to(job.id || ':' || job.output_digest, 'UTF8')), 'hex')
FROM ${SCALE_SCHEMA}.compute_job job
WHERE EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.schema_version WHERE version = '0004')
  AND NOT EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.schema_version WHERE version = '0005')
  AND job.state = 'succeeded'
  AND cardinality(job.output_artifact_ids) = 0
  AND (job.contract_id, job.contract_version) IN (
    ('spatial.rtree', 'spatial.rtree.v1'),
    ('cost.volume-breakpoint', 'cost.volume-breakpoint.v1'),
    ('registration.rigid-correlated', 'registration.rigid-correlated.v1'),
    ('replay.recorded-multimodal', 'replay.recorded-multimodal.v1'),
    ('uncertainty.covariance-propagate', 'uncertainty.covariance-propagate.v1'),
    ('reconciliation.affine-exact', 'reconciliation.affine-exact.v1')
  );

UPDATE ${SCALE_SCHEMA}.compute_job job
SET output_artifact_ids = ARRAY[migrated.output_artifact_id],
    output_observation_ids = '{}'
FROM scale_runtime_0005_migrated_jobs migrated
WHERE job.id = migrated.job_id;

UPDATE ${SCALE_SCHEMA}.transformation_cache cache
SET output_artifact_ids = ARRAY[migrated.output_artifact_id],
    output_observation_ids = '{}'
FROM scale_runtime_0005_migrated_jobs migrated
WHERE cache.source_job_id = migrated.job_id;

DELETE FROM ${SCALE_SCHEMA}.compute_lineage lineage
USING scale_runtime_0005_migrated_jobs migrated
WHERE lineage.job_id = migrated.job_id;

INSERT INTO ${SCALE_SCHEMA}.compute_artifact_lineage (job_id, input_observation_id, output_artifact_id)
SELECT job.id, input_id, migrated.output_artifact_id
FROM scale_runtime_0005_migrated_jobs migrated
JOIN ${SCALE_SCHEMA}.compute_job job ON job.id = migrated.job_id
CROSS JOIN LATERAL unnest(job.input_observation_ids) AS input_id
ON CONFLICT DO NOTHING;

DO $typed_output_constraints_add$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass AND conname = 'compute_job_input_ids_valid_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_input_ids_valid_check CHECK (
      ${SCALE_SCHEMA}.valid_compute_input_ids(input_observation_ids)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass AND conname = 'compute_job_succeeded_output_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_succeeded_output_check
      CHECK (state <> 'succeeded' OR (output_digest IS NOT NULL AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) > 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.transformation_cache'::regclass AND conname = 'transformation_cache_output_ids_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ADD CONSTRAINT transformation_cache_output_ids_check
      CHECK (cardinality(output_observation_ids) + cardinality(output_artifact_ids) > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass AND conname = 'compute_job_output_ids_valid_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_output_ids_valid_check CHECK (
      ${SCALE_SCHEMA}.valid_compute_output_ids(output_observation_ids)
      AND ${SCALE_SCHEMA}.valid_compute_output_ids(output_artifact_ids)
      AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) <= 1000
      AND NOT (output_observation_ids && output_artifact_ids)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.transformation_cache'::regclass AND conname = 'transformation_cache_output_ids_valid_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.transformation_cache ADD CONSTRAINT transformation_cache_output_ids_valid_check CHECK (
      ${SCALE_SCHEMA}.valid_compute_output_ids(output_observation_ids)
      AND ${SCALE_SCHEMA}.valid_compute_output_ids(output_artifact_ids)
      AND cardinality(output_observation_ids) + cardinality(output_artifact_ids) <= 1000
      AND NOT (output_observation_ids && output_artifact_ids)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${SCALE_SCHEMA}.compute_job'::regclass AND conname = 'compute_job_lineage_edge_count_check') THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_job ADD CONSTRAINT compute_job_lineage_edge_count_check CHECK (
      cardinality(input_observation_ids)::bigint
        * (cardinality(output_observation_ids) + cardinality(output_artifact_ids))::bigint
        <= ${MAX_COMPUTE_LINEAGE_EDGES}
    );
  END IF;
END
$typed_output_constraints_add$;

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
  lease_token text,
  lease_until timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL,
  CONSTRAINT compute_outbox_lease_identity_check CHECK (
    (publisher_id IS NULL AND lease_token IS NULL AND lease_until IS NULL)
    OR (publisher_id IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
  )
);
ALTER TABLE ${SCALE_SCHEMA}.compute_outbox ADD COLUMN IF NOT EXISTS lease_token text;
UPDATE ${SCALE_SCHEMA}.compute_outbox
SET lease_token = gen_random_uuid()::text
WHERE publisher_id IS NOT NULL AND lease_until IS NOT NULL AND lease_token IS NULL;
UPDATE ${SCALE_SCHEMA}.compute_outbox
SET publisher_id = NULL, lease_token = NULL, lease_until = NULL
WHERE published_at IS NOT NULL OR publisher_id IS NULL OR lease_until IS NULL;
DO $outbox_lease_identity_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_outbox'::regclass
      AND conname = 'compute_outbox_lease_identity_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_outbox
      ADD CONSTRAINT compute_outbox_lease_identity_check CHECK (
        (publisher_id IS NULL AND lease_token IS NULL AND lease_until IS NULL)
        OR (publisher_id IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
      );
  END IF;
END
$outbox_lease_identity_constraint$;
CREATE INDEX IF NOT EXISTS compute_outbox_ready_idx
  ON ${SCALE_SCHEMA}.compute_outbox (available_at, created_at)
  WHERE published_at IS NULL;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.lease_compute_outbox(
  requested_publisher_id text,
  requested_lease_ms bigint,
  requested_limit integer
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, ${SCALE_SCHEMA}
AS $lease_compute_outbox$
DECLARE
  effective_at timestamptz := clock_timestamp();
BEGIN
  IF requested_publisher_id IS NULL
    OR length(requested_publisher_id) < 1
    OR length(requested_publisher_id) > 256
    OR btrim(requested_publisher_id) <> requested_publisher_id
    OR requested_publisher_id ~ '[[:cntrl:]]'
    OR requested_lease_ms NOT BETWEEN 1 AND 3600000
    OR requested_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid outbox lease request.' USING ERRCODE = '22023';
  END IF;
  IF requested_publisher_id <> 'pilot-outbox'
    OR NOT (
      session_user::text = 'pilot_publisher'
      OR session_user::text = (
        SELECT pg_get_userbyid(namespace_row.nspowner)
        FROM pg_namespace namespace_row
        WHERE namespace_row.nspname = '${SCALE_SCHEMA}'
      )
    )
  THEN
    RAISE EXCEPTION 'The authenticated publisher does not own this outbox identity.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH selected AS (
    SELECT event.event_id
    FROM ${SCALE_SCHEMA}.compute_outbox event
    WHERE event.published_at IS NULL
      AND event.available_at <= effective_at
      AND (event.publisher_id IS NULL OR event.lease_until <= effective_at)
    ORDER BY event.created_at, event.event_id
    FOR UPDATE SKIP LOCKED
    LIMIT requested_limit
  )
  UPDATE ${SCALE_SCHEMA}.compute_outbox event
  SET publisher_id = requested_publisher_id,
      lease_token = gen_random_uuid()::text,
      lease_until = effective_at + (requested_lease_ms * interval '1 millisecond'),
      attempts = event.attempts + 1
  FROM selected
  WHERE event.event_id = selected.event_id
  RETURNING event.*;
END
$lease_compute_outbox$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.mark_compute_outbox_published(
  requested_event_id text,
  requested_publisher_id text,
  requested_lease_token text
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, ${SCALE_SCHEMA}
AS $mark_compute_outbox_published$
DECLARE
  effective_at timestamptz := clock_timestamp();
BEGIN
  IF requested_event_id IS NULL
    OR length(requested_event_id) < 1
    OR length(requested_event_id) > 512
    OR btrim(requested_event_id) <> requested_event_id
    OR requested_event_id ~ '[[:cntrl:]]'
    OR requested_publisher_id IS NULL
    OR length(requested_publisher_id) < 1
    OR length(requested_publisher_id) > 256
    OR btrim(requested_publisher_id) <> requested_publisher_id
    OR requested_publisher_id ~ '[[:cntrl:]]'
    OR requested_lease_token IS NULL
    OR length(requested_lease_token) NOT BETWEEN 1 AND 128
    OR btrim(requested_lease_token) <> requested_lease_token
    OR requested_lease_token ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid outbox publication request.' USING ERRCODE = '22023';
  END IF;
  IF requested_publisher_id <> 'pilot-outbox'
    OR NOT (
      session_user::text = 'pilot_publisher'
      OR session_user::text = (
        SELECT pg_get_userbyid(namespace_row.nspowner)
        FROM pg_namespace namespace_row
        WHERE namespace_row.nspname = '${SCALE_SCHEMA}'
      )
    )
  THEN
    RAISE EXCEPTION 'The authenticated publisher does not own this publication identity.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  UPDATE ${SCALE_SCHEMA}.compute_outbox event
  SET published_at = effective_at, publisher_id = NULL, lease_token = NULL, lease_until = NULL
  WHERE event.event_id = requested_event_id
    AND event.publisher_id = requested_publisher_id
    AND event.lease_token = requested_lease_token
    AND event.published_at IS NULL
    AND event.lease_until > effective_at
  RETURNING event.*;
END
$mark_compute_outbox_published$;

REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.lease_compute_outbox(text, bigint, integer) FROM PUBLIC;
DROP FUNCTION IF EXISTS ${SCALE_SCHEMA}.mark_compute_outbox_published(text, text);
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.mark_compute_outbox_published(text, text, text) FROM PUBLIC;

UPDATE ${SCALE_SCHEMA}.compute_outbox event
SET payload = event.payload || jsonb_build_object(
  'outputObservationIds', to_jsonb(ARRAY[]::text[]),
  'outputArtifactIds', to_jsonb(ARRAY[migrated.output_artifact_id])
)
FROM scale_runtime_0005_migrated_jobs migrated
WHERE event.job_id = migrated.job_id
  AND event.topic = 'compute.completed'
  AND event.published_at IS NULL;

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.tenant_budget (
  tenant_id text PRIMARY KEY REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  monthly_limit_microusd bigint NOT NULL CHECK (monthly_limit_microusd > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS ${SCALE_SCHEMA}.compute_cost (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.tenant_quota(tenant_id),
  job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id) ON DELETE RESTRICT,
  attempt integer NOT NULL CHECK (attempt > 0),
  worker_id text NOT NULL CHECK (length(worker_id) BETWEEN 1 AND 256 AND worker_id !~ '[[:cntrl:]]'),
  lease_token_hash text NOT NULL CHECK (lease_token_hash ~ '^[0-9a-f]{64}$'),
  runtime text NOT NULL CHECK (runtime IN ('node', 'python', 'rust', 'julia')),
  estimated_microusd bigint NOT NULL CHECK (estimated_microusd >= 0),
  actual_microusd bigint CHECK (actual_microusd IS NULL OR actual_microusd >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT compute_cost_job_attempt_key UNIQUE (job_id, attempt)
);

ALTER TABLE ${SCALE_SCHEMA}.compute_cost ADD COLUMN IF NOT EXISTS attempt integer;
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ADD COLUMN IF NOT EXISTS worker_id text;
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ADD COLUMN IF NOT EXISTS lease_token_hash text;
UPDATE ${SCALE_SCHEMA}.compute_cost cost
SET attempt = GREATEST(job.attempt, 1),
    worker_id = 'legacy-migration',
    lease_token_hash = encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex')
FROM ${SCALE_SCHEMA}.compute_job job
WHERE cost.job_id = job.id
  AND (cost.attempt IS NULL OR cost.worker_id IS NULL OR cost.lease_token_hash IS NULL);
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ALTER COLUMN attempt SET NOT NULL;
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ALTER COLUMN worker_id SET NOT NULL;
ALTER TABLE ${SCALE_SCHEMA}.compute_cost ALTER COLUMN lease_token_hash SET NOT NULL;
DO $compute_cost_upgrade$
DECLARE
  legacy_unique name;
BEGIN
  FOR legacy_unique IN
    SELECT constraint_row.conname
    FROM pg_constraint constraint_row
    WHERE constraint_row.conrelid = '${SCALE_SCHEMA}.compute_cost'::regclass
      AND constraint_row.contype = 'u'
      AND pg_get_constraintdef(constraint_row.oid) = 'UNIQUE (job_id)'
  LOOP
    EXECUTE format('ALTER TABLE ${SCALE_SCHEMA}.compute_cost DROP CONSTRAINT %I', legacy_unique);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_cost'::regclass
      AND conname = 'compute_cost_attempt_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_cost
      ADD CONSTRAINT compute_cost_attempt_check CHECK (attempt > 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_cost'::regclass
      AND conname = 'compute_cost_worker_id_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_cost
      ADD CONSTRAINT compute_cost_worker_id_check CHECK (
        length(worker_id) BETWEEN 1 AND 256 AND worker_id !~ '[[:cntrl:]]'
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_cost'::regclass
      AND conname = 'compute_cost_lease_token_hash_check'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_cost
      ADD CONSTRAINT compute_cost_lease_token_hash_check CHECK (lease_token_hash ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '${SCALE_SCHEMA}.compute_cost'::regclass
      AND conname = 'compute_cost_job_attempt_key'
  ) THEN
    ALTER TABLE ${SCALE_SCHEMA}.compute_cost
      ADD CONSTRAINT compute_cost_job_attempt_key UNIQUE (job_id, attempt);
  END IF;
END
$compute_cost_upgrade$;
CREATE INDEX IF NOT EXISTS compute_cost_tenant_month_idx
  ON ${SCALE_SCHEMA}.compute_cost (tenant_id, created_at);

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(
  contract_spec jsonb,
  runtime_value text
)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $contract_maximum_cost_microusd_v1$
DECLARE
  cpu_rate numeric;
  memory_rate numeric;
  fixed_cost numeric;
  cpu_millis numeric;
  memory_mib numeric;
  timeout_millis numeric;
BEGIN
  IF contract_spec ->> 'runtime' IS DISTINCT FROM runtime_value
    OR jsonb_typeof(contract_spec #> '{resources,cpuMillis}') <> 'number'
    OR jsonb_typeof(contract_spec #> '{resources,memoryMiB}') <> 'number'
    OR jsonb_typeof(contract_spec #> '{resources,timeoutMs}') <> 'number'
  THEN
    RAISE EXCEPTION 'The transformation contract has invalid cost resources.' USING ERRCODE = '22023';
  END IF;
  CASE runtime_value
    WHEN 'node' THEN cpu_rate := 18; memory_rate := 3; fixed_cost := 2;
    WHEN 'python' THEN cpu_rate := 20; memory_rate := 3; fixed_cost := 3;
    WHEN 'rust' THEN cpu_rate := 16; memory_rate := 2; fixed_cost := 2;
    WHEN 'julia' THEN cpu_rate := 24; memory_rate := 4; fixed_cost := 5;
    ELSE RAISE EXCEPTION 'The transformation contract has an unsupported cost runtime.' USING ERRCODE = '22023';
  END CASE;
  cpu_millis := (contract_spec #>> '{resources,cpuMillis}')::numeric;
  memory_mib := (contract_spec #>> '{resources,memoryMiB}')::numeric;
  timeout_millis := (contract_spec #>> '{resources,timeoutMs}')::numeric;
  IF cpu_millis < 0 OR memory_mib < 0 OR timeout_millis < 0
    OR trunc(cpu_millis) <> cpu_millis
    OR trunc(memory_mib) <> memory_mib
    OR trunc(timeout_millis) <> timeout_millis
  THEN
    RAISE EXCEPTION 'The transformation contract has invalid cost resources.' USING ERRCODE = '22023';
  END IF;
  RETURN GREATEST(
    1::numeric,
    ceil(
      fixed_cost
      + (cpu_millis / 1000) * (timeout_millis / 1000) * cpu_rate
      + (memory_mib / 1024) * (timeout_millis / 1000) * memory_rate
    )
  )::bigint;
END
$contract_maximum_cost_microusd_v1$;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(jsonb, text) FROM PUBLIC;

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

-- Worker mutations are exposed as fenced capabilities instead of table UPDATE.
-- Every granted function uses the database clock so a caller cannot backdate a
-- completion or move recovery into the future, and fixes its search path so a
-- less-privileged role cannot substitute an object resolved by the definer.
CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.resolve_worker_principal_v1(
  runtime_hint text,
  worker_id_hint text
)
RETURNS SETOF ${SCALE_SCHEMA}.worker_principal
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $resolve_worker_principal_v1$
  SELECT principal.*
  FROM ${SCALE_SCHEMA}.worker_principal principal
  WHERE principal.db_role = session_user::text
     OR (
       session_user::text = (
         SELECT pg_get_userbyid(namespace_row.nspowner)
         FROM pg_namespace namespace_row
         WHERE namespace_row.nspname = '${SCALE_SCHEMA}'
       )
       AND (runtime_hint IS NULL OR principal.runtime = runtime_hint)
       AND (
         worker_id_hint IS NULL
         OR left(worker_id_hint, length(principal.service_id) + 1) = principal.service_id || ':'
       )
     )
  ORDER BY (principal.db_role = session_user::text) DESC, principal.db_role
  LIMIT 1
$resolve_worker_principal_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_recover_expired_v1()
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_recover_expired_v1$
DECLARE
  candidate ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  recovered ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  FOR candidate IN
    SELECT job.*
    FROM ${SCALE_SCHEMA}.compute_job job
    WHERE job.state = 'leased' AND job.lease_until <= now_at
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE ${SCALE_SCHEMA}.compute_job job
    SET state = CASE WHEN candidate.attempt >= candidate.max_attempts THEN 'dead-letter' ELSE 'retry' END,
        available_at = now_at,
        lease_owner = NULL,
        lease_token = NULL,
        lease_until = NULL,
        error_code = 'lease-expired',
        error_detail = 'The worker lease expired before completion.',
        updated_at = now_at
    WHERE job.id = candidate.id
      AND job.state = 'leased'
      AND job.lease_owner = candidate.lease_owner
      AND job.lease_token = candidate.lease_token
      AND job.lease_until <= now_at
    RETURNING job.* INTO recovered;
    IF FOUND THEN
      IF recovered.state = 'dead-letter' THEN
        INSERT INTO ${SCALE_SCHEMA}.compute_outbox
          (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
        VALUES (
          recovered.id || ':dead-letter', recovered.tenant_id, recovered.id,
          'compute.dead-letter',
          jsonb_build_object('jobId', recovered.id, 'errorCode', recovered.error_code, 'attempts', recovered.attempt),
          now_at, now_at
        )
        ON CONFLICT DO NOTHING;
      END IF;
      RETURN NEXT recovered;
    END IF;
  END LOOP;
END
$worker_recover_expired_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_lease_next_v1(
  worker_id_value text,
  lease_ms_value integer,
  runtime_value text,
  allowed_ids_value text[],
  allowed_versions_value text[]
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_lease_next_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  candidate ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  leased_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  required_estimate bigint;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF worker_id_value IS NULL OR length(worker_id_value) NOT BETWEEN 1 AND 256 OR worker_id_value ~ '[[:cntrl:]]'
    OR lease_ms_value < 1 OR lease_ms_value > 3600000
    OR runtime_value IS NULL OR runtime_value NOT IN ('node', 'python', 'rust', 'julia')
    OR allowed_ids_value IS NULL OR allowed_versions_value IS NULL
    OR cardinality(allowed_ids_value) NOT BETWEEN 1 AND 1000
    OR cardinality(allowed_ids_value) <> cardinality(allowed_versions_value)
    OR EXISTS (
      SELECT 1
      FROM unnest(allowed_ids_value, allowed_versions_value) AS requested(contract_id, contract_version)
      WHERE requested.contract_id IS NULL OR length(requested.contract_id) NOT BETWEEN 1 AND 256
        OR btrim(requested.contract_id) <> requested.contract_id OR requested.contract_id ~ '[[:cntrl:]]'
        OR requested.contract_version IS NULL OR length(requested.contract_version) NOT BETWEEN 1 AND 256
        OR btrim(requested.contract_version) <> requested.contract_version OR requested.contract_version ~ '[[:cntrl:]]'
    )
  THEN
    RAISE EXCEPTION 'Invalid worker lease capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.* INTO principal
  FROM ${SCALE_SCHEMA}.resolve_worker_principal_v1(runtime_value, worker_id_value) resolved;
  IF NOT FOUND
    OR principal.runtime <> runtime_value
    OR left(worker_id_value, length(principal.service_id) + 1) <> principal.service_id || ':'
    OR length(worker_id_value) <= length(principal.service_id) + 1
    OR EXISTS (
      SELECT 1
      FROM unnest(allowed_ids_value, allowed_versions_value) AS requested(contract_id, contract_version)
      LEFT JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
        ON binding.db_role = principal.db_role
       AND binding.contract_id = requested.contract_id
       AND binding.contract_version = requested.contract_version
      LEFT JOIN ${SCALE_SCHEMA}.transformation_contract spec
        ON spec.contract_id = requested.contract_id
       AND spec.contract_version = requested.contract_version
      WHERE binding.db_role IS NULL
         OR spec.contract_id IS NULL
         OR binding.spec_digest <> spec.spec_digest
         OR spec.runtime <> principal.runtime
    )
  THEN
    RAISE EXCEPTION 'The authenticated worker is not bound to the requested runtime and contracts.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM ${SCALE_SCHEMA}.worker_recover_expired_v1();
  now_at := clock_timestamp();
  SELECT job.* INTO candidate
  FROM ${SCALE_SCHEMA}.compute_job job
  JOIN ${SCALE_SCHEMA}.tenant_quota quota ON quota.tenant_id = job.tenant_id
  JOIN ${SCALE_SCHEMA}.tenant_budget budget ON budget.tenant_id = job.tenant_id
  JOIN ${SCALE_SCHEMA}.transformation_contract spec
    ON spec.contract_id = job.contract_id AND spec.contract_version = job.contract_version
  JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
    ON binding.db_role = principal.db_role
   AND binding.contract_id = job.contract_id
   AND binding.contract_version = job.contract_version
   AND binding.spec_digest = spec.spec_digest
  CROSS JOIN LATERAL (
    SELECT ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(spec.spec, spec.runtime) AS estimated_microusd
  ) reservation
  WHERE job.state IN ('queued', 'retry')
    AND job.input_ready
    AND job.available_at <= now_at
    AND spec.runtime = principal.runtime
    AND EXISTS (
      SELECT 1 FROM unnest(allowed_ids_value, allowed_versions_value) AS allowed(contract_id, contract_version)
      WHERE allowed.contract_id = job.contract_id AND allowed.contract_version = job.contract_version
    )
    AND (
      SELECT count(*) FROM ${SCALE_SCHEMA}.compute_job active
      WHERE active.tenant_id = job.tenant_id AND active.state = 'leased'
    ) < quota.max_active
    AND (
      SELECT count(*) FROM ${SCALE_SCHEMA}.compute_job same_contract
      WHERE same_contract.contract_id = job.contract_id
        AND same_contract.contract_version = job.contract_version
        AND same_contract.state = 'leased'
    ) < spec.max_concurrency
    AND (
      SELECT COALESCE(SUM(COALESCE(cost.actual_microusd, cost.estimated_microusd)), 0)
      FROM ${SCALE_SCHEMA}.compute_cost cost
      WHERE cost.tenant_id = job.tenant_id
        AND cost.created_at >= date_trunc('month', now_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        AND cost.created_at < (date_trunc('month', now_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC'
    ) + reservation.estimated_microusd <= budget.monthly_limit_microusd
  ORDER BY job.priority DESC, job.available_at, job.created_at, job.id
  FOR UPDATE OF job SKIP LOCKED
  LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  -- These locks close the write-skew window where two distinct job rows could
  -- both observe a free tenant or contract slot. All leases take tenant first,
  -- then contract, so callers cannot form a lock-order cycle.
  PERFORM pg_advisory_xact_lock(hashtext('compute-tenant:' || candidate.tenant_id));
  PERFORM pg_advisory_xact_lock(hashtext('compute-contract:' || candidate.contract_id || ':' || candidate.contract_version));
  BEGIN
    UPDATE ${SCALE_SCHEMA}.compute_job job
    SET state = 'leased',
        attempt = job.attempt + 1,
        lease_owner = worker_id_value,
        lease_token = gen_random_uuid()::text,
        lease_until = now_at + lease_ms_value * interval '1 millisecond',
        updated_at = now_at
    FROM ${SCALE_SCHEMA}.tenant_quota quota, ${SCALE_SCHEMA}.transformation_contract spec,
         ${SCALE_SCHEMA}.worker_contract_binding binding
    WHERE job.id = candidate.id
      AND job.tenant_id = quota.tenant_id
      AND job.contract_id = spec.contract_id
      AND job.contract_version = spec.contract_version
      AND binding.db_role = principal.db_role
      AND binding.contract_id = job.contract_id
      AND binding.contract_version = job.contract_version
      AND binding.spec_digest = spec.spec_digest
      AND spec.runtime = principal.runtime
      AND job.state IN ('queued', 'retry')
      AND job.input_ready
      AND job.available_at <= now_at
      AND (
        SELECT count(*) FROM ${SCALE_SCHEMA}.compute_job active
        WHERE active.tenant_id = job.tenant_id AND active.state = 'leased'
      ) < quota.max_active
      AND (
        SELECT count(*) FROM ${SCALE_SCHEMA}.compute_job same_contract
        WHERE same_contract.contract_id = job.contract_id
          AND same_contract.contract_version = job.contract_version
          AND same_contract.state = 'leased'
      ) < spec.max_concurrency
    RETURNING job.* INTO leased_job;
    IF FOUND THEN
      SELECT ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(spec.spec, spec.runtime)
      INTO required_estimate
      FROM ${SCALE_SCHEMA}.transformation_contract spec
      WHERE spec.contract_id = leased_job.contract_id
        AND spec.contract_version = leased_job.contract_version;
      PERFORM ${SCALE_SCHEMA}.worker_record_cost_v1(
        leased_job.tenant_id, leased_job.id, leased_job.attempt, worker_id_value,
        leased_job.lease_token, principal.runtime, required_estimate, NULL
      );
      RETURN NEXT leased_job;
    END IF;
  EXCEPTION WHEN SQLSTATE 'P1004' THEN
    -- A concurrent reservation consumed the remaining budget after candidate
    -- selection. The subtransaction rolls back the lease and the next poll can
    -- select another now-affordable tenant without terminating the supervisor.
    RETURN;
  END;
END
$worker_lease_next_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_heartbeat_job_v1(
  job_id_value text,
  worker_id_value text,
  lease_token_value text,
  lease_ms_value integer
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_heartbeat_job_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF job_id_value IS NULL OR length(job_id_value) NOT BETWEEN 1 AND 256 OR job_id_value ~ '[[:cntrl:]]'
    OR worker_id_value IS NULL OR length(worker_id_value) NOT BETWEEN 1 AND 256 OR worker_id_value ~ '[[:cntrl:]]'
    OR lease_token_value IS NULL OR length(lease_token_value) NOT BETWEEN 1 AND 128 OR lease_token_value ~ '[[:cntrl:]]'
    OR lease_ms_value < 1 OR lease_ms_value > 3600000
  THEN
    RAISE EXCEPTION 'Invalid worker heartbeat capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.* INTO principal
  FROM ${SCALE_SCHEMA}.resolve_worker_principal_v1(NULL, worker_id_value) resolved;
  IF NOT FOUND
    OR left(worker_id_value, length(principal.service_id) + 1) <> principal.service_id || ':'
    OR length(worker_id_value) <= length(principal.service_id) + 1
  THEN
    RAISE EXCEPTION 'The authenticated worker does not own this heartbeat identity.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    UPDATE ${SCALE_SCHEMA}.compute_job job
    SET lease_until = now_at + lease_ms_value * interval '1 millisecond', updated_at = now_at
    WHERE job.id = job_id_value
      AND job.state = 'leased'
      AND job.lease_owner = worker_id_value
      AND job.lease_token = lease_token_value
      AND job.lease_until > now_at
      AND EXISTS (
        SELECT 1
        FROM ${SCALE_SCHEMA}.transformation_contract spec
        JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
          ON binding.db_role = principal.db_role
         AND binding.contract_id = spec.contract_id
         AND binding.contract_version = spec.contract_version
         AND binding.spec_digest = spec.spec_digest
        WHERE spec.contract_id = job.contract_id
          AND spec.contract_version = job.contract_version
          AND spec.runtime = principal.runtime
      )
    RETURNING job.*;
END
$worker_heartbeat_job_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_complete_job_v1(
  job_id_value text,
  worker_id_value text,
  lease_token_value text,
  output_digest_value text,
  observation_ids_value text[],
  artifact_ids_value text[]
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_complete_job_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  current_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  completed_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF job_id_value IS NULL OR length(job_id_value) NOT BETWEEN 1 AND 256 OR job_id_value ~ '[[:cntrl:]]'
    OR worker_id_value IS NULL OR length(worker_id_value) NOT BETWEEN 1 AND 256 OR worker_id_value ~ '[[:cntrl:]]'
    OR lease_token_value IS NULL OR length(lease_token_value) NOT BETWEEN 1 AND 128 OR lease_token_value ~ '[[:cntrl:]]'
    OR output_digest_value IS NULL
  THEN
    RAISE EXCEPTION 'Invalid worker completion capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT job.* INTO current_job
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.id = job_id_value
    AND job.state = 'leased'
    AND job.lease_owner = worker_id_value
    AND job.lease_token = lease_token_value
    AND job.lease_until > now_at
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF output_digest_value !~ '^[0-9a-f]{64}$'
    OR observation_ids_value IS NULL
    OR artifact_ids_value IS NULL
    OR NOT ${SCALE_SCHEMA}.valid_compute_output_ids(observation_ids_value)
    OR NOT ${SCALE_SCHEMA}.valid_compute_output_ids(artifact_ids_value)
    OR cardinality(observation_ids_value) + cardinality(artifact_ids_value) NOT BETWEEN 1 AND 1000
    OR observation_ids_value && artifact_ids_value
  THEN
    RAISE EXCEPTION 'Invalid worker completion capability input.' USING ERRCODE = '22023';
  END IF;
  IF cardinality(current_job.input_observation_ids)::bigint
    * (cardinality(observation_ids_value) + cardinality(artifact_ids_value))::bigint > ${MAX_COMPUTE_LINEAGE_EDGES}
  THEN
    RAISE EXCEPTION 'A compute result cannot create more than ${MAX_COMPUTE_LINEAGE_EDGES} lineage edges.' USING ERRCODE = 'P1001';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM ${SCALE_SCHEMA}.compute_cost cost
    JOIN ${SCALE_SCHEMA}.transformation_contract spec
      ON spec.contract_id = current_job.contract_id
     AND spec.contract_version = current_job.contract_version
    WHERE cost.tenant_id = current_job.tenant_id
      AND cost.job_id = current_job.id
      AND cost.attempt = current_job.attempt
      AND cost.worker_id = worker_id_value
      AND cost.lease_token_hash = encode(sha256(convert_to(lease_token_value, 'UTF8')), 'hex')
      AND cost.runtime = spec.runtime
      AND cost.estimated_microusd = ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(spec.spec, spec.runtime)
      AND cost.actual_microusd IS NULL
  ) THEN
    RAISE EXCEPTION 'Successful completion requires the exact maximum-cost reservation for this lease attempt.' USING ERRCODE = 'P1005';
  END IF;

  UPDATE ${SCALE_SCHEMA}.compute_job job
  SET state = 'succeeded',
      lease_owner = NULL,
      lease_token = NULL,
      lease_until = NULL,
      output_digest = output_digest_value,
      output_observation_ids = observation_ids_value,
      output_artifact_ids = artifact_ids_value,
      output_admission = 'UNADMITTED',
      error_code = NULL,
      error_detail = NULL,
      updated_at = now_at
  WHERE job.id = current_job.id
  RETURNING job.* INTO completed_job;

  INSERT INTO ${SCALE_SCHEMA}.compute_lineage (job_id, input_observation_id, output_observation_id)
  SELECT current_job.id, inputs.input_observation_id, outputs.output_observation_id
  FROM unnest(current_job.input_observation_ids) AS inputs(input_observation_id)
  CROSS JOIN unnest(observation_ids_value) AS outputs(output_observation_id)
  ON CONFLICT DO NOTHING;

  INSERT INTO ${SCALE_SCHEMA}.compute_artifact_lineage (job_id, input_observation_id, output_artifact_id)
  SELECT current_job.id, inputs.input_observation_id, outputs.output_artifact_id
  FROM unnest(current_job.input_observation_ids) AS inputs(input_observation_id)
  CROSS JOIN unnest(artifact_ids_value) AS outputs(output_artifact_id)
  ON CONFLICT DO NOTHING;

  INSERT INTO ${SCALE_SCHEMA}.compute_outbox
    (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
  VALUES (
    current_job.id || ':completed', current_job.tenant_id, current_job.id, 'compute.completed',
    jsonb_build_object(
      'jobId', current_job.id,
      'outputDigest', output_digest_value,
      'outputObservationIds', to_jsonb(observation_ids_value),
      'outputArtifactIds', to_jsonb(artifact_ids_value),
      'admission', 'UNADMITTED'
    ),
    now_at, now_at
  )
  ON CONFLICT DO NOTHING;

  IF EXISTS (
    SELECT 1 FROM ${SCALE_SCHEMA}.transformation_contract spec
    WHERE spec.contract_id = current_job.contract_id
      AND spec.contract_version = current_job.contract_version
      AND spec.deterministic AND spec.cacheable
  ) THEN
    INSERT INTO ${SCALE_SCHEMA}.transformation_cache
      (tenant_id, contract_id, contract_version, input_digest, parameter_digest,
       output_digest, output_observation_ids, output_artifact_ids, source_job_id)
    VALUES (
      current_job.tenant_id, current_job.contract_id, current_job.contract_version,
      current_job.input_digest, current_job.parameter_digest, output_digest_value,
      observation_ids_value, artifact_ids_value, current_job.id
    )
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEXT completed_job;
END
$worker_complete_job_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_fail_job_v1(
  job_id_value text,
  worker_id_value text,
  lease_token_value text,
  error_code_value text,
  error_detail_value text,
  retry_base_ms_value integer
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_fail_job_v1$
DECLARE
  current_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  failed_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  dead boolean;
  retry_delay_ms bigint;
BEGIN
  IF job_id_value IS NULL OR length(job_id_value) NOT BETWEEN 1 AND 256 OR job_id_value ~ '[[:cntrl:]]'
    OR worker_id_value IS NULL OR length(worker_id_value) NOT BETWEEN 1 AND 256 OR worker_id_value ~ '[[:cntrl:]]'
    OR lease_token_value IS NULL OR length(lease_token_value) NOT BETWEEN 1 AND 128 OR lease_token_value ~ '[[:cntrl:]]'
    OR error_code_value IS NULL OR error_code_value = '' OR length(error_code_value) > 128
    OR error_detail_value IS NULL OR error_detail_value = '' OR length(error_detail_value) > 4096
    OR retry_base_ms_value < 1 OR retry_base_ms_value > 3600000
  THEN
    RAISE EXCEPTION 'Invalid worker failure capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT job.* INTO current_job
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.id = job_id_value
    AND job.state = 'leased'
    AND job.lease_owner = worker_id_value
    AND job.lease_token = lease_token_value
    AND job.lease_until > now_at
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  dead := current_job.attempt >= current_job.max_attempts;
  retry_delay_ms := LEAST(
    60000::bigint,
    retry_base_ms_value::bigint * power(2::numeric, LEAST(16, GREATEST(0, current_job.attempt - 1)))::bigint
  );
  UPDATE ${SCALE_SCHEMA}.compute_job job
  SET state = CASE WHEN dead THEN 'dead-letter' ELSE 'retry' END,
      available_at = CASE WHEN dead THEN current_job.available_at ELSE now_at + retry_delay_ms * interval '1 millisecond' END,
      lease_owner = NULL,
      lease_token = NULL,
      lease_until = NULL,
      error_code = error_code_value,
      error_detail = error_detail_value,
      updated_at = now_at
  WHERE job.id = current_job.id
  RETURNING job.* INTO failed_job;
  IF dead THEN
    INSERT INTO ${SCALE_SCHEMA}.compute_outbox
      (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
    VALUES (
      failed_job.id || ':dead-letter', failed_job.tenant_id, failed_job.id,
      'compute.dead-letter',
      jsonb_build_object('jobId', failed_job.id, 'errorCode', failed_job.error_code, 'attempts', failed_job.attempt),
      now_at, now_at
    )
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEXT failed_job;
END
$worker_fail_job_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_record_cost_v1(
  tenant_id_value text,
  job_id_value text,
  attempt_value integer,
  worker_id_value text,
  lease_token_value text,
  runtime_value text,
  estimated_microusd_value bigint,
  actual_microusd_value bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_record_cost_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  current_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  prior_cost ${SCALE_SCHEMA}.compute_cost%ROWTYPE;
  contract_runtime text;
  required_estimate bigint;
  token_hash text;
  budget_limit bigint;
  budget_used numeric;
  prior_charge bigint := 0;
  next_actual bigint;
  next_charge bigint;
  effective_at timestamptz := clock_timestamp();
  billing_anchor timestamptz;
  billing_start timestamptz;
  billing_next_start timestamptz;
BEGIN
  IF tenant_id_value IS NULL OR length(tenant_id_value) NOT BETWEEN 1 AND 128 OR btrim(tenant_id_value) <> tenant_id_value OR tenant_id_value ~ '[[:cntrl:]]'
    OR job_id_value IS NULL OR length(job_id_value) NOT BETWEEN 1 AND 256 OR btrim(job_id_value) <> job_id_value OR job_id_value ~ '[[:cntrl:]]'
    OR attempt_value IS NULL OR attempt_value < 1
    OR worker_id_value IS NULL OR length(worker_id_value) NOT BETWEEN 1 AND 256 OR btrim(worker_id_value) <> worker_id_value OR worker_id_value ~ '[[:cntrl:]]'
    OR lease_token_value IS NULL OR length(lease_token_value) NOT BETWEEN 1 AND 128 OR btrim(lease_token_value) <> lease_token_value OR lease_token_value ~ '[[:cntrl:]]'
    OR runtime_value IS NULL OR runtime_value NOT IN ('node', 'python', 'rust', 'julia')
    OR estimated_microusd_value IS NULL OR estimated_microusd_value < 0 OR estimated_microusd_value > 9007199254740991
    OR (actual_microusd_value IS NOT NULL AND (actual_microusd_value < 0 OR actual_microusd_value > 9007199254740991))
  THEN
    RAISE EXCEPTION 'Invalid worker cost capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.* INTO principal
  FROM ${SCALE_SCHEMA}.resolve_worker_principal_v1(runtime_value, worker_id_value) resolved;
  IF NOT FOUND
    OR principal.runtime <> runtime_value
    OR left(worker_id_value, length(principal.service_id) + 1) <> principal.service_id || ':'
    OR length(worker_id_value) <= length(principal.service_id) + 1
  THEN
    RAISE EXCEPTION 'The authenticated worker does not own this cost identity or runtime.' USING ERRCODE = '42501';
  END IF;

  SELECT job.* INTO current_job
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.id = job_id_value
  FOR UPDATE;
  IF NOT FOUND OR current_job.tenant_id <> tenant_id_value THEN
    RAISE EXCEPTION 'The cost capability does not match its compute job.' USING ERRCODE = 'P1002';
  END IF;
  SELECT spec.runtime, ${SCALE_SCHEMA}.contract_maximum_cost_microusd_v1(spec.spec, spec.runtime)
  INTO contract_runtime, required_estimate
  FROM ${SCALE_SCHEMA}.transformation_contract spec
  JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
    ON binding.db_role = principal.db_role
   AND binding.contract_id = spec.contract_id
   AND binding.contract_version = spec.contract_version
   AND binding.spec_digest = spec.spec_digest
  WHERE spec.contract_id = current_job.contract_id
    AND spec.contract_version = current_job.contract_version;
  IF contract_runtime IS NULL OR contract_runtime <> principal.runtime THEN
    RAISE EXCEPTION 'The cost runtime does not match the compute contract.' USING ERRCODE = 'P1002';
  END IF;
  IF estimated_microusd_value <> required_estimate THEN
    RAISE EXCEPTION 'The supplied estimate does not match the immutable contract maximum.' USING ERRCODE = 'P1005';
  END IF;
  IF actual_microusd_value IS NOT NULL
    AND current_job.state = 'leased'
    AND current_job.attempt = attempt_value
  THEN
    RAISE EXCEPTION 'Actual cost cannot reduce an active attempt reservation.' USING ERRCODE = 'P1003';
  END IF;

  token_hash := encode(sha256(convert_to(lease_token_value, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtext('compute-cost:' || tenant_id_value));
  SELECT cost.* INTO prior_cost
  FROM ${SCALE_SCHEMA}.compute_cost cost
  WHERE cost.job_id = job_id_value AND cost.attempt = attempt_value
  FOR UPDATE;

  IF FOUND THEN
    IF prior_cost.tenant_id <> tenant_id_value
      OR prior_cost.runtime <> runtime_value
      OR prior_cost.worker_id <> worker_id_value
      OR prior_cost.lease_token_hash <> token_hash
    THEN
      RAISE EXCEPTION 'A compute attempt cost is bound to a different lease capability.' USING ERRCODE = 'P1002';
    END IF;
    IF prior_cost.estimated_microusd <> estimated_microusd_value
      OR (prior_cost.actual_microusd IS NOT NULL AND actual_microusd_value IS NOT NULL AND prior_cost.actual_microusd <> actual_microusd_value)
    THEN
      RAISE EXCEPTION 'A compute attempt cost cannot be rewritten with conflicting values.' USING ERRCODE = 'P1003';
    END IF;
    prior_charge := COALESCE(prior_cost.actual_microusd, prior_cost.estimated_microusd);
    next_actual := COALESCE(prior_cost.actual_microusd, actual_microusd_value);
  ELSE
    IF current_job.attempt <> attempt_value
      OR current_job.state <> 'leased'
      OR current_job.lease_owner <> worker_id_value
      OR current_job.lease_token <> lease_token_value
      OR current_job.lease_until <= effective_at
    THEN
      RAISE EXCEPTION 'A new compute attempt cost requires its active lease capability.' USING ERRCODE = 'P1002';
    END IF;
    next_actual := actual_microusd_value;
  END IF;
  next_charge := COALESCE(next_actual, estimated_microusd_value);
  billing_anchor := COALESCE(prior_cost.created_at, effective_at);
  billing_start := date_trunc('month', billing_anchor AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  billing_next_start := (date_trunc('month', billing_anchor AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';

  SELECT budget.monthly_limit_microusd,
         COALESCE(SUM(COALESCE(cost.actual_microusd, cost.estimated_microusd)), 0)
  INTO budget_limit, budget_used
  FROM ${SCALE_SCHEMA}.tenant_budget budget
  LEFT JOIN ${SCALE_SCHEMA}.compute_cost cost ON cost.tenant_id = budget.tenant_id
    AND cost.created_at >= billing_start
    AND cost.created_at < billing_next_start
  WHERE budget.tenant_id = tenant_id_value
  GROUP BY budget.monthly_limit_microusd;
  IF budget_limit IS NULL THEN
    RAISE EXCEPTION 'The tenant has no pilot cost budget.' USING ERRCODE = 'P1004';
  END IF;
  IF budget_used - prior_charge + next_charge > budget_limit THEN
    RAISE EXCEPTION 'The tenant monthly pilot budget would be exceeded.' USING ERRCODE = 'P1004';
  END IF;

  IF prior_cost.id IS NULL THEN
    INSERT INTO ${SCALE_SCHEMA}.compute_cost
      (tenant_id, job_id, attempt, worker_id, lease_token_hash, runtime, estimated_microusd, actual_microusd, created_at)
    VALUES (
      tenant_id_value, job_id_value, attempt_value, worker_id_value, token_hash,
      runtime_value, estimated_microusd_value, next_actual, effective_at
    );
  ELSE
    UPDATE ${SCALE_SCHEMA}.compute_cost cost
    SET actual_microusd = next_actual
    WHERE cost.id = prior_cost.id;
  END IF;
END
$worker_record_cost_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.canonical_jsonb_v1(value jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $canonical_jsonb_v1$
DECLARE
  kind text := jsonb_typeof(value);
  rendered text;
BEGIN
  IF kind = 'object' THEN
    SELECT '{' || COALESCE(string_agg(to_jsonb(member.key)::text || ':' || ${SCALE_SCHEMA}.canonical_jsonb_v1(member.value), ',' ORDER BY member.key COLLATE "C"), '') || '}'
    INTO rendered
    FROM jsonb_each(value) AS member(key, value);
    RETURN rendered;
  ELSIF kind = 'array' THEN
    SELECT '[' || COALESCE(string_agg(${SCALE_SCHEMA}.canonical_jsonb_v1(member.value), ',' ORDER BY member.ordinality), '') || ']'
    INTO rendered
    FROM jsonb_array_elements(value) WITH ORDINALITY AS member(value, ordinality);
    RETURN rendered;
  END IF;
  RETURN value::text;
END
$canonical_jsonb_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.append_service_audit_v1(
  tenant_id_value text,
  actor_id_value text,
  service_id_value text,
  action_value text,
  resource_value text,
  outcome_value text,
  detail_value jsonb,
  occurred_at_value timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $append_service_audit_v1$
DECLARE
  previous_hash_value text;
  event_value jsonb;
  event_hash_value text;
  audit_at timestamptz := date_trunc('milliseconds', occurred_at_value);
BEGIN
  IF tenant_id_value IS NULL OR length(tenant_id_value) NOT BETWEEN 1 AND 128 OR tenant_id_value ~ '[[:cntrl:]]'
    OR actor_id_value IS NULL OR length(actor_id_value) NOT BETWEEN 1 AND 256 OR actor_id_value ~ '[[:cntrl:]]'
    OR service_id_value IS NULL OR length(service_id_value) NOT BETWEEN 1 AND 256 OR service_id_value ~ '[[:cntrl:]]'
    OR action_value NOT IN ('compute.execute', 'outbox.publish', 'alerts.configure', 'alerts.ingest', 'alerts.claim', 'alerts.outcome', 'alerts.ack', 'alerts.status', 'alerts.prune')
    OR resource_value IS NULL OR length(resource_value) NOT BETWEEN 1 AND 1024 OR resource_value ~ '[[:cntrl:]]'
    OR outcome_value NOT IN ('succeeded', 'failed')
    OR detail_value IS NULL OR jsonb_typeof(detail_value) <> 'object'
    OR audit_at IS NULL
  THEN
    RAISE EXCEPTION 'Invalid service audit capability input.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('audit:' || tenant_id_value));
  SELECT audit.event_hash INTO previous_hash_value
  FROM ${SCALE_SCHEMA}.audit_log audit
  WHERE audit.tenant_id = tenant_id_value
  ORDER BY audit.seq DESC
  LIMIT 1;
  previous_hash_value := COALESCE(previous_hash_value, repeat('0', 64));
  event_value := jsonb_build_object(
    'tenantId', tenant_id_value,
    'actorId', actor_id_value,
    'serviceId', service_id_value,
    'action', action_value,
    'resource', resource_value,
    'outcome', outcome_value,
    'detail', detail_value,
    'previousHash', previous_hash_value,
    'occurredAt', to_char(audit_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  event_hash_value := encode(sha256(convert_to(${SCALE_SCHEMA}.canonical_jsonb_v1(event_value), 'UTF8')), 'hex');
  INSERT INTO ${SCALE_SCHEMA}.audit_log
    (tenant_id, actor_id, service_id, action, resource, outcome, detail, previous_hash, event_hash, occurred_at)
  VALUES (
    tenant_id_value, actor_id_value, service_id_value, action_value, resource_value,
    outcome_value, detail_value, previous_hash_value, event_hash_value, audit_at
  );
  RETURN event_hash_value;
END
$append_service_audit_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_complete_with_audit_v1(
  job_id_value text,
  worker_id_value text,
  lease_token_value text,
  output_digest_value text,
  observation_ids_value text[],
  artifact_ids_value text[],
  service_id_value text,
  runtime_value text,
  result_key_value text
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_complete_with_audit_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  completed_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  contract_runtime text;
BEGIN
  IF service_id_value IS NULL OR length(service_id_value) NOT BETWEEN 1 AND 256 OR service_id_value ~ '[[:cntrl:]]'
    OR runtime_value NOT IN ('node', 'python', 'rust', 'julia')
    OR result_key_value IS NULL OR length(result_key_value) NOT BETWEEN 1 AND 1024 OR result_key_value ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'Invalid atomic worker completion audit input.' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.* INTO principal
  FROM ${SCALE_SCHEMA}.resolve_worker_principal_v1(runtime_value, worker_id_value) resolved;
  IF NOT FOUND
    OR principal.runtime <> runtime_value
    OR principal.service_id <> service_id_value
    OR left(worker_id_value, length(principal.service_id) + 1) <> principal.service_id || ':'
    OR length(worker_id_value) <= length(principal.service_id) + 1
  THEN
    RAISE EXCEPTION 'The authenticated worker does not own this completion identity or runtime.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO completed_job
  FROM ${SCALE_SCHEMA}.worker_complete_job_v1(
    job_id_value, worker_id_value, lease_token_value, output_digest_value,
    observation_ids_value, artifact_ids_value
  );
  IF NOT FOUND THEN RETURN; END IF;
  SELECT spec.runtime INTO contract_runtime
  FROM ${SCALE_SCHEMA}.transformation_contract spec
  JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
    ON binding.db_role = principal.db_role
   AND binding.contract_id = spec.contract_id
   AND binding.contract_version = spec.contract_version
   AND binding.spec_digest = spec.spec_digest
  WHERE spec.contract_id = completed_job.contract_id AND spec.contract_version = completed_job.contract_version;
  IF contract_runtime IS DISTINCT FROM runtime_value
    OR result_key_value <> 'compute/' || completed_job.id || '/results/' || lower(completed_job.output_digest) || '.json'
  THEN
    RAISE EXCEPTION 'Worker audit identity or result key does not match the completed job or service.' USING ERRCODE = '22023';
  END IF;
  PERFORM ${SCALE_SCHEMA}.append_service_audit_v1(
    completed_job.tenant_id, worker_id_value, service_id_value, 'compute.execute',
    completed_job.id, 'succeeded',
    jsonb_build_object(
      'runtime', runtime_value,
      'resultKey', result_key_value,
      'digest', completed_job.output_digest,
      'outputObservationIds', to_jsonb(completed_job.output_observation_ids),
      'outputArtifactIds', to_jsonb(completed_job.output_artifact_ids)
    ),
    completed_job.updated_at
  );
  RETURN NEXT completed_job;
END
$worker_complete_with_audit_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.worker_fail_with_audit_v1(
  job_id_value text,
  worker_id_value text,
  lease_token_value text,
  error_code_value text,
  error_detail_value text,
  retry_base_ms_value integer,
  service_id_value text,
  runtime_value text
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $worker_fail_with_audit_v1$
DECLARE
  principal ${SCALE_SCHEMA}.worker_principal%ROWTYPE;
  failed_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  contract_runtime text;
BEGIN
  IF service_id_value IS NULL OR length(service_id_value) NOT BETWEEN 1 AND 256 OR service_id_value ~ '[[:cntrl:]]'
    OR runtime_value NOT IN ('node', 'python', 'rust', 'julia')
  THEN
    RAISE EXCEPTION 'Invalid atomic worker failure audit input.' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.* INTO principal
  FROM ${SCALE_SCHEMA}.resolve_worker_principal_v1(runtime_value, worker_id_value) resolved;
  IF NOT FOUND
    OR principal.runtime <> runtime_value
    OR principal.service_id <> service_id_value
    OR left(worker_id_value, length(principal.service_id) + 1) <> principal.service_id || ':'
    OR length(worker_id_value) <= length(principal.service_id) + 1
  THEN
    RAISE EXCEPTION 'The authenticated worker does not own this failure identity or runtime.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO failed_job
  FROM ${SCALE_SCHEMA}.worker_fail_job_v1(
    job_id_value, worker_id_value, lease_token_value, error_code_value,
    error_detail_value, retry_base_ms_value
  );
  IF NOT FOUND THEN RETURN; END IF;
  SELECT spec.runtime INTO contract_runtime
  FROM ${SCALE_SCHEMA}.transformation_contract spec
  JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
    ON binding.db_role = principal.db_role
   AND binding.contract_id = spec.contract_id
   AND binding.contract_version = spec.contract_version
   AND binding.spec_digest = spec.spec_digest
  WHERE spec.contract_id = failed_job.contract_id AND spec.contract_version = failed_job.contract_version;
  IF contract_runtime IS DISTINCT FROM runtime_value
  THEN
    RAISE EXCEPTION 'Worker audit identity does not match the failed job or service.' USING ERRCODE = '22023';
  END IF;
  PERFORM ${SCALE_SCHEMA}.append_service_audit_v1(
    failed_job.tenant_id, worker_id_value, service_id_value, 'compute.execute',
    failed_job.id, 'failed',
    jsonb_build_object(
      'runtime', runtime_value,
      'state', failed_job.state,
      'errorCode', failed_job.error_code,
      'errorDetail', failed_job.error_detail
    ),
    failed_job.updated_at
  );
  RETURN NEXT failed_job;
END
$worker_fail_with_audit_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.publisher_mark_with_audit_v1(
  event_id_value text,
  publisher_id_value text,
  lease_token_value text,
  service_id_value text,
  duplicate_append_avoided_value boolean
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $publisher_mark_with_audit_v1$
DECLARE
  published_event ${SCALE_SCHEMA}.compute_outbox%ROWTYPE;
BEGIN
  IF service_id_value IS NULL OR length(service_id_value) NOT BETWEEN 1 AND 256 OR service_id_value ~ '[[:cntrl:]]'
    OR service_id_value IS DISTINCT FROM publisher_id_value
    OR duplicate_append_avoided_value IS NULL
  THEN
    RAISE EXCEPTION 'Invalid atomic publisher audit input.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO published_event
  FROM ${SCALE_SCHEMA}.mark_compute_outbox_published(event_id_value, publisher_id_value, lease_token_value);
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM ${SCALE_SCHEMA}.append_service_audit_v1(
    published_event.tenant_id, publisher_id_value, service_id_value, 'outbox.publish',
    published_event.event_id, 'succeeded',
    jsonb_build_object(
      'journalType', 'compute.result.unadmitted',
      'duplicateAppendAvoided', duplicate_append_avoided_value
    ),
    published_event.published_at
  );
  RETURN NEXT published_event;
END
$publisher_mark_with_audit_v1$;

-- The API and reviewer roles receive bounded capabilities instead of raw DML.
-- Each capability authenticates the original login with session_user, verifies
-- that this function is still owned by the runtime schema owner, and requires
-- an explicit transaction-local tenant context before crossing RLS as definer.
CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.api_enqueue_compute_job_v1(
  tenant_id_value text,
  job_id_value text,
  contract_id_value text,
  contract_version_value text,
  idempotency_key_value text,
  input_digest_value text,
  parameter_digest_value text,
  input_observation_ids_value text[],
  payload_json_value text,
  priority_value integer,
  max_attempts_value integer
)
RETURNS TABLE(duplicate boolean, job_record ${SCALE_SCHEMA}.compute_job)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $api_enqueue_compute_job_v1$
DECLARE
  schema_owner name;
  quota_row ${SCALE_SCHEMA}.tenant_quota%ROWTYPE;
  prior_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  inserted_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  payload_value jsonb;
  payload_bytes_value integer;
  queued_count bigint;
  now_at timestamptz := clock_timestamp();
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_api', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot enqueue compute work.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The compute enqueue tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR job_id_value IS NULL OR job_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR contract_id_value IS NULL OR length(contract_id_value) NOT BETWEEN 1 AND 256
    OR btrim(contract_id_value) <> contract_id_value OR contract_id_value ~ '[[:cntrl:]]'
    OR contract_version_value IS NULL OR length(contract_version_value) NOT BETWEEN 1 AND 256
    OR btrim(contract_version_value) <> contract_version_value OR contract_version_value ~ '[[:cntrl:]]'
    OR idempotency_key_value IS NULL OR idempotency_key_value !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR input_digest_value IS NULL OR input_digest_value !~ '^[0-9a-f]{64}$'
    OR parameter_digest_value IS NULL OR parameter_digest_value !~ '^[0-9a-f]{64}$'
    OR NOT ${SCALE_SCHEMA}.valid_compute_input_ids(input_observation_ids_value)
    OR payload_json_value IS NULL OR octet_length(payload_json_value) > 16777216
    OR priority_value IS NULL OR priority_value NOT BETWEEN -100 AND 100
    OR max_attempts_value IS NULL OR max_attempts_value NOT BETWEEN 1 AND 100
  THEN
    RAISE EXCEPTION 'Invalid compute enqueue capability input.' USING ERRCODE = '22023';
  END IF;
  payload_bytes_value := octet_length(payload_json_value);
  BEGIN
    payload_value := payload_json_value::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'The compute payload is not valid JSON.' USING ERRCODE = '22023';
  END;

  -- Match the pre-capability tenant lock key so rolling deployments serialize
  -- old and new enqueue paths against the same queue bound.
  PERFORM pg_advisory_xact_lock(hashtext(tenant_id_value));
  SELECT job.* INTO prior_job
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.tenant_id = tenant_id_value AND job.idempotency_key = idempotency_key_value;
  IF FOUND THEN
    IF prior_job.contract_id <> contract_id_value
      OR prior_job.contract_version <> contract_version_value
      OR prior_job.input_digest <> input_digest_value
      OR prior_job.parameter_digest <> parameter_digest_value
      OR prior_job.input_observation_ids <> input_observation_ids_value
      OR prior_job.payload <> payload_value
      OR prior_job.priority <> priority_value
      OR prior_job.max_attempts <> max_attempts_value
    THEN
      RAISE EXCEPTION 'The compute idempotency key names a different exact request.' USING ERRCODE = 'P2005';
    END IF;
    duplicate := true;
    job_record := prior_job;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT quota.* INTO quota_row
  FROM ${SCALE_SCHEMA}.tenant_quota quota
  WHERE quota.tenant_id = tenant_id_value;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The tenant has no compute quota.' USING ERRCODE = 'P2001';
  END IF;
  IF payload_bytes_value > quota_row.max_payload_bytes THEN
    RAISE EXCEPTION 'The compute payload exceeds the tenant limit.' USING ERRCODE = 'P2002';
  END IF;
  SELECT count(*) INTO queued_count
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.tenant_id = tenant_id_value AND job.state IN ('queued', 'retry');
  IF queued_count >= quota_row.max_queued THEN
    RAISE EXCEPTION 'The tenant compute queue is at its configured bound.' USING ERRCODE = 'P2003';
  END IF;
  -- Serialize the final binding predicate through the job insert. Binding
  -- replacement takes EXCLUSIVE on this table before SHARE on compute_job, so
  -- the replacement either commits first and is observed here, or waits until
  -- this enqueue has committed its bound job.
  LOCK TABLE ${SCALE_SCHEMA}.worker_contract_binding IN ROW SHARE MODE;
  IF NOT EXISTS (
    SELECT 1 FROM ${SCALE_SCHEMA}.transformation_contract spec
    WHERE spec.contract_id = contract_id_value AND spec.contract_version = contract_version_value
  ) THEN
    RAISE EXCEPTION 'The transformation contract is not registered.' USING ERRCODE = 'P2004';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM ${SCALE_SCHEMA}.transformation_contract spec
    JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
      ON binding.contract_id = spec.contract_id
     AND binding.contract_version = spec.contract_version
     AND binding.spec_digest = spec.spec_digest
    JOIN ${SCALE_SCHEMA}.worker_principal principal
      ON principal.db_role = binding.db_role AND principal.runtime = spec.runtime
    WHERE spec.contract_id = contract_id_value
      AND spec.contract_version = contract_version_value
      AND spec.spec ->> 'specDigest' = spec.spec_digest
      AND spec.spec ->> 'deployment' = 'immutable-image'
      AND spec.spec -> 'productionReady' = 'true'::jsonb
      AND spec.spec ->> 'imageDigest' ~ '^sha256:[0-9a-f]{64}$'
  ) THEN
    RAISE EXCEPTION 'The compute contract has no exact current immutable worker binding.' USING ERRCODE = 'P2006';
  END IF;

  INSERT INTO ${SCALE_SCHEMA}.compute_job
    (id, tenant_id, contract_id, contract_version, idempotency_key, input_digest, parameter_digest,
     input_observation_ids, payload, payload_bytes, input_ready, priority, state, attempt, max_attempts,
     available_at, created_at, updated_at)
  VALUES (
    job_id_value, tenant_id_value, contract_id_value, contract_version_value,
    idempotency_key_value, input_digest_value, parameter_digest_value,
    input_observation_ids_value, payload_value, payload_bytes_value,
    NOT (
      contract_id_value = 'decision.settlement-capture'
      AND contract_version_value = 'decision.settlement-capture.v1'
    ),
    priority_value,
    'queued', 0, max_attempts_value, now_at, now_at, now_at
  )
  RETURNING * INTO inserted_job;
  duplicate := false;
  job_record := inserted_job;
  RETURN NEXT;
END
$api_enqueue_compute_job_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.api_activate_retained_compute_job_v1(
  tenant_id_value text,
  job_id_value text,
  idempotency_key_value text,
  input_digest_value text,
  retained_object_digest_value text
)
RETURNS SETOF ${SCALE_SCHEMA}.compute_job
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $api_activate_retained_compute_job_v1$
DECLARE
  schema_owner name;
  staged_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  activated_job ${SCALE_SCHEMA}.compute_job%ROWTYPE;
  expected_retained_digest text;
  now_at timestamptz;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_api', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot activate retained compute input.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The retained compute input tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR job_id_value IS NULL OR job_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR idempotency_key_value IS NULL OR idempotency_key_value !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR input_digest_value IS NULL OR input_digest_value !~ '^[0-9a-f]{64}$'
    OR retained_object_digest_value IS NULL OR retained_object_digest_value !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'Invalid retained compute input activation.' USING ERRCODE = '22023';
  END IF;

  SELECT job.* INTO staged_job
  FROM ${SCALE_SCHEMA}.compute_job job
  WHERE job.id = job_id_value
  FOR UPDATE;
  IF NOT FOUND OR staged_job.tenant_id IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The staged compute job does not exist for this tenant.' USING ERRCODE = 'P2020';
  END IF;
  IF staged_job.contract_id <> 'decision.settlement-capture'
    OR staged_job.contract_version <> 'decision.settlement-capture.v1'
    OR staged_job.idempotency_key IS DISTINCT FROM idempotency_key_value
    OR staged_job.input_digest IS DISTINCT FROM input_digest_value
    OR jsonb_typeof(staged_job.payload -> 'decisionEnvelope') <> 'object'
    OR staged_job.payload ->> 'retainedInputDigest' !~ '^[0-9a-f]{64}$'
  THEN
    RAISE EXCEPTION 'The retained compute activation does not match the exact staged request.' USING ERRCODE = 'P2021';
  END IF;
  -- The API computes this digest over the exact canonical bytes before JSONB
  -- storage. PostgreSQL JSONB normalizes numbers and uses a different key
  -- ordering, so recomputing here would reject valid exponents, -0, or Unicode.
  expected_retained_digest := staged_job.payload ->> 'retainedInputDigest';
  IF expected_retained_digest IS DISTINCT FROM retained_object_digest_value THEN
    RAISE EXCEPTION 'The retained object digest does not match the staged decision envelope.' USING ERRCODE = 'P2021';
  END IF;
  IF staged_job.input_ready THEN
    RETURN NEXT staged_job;
    RETURN;
  END IF;
  IF staged_job.state <> 'queued' OR staged_job.attempt <> 0
    OR staged_job.lease_owner IS NOT NULL OR staged_job.lease_token IS NOT NULL OR staged_job.lease_until IS NOT NULL
  THEN
    RAISE EXCEPTION 'The staged compute job is no longer safe to activate.' USING ERRCODE = 'P2022';
  END IF;
  now_at := clock_timestamp();
  UPDATE ${SCALE_SCHEMA}.compute_job job
  SET input_ready = true, available_at = now_at, updated_at = now_at
  WHERE job.id = staged_job.id AND NOT job.input_ready
  RETURNING job.* INTO activated_job;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The staged compute job changed during activation.' USING ERRCODE = 'P2022';
  END IF;
  RETURN NEXT activated_job;
END
$api_activate_retained_compute_job_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.api_record_action_proposal_v1(
  action_digest_value text,
  tenant_id_value text,
  action_type_value text,
  resource_value text,
  scope_value text,
  purpose_value text,
  input_digest_value text,
  requested_by_value text,
  payload_value jsonb,
  requested_at_value timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $api_record_action_proposal_v1$
DECLARE
  schema_owner name;
  owner_session boolean;
  effective_at timestamptz;
  expected_digest text;
  inserted_digest text;
  prior ${SCALE_SCHEMA}.action_proposal%ROWTYPE;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  owner_session := schema_owner IS NOT NULL AND session_user::text = schema_owner::text;
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_api', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot record action proposals.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The action proposal tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  IF action_digest_value IS NULL OR action_digest_value !~ '^[0-9a-f]{64}$'
    OR tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR action_type_value IS NULL OR length(action_type_value) NOT BETWEEN 1 AND 128 OR action_type_value ~ '[[:cntrl:]]'
    OR resource_value IS NULL OR length(resource_value) NOT BETWEEN 1 AND 512 OR resource_value ~ '[[:cntrl:]]'
    OR scope_value IS NULL OR length(scope_value) NOT BETWEEN 1 AND 512 OR scope_value ~ '[[:cntrl:]]'
    OR purpose_value IS NULL OR length(purpose_value) NOT BETWEEN 1 AND 256 OR purpose_value ~ '[[:cntrl:]]'
    OR input_digest_value IS NULL OR input_digest_value !~ '^[0-9a-f]{64}$'
    OR requested_by_value IS NULL OR length(requested_by_value) NOT BETWEEN 1 AND 256 OR requested_by_value ~ '[[:cntrl:]]'
    OR payload_value IS NULL OR jsonb_typeof(payload_value) <> 'object' OR pg_column_size(payload_value) > 1048576
    OR (NOT owner_session AND requested_at_value IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Invalid action proposal capability input.' USING ERRCODE = '22023';
  END IF;
  effective_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(requested_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  IF NOT owner_session THEN
    IF NOT (
      (action_type_value='shadow.evaluate' AND resource_value ~ '^shadow/[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$')
      OR (action_type_value='product.delivery' AND EXISTS (
        SELECT 1 FROM ${SCALE_SCHEMA}.product_grant g WHERE g.tenant_id=tenant_id_value AND g.action_digest=action_digest_value
          AND requested_by_value=g.created_by
          AND payload_value=jsonb_build_object('request',g.draft,'packageDigest',g.package_digest)
          AND input_digest_value=${SCALE_SCHEMA}.product_hash_v1(payload_value)
          AND resource_value='packages/'||(g.grant_record->>'packageId')||'/'||(g.draft->>'version')||'/grants/'||g.grant_id
          AND scope_value='package:'||g.package_digest AND purpose_value=g.grant_record->>'purpose'
      ))
    ) THEN
      RAISE EXCEPTION 'The API proposal must bind an allowed exact shadow or product delivery action.' USING ERRCODE = '42501';
    END IF;
    expected_digest := encode(sha256(convert_to(${SCALE_SCHEMA}.canonical_jsonb_v1(jsonb_build_object(
      'contract', 'pilot.action.v1',
      'tenantId', tenant_id_value,
      'action', action_type_value,
      'resource', resource_value,
      'scope', scope_value,
      'purpose', purpose_value,
      'inputDigest', input_digest_value
    )), 'UTF8')), 'hex');
    IF action_digest_value <> expected_digest THEN
      RAISE EXCEPTION 'The action digest does not match the exact proposed action.' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO ${SCALE_SCHEMA}.action_proposal
    (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest,
     requested_by, requested_at, payload)
  VALUES (
    action_digest_value, tenant_id_value, action_type_value, resource_value, scope_value,
    purpose_value, input_digest_value, requested_by_value, effective_at, payload_value
  )
  ON CONFLICT (action_digest) DO NOTHING
  RETURNING action_digest INTO inserted_digest;
  IF inserted_digest IS NOT NULL THEN RETURN false; END IF;

  SELECT proposal.* INTO prior
  FROM ${SCALE_SCHEMA}.action_proposal proposal
  WHERE proposal.action_digest = action_digest_value;
  IF NOT FOUND
    OR prior.tenant_id <> tenant_id_value
    OR prior.action_type <> action_type_value
    OR prior.resource <> resource_value
    OR prior.scope <> scope_value
    OR prior.purpose <> purpose_value
    OR prior.input_digest <> input_digest_value
    OR prior.requested_by <> requested_by_value
    OR prior.payload <> payload_value
  THEN
    RAISE EXCEPTION 'One action digest cannot identify a different proposal.' USING ERRCODE = 'P2010';
  END IF;
  RETURN true;
END
$api_record_action_proposal_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.api_append_audit_v1(
  tenant_id_value text,
  actor_id_value text,
  service_id_value text,
  action_value text,
  resource_value text,
  outcome_value text,
  detail_value jsonb,
  occurred_at_value timestamptz
)
RETURNS TABLE(audit_seq bigint, event_hash text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $api_append_audit_v1$
DECLARE
  schema_owner name;
  owner_session boolean;
  previous_hash_value text;
  event_value jsonb;
  event_hash_value text;
  audit_at timestamptz;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  owner_session := schema_owner IS NOT NULL AND session_user::text = schema_owner::text;
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_api', 'pilot_reviewer', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot append API audit events.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The audit tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR actor_id_value IS NULL OR length(actor_id_value) NOT BETWEEN 1 AND 256 OR actor_id_value ~ '[[:cntrl:]]'
    OR (service_id_value IS NOT NULL AND (length(service_id_value) NOT BETWEEN 1 AND 256 OR service_id_value ~ '[[:cntrl:]]'))
    OR action_value IS NULL OR length(action_value) NOT BETWEEN 1 AND 128 OR action_value ~ '[[:cntrl:]]'
    OR resource_value IS NULL OR length(resource_value) NOT BETWEEN 1 AND 1024 OR resource_value ~ '[[:cntrl:]]'
    OR outcome_value IS NULL OR outcome_value NOT IN ('allowed', 'denied', 'succeeded', 'failed')
    OR detail_value IS NULL OR jsonb_typeof(detail_value) <> 'object' OR pg_column_size(detail_value) > 1048576
    OR (NOT owner_session AND occurred_at_value IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Invalid API audit capability input.' USING ERRCODE = '22023';
  END IF;
  IF session_user::text = 'pilot_reviewer' THEN
    IF service_id_value IS DISTINCT FROM 'pilot-reviewer'
      OR (${SCALE_SCHEMA}.valid_surface_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_read_denial_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)) IS DISTINCT FROM TRUE
    THEN RAISE EXCEPTION 'The reviewer audit is not an exact surface read.' USING ERRCODE='42501'; END IF;
  ELSIF NOT owner_session THEN
    IF service_id_value IS DISTINCT FROM 'pilot-api'
      OR (
        (action_value IN ('compute.enqueue', 'compute.read') AND outcome_value = 'allowed' AND EXISTS (
          SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job
          WHERE job.id = resource_value AND job.tenant_id = tenant_id_value
        ))
        OR (action_value = 'shadow.evaluate' AND outcome_value = 'succeeded' AND EXISTS (
          SELECT 1 FROM ${SCALE_SCHEMA}.action_proposal proposal
          WHERE proposal.tenant_id = tenant_id_value
            AND proposal.action_type = 'shadow.evaluate'
            AND proposal.resource = 'shadow/' || resource_value
        ))
        OR ${SCALE_SCHEMA}.valid_workflow_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_acquisition_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_product_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_surface_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_read_denial_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR ${SCALE_SCHEMA}.valid_observation_read_audit_v1(tenant_id_value,actor_id_value,action_value,resource_value,outcome_value,detail_value)
        OR (action_value = 'state.claim.append' AND outcome_value = 'succeeded'
          AND detail_value = jsonb_build_object('entityId', detail_value->>'entityId', 'standing', 'UNADMITTED', 'authoritative', false)
          AND EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.temporal_claim claim
            WHERE claim.tenant_id=tenant_id_value AND resource_value='state/claims/' || claim.claim_id
              AND claim.entity_id=detail_value->>'entityId' AND claim.created_by=actor_id_value))
        OR (action_value = 'state.read' AND outcome_value = 'allowed'
          AND detail_value = jsonb_build_object('resultDigest',detail_value->>'resultDigest','readReceiptHash',detail_value->>'readReceiptHash')
          AND EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.read_receipt receipt
            WHERE receipt.tenant_id=tenant_id_value AND receipt.subject=actor_id_value AND receipt.surface='api'
              AND receipt.purpose='temporal-state-inspection' AND receipt.resource=resource_value AND receipt.decision='ALLOWED'
              AND receipt.result_digest=detail_value->>'resultDigest' AND receipt.receipt_hash=detail_value->>'readReceiptHash'))
        OR (action_value = 'twin.projection.read' AND outcome_value = 'allowed' AND resource_value LIKE 'twin/projections/%')
        OR (
          action_value = 'instrumentation.catalog.read' AND outcome_value = 'allowed'
          AND resource_value = 'instrumentation/catalog'
          AND detail_value ->> 'resultDigest' ~ '^[0-9a-f]{64}$'
          AND detail_value ->> 'transformationCount' ~ '^[0-9]{1,5}$'
          AND detail_value ->> 'systemCount' ~ '^[0-9]{1,4}$'
          AND detail_value ->> 'readReceiptHash' ~ '^[0-9a-f]{64}$'
          AND jsonb_typeof(detail_value -> 'transformationCount') = 'number'
          AND jsonb_typeof(detail_value -> 'systemCount') = 'number'
          AND EXISTS (
            SELECT 1 FROM ${SCALE_SCHEMA}.read_receipt receipt
            WHERE receipt.tenant_id = tenant_id_value AND receipt.subject = actor_id_value
              AND receipt.surface = 'api' AND receipt.purpose = 'instrumentation-catalog-inspection'
              AND receipt.resource = resource_value AND receipt.decision = 'ALLOWED'
              AND receipt.result_digest = detail_value ->> 'resultDigest'
              AND receipt.result_count::text = detail_value ->> 'transformationCount'
              AND receipt.receipt_hash = detail_value ->> 'readReceiptHash'
          )
          AND detail_value = jsonb_build_object(
            'resultDigest', detail_value ->> 'resultDigest',
            'transformationCount', detail_value -> 'transformationCount',
            'systemCount', detail_value -> 'systemCount',
            'readReceiptHash', detail_value ->> 'readReceiptHash'
          )
        )
        OR (
          action_value = 'observation.retain'
          AND outcome_value = 'succeeded'
          AND resource_value ~ '^observations/by-digest/[0-9a-f]{64}\\.json$'
          AND detail_value ->> 'observationId' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
          AND detail_value ->> 'observationDigest' ~ '^sha256:[0-9a-f]{64}$'
          AND detail_value ->> 'retainedObjectDigest' ~ '^[0-9a-f]{64}$'
          AND detail_value ->> 'objectKey' = resource_value
          AND resource_value = 'observations/by-digest/' || substr(detail_value ->> 'observationDigest', 8) || '.json'
          AND detail_value ->> 'standing' = 'UNADMITTED'
          AND detail_value -> 'authoritative' = 'false'::jsonb
          AND detail_value -> 'duplicate' IN ('true'::jsonb, 'false'::jsonb)
          AND detail_value = jsonb_build_object(
            'observationId', detail_value ->> 'observationId',
            'observationDigest', detail_value ->> 'observationDigest',
            'objectKey', detail_value ->> 'objectKey',
            'retainedObjectDigest', detail_value ->> 'retainedObjectDigest',
            'duplicate', detail_value -> 'duplicate',
            'standing', 'UNADMITTED',
            'authoritative', false
          )
        )
      ) IS DISTINCT FROM TRUE
    THEN
      RAISE EXCEPTION 'The API audit event is not bound to an allowed service action and resource.' USING ERRCODE = '42501';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('audit:' || tenant_id_value));
  audit_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(occurred_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  SELECT audit.event_hash INTO previous_hash_value
  FROM ${SCALE_SCHEMA}.audit_log audit
  WHERE audit.tenant_id = tenant_id_value
  ORDER BY audit.seq DESC
  LIMIT 1;
  previous_hash_value := COALESCE(previous_hash_value, repeat('0', 64));
  event_value := jsonb_build_object(
    'tenantId', tenant_id_value,
    'actorId', actor_id_value,
    'serviceId', service_id_value,
    'action', action_value,
    'resource', resource_value,
    'outcome', outcome_value,
    'detail', detail_value,
    'previousHash', previous_hash_value,
    'occurredAt', to_char(audit_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  event_hash_value := encode(sha256(convert_to(${SCALE_SCHEMA}.canonical_jsonb_v1(event_value), 'UTF8')), 'hex');
  RETURN QUERY
  INSERT INTO ${SCALE_SCHEMA}.audit_log
    (tenant_id, actor_id, service_id, action, resource, outcome, detail, previous_hash, event_hash, occurred_at)
  VALUES (
    tenant_id_value, actor_id_value, service_id_value, action_value, resource_value,
    outcome_value, detail_value, previous_hash_value, event_hash_value, audit_at
  )
  RETURNING seq, ${SCALE_SCHEMA}.audit_log.event_hash;
END
$api_append_audit_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.append_read_receipt_v1(
  tenant_id_value text,
  subject_value text,
  surface_value text,
  purpose_value text,
  resource_value text,
  decision_value text,
  result_digest_value text,
  result_count_value integer,
  occurred_at_value timestamptz
)
RETURNS TABLE(receipt_seq bigint, receipt_hash text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $record_read_receipt_v1$
DECLARE
  schema_owner name;
  owner_session boolean;
  previous_hash_value text;
  event_value jsonb;
  receipt_hash_value text;
  receipt_at timestamptz;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  owner_session := schema_owner IS NOT NULL AND session_user::text = schema_owner::text;
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_api', 'pilot_reviewer', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot record read receipts.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The read receipt tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR subject_value IS NULL OR length(subject_value) NOT BETWEEN 1 AND 256 OR subject_value ~ '[[:cntrl:]]'
    OR surface_value IS NULL OR surface_value NOT IN ('api', 'ui', 'export', 'dossier', 'graph', 'object', 'mcp')
    OR purpose_value IS NULL OR length(purpose_value) NOT BETWEEN 1 AND 256 OR purpose_value ~ '[[:cntrl:]]'
    OR resource_value IS NULL OR length(resource_value) NOT BETWEEN 1 AND 1024 OR resource_value ~ '[[:cntrl:]]'
    OR decision_value IS NULL OR decision_value NOT IN ('ALLOWED', 'DENIED')
    OR (result_digest_value IS NOT NULL AND result_digest_value !~ '^[0-9a-f]{64}$')
    OR (result_count_value IS NOT NULL AND result_count_value < 0)
    OR (NOT owner_session AND occurred_at_value IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Invalid read receipt capability input.' USING ERRCODE = '22023';
  END IF;
  IF decision_value='DENIED' AND NOT owner_session THEN
    IF ${SCALE_SCHEMA}.valid_read_denial_v1(tenant_id_value,subject_value,surface_value,purpose_value,resource_value,result_digest_value,result_count_value) IS DISTINCT FROM TRUE
    THEN RAISE EXCEPTION 'A read denial requires its bounded capability witness.' USING ERRCODE='42501'; END IF;
  ELSIF session_user::text = 'pilot_api' THEN
    IF decision_value <> 'ALLOWED' OR result_digest_value IS NULL OR result_count_value IS NULL
      OR (
        (surface_value='api' AND (
        (purpose_value IN ('compute-status', 'compute-result-inspection') AND resource_value LIKE 'compute/%' AND EXISTS (
          SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job
          WHERE job.tenant_id = tenant_id_value AND job.id = substring(resource_value FROM 9)
        ))
        OR ${SCALE_SCHEMA}.valid_workflow_read_v1(tenant_id_value,purpose_value,resource_value,result_digest_value,result_count_value)
        OR ${SCALE_SCHEMA}.valid_acquisition_read_v1(tenant_id_value,subject_value,purpose_value,resource_value,result_digest_value,result_count_value)
        OR ${SCALE_SCHEMA}.valid_product_read_v1(tenant_id_value,subject_value,purpose_value,resource_value,result_digest_value)
        OR (purpose_value='observation-inspection' AND result_count_value=1
          AND ${SCALE_SCHEMA}.valid_observation_read_v1(tenant_id_value,resource_value,result_digest_value))
        OR (purpose_value = 'temporal-state-inspection' AND EXISTS (
          SELECT 1 FROM ${SCALE_SCHEMA}.temporal_claim claim
          WHERE claim.tenant_id=tenant_id_value AND resource_value='state/entities/' || claim.entity_id
        ))
        OR (purpose_value = 'twin-inspection' AND resource_value LIKE 'twin/projections/%')
        OR (purpose_value = 'instrumentation-catalog-inspection'
          AND resource_value = 'instrumentation/catalog' AND result_count_value <= 10000)
        )) OR ${SCALE_SCHEMA}.valid_surface_read_v1(tenant_id_value,subject_value,surface_value,purpose_value,resource_value,result_digest_value,result_count_value)
      ) IS DISTINCT FROM TRUE
    THEN
      RAISE EXCEPTION 'The API read receipt is not bound to an allowed read purpose and resource.' USING ERRCODE = '42501';
    END IF;
  ELSIF session_user::text = 'pilot_reviewer' THEN
    IF decision_value <> 'ALLOWED' OR result_digest_value IS NULL OR result_count_value IS NULL
      OR ((surface_value='api' AND purpose_value='review-action-status'
      AND resource_value ~ '^actions/[0-9a-f]{64}$'
      AND EXISTS (
        SELECT 1 FROM ${SCALE_SCHEMA}.action_proposal proposal
        WHERE proposal.tenant_id = tenant_id_value AND proposal.action_digest = substring(resource_value FROM 9)
      )) OR ${SCALE_SCHEMA}.valid_surface_read_v1(tenant_id_value,subject_value,surface_value,purpose_value,resource_value,result_digest_value,result_count_value)) IS DISTINCT FROM TRUE
    THEN
      RAISE EXCEPTION 'The reviewer receipt is not bound to an exact action-status read.' USING ERRCODE = '42501';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('read-receipt:' || tenant_id_value));
  receipt_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(occurred_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  SELECT receipt.receipt_hash INTO previous_hash_value
  FROM ${SCALE_SCHEMA}.read_receipt receipt
  WHERE receipt.tenant_id = tenant_id_value
  ORDER BY receipt.seq DESC
  LIMIT 1;
  previous_hash_value := COALESCE(previous_hash_value, repeat('0', 64));
  event_value := jsonb_build_object(
    'tenantId', tenant_id_value,
    'subject', subject_value,
    'surface', surface_value,
    'purpose', purpose_value,
    'resource', resource_value,
    'decision', decision_value,
    'resultDigest', result_digest_value,
    'resultCount', result_count_value,
    'previousHash', previous_hash_value,
    'occurredAt', to_char(receipt_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  receipt_hash_value := encode(sha256(convert_to(${SCALE_SCHEMA}.canonical_jsonb_v1(event_value), 'UTF8')), 'hex');
  RETURN QUERY
  INSERT INTO ${SCALE_SCHEMA}.read_receipt
    (tenant_id, subject, surface, purpose, resource, decision, result_digest,
     result_count, previous_hash, receipt_hash, occurred_at)
  VALUES (
    tenant_id_value, subject_value, surface_value, purpose_value, resource_value,
    decision_value, result_digest_value, result_count_value, previous_hash_value,
    receipt_hash_value, receipt_at
  )
  RETURNING seq, ${SCALE_SCHEMA}.read_receipt.receipt_hash;
END
$record_read_receipt_v1$;

-- The storage append is private. Public runtime receipt writers may record
-- allowed reads only; denied writes must use the rate-bounded atomic denial
-- capability. A caller-controlled custom GUC is never an authorization grant.
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.append_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz) FROM PUBLIC;
CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.record_read_receipt_v1(
 tenant_id_value text,subject_value text,surface_value text,purpose_value text,resource_value text,
 decision_value text,result_digest_value text,result_count_value integer,occurred_at_value timestamptz
)
RETURNS TABLE(receipt_seq bigint,receipt_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $public_read_receipt$
DECLARE schema_owner text;
BEGIN
 SELECT pg_get_userbyid(nspowner) INTO schema_owner FROM pg_namespace WHERE nspname='${SCALE_SCHEMA}';
 IF decision_value='DENIED' AND session_user::text IS DISTINCT FROM schema_owner
 THEN RAISE EXCEPTION 'Runtime denials require the bounded denial capability.' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT * FROM ${SCALE_SCHEMA}.append_read_receipt_v1(tenant_id_value,subject_value,surface_value,purpose_value,resource_value,
   decision_value,result_digest_value,result_count_value,occurred_at_value);
END
$public_read_receipt$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.reviewer_record_action_review_v1(
  tenant_id_value text,
  action_digest_value text,
  kind_value text,
  decision_value text,
  approved_by_value text,
  approver_role_value text,
  evidence_digest_value text,
  reviewed_at_value timestamptz,
  expires_at_value timestamptz
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $reviewer_record_action_review_v1$
DECLARE
  schema_owner name;
  owner_session boolean;
  effective_at timestamptz;
  proposal_scope text;
  proposal_purpose text;
  inserted_seq bigint;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  owner_session := schema_owner IS NOT NULL AND session_user::text = schema_owner::text;
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_reviewer', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot record action reviews.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The action review tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  effective_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(reviewed_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR action_digest_value IS NULL OR action_digest_value !~ '^[0-9a-f]{64}$'
    OR kind_value IS NULL OR kind_value NOT IN ('source-rights', 'security-review', 'recovery-exercise', 'operations-readiness')
    OR decision_value IS NULL OR decision_value NOT IN ('APPROVED', 'REFUSED')
    OR approved_by_value IS NULL OR length(approved_by_value) NOT BETWEEN 1 AND 256 OR approved_by_value ~ '[[:cntrl:]]'
    OR approver_role_value IS NULL OR length(approver_role_value) NOT BETWEEN 1 AND 256 OR approver_role_value ~ '[[:cntrl:]]'
    OR evidence_digest_value IS NULL OR evidence_digest_value !~ '^[0-9a-f]{64}$'
    OR expires_at_value IS NULL OR effective_at >= expires_at_value
    OR (NOT owner_session AND reviewed_at_value IS NOT NULL)
    OR (NOT owner_session AND expires_at_value > effective_at + interval '90 days')
    OR (NOT owner_session AND approver_role_value <> 'pilot:review')
  THEN
    RAISE EXCEPTION 'Invalid action review capability input.' USING ERRCODE = '22023';
  END IF;
  SELECT proposal.scope, proposal.purpose INTO proposal_scope, proposal_purpose
  FROM ${SCALE_SCHEMA}.action_proposal proposal
  WHERE proposal.action_digest = action_digest_value AND proposal.tenant_id = tenant_id_value FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The exact tenant-bound action proposal does not exist.' USING ERRCODE = 'P2020';
  END IF;
  -- The review becomes a recorded disposition only after serialization with
  -- delivery and other reviews. A pre-wait clock could otherwise make a newly
  -- recorded refusal look older than an approval committed ahead of it.
  effective_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(reviewed_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  IF effective_at >= expires_at_value THEN
    RAISE EXCEPTION 'The action review expired while waiting for its proposal.' USING ERRCODE = 'P2024';
  END IF;
  INSERT INTO ${SCALE_SCHEMA}.action_review
    (action_digest, tenant_id, kind, decision, approved_by, approver_role,
     evidence_digest, scope, purpose, reviewed_at, expires_at)
  VALUES (
    action_digest_value, tenant_id_value, kind_value, decision_value, approved_by_value,
    approver_role_value, evidence_digest_value, proposal_scope, proposal_purpose,
    effective_at, expires_at_value
  )
  RETURNING seq INTO inserted_seq;
  RETURN inserted_seq;
END
$reviewer_record_action_review_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.reviewer_revoke_action_review_v1(
  tenant_id_value text,
  review_seq_value bigint,
  revoked_by_value text,
  reason_value text,
  revoked_at_value timestamptz
)
RETURNS TABLE(revocation_seq bigint, duplicate boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $reviewer_revoke_action_review_v1$
DECLARE
  schema_owner name;
  owner_session boolean;
  effective_at timestamptz;
  inserted_seq bigint;
  prior_revocation ${SCALE_SCHEMA}.action_review_revocation%ROWTYPE;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  owner_session := schema_owner IS NOT NULL AND session_user::text = schema_owner::text;
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_reviewer', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot revoke action reviews.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(current_setting('app.tenant_id', true), '') IS DISTINCT FROM tenant_id_value THEN
    RAISE EXCEPTION 'The review revocation tenant does not match the transaction tenant.' USING ERRCODE = '42501';
  END IF;
  effective_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(revoked_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  IF tenant_id_value IS NULL OR tenant_id_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$'
    OR review_seq_value IS NULL OR review_seq_value < 1
    OR revoked_by_value IS NULL OR length(revoked_by_value) NOT BETWEEN 1 AND 256 OR revoked_by_value ~ '[[:cntrl:]]'
    OR reason_value IS NULL OR length(reason_value) NOT BETWEEN 1 AND 2000 OR reason_value ~ '[[:cntrl:]]'
    OR (NOT owner_session AND revoked_at_value IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Invalid action review revocation capability input.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM ${SCALE_SCHEMA}.action_proposal proposal
    JOIN ${SCALE_SCHEMA}.action_review review ON review.action_digest=proposal.action_digest AND review.tenant_id=proposal.tenant_id
    WHERE review.seq=review_seq_value AND review.tenant_id=tenant_id_value FOR UPDATE OF proposal;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The tenant-bound action review does not exist.' USING ERRCODE = 'P2021';
  END IF;
  effective_at := date_trunc('milliseconds', CASE WHEN owner_session THEN COALESCE(revoked_at_value, clock_timestamp()) ELSE clock_timestamp() END);
  INSERT INTO ${SCALE_SCHEMA}.action_review_revocation
    (review_seq, tenant_id, revoked_by, reason, revoked_at)
  VALUES (review_seq_value, tenant_id_value, revoked_by_value, reason_value, effective_at)
  ON CONFLICT (review_seq) DO NOTHING
  RETURNING seq INTO inserted_seq;
  IF inserted_seq IS NOT NULL THEN
    revocation_seq := inserted_seq;
    duplicate := false;
    RETURN NEXT;
    RETURN;
  END IF;
  SELECT revocation.* INTO prior_revocation
  FROM ${SCALE_SCHEMA}.action_review_revocation revocation
  WHERE revocation.review_seq = review_seq_value AND revocation.tenant_id = tenant_id_value;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The review was revoked outside the current tenant boundary.' USING ERRCODE = 'P2022';
  END IF;
  IF prior_revocation.revoked_by <> revoked_by_value OR prior_revocation.reason <> reason_value THEN
    RAISE EXCEPTION 'One action review cannot be revoked with conflicting identities or reasons.' USING ERRCODE = 'P2023';
  END IF;
  revocation_seq := prior_revocation.seq;
  duplicate := true;
  RETURN NEXT;
END
$reviewer_revoke_action_review_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.metrics_job_state_counts_v1()
RETURNS TABLE(job_state text, job_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $metrics_job_state_counts_v1$
DECLARE
  schema_owner name;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_metrics', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot read compute metrics.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT job.state::text, count(*)::bigint
  FROM ${SCALE_SCHEMA}.compute_job job
  GROUP BY job.state
  ORDER BY job.state;
END
$metrics_job_state_counts_v1$;

CREATE OR REPLACE FUNCTION ${SCALE_SCHEMA}.metrics_current_month_costs_v1()
RETURNS TABLE(tenant_id text, microusd numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $metrics_current_month_costs_v1$
DECLARE
  schema_owner name;
  effective_at timestamptz := clock_timestamp();
  utc_month_start timestamp without time zone;
  billing_start timestamptz;
  billing_end timestamptz;
BEGIN
  SELECT pg_get_userbyid(namespace_row.nspowner) INTO schema_owner
  FROM pg_namespace namespace_row
  WHERE namespace_row.nspname = '${SCALE_SCHEMA}';
  IF schema_owner IS NULL
    OR current_user::text <> schema_owner::text
    OR session_user::text NOT IN ('pilot_metrics', schema_owner::text)
  THEN
    RAISE EXCEPTION 'The authenticated database session cannot read compute metrics.' USING ERRCODE = '42501';
  END IF;
  utc_month_start := date_trunc('month', effective_at AT TIME ZONE 'UTC');
  billing_start := utc_month_start AT TIME ZONE 'UTC';
  billing_end := (utc_month_start + interval '1 month') AT TIME ZONE 'UTC';
  RETURN QUERY
  SELECT cost.tenant_id, sum(COALESCE(cost.actual_microusd, cost.estimated_microusd))::numeric
  FROM ${SCALE_SCHEMA}.compute_cost cost
  WHERE cost.created_at >= billing_start
    AND cost.created_at < billing_end
  GROUP BY cost.tenant_id
  ORDER BY cost.tenant_id;
END
$metrics_current_month_costs_v1$;

REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_recover_expired_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.valid_compute_output_ids(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.valid_compute_input_ids(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_lease_next_v1(text, integer, text, text[], text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_heartbeat_job_v1(text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_complete_job_v1(text, text, text, text, text[], text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_fail_job_v1(text, text, text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_record_cost_v1(text, text, integer, text, text, text, bigint, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.canonical_jsonb_v1(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.append_service_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_complete_with_audit_v1(text, text, text, text, text[], text[], text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_fail_with_audit_v1(text, text, text, text, text, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.publisher_mark_with_audit_v1(text, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.resolve_worker_principal_v1(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.api_enqueue_compute_job_v1(text, text, text, text, text, text, text, text[], text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.api_activate_retained_compute_job_v1(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.api_record_action_proposal_v1(text, text, text, text, text, text, text, text, jsonb, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.api_append_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.record_read_receipt_v1(text, text, text, text, text, text, text, integer, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.reviewer_record_action_review_v1(text, text, text, text, text, text, text, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.reviewer_revoke_action_review_v1(text, bigint, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.metrics_job_state_counts_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.metrics_current_month_costs_v1() FROM PUBLIC;

${temporalSchemaSql(SCALE_SCHEMA)}
${actionReviewStateSql(SCALE_SCHEMA)}
${productSchemaSql(SCALE_SCHEMA)}
${acquisitionSchemaSql(SCALE_SCHEMA)}
${workflowSchemaSql(SCALE_SCHEMA)}
${observationReadSchemaSql(SCALE_SCHEMA)}
${surfaceReadSchemaSql(SCALE_SCHEMA)}
${readDenialSchemaSql(SCALE_SCHEMA)}
${computeAttemptSchemaSql(SCALE_SCHEMA)}
${corridorWorkflowSchemaSql(SCALE_SCHEMA)}
${alertSchemaSql(SCALE_SCHEMA)}

ALTER TABLE ${SCALE_SCHEMA}.worker_contract_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.tenant_quota ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_lineage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${SCALE_SCHEMA}.compute_artifact_lineage ENABLE ROW LEVEL SECURITY;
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
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'worker_contract_binding_session') THEN
    CREATE POLICY worker_contract_binding_session ON ${SCALE_SCHEMA}.worker_contract_binding
      USING (db_role = session_user::text);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'tenant_quota_isolation') THEN
    CREATE POLICY tenant_quota_isolation ON ${SCALE_SCHEMA}.tenant_quota
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_job_isolation ON ${SCALE_SCHEMA}.compute_job
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
    CREATE POLICY compute_lineage_isolation ON ${SCALE_SCHEMA}.compute_lineage
      USING (EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job WHERE job.id = job_id AND job.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')));
    CREATE POLICY compute_artifact_lineage_isolation ON ${SCALE_SCHEMA}.compute_artifact_lineage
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
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = '${SCALE_SCHEMA}' AND policyname = 'compute_artifact_lineage_isolation') THEN
    CREATE POLICY compute_artifact_lineage_isolation ON ${SCALE_SCHEMA}.compute_artifact_lineage
      USING (EXISTS (SELECT 1 FROM ${SCALE_SCHEMA}.compute_job job WHERE job.id = job_id AND job.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')));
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

DO $runtime_role_hardening$
DECLARE
  runtime_role text;
  membership record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    ALTER ROLE pilot_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
  END IF;
  FOREACH runtime_role IN ARRAY ARRAY[
    'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia',
    'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
  ]
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = runtime_role) THEN
      EXECUTE format(
        'ALTER ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS',
        runtime_role
      );
    END IF;
  END LOOP;
  FOR membership IN
    SELECT granted.rolname AS granted_role, member.rolname AS member_role
    FROM pg_auth_members relation
    JOIN pg_roles granted ON granted.oid = relation.roleid
    JOIN pg_roles member ON member.oid = relation.member
    WHERE member.rolname = ANY(ARRAY[
      'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
      'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
    ])
       OR granted.rolname = ANY(ARRAY[
      'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
      'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
    ])
  LOOP
    EXECUTE format('REVOKE %I FROM %I', membership.granted_role, membership.member_role);
  END LOOP;
END
$runtime_role_hardening$;

DO $grants$
DECLARE
  worker_role text;
  column_acl record;
BEGIN
  -- Reconcile privileges inherited through PUBLIC as well as named roles. A
  -- legacy grant to PUBLIC otherwise survives an in-place install and bypasses
  -- every per-role revocation below.
  REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM PUBLIC;
  REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM PUBLIC;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM PUBLIC;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM PUBLIC;
  -- Table ACL revocation does not clear grants stored on individual columns.
  -- Inspect pg_attribute directly so grants to PUBLIC cannot be hidden by the
  -- information_schema view's current-role visibility rules.
  FOR column_acl IN
    SELECT DISTINCT acl.grantee AS grantee_oid, grantee.rolname AS grantee_name,
           table_row.relname AS table_name, attribute_row.attname AS column_name
    FROM pg_attribute attribute_row
    JOIN pg_class table_row ON table_row.oid = attribute_row.attrelid
    JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
    CROSS JOIN LATERAL aclexplode(attribute_row.attacl) acl
    LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
    WHERE namespace_row.nspname = '${SCALE_SCHEMA}'
      AND attribute_row.attnum > 0
      AND NOT attribute_row.attisdropped
      AND (
        acl.grantee = 0
        OR grantee.rolname = ANY(ARRAY[
          'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
          'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
        ])
      )
  LOOP
    IF column_acl.grantee_oid = 0 THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES (%I) ON TABLE ${SCALE_SCHEMA}.%I FROM PUBLIC',
        column_acl.column_name, column_acl.table_name
      );
    ELSE
      EXECUTE format(
        'REVOKE ALL PRIVILEGES (%I) ON TABLE ${SCALE_SCHEMA}.%I FROM %I',
        column_acl.column_name, column_acl.table_name, column_acl.grantee_name
      );
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM pilot_worker;
    REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_worker;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM pilot_worker;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_worker;
    REVOKE ALL ON
      ${SCALE_SCHEMA}.transformation_contract,
      ${SCALE_SCHEMA}.worker_principal,
      ${SCALE_SCHEMA}.worker_contract_binding,
      ${SCALE_SCHEMA}.tenant_quota,
      ${SCALE_SCHEMA}.compute_job,
      ${SCALE_SCHEMA}.compute_lineage,
      ${SCALE_SCHEMA}.compute_artifact_lineage,
      ${SCALE_SCHEMA}.transformation_cache,
      ${SCALE_SCHEMA}.compute_outbox,
      ${SCALE_SCHEMA}.tenant_budget,
      ${SCALE_SCHEMA}.compute_cost,
      ${SCALE_SCHEMA}.audit_log
      FROM pilot_worker;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review FROM pilot_worker;
    REVOKE ALL ON ${SCALE_SCHEMA}.action_review_revocation, ${SCALE_SCHEMA}.read_receipt FROM pilot_worker;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_recover_expired_v1() FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_lease_next_v1(text, integer, text, text[], text[]) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_heartbeat_job_v1(text, text, text, integer) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_complete_job_v1(text, text, text, text, text[], text[]) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_fail_job_v1(text, text, text, text, text, integer) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_record_cost_v1(text, text, integer, text, text, text, bigint, bigint) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.canonical_jsonb_v1(jsonb) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.append_service_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_complete_with_audit_v1(text, text, text, text, text[], text[], text, text, text) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_fail_with_audit_v1(text, text, text, text, text, integer, text, text) FROM pilot_worker;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.resolve_worker_principal_v1(text, text) FROM pilot_worker;
  END IF;

  FOREACH worker_role IN ARRAY ARRAY[
    'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia'
  ]
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = worker_role) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM %I', worker_role);
      EXECUTE format('GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO %I', worker_role);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM %I', worker_role);
      EXECUTE format(
        'REVOKE ALL ON ${SCALE_SCHEMA}.transformation_contract, ${SCALE_SCHEMA}.worker_principal, ${SCALE_SCHEMA}.worker_contract_binding, ${SCALE_SCHEMA}.tenant_quota, ${SCALE_SCHEMA}.compute_job, ${SCALE_SCHEMA}.compute_lineage, ${SCALE_SCHEMA}.compute_artifact_lineage, ${SCALE_SCHEMA}.transformation_cache, ${SCALE_SCHEMA}.compute_outbox, ${SCALE_SCHEMA}.tenant_budget, ${SCALE_SCHEMA}.compute_cost, ${SCALE_SCHEMA}.audit_log FROM %I',
        worker_role
      );
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM %I', worker_role);
      EXECUTE format('GRANT SELECT ON ${SCALE_SCHEMA}.transformation_contract, ${SCALE_SCHEMA}.worker_contract_binding TO %I', worker_role);
      EXECUTE format('REVOKE ALL ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review, ${SCALE_SCHEMA}.action_review_revocation, ${SCALE_SCHEMA}.read_receipt FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_recover_expired_v1() FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_complete_job_v1(text, text, text, text, text[], text[]) FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.worker_fail_job_v1(text, text, text, text, text, integer) FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.canonical_jsonb_v1(jsonb) FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.append_service_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) FROM %I', worker_role);
      EXECUTE format('REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.resolve_worker_principal_v1(text, text) FROM %I', worker_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.worker_lease_next_v1(text, integer, text, text[], text[]) TO %I', worker_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.worker_heartbeat_job_v1(text, text, text, integer) TO %I', worker_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.worker_record_cost_v1(text, text, integer, text, text, text, bigint, bigint) TO %I', worker_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.worker_complete_with_audit_v1(text, text, text, text, text[], text[], text, text, text) TO %I', worker_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.worker_fail_with_audit_v1(text, text, text, text, text, integer, text, text) TO %I', worker_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_publisher') THEN
    REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM pilot_publisher;
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_publisher;
    -- The publisher can only lease and atomically publish+audit through capabilities.
    REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_publisher;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM pilot_publisher;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_publisher;
    REVOKE ALL ON ${SCALE_SCHEMA}.compute_outbox, ${SCALE_SCHEMA}.tenant_quota, ${SCALE_SCHEMA}.audit_log FROM pilot_publisher;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_publisher;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.mark_compute_outbox_published(text, text, text) FROM pilot_publisher;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.canonical_jsonb_v1(jsonb) FROM pilot_publisher;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.append_service_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) FROM pilot_publisher;
    REVOKE ALL ON FUNCTION ${SCALE_SCHEMA}.publisher_mark_with_audit_v1(text, text, text, text, boolean) FROM pilot_publisher;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.lease_compute_outbox(text, bigint, integer) TO pilot_publisher;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.publisher_mark_with_audit_v1(text, text, text, text, boolean) TO pilot_publisher;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_api') THEN
    REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM pilot_api;
    REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_api;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM pilot_api;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_api;
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_api;
    GRANT SELECT ON ${SCALE_SCHEMA}.compute_job TO pilot_api;
    GRANT SELECT ON ${SCALE_SCHEMA}.compute_attempt_event TO pilot_api;
    GRANT SELECT ON ${SCALE_SCHEMA}.temporal_claim TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_workflow_control_v1(text,text,text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_acquisition_control_v1(text,text,text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_alert_control_v1(text,text,text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_append_temporal_claim_v1(text, text, jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_create_package_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_get_package_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_propose_grant_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_authorize_delivery_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_revoke_grant_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_commit_delivery_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_ack_delivery_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_create_correction_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_get_correction_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_get_notice_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_product_ack_correction_v1(text,text,jsonb) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_enqueue_compute_job_v1(text, text, text, text, text, text, text, text[], text, integer, integer) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_activate_retained_compute_job_v1(text, text, text, text, text) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_record_action_proposal_v1(text, text, text, text, text, text, text, text, jsonb, timestamptz) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.api_append_audit_v1(text, text, text, text, text, text, jsonb, timestamptz) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.record_read_receipt_v1(text, text, text, text, text, text, text, integer, timestamptz) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.project_read_receipt_v1(text,text,text,text) TO pilot_api;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.record_read_denial_v1(text,text,text,text,text,integer,text) TO pilot_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_metrics') THEN
    REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM pilot_metrics;
    REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_metrics;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM pilot_metrics;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_metrics;
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_metrics;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.metrics_job_state_counts_v1() TO pilot_metrics;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.metrics_current_month_costs_v1() TO pilot_metrics;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_reviewer') THEN
    REVOKE ALL ON SCHEMA ${SCALE_SCHEMA} FROM pilot_reviewer;
    REVOKE ALL ON ALL TABLES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_reviewer;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${SCALE_SCHEMA} FROM pilot_reviewer;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${SCALE_SCHEMA} FROM pilot_reviewer;
    GRANT USAGE ON SCHEMA ${SCALE_SCHEMA} TO pilot_reviewer;
    GRANT SELECT ON ${SCALE_SCHEMA}.action_proposal, ${SCALE_SCHEMA}.action_review, ${SCALE_SCHEMA}.action_review_revocation TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.current_action_reviews_v1(text,text,timestamptz) TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.record_read_receipt_v1(text, text, text, text, text, text, text, integer, timestamptz) TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.project_read_receipt_v1(text,text,text,text) TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.record_read_denial_v1(text,text,text,text,text,integer,text) TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.reviewer_record_action_review_v1(text, text, text, text, text, text, text, timestamptz, timestamptz) TO pilot_reviewer;
    GRANT EXECUTE ON FUNCTION ${SCALE_SCHEMA}.reviewer_revoke_action_review_v1(text, bigint, text, text, timestamptz) TO pilot_reviewer;
  END IF;
END
$grants$;

INSERT INTO ${SCALE_SCHEMA}.schema_version (version)
VALUES ('0005'), ('0006'), ('0007'), ('0008'), ('0009'), ('0010'), ('0011'), ('0012'), ('0013'), ('${SCALE_SCHEMA_VERSION}')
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

  async alertControl<T = Record<string, unknown>>(tenantId: string, subject: string, serviceId: string | null, operation: string, input: Record<string, unknown>): Promise<T> {
    try {
      return await this.transaction(async client => {
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId])
        const result = await client.query<{ value: T }>(`SELECT ${SCALE_SCHEMA}.api_alert_control_v1($1,$2,$3,$4,$5::jsonb) value`, [tenantId,subject,serviceId,operation,JSON.stringify(input)])
        return result.rows[0]!.value
      })
    } catch (error) {
      const code=(error as {code?:string}).code
      if(code==="42501")throw new FoundationError("alert-forbidden","Alert capability is not authorized.",403)
      if(code==="P1704")throw new FoundationError("alert-not-found","The exact alert resource is absent.",404)
      if(code?.startsWith("P170")||code==="23505")throw new FoundationError("alert-conflict","The alert revision, sequence, lease or acknowledgement does not match.",409)
      if(code==="22023"||code==="22007"||code==="22008"||code==="22P02")throw new FoundationError("alert-input","Malformed alert control.")
      throw error
    }
  }

  /** Fixed workflow coordination uses the existing queue and custody store. */
  async workflowControl<T = Record<string, unknown>>(tenantId: string, subject: string, serviceId: string | null, operation: string, input: Record<string, unknown>): Promise<T> {
    if (!["configure","start","status","definition","claim","inspect","heartbeat","enqueue-step","complete-step","fail-step","fail-run","finish","resume","cancel","yield"].includes(operation)) throw new FoundationError("workflow-operation", "Unknown workflow operation.")
    try {
      return await this.transaction(async client => {
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId])
        const result = await client.query<{ value: T }>(`SELECT ${SCALE_SCHEMA}.api_workflow_control_v1($1,$2,$3,$4,$5::jsonb) AS value`, [tenantId,subject,serviceId,operation,JSON.stringify(input)])
        if (!result.rows[0]?.value) throw new FoundationError("workflow-unavailable", "Workflow capability returned no result.", 500)
        return result.rows[0].value
      })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "P1601") throw new FoundationError("workflow-stale-control", "The exact workflow revision or occurrence has changed.", 409)
      if (code === "P1602" || code === "23505") throw new FoundationError("workflow-conflict", "The immutable workflow child or idempotency binding differs.", 409)
      if (code === "P1603") throw new FoundationError("workflow-stale-lease", "The workflow lease expired, changed owner or was fenced by a definition revision.", 409)
      if (code === "P1604") throw new FoundationError("workflow-not-found", "The exact tenant/plan-bound workflow resource does not exist.", 404)
      if (code === "P1605") throw new FoundationError("workflow-held", "The exact predecessor, semantic or terminal-state support does not permit this transition.", 409)
      if (code === "P1613") throw new FoundationError("workflow-budget", "A bounded workflow operating/history budget was exhausted.", 413)
      if (code === "P1614") throw new FoundationError("workflow-clock", "The workflow recording clock regressed.", 503)
      if (["22023","22P02","22003"].includes(code ?? "")) throw new FoundationError("workflow-input", "Invalid exact workflow capability input.", 400)
      if (code === "42501") throw new FoundationError("workflow-forbidden", "The session or current controller scope cannot perform this workflow action.", 403)
      throw error
    }
  }

  /** Fixed operation capability; runtime logins have no acquisition table writes. */
  async acquisitionControl<T = Record<string, unknown>>(tenantId: string, subject: string, serviceId: string | null, operation: string, input: Record<string, unknown>): Promise<T> {
    if (!["configure","status","claim","heartbeat","inspect","page","confirm","complete","fail"].includes(operation)) throw new FoundationError("acquisition-operation", "Unknown acquisition operation.")
    try {
      return await this.transaction(async client => {
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId])
        const result = await client.query<{ value: T }>(`SELECT ${SCALE_SCHEMA}.api_acquisition_control_v1($1,$2,$3,$4,$5::jsonb) AS value`, [tenantId,subject,serviceId,operation,JSON.stringify(input)])
        if (!result.rows[0]?.value) throw new FoundationError("acquisition-unavailable", "Acquisition capability returned no result.", 500)
        return result.rows[0].value
      })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "P1501") throw new FoundationError("acquisition-stale-head", "The exact control revision or checkpoint head has changed.", 409)
      if (code === "P1502" || code === "23505") throw new FoundationError("acquisition-conflict", "The source, page or checkpoint identity conflicts with retained custody.", 409)
      if (code === "P1503") throw new FoundationError("acquisition-stale-lease", "The acquisition lease expired, changed owner or was fenced by a control revision.", 409)
      if (code === "P1504") throw new FoundationError("acquisition-not-found", "The tenant-bound acquisition plan does not exist.", 404)
      if (code === "P1505") throw new FoundationError("acquisition-pending", "The complete retained extraction support is unavailable.", 409)
      if (code === "P1513") throw new FoundationError("acquisition-budget", "A bounded acquisition budget was exhausted; the checkpoint was preserved.", 413)
      if (code === "22023" || code === "22P02" || code === "22003") throw new FoundationError("acquisition-input", "The exact acquisition capability input is invalid.", 400)
      if (code === "42501") throw new FoundationError("acquisition-forbidden", "The database session or controller scope cannot perform this operation.", 403)
      throw error
    }
  }

  async appendTemporalClaim(input: { tenantId: string; subject: string; draft: TemporalDraft }): Promise<{ claim: TemporalClaim; duplicate: boolean }> {
    const draft = prepareTemporalDraft(input.draft)
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(input.tenantId) || !bounded(input.subject, 256)) throw new FoundationError("temporal-input", "A temporal append needs a tenant and authenticated subject.")
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
        const result = await client.query<{ draft: unknown; recorded_at: Date; was_duplicate: boolean }>(
          `SELECT * FROM ${SCALE_SCHEMA}.api_append_temporal_claim_v1($1,$2,$3::jsonb)`, [input.tenantId, input.subject, JSON.stringify(draft)])
        const row = result.rows[0]
        if (!row) throw new FoundationError("temporal-append", "The temporal append capability returned no row.", 500)
        return { claim: temporalRecordFromRow(input.tenantId, row).claim, duplicate: row.was_duplicate }
      })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "P1101") throw new FoundationError("temporal-correction", "The correction target must already exist for this tenant, entity and predicate.", 409)
      if (code === "P1102") throw new FoundationError("temporal-conflict", "The claim identity already has different immutable content.", 409)
      if (code === "P1103") throw new FoundationError("temporal-size", "The entity history exceeds its 1000-claim bound.", 413)
      if (code === "P1104") throw new FoundationError("temporal-clock", "The server recording clock has not progressed; no claim was appended.", 503)
      if (code === "23503") throw new FoundationError("temporal-tenant", "Temporal claims require an installed tenant policy.", 409)
      throw error
    }
  }

  async temporalHistory(tenantId: string, entityId: string): Promise<TemporalClaim[]> {
    return (await this.temporalRecords(tenantId, entityId)).map((record) => record.claim)
  }

  async temporalRecords(tenantId: string, entityId: string): Promise<TemporalRecord[]> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId) || !temporalIdentifier(entityId)) throw new FoundationError("temporal-input", "Temporal history needs a bounded tenant and entity.")
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const result = await client.query<{ draft: unknown; recorded_at: Date }>(
        `SELECT draft, recorded_at FROM ${SCALE_SCHEMA}.temporal_claim WHERE tenant_id=$1 AND entity_id=$2 ORDER BY recorded_at,claim_id LIMIT 1001`, [tenantId, entityId])
      if (result.rows.length > 1000) throw new FoundationError("temporal-size", "Temporal history exceeds its reconstruction bound; no incomplete state is returned.", 413)
      return result.rows.map((row) => temporalRecordFromRow(tenantId, row))
    })
  }

  private async productCapability<T>(tenantId: string, subject: string, capability: string, input: unknown): Promise<T> {
    const allowed = ["create_package", "get_package", "propose_grant", "authorize_delivery", "revoke_grant", "commit_delivery", "ack_delivery", "create_correction", "get_correction", "get_notice", "ack_correction"]
    if (!allowed.includes(capability)) throw new FoundationError("delivery-capability", "Unknown product capability.")
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
        const result = await client.query<{ value: T }>(`SELECT ${SCALE_SCHEMA}.api_product_${capability}_v1($1,$2,$3::jsonb) AS value`, [tenantId, subject, JSON.stringify(input)])
        if (!result.rows[0]?.value) throw new FoundationError("delivery-capability", "The product capability returned no result.", 500)
        return result.rows[0].value
      })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "P1202" || code === "23505") throw new FoundationError("delivery-conflict", "Product identity conflicts with different immutable custody.", 409)
      if (code === "P1204") throw new FoundationError("delivery-not-found", "The tenant-bound product resource does not exist.", 404)
      if (code === "P1203") throw new FoundationError("delivery-grant", "The exact recipient grant is not current.", 403)
      if (code === "P1205") throw new FoundationError("delivery-reviews", "The exact delivery action requires all current nonrevoked reviews.", 403)
      if (code === "P1213") throw new FoundationError("delivery-size", "The package custody bound was exceeded; no partial result is returned.", 413)
      if (code === "P1214") throw new FoundationError("delivery-clock", "The recording clock precedes the referenced custody; no acknowledgement was appended.", 503)
      if (code === "P1209") throw new FoundationError("delivery-corrected", "The package has a correction and cannot be newly delivered.", 409)
      if (code === "22023") throw new FoundationError("delivery-input", "The product capability input is invalid.")
      throw error
    }
  }

  async createProductPackage(input: { tenantId: string; subject: string; draft: ResolvedPackageDraft }): Promise<{ package: DeliveryPackage; duplicate: boolean }> {
    const result = await this.productCapability<{ package: DeliveryPackage; duplicate: boolean }>(input.tenantId,input.subject,"create_package",input.draft)
    validateDeliveryPackage(result.package)
    return result
  }

  async getProductPackage(tenantId: string, subject: string, packageId: string, version: string): Promise<DeliveryPackage> {
    const result = await this.productCapability<{ package: DeliveryPackage }>(tenantId,subject,"get_package",{ packageId, version })
    validateDeliveryPackage(result.package)
    return result.package
  }

  async proposeProductGrant(input: { tenantId: string; subject: string; draft: PackageGrantDraft }): Promise<{ grant: DeliveryGrant; action: { actionDigest: string; scope: string; purpose: string }; duplicate: boolean }> {
    const result = await this.productCapability<{ grant: DeliveryGrant; action: { actionDigest: string; scope: string; purpose: string }; duplicate: boolean }>(input.tenantId,input.subject,"propose_grant",input.draft)
    validateDeliveryGrant(result.grant)
    return result
  }

  async authorizeProductDelivery(tenantId: string, subject: string, grantId: string): Promise<{ package: DeliveryPackage; grant: DeliveryGrant; actionDigest: string }> {
    const result = await this.productCapability<{ package: DeliveryPackage; grant: DeliveryGrant; actionDigest: string }>(tenantId,subject,"authorize_delivery",{ grantId })
    validateDeliveryPackage(result.package); validateDeliveryGrant(result.grant)
    return result
  }

  async revokeProductGrant(input: { tenantId: string; subject: string; grantId: string; reason: string }): Promise<{ grantId: string; revokedAt: string; duplicate: boolean }> {
    return this.productCapability(input.tenantId,input.subject,"revoke_grant",{ grantId: input.grantId, reason: input.reason })
  }

  async commitProductDelivery(input: { tenantId: string; subject: string; grantId: string; deliveryId: string; bundleDigest: string; purpose: string }): Promise<{ receipt: DeliveryReceipt; duplicate: boolean; readReceipt: { seq: number; receiptHash: string } }> {
    const result = await this.productCapability<{ receipt: DeliveryReceipt; duplicate: boolean; readReceipt: { seq: number; receiptHash: string } }>(input.tenantId,input.subject,"commit_delivery",{ grantId: input.grantId, deliveryId: input.deliveryId, bundleDigest: input.bundleDigest, purpose: input.purpose })
    validateDeliveryReceipt(result.receipt)
    return result
  }

  async acknowledgeProductDelivery(input: { tenantId: string; subject: string; deliveryId: string; receiptDigest: string }): Promise<{ acknowledgement: Record<string, unknown>; duplicate: boolean }> {
    return this.productCapability(input.tenantId,input.subject,"ack_delivery",{ deliveryId: input.deliveryId, receiptDigest: input.receiptDigest })
  }

  async createProductCorrection(input: { tenantId: string; subject: string; draft: PackageCorrectionDraft }): Promise<{ correction: ProductCorrection; duplicate: boolean }> {
    const result = await this.productCapability<{ correction: ProductCorrection; duplicate: boolean }>(input.tenantId,input.subject,"create_correction",input.draft)
    validateProductCorrection(result.correction)
    return result
  }

  async getProductCorrection(tenantId: string, subject: string, correctionId: string): Promise<ReturnType<typeof productCorrectionView>> {
    const result = await this.productCapability<ProductCorrectionDetails>(tenantId,subject,"get_correction",{ correctionId })
    return productCorrectionView(result)
  }

  async getProductCorrectionNotice(tenantId: string, subject: string, correctionId: string, deliveryId: string): Promise<{ notice: Record<string, unknown>; correction: ProductCorrection; acknowledgement: Record<string, unknown> | null }> {
    const result = await this.productCapability<{ notice: Record<string, unknown>; correction: ProductCorrection; acknowledgement: Record<string, unknown> | null }>(tenantId,subject,"get_notice",{ correctionId, deliveryId })
    validateProductCorrection(result.correction)
    validateCorrectionNotice(result.notice,result.correction)
    if (result.acknowledgement !== null) validateCorrectionAcknowledgement(result.acknowledgement,result.notice)
    return result
  }

  async acknowledgeProductCorrection(input: { tenantId: string; subject: string; correctionId: string; deliveryId: string; noticeDigest: string }): Promise<{ acknowledgement: Record<string, unknown>; duplicate: boolean }> {
    return this.productCapability(input.tenantId,input.subject,"ack_correction",{ correctionId: input.correctionId, deliveryId: input.deliveryId, noticeDigest: input.noticeDigest })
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

  async replaceWorkerContractBindings(expected: readonly RegisteredTransformation[]): Promise<void> {
    if (expected.length === 0) {
      throw new FoundationError("worker-catalog-binding", "The worker contract binding set cannot be empty.", 503)
    }
    const keys = new Set<string>()
    const rows = expected.map((spec) => {
      const { specDigest: claimedSpecDigest, productionReady: claimedProductionReady, ...definition } = spec
      const verified = registerTransformation(definition)
      const key = transformationKey(verified.id, verified.version)
      if (keys.has(key)) throw new FoundationError("worker-catalog-binding", `The worker binding set repeats ${key}.`, 503)
      if (
        verified.specDigest !== claimedSpecDigest
        || verified.productionReady !== claimedProductionReady
        || !verified.productionReady
        || verified.deployment !== "immutable-image"
        || verified.imageDigest == null
      ) {
        throw new FoundationError("worker-catalog-binding", `The worker binding ${key} is not tied to an immutable production image.`, 503)
      }
      keys.add(key)
      return {
        dbRole: WORKER_DATABASE_ROLE_BY_RUNTIME[verified.runtime],
        contractId: verified.id,
        contractVersion: verified.version,
        specDigest: verified.specDigest,
        runtime: verified.runtime,
        imageDigest: verified.imageDigest,
      }
    })
    await this.transaction(async (client) => {
      await client.query(`LOCK TABLE ${SCALE_SCHEMA}.worker_contract_binding IN EXCLUSIVE MODE`)
      await client.query(`LOCK TABLE ${SCALE_SCHEMA}.compute_job IN SHARE MODE`)
      const stranded = await client.query<{ id: string; contract_id: string; contract_version: string }>(
        `WITH requested AS (
           SELECT *
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
             AS item(db_role, contract_id, contract_version, spec_digest, runtime)
         )
         SELECT job.id, job.contract_id, job.contract_version
         FROM ${SCALE_SCHEMA}.compute_job job
         JOIN ${SCALE_SCHEMA}.transformation_contract spec
           ON spec.contract_id = job.contract_id AND spec.contract_version = job.contract_version
         LEFT JOIN requested
           ON requested.contract_id = job.contract_id
          AND requested.contract_version = job.contract_version
          AND requested.spec_digest = spec.spec_digest
          AND requested.runtime = spec.runtime
         WHERE job.state IN ('queued', 'leased', 'retry')
           AND requested.contract_id IS NULL
         ORDER BY job.id
         LIMIT 10`,
        [
          rows.map((row) => row.dbRole),
          rows.map((row) => row.contractId),
          rows.map((row) => row.contractVersion),
          rows.map((row) => row.specDigest),
          rows.map((row) => row.runtime),
        ],
      )
      if (stranded.rowCount !== 0) {
        const jobs = stranded.rows.map((row) => `${row.id}:${row.contract_id}@${row.contract_version}`).join(", ")
        throw new FoundationError("worker-catalog-binding", `Worker binding replacement would strand nonterminal compute jobs: ${jobs}.`, 503)
      }
      await client.query(`DELETE FROM ${SCALE_SCHEMA}.worker_contract_binding`)
      const inserted = await client.query<{ contract_id: string }>(
        `INSERT INTO ${SCALE_SCHEMA}.worker_contract_binding
          (db_role, contract_id, contract_version, spec_digest)
         SELECT requested.db_role, requested.contract_id, requested.contract_version, requested.spec_digest
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
           AS requested(db_role, contract_id, contract_version, spec_digest, runtime, image_digest)
         JOIN ${SCALE_SCHEMA}.worker_principal principal
           ON principal.db_role = requested.db_role AND principal.runtime = requested.runtime
         JOIN ${SCALE_SCHEMA}.transformation_contract spec
           ON spec.contract_id = requested.contract_id
          AND spec.contract_version = requested.contract_version
          AND spec.spec_digest = requested.spec_digest
          AND spec.runtime = requested.runtime
          AND spec.spec ->> 'specDigest' = requested.spec_digest
          AND spec.spec ->> 'deployment' = 'immutable-image'
          AND spec.spec ->> 'imageDigest' = requested.image_digest
          AND spec.spec -> 'productionReady' = 'true'::jsonb
         RETURNING contract_id`,
        [
          rows.map((row) => row.dbRole),
          rows.map((row) => row.contractId),
          rows.map((row) => row.contractVersion),
          rows.map((row) => row.specDigest),
          rows.map((row) => row.runtime),
          rows.map((row) => row.imageDigest),
        ],
      )
      if (inserted.rowCount !== rows.length) {
        throw new FoundationError("worker-catalog-binding", "The exact worker contract bindings do not match the registered transformation catalog.", 503)
      }
    })
  }

  async assertWorkerTransformationCatalog(expected: readonly RegisteredTransformation[]): Promise<void> {
    if (!Array.isArray(expected) || expected.length === 0) {
      throw new FoundationError("worker-catalog-binding", "A worker must bind at least one immutable transformation before leasing work.", 503)
    }
    const expectedByKey = new Map<string, RegisteredTransformation>()
    for (const spec of expected) {
      const key = transformationKey(spec.id, spec.version)
      if (expectedByKey.has(key)) throw new FoundationError("worker-catalog-binding", `The local worker catalog repeats ${key}.`, 503)
      if (!spec.productionReady || spec.deployment !== "immutable-image" || spec.imageDigest == null) {
        throw new FoundationError("worker-catalog-binding", `The local worker contract ${key} is not bound to an immutable image.`, 503)
      }
      expectedByKey.set(key, spec)
    }
    const ids = expected.map((spec) => spec.id)
    const versions = expected.map((spec) => spec.version)
    const stored = await this.pool.query<{
      contract_id: string
      contract_version: string
      spec_digest: string
      runtime: RuntimeKind
      deterministic: boolean
      cacheable: boolean
      max_concurrency: number
      spec: unknown
      authenticated_role: string
      bound_spec_digest: string | null
    }>(
      `SELECT spec.contract_id, spec.contract_version, spec.spec_digest, spec.runtime,
              spec.deterministic, spec.cacheable, spec.max_concurrency, spec.spec,
              session_user::text AS authenticated_role,
              binding.spec_digest AS bound_spec_digest
       FROM ${SCALE_SCHEMA}.transformation_contract spec
       LEFT JOIN ${SCALE_SCHEMA}.worker_contract_binding binding
         ON binding.db_role = session_user::text
        AND binding.contract_id = spec.contract_id
        AND binding.contract_version = spec.contract_version
       WHERE (spec.contract_id, spec.contract_version) IN (
         SELECT contract_id, contract_version FROM unnest($1::text[], $2::text[]) AS expected(contract_id, contract_version)
       )`,
      [ids, versions],
    )
    const storedByKey = new Map(stored.rows.map((row) => [transformationKey(row.contract_id, row.contract_version), row]))
    const problems: string[] = []
    const authenticatedRole = stored.rows[0]?.authenticated_role
    for (const [key, local] of expectedByKey) {
      const row = storedByKey.get(key)
      if (!row) {
        problems.push(`${key} is missing`)
        continue
      }
      const storedSpec = row.spec != null && typeof row.spec === "object" ? row.spec as Record<string, unknown> : null
      if (row.spec_digest !== local.specDigest) problems.push(`${key} has a different spec digest`)
      if (storedSpec == null || hashCanonical(storedSpec) !== hashCanonical(local)) problems.push(`${key} has a different stored specification`)
      if (row.runtime !== local.runtime || storedSpec?.runtime !== local.runtime) problems.push(`${key} has a different runtime`)
      if (row.deterministic !== local.deterministic || row.cacheable !== local.cacheable || row.max_concurrency !== local.resources.maxConcurrency) {
        problems.push(`${key} has different scheduler or cache controls`)
      }
      if (storedSpec?.imageDigest !== local.imageDigest) problems.push(`${key} has a different image digest`)
      if (storedSpec?.specDigest !== row.spec_digest) problems.push(`${key} has an internally inconsistent stored spec`)
      if (authenticatedRole?.startsWith("pilot_worker_")) {
        if (authenticatedRole !== WORKER_DATABASE_ROLE_BY_RUNTIME[local.runtime]) problems.push(`${key} is assigned to a different worker principal`)
        if (row.bound_spec_digest !== local.specDigest) problems.push(`${key} is not in the authenticated worker binding`)
      }
    }
    if (authenticatedRole?.startsWith("pilot_worker_")) {
      const bound = await this.pool.query<{ contract_id: string; contract_version: string; spec_digest: string }>(
        `SELECT contract_id, contract_version, spec_digest
         FROM ${SCALE_SCHEMA}.worker_contract_binding
         ORDER BY contract_id, contract_version`,
      )
      const exactBindings = new Map(bound.rows.map((row) => [transformationKey(row.contract_id, row.contract_version), row.spec_digest]))
      if (exactBindings.size !== expectedByKey.size) problems.push("the authenticated worker binding contains a different contract set")
      for (const [key, local] of expectedByKey) {
        if (exactBindings.get(key) !== local.specDigest) problems.push(`${key} does not exactly match the authenticated worker binding`)
      }
    }
    if (problems.length > 0) {
      throw new FoundationError("worker-catalog-binding", `Worker transformation catalog binding failed: ${problems.join("; ")}.`, 503)
    }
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
    workflowFence?: WorkflowEnqueueFence
    now?: Date
  }): Promise<{ duplicate: boolean; job: ComputeJob }> {
    const inputObservationIds = normalizeComputeInputIds(input.inputObservationIds)
    if (!input.tenantId || !input.idempotencyKey || !/^[a-f0-9]{64}$/i.test(input.inputDigest)) {
      throw new FoundationError("compute-job", "A compute job needs tenant, idempotency, input digest, and observation lineage.")
    }
    const payloadJson = JSON.stringify(input.payload)
    const payloadBytes = Buffer.byteLength(payloadJson, "utf8")
    const priority = input.priority ?? 0
    const maxAttempts = input.maxAttempts ?? 3
    if (!Number.isInteger(priority) || priority < -100 || priority > 100 || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new FoundationError("compute-job", "Compute priority and maximum attempts are outside their configured bounds.")
    }
    if (input.now == null) {
      const id = input.id ?? randomUUID()
      try {
        return await this.transaction(async (client) => {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
          await client.query("SELECT set_config('app.workflow_enqueue_fence', $1, true)", [input.workflowFence ? JSON.stringify(input.workflowFence) : ""])
          const result = await client.query(
            `SELECT capability.duplicate, (capability.job_record).*
             FROM ${SCALE_SCHEMA}.api_enqueue_compute_job_v1(
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
             ) AS capability`,
            [
              input.tenantId,
              id,
              input.contractId,
              input.contractVersion,
              input.idempotencyKey,
              input.inputDigest.toLowerCase(),
              hashCanonical(input.parameters),
              inputObservationIds,
              payloadJson,
              priority,
              maxAttempts,
            ],
          )
          const row = result.rows[0]
          if (!row) throw new FoundationError("compute-job", "The compute enqueue capability returned no job.", 500)
          return { duplicate: row.duplicate === true, job: rowToJob(row) }
        })
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code === "P1603") throw new FoundationError("workflow-stale-lease", "The exact parent lease cannot authorize this child insertion.", 409)
        if (code === "P1602") throw new FoundationError("workflow-child-binding", "The corridor child selection or retained support differs.", 409)
        if (code === "P1613") throw new FoundationError("workflow-budget", "The absolute corridor child reservation is exhausted.", 409)
        if (code === "P2001") throw new FoundationError("tenant-quota", `Tenant ${input.tenantId} has no compute quota.`)
        if (code === "P2002") throw new FoundationError("payload-limit", "The compute payload exceeds the tenant limit.", 413)
        if (code === "P2003") throw new FoundationError("backpressure", "The tenant compute queue is at its configured bound.", 429)
        if (code === "P2004") throw new FoundationError("transformation-missing", `Transformation ${input.contractId}@${input.contractVersion} is not registered.`)
        if (code === "P2005") throw new FoundationError("idempotency", "The same compute idempotency key names a different request.", 409)
        if (code === "P2006") throw new FoundationError("worker-catalog-binding", "The compute contract has no exact current immutable worker binding.", 503)
        throw error
      }
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
          await client.query("SELECT set_config('app.workflow_enqueue_fence', $1, true)", [input.workflowFence ? JSON.stringify(input.workflowFence) : ""])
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
           input_observation_ids, payload, payload_bytes, input_ready, priority, state, attempt, max_attempts,
           available_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, 'queued', 0, $13, $14, $14, $14)
         RETURNING *`,
        [
          id, input.tenantId, input.contractId, input.contractVersion, input.idempotencyKey,
          input.inputDigest.toLowerCase(), hashCanonical(input.parameters), inputObservationIds,
          payloadJson, payloadBytes,
          !(input.contractId === "decision.settlement-capture" && input.contractVersion === "decision.settlement-capture.v1"),
          priority, maxAttempts, now,
        ],
      )
      return { duplicate: false, job: rowToJob(inserted.rows[0]) }
    })
  }

  async activateRetainedInput(input: {
    tenantId: string
    jobId: string
    idempotencyKey: string
    inputDigest: string
    retainedObjectDigest: string
  }): Promise<ComputeJob> {
    if (
      !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(input.tenantId)
      || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(input.jobId)
      || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(input.idempotencyKey)
      || !digest(input.inputDigest)
      || !digest(input.retainedObjectDigest)
    ) {
      throw new FoundationError("retained-input", "Retained compute input activation requires exact bounded request and object digests.")
    }
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
        const result = await client.query(
          `SELECT * FROM ${SCALE_SCHEMA}.api_activate_retained_compute_job_v1($1, $2, $3, $4, $5)`,
          [
            input.tenantId,
            input.jobId,
            input.idempotencyKey,
            input.inputDigest.toLowerCase(),
            input.retainedObjectDigest.toLowerCase(),
          ],
        )
        if (!result.rows[0]) throw new FoundationError("retained-input", "The retained compute input activation returned no job.", 500)
        return rowToJob(result.rows[0])
      })
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === "P2020") throw new FoundationError("compute-job", "The staged compute job does not exist for this tenant.", 404)
      if (code === "P2021") throw new FoundationError("retained-input", "The retained object does not match the exact staged compute request.", 409)
      if (code === "P2022") throw new FoundationError("retained-input-state", "The staged compute job is no longer safe to activate.", 409)
      throw error
    }
  }

  async lease(workerId: string, options: { now?: Date; leaseMs?: number; runtime?: RuntimeKind; transformations?: readonly Pick<RegisteredTransformation, "id" | "version">[] } = {}): Promise<ComputeJob | null> {
    if (!workerId) throw new FoundationError("worker", "A compute lease needs a worker ID.")
    if (options.transformations != null && options.transformations.length === 0) {
      throw new FoundationError("worker-catalog-binding", "A catalog-bound worker cannot lease from an empty transformation set.", 503)
    }
    if (options.now == null && (options.runtime == null || options.transformations == null)) {
      throw new FoundationError("worker-catalog-binding", "A database worker lease requires an exact runtime and local transformation set.", 503)
    }
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    const allowedIds = options.transformations?.map((spec) => spec.id) ?? null
    const allowedVersions = options.transformations?.map((spec) => spec.version) ?? null
    if (options.now == null) {
      const leased = await this.pool.query(
        `SELECT * FROM ${SCALE_SCHEMA}.worker_lease_next_v1($1, $2, $3, $4, $5)`,
        [workerId, leaseMs, options.runtime ?? null, allowedIds, allowedVersions],
      )
      return leased.rows[0] ? rowToJob(leased.rows[0]) : null
    }
    return this.transaction(async (client) => {
      await this.recoverExpiredWith(client, now)
      const candidate = await client.query<{ id: string }>(
        `SELECT job.id
         FROM ${SCALE_SCHEMA}.compute_job job
         JOIN ${SCALE_SCHEMA}.tenant_quota quota ON quota.tenant_id = job.tenant_id
         JOIN ${SCALE_SCHEMA}.transformation_contract spec
           ON spec.contract_id = job.contract_id AND spec.contract_version = job.contract_version
         WHERE job.state IN ('queued', 'retry')
           AND job.input_ready
           AND job.available_at <= COALESCE($1::timestamptz, clock_timestamp())
           AND ($2::text IS NULL OR spec.runtime = $2)
           AND ($3::text[] IS NULL OR EXISTS (
             SELECT 1 FROM unnest($3::text[], $4::text[]) AS allowed(contract_id, contract_version)
             WHERE allowed.contract_id = job.contract_id AND allowed.contract_version = job.contract_version
           ))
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
        [options.now ?? null, options.runtime ?? null, allowedIds, allowedVersions],
      )
      if (!candidate.rows[0]) return null
      const leaseToken = randomUUID()
      const leased = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = 'leased', attempt = attempt + 1, lease_owner = $2, lease_token = $3,
             lease_until = $4, updated_at = $1
         WHERE id = $5
         RETURNING *`,
        [now, workerId, leaseToken, new Date(now.getTime() + leaseMs), candidate.rows[0].id],
      )
      return rowToJob(leased.rows[0])
    })
  }

  async heartbeat(jobId: string, workerId: string, leaseToken: string, options: { now?: Date; leaseMs?: number } = {}): Promise<ComputeJob> {
    if (!leaseToken) throw new FoundationError("compute-lease", "A compute heartbeat needs its lease fencing token.", 409)
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    if (options.now == null) {
      const result = await this.pool.query(
        `SELECT * FROM ${SCALE_SCHEMA}.worker_heartbeat_job_v1($1, $2, $3, $4)`,
        [jobId, workerId, leaseToken, leaseMs],
      )
      if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
      return rowToJob(result.rows[0])
    }
    const result = await this.pool.query(
      `UPDATE ${SCALE_SCHEMA}.compute_job
       SET lease_until = $3, updated_at = $1
       WHERE id = $2 AND state = 'leased' AND lease_owner = $4 AND lease_token = $5 AND lease_until > $1
       RETURNING *`,
      [now, jobId, new Date(now.getTime() + leaseMs), workerId, leaseToken],
    )
    if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
    return rowToJob(result.rows[0])
  }

  async complete(jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[]; now?: Date }): Promise<ComputeJob> {
    if (!/^[a-f0-9]{64}$/i.test(output.digest)) throw new FoundationError("compute-output", "A compute result needs a SHA-256 digest and typed output lineage.")
    const typed = normalizeComputeOutputIds(output.observationIds, output.artifactIds)
    if (output.now == null) {
      let result
      try {
        result = await this.pool.query(
          `SELECT * FROM ${SCALE_SCHEMA}.worker_complete_job_v1($1, $2, $3, $4, $5, $6)`,
          [jobId, workerId, leaseToken, output.digest.toLowerCase(), typed.observationIds, typed.artifactIds],
        )
      } catch (error) {
        if ((error as { code?: unknown }).code === "P1001") {
          throw new FoundationError("compute-lineage-limit", `A compute result cannot create more than ${MAX_COMPUTE_LINEAGE_EDGES} lineage edges.`)
        }
        if ((error as { code?: unknown }).code === "P1005") {
          throw new FoundationError("cost-reservation", "Successful compute completion requires its exact maximum-cost lease reservation.", 409)
        }
        throw error
      }
      if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
      return rowToJob(result.rows[0])
    }
    return this.transaction(async (client) => {
      const now = output.now ?? new Date()
      const current = await lockedJob(client, jobId)
      assertOwnedLease(current, workerId, leaseToken, now)
      const { observationIds, artifactIds } = typed
      const lineageEdgeCount = current.inputObservationIds.length * (observationIds.length + artifactIds.length)
      if (!Number.isSafeInteger(lineageEdgeCount) || lineageEdgeCount > MAX_COMPUTE_LINEAGE_EDGES) {
        throw new FoundationError("compute-lineage-limit", `A compute result cannot create more than ${MAX_COMPUTE_LINEAGE_EDGES} lineage edges.`)
      }
      const result = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = 'succeeded', lease_owner = NULL, lease_token = NULL, lease_until = NULL,
             output_digest = $2, output_observation_ids = $3, output_artifact_ids = $4,
             output_admission = 'UNADMITTED', error_code = NULL, error_detail = NULL, updated_at = $5
         WHERE id = $1 RETURNING *`,
        [jobId, output.digest.toLowerCase(), observationIds, artifactIds, now],
      )
      if (observationIds.length > 0) {
        await client.query(
          `INSERT INTO ${SCALE_SCHEMA}.compute_lineage (job_id, input_observation_id, output_observation_id)
           SELECT $1, inputs.input_observation_id, outputs.output_observation_id
           FROM unnest($2::text[]) AS inputs(input_observation_id)
           CROSS JOIN unnest($3::text[]) AS outputs(output_observation_id)
           ON CONFLICT DO NOTHING`,
          [jobId, current.inputObservationIds, observationIds],
        )
      }
      if (artifactIds.length > 0) {
        await client.query(
          `INSERT INTO ${SCALE_SCHEMA}.compute_artifact_lineage (job_id, input_observation_id, output_artifact_id)
           SELECT $1, inputs.input_observation_id, outputs.output_artifact_id
           FROM unnest($2::text[]) AS inputs(input_observation_id)
           CROSS JOIN unnest($3::text[]) AS outputs(output_artifact_id)
           ON CONFLICT DO NOTHING`,
          [jobId, current.inputObservationIds, artifactIds],
        )
      }
      const payload = { jobId, outputDigest: output.digest.toLowerCase(), outputObservationIds: observationIds, outputArtifactIds: artifactIds, admission: "UNADMITTED" }
      await client.query(
        `INSERT INTO ${SCALE_SCHEMA}.compute_outbox
          (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
         VALUES ($1, $2, $3, 'compute.completed', $4::jsonb, $5, $5)
         ON CONFLICT DO NOTHING`,
        [`${jobId}:completed`, current.tenantId, jobId, JSON.stringify(payload), now],
      )
      const spec = await client.query<{ deterministic: boolean; cacheable: boolean }>(
        `SELECT deterministic, cacheable FROM ${SCALE_SCHEMA}.transformation_contract WHERE contract_id = $1 AND contract_version = $2`,
        [current.contractId, current.contractVersion],
      )
      if (spec.rows[0]?.deterministic && spec.rows[0].cacheable) {
        await client.query(
          `INSERT INTO ${SCALE_SCHEMA}.transformation_cache
            (tenant_id, contract_id, contract_version, input_digest, parameter_digest, output_digest, output_observation_ids, output_artifact_ids, source_job_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT DO NOTHING`,
          [current.tenantId, current.contractId, current.contractVersion, current.inputDigest, current.parameterDigest, output.digest.toLowerCase(), observationIds, artifactIds, jobId],
        )
      }
      return rowToJob(result.rows[0])
    })
  }

  async completeWithAudit(
    jobId: string,
    workerId: string,
    leaseToken: string,
    output: { digest: string; observationIds: string[]; artifactIds: string[] },
    audit: { serviceId: string; runtime: RuntimeKind; resultKey: string },
  ): Promise<ComputeJob> {
    if (!/^[a-f0-9]{64}$/i.test(output.digest)) throw new FoundationError("compute-output", "A compute result needs a SHA-256 digest and typed output lineage.")
    if (!bounded(audit.serviceId, 256) || !bounded(audit.resultKey, 1024)) throw new FoundationError("audit", "An atomic completion audit needs bounded service and result identities.")
    const typed = normalizeComputeOutputIds(output.observationIds, output.artifactIds)
    let result
    try {
      result = await this.pool.query(
        `SELECT * FROM ${SCALE_SCHEMA}.worker_complete_with_audit_v1($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [jobId, workerId, leaseToken, output.digest.toLowerCase(), typed.observationIds, typed.artifactIds, audit.serviceId, audit.runtime, audit.resultKey],
      )
    } catch (error) {
      if ((error as { code?: unknown }).code === "P1001") {
        throw new FoundationError("compute-lineage-limit", `A compute result cannot create more than ${MAX_COMPUTE_LINEAGE_EDGES} lineage edges.`)
      }
      if ((error as { code?: unknown }).code === "P1005") {
        throw new FoundationError("cost-reservation", "Successful compute completion requires its exact maximum-cost lease reservation.", 409)
      }
      throw error
    }
    if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
    return rowToJob(result.rows[0])
  }

  async fail(jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string; now?: Date; retryBaseMs?: number }): Promise<ComputeJob> {
    if (!error.code || !error.detail) throw new FoundationError("compute-error", "A failed compute attempt needs a code and detail.")
    const retryBaseMs = positiveInteger(error.retryBaseMs ?? 1_000, "retry base")
    if (error.now == null) {
      const result = await this.pool.query(
        `SELECT * FROM ${SCALE_SCHEMA}.worker_fail_job_v1($1, $2, $3, $4, $5, $6)`,
        [jobId, workerId, leaseToken, error.code, error.detail, retryBaseMs],
      )
      if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
      return rowToJob(result.rows[0])
    }
    return this.transaction(async (client) => {
      const now = error.now ?? new Date()
      const current = await lockedJob(client, jobId)
      assertOwnedLease(current, workerId, leaseToken, now)
      const dead = current.attempt >= current.maxAttempts
      const availableAt = dead ? current.availableAt : new Date(now.getTime() + Math.min(60_000, retryBaseMs * (2 ** Math.max(0, current.attempt - 1))))
      const result = await client.query(
        `UPDATE ${SCALE_SCHEMA}.compute_job
         SET state = $2, available_at = $3, lease_owner = NULL, lease_token = NULL, lease_until = NULL,
             error_code = $4, error_detail = $5, updated_at = $6
         WHERE id = $1 RETURNING *`,
        [jobId, dead ? "dead-letter" : "retry", availableAt, error.code, error.detail, now],
      )
      if (dead) await insertDeadLetter(client, rowToJob(result.rows[0]), now)
      return rowToJob(result.rows[0])
    })
  }

  async failWithAudit(
    jobId: string,
    workerId: string,
    leaseToken: string,
    error: { code: string; detail: string; retryBaseMs?: number },
    audit: { serviceId: string; runtime: RuntimeKind },
  ): Promise<ComputeJob> {
    if (!error.code || !error.detail) throw new FoundationError("compute-error", "A failed compute attempt needs a code and detail.")
    if (!bounded(audit.serviceId, 256)) throw new FoundationError("audit", "An atomic failure audit needs a bounded service identity.")
    const retryBaseMs = positiveInteger(error.retryBaseMs ?? 1_000, "retry base")
    const result = await this.pool.query(
      `SELECT * FROM ${SCALE_SCHEMA}.worker_fail_with_audit_v1($1, $2, $3, $4, $5, $6, $7, $8)`,
      [jobId, workerId, leaseToken, error.code, error.detail, retryBaseMs, audit.serviceId, audit.runtime],
    )
    if (!result.rows[0]) throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
    return rowToJob(result.rows[0])
  }

  async recoverExpired(now?: Date): Promise<ComputeJob[]> {
    if (now == null) {
      const result = await this.pool.query(`SELECT * FROM ${SCALE_SCHEMA}.worker_recover_expired_v1()`)
      return result.rows.map(rowToJob)
    }
    return this.transaction(async (client) => this.recoverExpiredWith(client, now))
  }

  async leaseOutbox(publisherId: string, options: { leaseMs?: number; limit?: number } = {}): Promise<ComputeOutboxEvent[]> {
    if (!publisherId) throw new FoundationError("outbox", "An outbox lease needs a publisher ID.")
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "outbox lease duration")
    const limit = positiveInteger(options.limit ?? 100, "outbox lease limit")
    const result = await this.pool.query(
      `SELECT * FROM ${SCALE_SCHEMA}.lease_compute_outbox($1, $2, $3)`,
      [publisherId, leaseMs, limit],
    )
    return result.rows.map(rowToOutbox)
  }

  async markPublished(eventId: string, publisherId: string, leaseToken: string): Promise<ComputeOutboxEvent> {
    if (!leaseToken) throw new FoundationError("outbox-lease", "Publishing an outbox event needs its lease fencing token.", 409)
    const result = await this.pool.query(
      `SELECT * FROM ${SCALE_SCHEMA}.mark_compute_outbox_published($1, $2, $3)`,
      [eventId, publisherId, leaseToken],
    )
    if (!result.rows[0]) {
      throw new FoundationError("outbox-lease", "The publisher does not hold the active outbox lease.", 409)
    }
    return rowToOutbox(result.rows[0])
  }

  async markPublishedWithAudit(
    eventId: string,
    publisherId: string,
    leaseToken: string,
    audit: { serviceId: string; duplicateAppendAvoided: boolean },
  ): Promise<ComputeOutboxEvent> {
    if (!leaseToken) throw new FoundationError("outbox-lease", "Publishing an outbox event needs its lease fencing token.", 409)
    if (!bounded(audit.serviceId, 256) || typeof audit.duplicateAppendAvoided !== "boolean") {
      throw new FoundationError("audit", "An atomic publication audit needs a bounded service identity and duplicate status.")
    }
    const result = await this.pool.query(
      `SELECT * FROM ${SCALE_SCHEMA}.publisher_mark_with_audit_v1($1, $2, $3, $4, $5)`,
      [eventId, publisherId, leaseToken, audit.serviceId, audit.duplicateAppendAvoided],
    )
    if (!result.rows[0]) {
      throw new FoundationError("outbox-lease", "The publisher does not hold the active outbox lease.", 409)
    }
    return rowToOutbox(result.rows[0])
  }

  async job(id: string): Promise<ComputeJob> {
    const result = await this.pool.query(`SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE id = $1`, [id])
    if (!result.rows[0]) throw new FoundationError("compute-job", `Compute job ${id} does not exist.`)
    return rowToJob(result.rows[0])
  }

  async tenantJob(tenantId: string, id: string): Promise<ComputeJob> {
    if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId) || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(id)) {
      throw new FoundationError("compute-job", "A tenant-scoped compute lookup needs bounded tenant and job identities.")
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const result = await client.query(
        `SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id],
      )
      if (!result.rows[0]) throw new FoundationError("compute-job", "The tenant-bound compute job does not exist.", 404)
      return rowToJob(result.rows[0])
    })
  }

  /** At most fifty actual leased generations; no payload, error detail or token.
   * The job lookup and the event policy both enforce existing job visibility.
   */
  async tenantAttemptHistory(tenantId: string, id: string): Promise<ComputeAttemptHistory> {
    return (await this.tenantJobStatus(tenantId, id)).attemptHistory
  }

  async tenantJobStatus(tenantId: string, id: string): Promise<{ job: ComputeJob; attemptHistory: ComputeAttemptHistory }> {
    if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId) || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(id)) {
      throw new FoundationError("compute-job", "A tenant-scoped attempt lookup needs bounded tenant and job identities.")
    }
    return this.transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const job = await client.query(
        `SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE tenant_id=$1 AND id=$2`, [tenantId, id],
      )
      if (!job.rows[0]) throw new FoundationError("compute-job", "The tenant-bound compute job does not exist.", 404)
      const current = job.rows[0]
      const result = await client.query(
        `SELECT * FROM ${SCALE_SCHEMA}.compute_attempt_event WHERE tenant_id=$1 AND job_id=$2 AND generation>$3 AND generation<=$4 ORDER BY generation,phase`,
        [tenantId, id, Math.max(current.attempt_unrecorded_through, current.attempt - 50), current.attempt],
      )
      return { job: rowToJob(current), attemptHistory: {
        contract: "scale.compute-attempt-history.v1",
        unrecordedThroughGeneration: current.attempt_unrecorded_through,
        latestGenerationsLimit: 50,
        truncated: current.attempt - current.attempt_unrecorded_through > 50,
        events: result.rows.map((row): ComputeAttemptEvent => ({
          eventId: row.event_id, attemptId: row.attempt_id, generation: row.generation, phase: row.phase,
          leaseTokenHash: row.lease_token_hash, inputDigest: row.input_digest, parameterDigest: row.parameter_digest,
          selection: { contractId: row.contract_id, contractVersion: row.contract_version, specDigest: row.spec_digest,
            runtime: row.runtime, sourceDigest: row.source_digest, imageDigest: row.image_digest, resources: row.resources },
          recordedAt: new Date(row.recorded_at).toISOString(), outcome: row.outcome, errorCode: row.error_code,
          outputDigest: row.output_digest, outputObservationIds: row.output_observation_ids, outputArtifactIds: row.output_artifact_ids,
          resultKey: row.result_key, partialResult: row.partial_result, admission: row.admission, authoritative: row.authoritative,
        })),
      } }
    })
  }

  /** Installer/admin cancellation uses the same transactional custody trigger.
   * No runtime role gains direct UPDATE or an additional write capability.
   */
  async cancel(tenantId: string, id: string): Promise<ComputeJob> {
    const result = await this.pool.query(
      `UPDATE ${SCALE_SCHEMA}.compute_job SET state='cancelled',lease_owner=NULL,lease_token=NULL,lease_until=NULL,
       error_code=NULL,error_detail=NULL,updated_at=clock_timestamp()
       WHERE tenant_id=$1 AND id=$2 AND state IN ('queued','retry','leased') RETURNING *`, [tenantId, id],
    )
    if (!result.rows[0]) throw new FoundationError("compute-cancel", "The tenant-bound compute job cannot be cancelled.", 409)
    return rowToJob(result.rows[0])
  }

  async stateCounts(): Promise<Record<ComputeJobState, number>> {
    const result = await this.pool.query<{ job_state: string; job_count: string }>(
      `SELECT job_state, job_count::text FROM ${SCALE_SCHEMA}.metrics_job_state_counts_v1()`,
    )
    const counts: Record<ComputeJobState, number> = { queued: 0, leased: 0, retry: 0, succeeded: 0, "dead-letter": 0, cancelled: 0 }
    for (const row of result.rows) {
      const count = Number(row.job_count)
      if (!Object.hasOwn(counts, row.job_state) || !Number.isSafeInteger(count) || count < 0) {
        throw new FoundationError("compute-metrics", "The database returned invalid compute job metrics.", 503)
      }
      counts[row.job_state as ComputeJobState] = count
    }
    return counts
  }

  async monthlyComputeCosts(): Promise<Array<{ tenantId: string; microusd: number }>> {
    const result = await this.pool.query<{ tenant_id: string; microusd: string }>(
      `SELECT tenant_id, microusd::text FROM ${SCALE_SCHEMA}.metrics_current_month_costs_v1()`,
    )
    return result.rows.map((row) => {
      const microusd = Number(row.microusd)
      if (!bounded(row.tenant_id, 128) || !Number.isSafeInteger(microusd) || microusd < 0) {
        throw new FoundationError("compute-metrics", "The database returned invalid compute cost metrics.", 503)
      }
      return { tenantId: row.tenant_id, microusd }
    })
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

  async recordCost(input: {
    tenantId: string
    jobId: string
    attempt: number
    workerId: string
    leaseToken: string
    runtime: "node" | "python" | "rust" | "julia"
    estimatedMicrousd: number
    actualMicrousd?: number | null
  }): Promise<void> {
    if (!Number.isInteger(input.attempt) || input.attempt < 1 || !bounded(input.workerId, 256) || !bounded(input.leaseToken, 128)
      || !Number.isSafeInteger(input.estimatedMicrousd) || input.estimatedMicrousd < 0
      || (input.actualMicrousd != null && (!Number.isSafeInteger(input.actualMicrousd) || input.actualMicrousd < 0))) {
      throw new FoundationError("cost-control", "Compute costs must be non-negative integer micro-USD values.")
    }
    try {
      await this.pool.query(
        `SELECT ${SCALE_SCHEMA}.worker_record_cost_v1($1, $2, $3, $4, $5, $6, $7, $8)`,
        [input.tenantId, input.jobId, input.attempt, input.workerId, input.leaseToken, input.runtime, input.estimatedMicrousd, input.actualMicrousd ?? null],
      )
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === "P1002") throw new FoundationError("cost-lease", "The worker cost does not hold the matching compute-attempt lease capability.", 409)
      if (code === "P1003") throw new FoundationError("cost-conflict", "A compute-attempt cost cannot be rewritten with conflicting values.", 409)
      if (code === "P1004") throw new FoundationError("cost-budget", "The tenant monthly pilot budget would be exceeded or is not configured.", 429)
      if (code === "P1005") throw new FoundationError("cost-estimate", "The compute estimate must equal the immutable contract maximum.", 409)
      throw error
    }
  }

  async recordAudit(input: AuditEventInput): Promise<{ seq: number; eventHash: string }> {
    validateAuditInput(input)
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
      const result = await client.query<{ audit_seq: string; event_hash: string }>(
        `SELECT audit_seq::text, event_hash
         FROM ${SCALE_SCHEMA}.api_append_audit_v1($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          input.tenantId,
          input.actorId,
          input.serviceId ?? null,
          input.action,
          input.resource,
          input.outcome,
          JSON.stringify(input.detail),
          input.at ?? null,
        ],
      )
      const row = result.rows[0]
      if (!row) throw new FoundationError("audit", "The audit capability returned no event.", 500)
      return { seq: Number(row.audit_seq), eventHash: row.event_hash }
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
    if (input.at != null && !Number.isFinite(input.at.getTime())) throw new FoundationError("action-proposal", "An action proposal requires a valid request time.")
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
        const result = await client.query<{ duplicate: boolean }>(
          `SELECT ${SCALE_SCHEMA}.api_record_action_proposal_v1(
             $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10
           ) AS duplicate`,
          [
            input.actionDigest.toLowerCase(),
            input.tenantId,
            input.actionType,
            input.resource,
            input.scope,
            input.purpose,
            input.inputDigest.toLowerCase(),
            input.requestedBy,
            JSON.stringify(input.payload),
            input.at ?? null,
          ],
        )
        return { duplicate: result.rows[0]?.duplicate === true }
      })
    } catch (error) {
      if ((error as { code?: unknown }).code === "P2010") {
        throw new FoundationError("action-proposal-conflict", "One action digest cannot identify a different proposal.", 409)
      }
      throw error
    }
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
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
        const result = await client.query<{ seq: string }>(
          `SELECT ${SCALE_SCHEMA}.reviewer_record_action_review_v1(
             $1, $2, $3, $4, $5, $6, $7, $8, $9
           )::text AS seq`,
          [
            input.tenantId,
            input.actionDigest.toLowerCase(),
            input.kind,
            input.decision,
            input.approvedBy,
            input.approverRole,
            input.evidenceDigest.toLowerCase(),
            input.reviewedAt ?? null,
            input.expiresAt,
          ],
        )
        return { seq: Number(result.rows[0]?.seq) }
      })
    } catch (error) {
      if ((error as { code?: unknown }).code === "P2020") {
        throw new FoundationError("action-review", "The exact tenant-bound action proposal does not exist.", 404)
      }
      if ((error as { code?: unknown }).code === "P2024") {
        throw new FoundationError("action-review-expired", "The review expired while waiting for its proposal. Submit a fresh exact-action review.", 409)
      }
      throw error
    }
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
    try {
      return await this.transaction(async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [input.tenantId])
        const result = await client.query<{ revocation_seq: string; duplicate: boolean }>(
          `SELECT revocation_seq::text, duplicate
           FROM ${SCALE_SCHEMA}.reviewer_revoke_action_review_v1($1, $2, $3, $4, $5)`,
          [input.tenantId, input.reviewSeq, input.revokedBy, input.reason, input.at ?? null],
        )
        const row = result.rows[0]
        if (!row) throw new FoundationError("action-review-revocation", "The review revocation capability returned no result.", 500)
        return { seq: Number(row.revocation_seq), duplicate: row.duplicate }
      })
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === "P2021") throw new FoundationError("action-review-revocation", "The tenant-bound review does not exist.", 404)
      if (code === "P2022") throw new FoundationError("action-review-revocation", "The review was revoked outside the current tenant boundary.", 409)
      if (code === "P2023") throw new FoundationError("action-review-revocation-conflict", "One action review cannot be revoked with conflicting identities or reasons.", 409)
      throw error
    }
  }

  async actionReviewStatus(tenantId: string, actionDigest: string, now?: Date): Promise<ActionReviewStatus> {
    if (!bounded(tenantId, 128) || !digest(actionDigest) || (now !== undefined && !Number.isFinite(now.getTime()))) {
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
        `SELECT kind,decision FROM ${SCALE_SCHEMA}.current_action_reviews_v1($1,$2,$3)`,
        [tenantId, actionDigest.toLowerCase(), now ?? null],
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

  async recordDeniedRead(input: {tenantId:string;subject:string;surface:ReadSurface;route:string;requestDigest:string;status:number;errorCode:string}):Promise<{seq:number;receiptHash:string;auditEventHash:string;decision:"DENIED"}> {
    if(!bounded(input.tenantId,63)||!bounded(input.subject,256)||!digest(input.requestDigest)||!Number.isInteger(input.status)||!/^[a-z][a-z0-9-]{0,63}$/.test(input.errorCode)) throw new FoundationError("read-denial","A bounded authenticated refused-read identity is required.")
    return this.transaction(async client=>{
      await client.query("SELECT set_config('app.tenant_id',$1,true)",[input.tenantId])
      const result=await client.query<{value:{seq:number;receiptHash:string;auditEventHash:string;decision:"DENIED"}}>(`SELECT ${SCALE_SCHEMA}.record_read_denial_v1($1,$2,$3,$4,$5,$6,$7) AS value`,[input.tenantId,input.subject,input.surface,input.route,input.requestDigest,input.status,input.errorCode])
      return result.rows[0].value
    })
  }

  async projectReadReceipt(input: { tenantId: string; subject: string; sourceReadReceiptHash: string; surface: Exclude<ReadSurface, "api"> }): Promise<{ seq: number; receiptHash: string; sourceReadReceiptHash: string; surface: string; purpose: string; sourcePurpose: string; resource: string; resultDigest: string; resultCount: number }> {
    if (!bounded(input.tenantId,128) || !bounded(input.subject,256) || !digest(input.sourceReadReceiptHash) || !["ui","export","dossier","graph","object","mcp"].includes(input.surface)) throw new FoundationError("read-surface", "An exact authenticated source read and supported surface are required.")
    return this.transaction(async client => {
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [input.tenantId])
      const result = await client.query<{ value: { seq: number; receiptHash: string; sourceReadReceiptHash: string; surface: string; purpose: string; sourcePurpose: string; resource: string; resultDigest: string; resultCount: number } }>(
        `SELECT ${SCALE_SCHEMA}.project_read_receipt_v1($1,$2,$3,$4) AS value`, [input.tenantId,input.subject,input.sourceReadReceiptHash,input.surface])
      return result.rows[0].value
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
      const result = await client.query<{ receipt_seq: string; receipt_hash: string }>(
        `SELECT receipt_seq::text, receipt_hash
         FROM ${SCALE_SCHEMA}.record_read_receipt_v1($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          input.tenantId,
          input.subject,
          input.surface,
          input.purpose,
          input.resource,
          input.decision,
          input.resultDigest?.toLowerCase() ?? null,
          input.resultCount ?? null,
          input.at ?? null,
        ],
      )
      const row = result.rows[0]
      if (!row) throw new FoundationError("read-receipt", "The read receipt capability returned no receipt.", 500)
      return { seq: Number(row.receipt_seq), receiptHash: row.receipt_hash }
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
         SET state = $2, available_at = $3, lease_owner = NULL, lease_token = NULL, lease_until = NULL,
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

function validateAuditInput(input: AuditEventInput): void {
  if (!bounded(input.tenantId, 128) || !bounded(input.actorId, 256)
    || (input.serviceId != null && !bounded(input.serviceId, 256))
    || !bounded(input.action, 128) || !bounded(input.resource, 1024)
    || (input.at != null && !Number.isFinite(input.at.getTime()))) {
    throw new FoundationError("audit", "Audit events require bounded tenant, actor, service, action, resource, and time values.")
  }
}

async function lockedJob(client: PoolClient, id: string): Promise<ComputeJob> {
  const result = await client.query(`SELECT * FROM ${SCALE_SCHEMA}.compute_job WHERE id = $1 FOR UPDATE`, [id])
  if (!result.rows[0]) throw new FoundationError("compute-job", `Compute job ${id} does not exist.`)
  return rowToJob(result.rows[0])
}

function assertOwnedLease(job: ComputeJob, workerId: string, leaseToken: string, now: Date) {
  if (!leaseToken || job.state !== "leased" || job.leaseOwner !== workerId || job.leaseToken !== leaseToken || !job.leaseUntil || Date.parse(job.leaseUntil) <= now.getTime()) {
    throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
  }
}

async function insertDeadLetter(client: PoolClient, job: ComputeJob, now: Date) {
  await client.query(
    `INSERT INTO ${SCALE_SCHEMA}.compute_outbox
      (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
     VALUES ($1, $2, $3, 'compute.dead-letter', $4::jsonb, $5, $5)
     ON CONFLICT DO NOTHING`,
    [`${job.id}:dead-letter`, job.tenantId, job.id, JSON.stringify({ jobId: job.id, errorCode: job.errorCode, attempts: job.attempt }), now],
  )
}

function validateQuota(input: TenantQuota) {
  if (!input.tenantId || !Number.isInteger(input.maxQueued) || input.maxQueued < 1 || !Number.isInteger(input.maxActive) || input.maxActive < 1 || !Number.isInteger(input.maxPayloadBytes) || input.maxPayloadBytes < 1) {
    throw new FoundationError("tenant-quota", "A tenant quota needs positive queued, active, and payload limits.")
  }
}

function normalizeComputeInputIds(values: unknown): string[] {
  if (!Array.isArray(values) || values.length < 1 || values.length > 1_000) {
    throw new FoundationError("compute-job", "A compute job must name from 1 through 1,000 input observations.")
  }
  const valid = (value: unknown): value is string => typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= 512
    && !/[\u0000-\u001f\u007f]/.test(value)
  if (values.some((value) => !valid(value)) || new Set(values).size !== values.length) {
    throw new FoundationError("compute-job", "Compute input observation identities must be bounded and unique.")
  }
  return [...values] as string[]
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
    leaseToken: row.lease_token == null ? null : String(row.lease_token),
    leaseUntil: row.lease_until == null ? null : iso(row.lease_until),
    outputDigest: row.output_digest == null ? null : String(row.output_digest),
    outputObservationIds: [...(row.output_observation_ids as string[])],
    outputArtifactIds: [...((row.output_artifact_ids as string[] | undefined) ?? [])],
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
    leaseToken: row.lease_token == null ? null : String(row.lease_token),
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
