import { randomUUID } from "node:crypto"

import { FoundationError, hashCanonical, type Clock, systemClock } from "../foundation/canonical"
import type { TransformationRegistry } from "./contracts"

export type ComputeJobState = "queued" | "leased" | "retry" | "succeeded" | "dead-letter" | "cancelled"

export type TenantQuota = {
  tenantId: string
  maxQueued: number
  maxActive: number
  maxPayloadBytes: number
}

export type ComputeJob = {
  id: string
  tenantId: string
  contractId: string
  contractVersion: string
  idempotencyKey: string
  inputDigest: string
  parameterDigest: string
  inputObservationIds: string[]
  payload: unknown
  payloadBytes: number
  priority: number
  state: ComputeJobState
  attempt: number
  maxAttempts: number
  availableAt: string
  leaseOwner: string | null
  leaseToken: string | null
  leaseUntil: string | null
  outputDigest: string | null
  outputObservationIds: string[]
  outputArtifactIds: string[]
  outputAdmission: "UNADMITTED"
  errorCode: string | null
  errorDetail: string | null
  createdAt: string
  updatedAt: string
}

export type ComputeOutboxEvent = {
  id: string
  tenantId: string
  jobId: string
  topic: "compute.completed" | "compute.dead-letter"
  payload: Record<string, unknown>
  leaseToken: string | null
  publishedAt: string | null
  attempts: number
}

type QueueOptions = {
  registry: TransformationRegistry
  clock?: Clock
  leaseMs?: number
  retryBaseMs?: number
}

export class ReferenceComputeQueue {
  private readonly registry: TransformationRegistry
  private readonly clock: Clock
  private readonly leaseMs: number
  private readonly retryBaseMs: number
  private readonly quotas = new Map<string, TenantQuota>()
  private readonly records = new Map<string, ComputeJob>()
  private readonly idempotency = new Map<string, string>()
  private readonly outbox = new Map<string, ComputeOutboxEvent>()
  private readonly queuedCounts = new Map<string, number>()
  private readonly activeCounts = new Map<string, number>()

  constructor(options: QueueOptions) {
    this.registry = options.registry
    this.clock = options.clock ?? systemClock
    this.leaseMs = positiveInteger(options.leaseMs ?? 30_000, "lease duration")
    this.retryBaseMs = positiveInteger(options.retryBaseMs ?? 1_000, "retry base")
  }

  setQuota(input: TenantQuota): TenantQuota {
    if (!input.tenantId || !Number.isInteger(input.maxQueued) || input.maxQueued < 1 || !Number.isInteger(input.maxActive) || input.maxActive < 1 || !Number.isInteger(input.maxPayloadBytes) || input.maxPayloadBytes < 1) {
      throw new FoundationError("tenant-quota", "A tenant quota needs positive queued, active, and payload limits.")
    }
    const quota = structuredClone(input)
    this.quotas.set(input.tenantId, quota)
    return structuredClone(quota)
  }

  enqueue(input: {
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
  }): { duplicate: boolean; job: ComputeJob } {
    const now = this.clock().toISOString()
    const quota = this.quota(input.tenantId)
    this.registry.resolve(input.contractId, input.contractVersion)
    if (!input.idempotencyKey || !/^[a-f0-9]{64}$/i.test(input.inputDigest) || input.inputObservationIds.length === 0 || input.inputObservationIds.some((id) => !id)) {
      throw new FoundationError("compute-job", "A compute job needs idempotency, a SHA-256 input digest, and source observation lineage.")
    }
    const key = `${input.tenantId}:${input.idempotencyKey}`
    const priorId = this.idempotency.get(key)
    if (priorId) {
      const prior = this.records.get(priorId)!
      if (prior.inputDigest !== input.inputDigest || prior.contractId !== input.contractId || prior.contractVersion !== input.contractVersion) {
        throw new FoundationError("idempotency", "The same compute idempotency key names a different request.")
      }
      return { duplicate: true, job: clone(prior) }
    }
    const queued = this.queuedCounts.get(input.tenantId) ?? 0
    if (queued >= quota.maxQueued) throw new FoundationError("backpressure", "The tenant compute queue is at its configured bound.", 429)
    const payloadBytes = Buffer.byteLength(JSON.stringify(input.payload), "utf8")
    if (payloadBytes > quota.maxPayloadBytes) throw new FoundationError("payload-limit", "The compute payload exceeds the tenant limit.", 413)
    const priority = input.priority ?? 0
    if (!Number.isInteger(priority) || priority < -100 || priority > 100) throw new FoundationError("priority", "Compute priority must be an integer from -100 to 100.")
    const maxAttempts = positiveInteger(input.maxAttempts ?? 3, "maximum attempts")
    const job: ComputeJob = {
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      contractId: input.contractId,
      contractVersion: input.contractVersion,
      idempotencyKey: input.idempotencyKey,
      inputDigest: input.inputDigest.toLowerCase(),
      parameterDigest: hashCanonical(input.parameters),
      inputObservationIds: [...new Set(input.inputObservationIds)],
      payload: clone(input.payload),
      payloadBytes,
      priority,
      state: "queued",
      attempt: 0,
      maxAttempts,
      availableAt: now,
      leaseOwner: null,
      leaseToken: null,
      leaseUntil: null,
      outputDigest: null,
      outputObservationIds: [],
      outputArtifactIds: [],
      outputAdmission: "UNADMITTED",
      errorCode: null,
      errorDetail: null,
      createdAt: now,
      updatedAt: now,
    }
    if (this.records.has(job.id)) throw new FoundationError("compute-job", `Compute job ${job.id} already exists.`)
    this.records.set(job.id, job)
    this.idempotency.set(key, job.id)
    this.adjust(this.queuedCounts, job.tenantId, 1)
    return { duplicate: false, job: clone(job) }
  }

  lease(workerId: string): ComputeJob | null {
    if (!workerId) throw new FoundationError("worker", "A compute lease needs a worker ID.")
    this.recoverExpired()
    const now = this.clock()
    const candidates = this.jobs()
      .filter((job) => (job.state === "queued" || job.state === "retry") && Date.parse(job.availableAt) <= now.getTime())
      .filter((job) => this.active(job.tenantId) < this.quota(job.tenantId).maxActive)
      .sort((left, right) => right.priority - left.priority || Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id))
    const job = candidates[0]
    if (!job) return null
    const updated: ComputeJob = {
      ...job,
      state: "leased",
      attempt: job.attempt + 1,
      leaseOwner: workerId,
      leaseToken: randomUUID(),
      leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    }
    this.records.set(job.id, updated)
    this.adjust(this.queuedCounts, job.tenantId, -1)
    this.adjust(this.activeCounts, job.tenantId, 1)
    return clone(updated)
  }

  heartbeat(jobId: string, workerId: string, leaseToken: string): ComputeJob {
    const job = this.ownedLease(jobId, workerId, leaseToken)
    const now = this.clock()
    const updated = { ...job, leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(), updatedAt: now.toISOString() }
    this.records.set(jobId, updated)
    return clone(updated)
  }

  complete(jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }): ComputeJob {
    const job = this.ownedLease(jobId, workerId, leaseToken)
    if (!/^[a-f0-9]{64}$/i.test(output.digest)) throw new FoundationError("compute-output", "A compute result needs a SHA-256 digest and typed output lineage.")
    const typed = normalizeComputeOutputIds(output.observationIds, output.artifactIds)
    const now = this.clock().toISOString()
    const updated: ComputeJob = {
      ...job,
      state: "succeeded",
      leaseOwner: null,
      leaseToken: null,
      leaseUntil: null,
      outputDigest: output.digest.toLowerCase(),
      outputObservationIds: typed.observationIds,
      outputArtifactIds: typed.artifactIds,
      outputAdmission: "UNADMITTED",
      errorCode: null,
      errorDetail: null,
      updatedAt: now,
    }
    this.records.set(jobId, updated)
    this.adjust(this.activeCounts, job.tenantId, -1)
    const eventId = `${jobId}:completed`
    this.outbox.set(eventId, {
      id: eventId,
      tenantId: job.tenantId,
      jobId,
      topic: "compute.completed",
      payload: { jobId, outputDigest: updated.outputDigest, outputObservationIds: updated.outputObservationIds, outputArtifactIds: updated.outputArtifactIds, admission: "UNADMITTED" },
      leaseToken: null,
      publishedAt: null,
      attempts: 0,
    })
    return clone(updated)
  }

  fail(jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string }): ComputeJob {
    const job = this.ownedLease(jobId, workerId, leaseToken)
    if (!error.code || !error.detail) throw new FoundationError("compute-error", "A failed compute attempt needs a code and detail.")
    const now = this.clock()
    const dead = job.attempt >= job.maxAttempts
    const updated: ComputeJob = {
      ...job,
      state: dead ? "dead-letter" : "retry",
      availableAt: dead ? job.availableAt : new Date(now.getTime() + this.retryDelay(job.attempt)).toISOString(),
      leaseOwner: null,
      leaseToken: null,
      leaseUntil: null,
      errorCode: error.code,
      errorDetail: error.detail,
      updatedAt: now.toISOString(),
    }
    this.records.set(jobId, updated)
    this.adjust(this.activeCounts, job.tenantId, -1)
    if (!dead) this.adjust(this.queuedCounts, job.tenantId, 1)
    if (dead) this.deadLetter(updated)
    return clone(updated)
  }

  recoverExpired(): ComputeJob[] {
    const now = this.clock()
    const recovered: ComputeJob[] = []
    for (const job of this.records.values()) {
      if (job.state !== "leased" || !job.leaseUntil || Date.parse(job.leaseUntil) > now.getTime()) continue
      const dead = job.attempt >= job.maxAttempts
      const updated: ComputeJob = {
        ...job,
        state: dead ? "dead-letter" : "retry",
        availableAt: dead ? job.availableAt : now.toISOString(),
        leaseOwner: null,
        leaseToken: null,
        leaseUntil: null,
        errorCode: "lease-expired",
        errorDetail: "The worker lease expired before completion.",
        updatedAt: now.toISOString(),
      }
      this.records.set(job.id, updated)
      this.adjust(this.activeCounts, job.tenantId, -1)
      if (!dead) this.adjust(this.queuedCounts, job.tenantId, 1)
      if (dead) this.deadLetter(updated)
      recovered.push(clone(updated))
    }
    return recovered
  }

  cancel(jobId: string): ComputeJob {
    const job = this.job(jobId)
    if (job.state === "succeeded" || job.state === "dead-letter") throw new FoundationError("compute-terminal", "A terminal compute job cannot be cancelled.")
    const updated = { ...job, state: "cancelled" as const, leaseOwner: null, leaseToken: null, leaseUntil: null, updatedAt: this.clock().toISOString() }
    this.records.set(jobId, updated)
    if (job.state === "queued" || job.state === "retry") this.adjust(this.queuedCounts, job.tenantId, -1)
    if (job.state === "leased") this.adjust(this.activeCounts, job.tenantId, -1)
    return clone(updated)
  }

  publishOutbox(eventId: string): ComputeOutboxEvent {
    const event = this.outbox.get(eventId)
    if (!event) throw new FoundationError("outbox", `Outbox event ${eventId} does not exist.`)
    if (event.publishedAt) return clone(event)
    const updated = { ...event, attempts: event.attempts + 1, publishedAt: this.clock().toISOString() }
    this.outbox.set(eventId, updated)
    return clone(updated)
  }

  pendingOutbox(limit = 100): ComputeOutboxEvent[] {
    return [...this.outbox.values()].filter((event) => event.publishedAt == null).slice(0, positiveInteger(limit, "outbox limit")).map((event) => clone(event))
  }

  job(id: string): ComputeJob {
    const job = this.records.get(id)
    if (!job) throw new FoundationError("compute-job", `Compute job ${id} does not exist.`)
    return clone(job)
  }

  jobs(tenantId?: string): ComputeJob[] {
    return [...this.records.values()].filter((job) => tenantId == null || job.tenantId === tenantId).map((job) => clone(job))
  }

  private quota(tenantId: string): TenantQuota {
    const quota = this.quotas.get(tenantId)
    if (!quota) throw new FoundationError("tenant-quota", `Tenant ${tenantId} has no compute quota.`)
    return quota
  }

  private active(tenantId: string): number {
    return this.activeCounts.get(tenantId) ?? 0
  }

  private adjust(counts: Map<string, number>, tenantId: string, delta: number): void {
    const value = (counts.get(tenantId) ?? 0) + delta
    if (value < 0) throw new FoundationError("compute-state", `Compute state counter underflow for ${tenantId}.`)
    if (value === 0) counts.delete(tenantId)
    else counts.set(tenantId, value)
  }

  private ownedLease(jobId: string, workerId: string, leaseToken: string): ComputeJob {
    const job = this.job(jobId)
    if (!leaseToken || job.state !== "leased" || job.leaseOwner !== workerId || job.leaseToken !== leaseToken || !job.leaseUntil || Date.parse(job.leaseUntil) <= this.clock().getTime()) {
      throw new FoundationError("compute-lease", "The worker does not hold an active lease for this compute job.", 409)
    }
    return job
  }

  private retryDelay(attempt: number): number {
    return Math.min(60_000, this.retryBaseMs * (2 ** Math.max(0, attempt - 1)))
  }

  private deadLetter(job: ComputeJob) {
    const eventId = `${job.id}:dead-letter`
    if (this.outbox.has(eventId)) return
    this.outbox.set(eventId, {
      id: eventId,
      tenantId: job.tenantId,
      jobId: job.id,
      topic: "compute.dead-letter",
      payload: { jobId: job.id, errorCode: job.errorCode, attempts: job.attempt },
      leaseToken: null,
      publishedAt: null,
      attempts: 0,
    })
  }
}

export function normalizeComputeOutputIds(observationValues: readonly string[], artifactValues: readonly string[]): { observationIds: string[]; artifactIds: string[] } {
  if (!Array.isArray(observationValues) || !Array.isArray(artifactValues) || observationValues.length + artifactValues.length < 1
    || observationValues.length + artifactValues.length > 1_000) {
    throw new FoundationError("compute-output", "A compute result must name from 1 through 1,000 typed outputs.")
  }
  const valid = (id: unknown): id is string => typeof id === "string" && id.trim() === id && id.length > 0 && id.length <= 512 && !/[\u0000-\u001f\u007f]/.test(id)
  if (observationValues.some((id) => !valid(id)) || artifactValues.some((id) => !valid(id))) {
    throw new FoundationError("compute-output", "Compute output identities must be bounded strings.")
  }
  const observationIds = [...new Set(observationValues)]
  const artifactIds = [...new Set(artifactValues)]
  const observations = new Set(observationIds)
  if (artifactIds.some((id) => observations.has(id))) {
    throw new FoundationError("compute-output", "One output identity cannot be both an observation and an artifact.")
  }
  return { observationIds, artifactIds }
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) throw new FoundationError("scale-config", `${label} must be a positive integer.`)
  return value
}

function clone<T>(value: T): T {
  return structuredClone(value)
}
