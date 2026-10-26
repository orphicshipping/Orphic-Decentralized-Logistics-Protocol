import { randomUUID } from "node:crypto"

import { Pool, type PoolClient } from "pg"

import { FoundationError, hashCanonical } from "../foundation/canonical"
import { registerTransformation, type RegisteredTransformation, type TransformationSpec } from "./contracts"
import type { ComputeJob, ComputeJobState, ComputeOutboxEvent, TenantQuota } from "./queue"

export const SCALE_SCHEMA = "scale_runtime"
export const SCALE_SCHEMA_VERSION = "0001"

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
  contract_id text NOT NULL,
  contract_version text NOT NULL,
  input_digest text NOT NULL,
  parameter_digest text NOT NULL,
  output_digest text NOT NULL,
  output_observation_ids text[] NOT NULL CHECK (cardinality(output_observation_ids) > 0),
  source_job_id text NOT NULL REFERENCES ${SCALE_SCHEMA}.compute_job(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (contract_id, contract_version, input_digest, parameter_digest),
  FOREIGN KEY (contract_id, contract_version)
    REFERENCES ${SCALE_SCHEMA}.transformation_contract(contract_id, contract_version)
);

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
        `SELECT max_queued, max_payload_bytes FROM ${SCALE_SCHEMA}.tenant_quota WHERE tenant_id = $1 FOR UPDATE`,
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

  async lease(workerId: string, options: { now?: Date; leaseMs?: number } = {}): Promise<ComputeJob | null> {
    if (!workerId) throw new FoundationError("worker", "A compute lease needs a worker ID.")
    const now = options.now ?? new Date()
    const leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    return this.transaction(async (client) => {
      await this.recoverExpiredWith(client, now)
      const candidate = await client.query<{ id: string }>(
        `SELECT job.id
         FROM ${SCALE_SCHEMA}.compute_job job
         JOIN ${SCALE_SCHEMA}.tenant_quota quota ON quota.tenant_id = job.tenant_id
         WHERE job.state IN ('queued', 'retry')
           AND job.available_at <= $1
           AND (
             SELECT COUNT(*) FROM ${SCALE_SCHEMA}.compute_job active
             WHERE active.tenant_id = job.tenant_id AND active.state = 'leased'
           ) < quota.max_active
           AND (
             SELECT COUNT(*) FROM ${SCALE_SCHEMA}.compute_job same_contract
             WHERE same_contract.contract_id = job.contract_id
               AND same_contract.contract_version = job.contract_version
               AND same_contract.state = 'leased'
           ) < (
             SELECT max_concurrency FROM ${SCALE_SCHEMA}.transformation_contract spec
             WHERE spec.contract_id = job.contract_id AND spec.contract_version = job.contract_version
           )
         ORDER BY job.priority DESC, job.available_at, job.created_at, job.id
         FOR UPDATE OF job SKIP LOCKED
         LIMIT 1`,
        [now],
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
            (contract_id, contract_version, input_digest, parameter_digest, output_digest, output_observation_ids, source_job_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (contract_id, contract_version, input_digest, parameter_digest) DO NOTHING`,
          [current.contractId, current.contractVersion, current.inputDigest, current.parameterDigest, output.digest.toLowerCase(), observationIds, jobId],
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
