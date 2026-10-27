import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { isFoundationError, type Clock } from "../src/foundation/canonical"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { SCALE_CONTRACT_VERSION, TransformationRegistry, type TransformationSpec } from "../src/scaling/contracts"
import { PostgresComputeStore, SCALE_SCHEMA_SQL, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

function transformation(overrides: Partial<TransformationSpec> = {}): TransformationSpec {
  return {
    contract: "scale.transformation",
    contractVersion: SCALE_CONTRACT_VERSION,
    id: "projection.corridor-delay.julia",
    version: "projection.corridor-delay.julia.v1",
    runtime: "julia",
    entrypoint: "julia/corridor_delay.jl",
    sourceDigest: "a".repeat(64),
    imageDigest: null,
    deployment: "local-rehearsal",
    inputSchema: "corridor-delay.request.v1",
    outputSchema: "decision.observation.v2",
    acceptsPartial: true,
    preserves: ["source-lineage", "partiality", "linear-reference-frame"],
    invalidWhen: ["insufficient-observed-support", "lineage-missing"],
    libraries: { Interpolations: "0.16.3", Julia: "1.13.2" },
    deterministic: true,
    cacheable: true,
    network: "none",
    resources: { cpuMillis: 1000, memoryMiB: 512, gpuCount: 0, timeoutMs: 30_000, maxConcurrency: 2 },
    outputAdmission: "UNADMITTED",
    ...overrides,
  }
}

type QueueInput = Parameters<ReferenceComputeQueue["enqueue"]>[0]

function input(idempotencyKey: string, overrides: Partial<QueueInput> = {}): QueueInput {
  return {
    id: `job-${idempotencyKey}`,
    tenantId: "tenant-a",
    contractId: "projection.corridor-delay.julia",
    contractVersion: "projection.corridor-delay.julia.v1",
    idempotencyKey,
    inputDigest: "b".repeat(64),
    parameters: { seed: 1701, threshold: 0.75 },
    inputObservationIds: ["obs-1", "obs-partial"],
    payload: { corridor: "yard-a", partial: true },
    ...overrides,
  }
}

test("the transformation registry makes versions immutable and keeps workers unadmitted", () => {
  const registry = new TransformationRegistry()
  const first = registry.register(transformation())
  const duplicate = registry.register(transformation())

  assert.equal(first.duplicate, false)
  assert.equal(duplicate.duplicate, true)
  assert.equal(first.spec.productionReady, false)
  assert.equal(first.spec.outputAdmission, "UNADMITTED")
  assert.match(first.spec.specDigest, /^[a-f0-9]{64}$/)
  assert.throws(
    () => registry.register(transformation({ entrypoint: "julia/changed.jl" })),
    (error: unknown) => isFoundationError(error) && error.code === "transformation-version-conflict",
  )
  assert.throws(
    () => registry.register(transformation({ id: "projection.random", deterministic: false, cacheable: true })),
    (error: unknown) => isFoundationError(error) && error.code === "transformation-cache",
  )
})

test("the scaling catalog pins every implemented compute runtime by source digest", () => {
  const catalog = scalingTransformationCatalog(repoRoot)
  assert.deepEqual(catalog.map((item) => item.runtime).sort(), ["julia", "node", "node", "node", "node", "node", "python", "rust"])
  assert.equal(catalog.every((item) => /^[a-f0-9]{64}$/.test(item.sourceDigest)), true)
  assert.equal(catalog.every((item) => item.outputAdmission === "UNADMITTED" && item.deployment === "local-rehearsal"), true)
  const registry = new TransformationRegistry()
  for (const spec of catalog) registry.register(spec)
  assert.equal(registry.list().length, 8)
})

test("schema 0004 keeps exact-action reviews in a tenant-scoped reviewer role", () => {
  assert.equal(SCALE_SCHEMA_VERSION, "0004")
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_proposal/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_review/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_review_revocation/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.read_receipt/)
  assert.match(SCALE_SCHEMA_SQL, /FOREIGN KEY \(action_digest, tenant_id\)/)
  assert.match(SCALE_SCHEMA_SQL, /FOREIGN KEY \(review_seq, tenant_id\)/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE POLICY action_review_isolation/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT SELECT ON scale_runtime\.action_review TO pilot_api/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*INSERT[^;]*action_review[^;]*TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT INSERT ON scale_runtime\.action_review, scale_runtime\.action_review_revocation TO pilot_reviewer/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT SELECT, INSERT ON scale_runtime\.tenant_quota, scale_runtime\.compute_job, scale_runtime\.audit_log, scale_runtime\.action_proposal TO pilot_api/)
  assert.doesNotMatch(fs.readFileSync(path.join(repoRoot, "src/scaling/postgres.ts"), "utf8"), /FOR SHARE/, "The insert-only reviewer must not require table UPDATE privilege merely to validate foreign-key parents.")
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*ALL TABLES[^;]*TO pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON scale_runtime\.action_proposal, scale_runtime\.action_review FROM pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON scale_runtime\.action_proposal, scale_runtime\.action_review FROM pilot_metrics/)
})

test("the reference queue enforces quota, lease, retry, lineage, and outbox boundaries", () => {
  let now = new Date("2026-10-26T14:00:00.000Z")
  const clock: Clock = () => new Date(now)
  const registry = new TransformationRegistry()
  registry.register(transformation())
  const queue = new ReferenceComputeQueue({ registry, clock, leaseMs: 1_000, retryBaseMs: 500 })
  queue.setQuota({ tenantId: "tenant-a", maxQueued: 2, maxActive: 1, maxPayloadBytes: 512 })

  const first = queue.enqueue(input("job-1"))
  const duplicate = queue.enqueue(input("job-1"))
  const second = queue.enqueue(input("job-2", { inputDigest: "c".repeat(64) }))
  assert.equal(first.duplicate, false)
  assert.equal(duplicate.duplicate, true)
  assert.equal(second.job.state, "queued")
  assert.throws(
    () => queue.enqueue(input("job-3", { inputDigest: "d".repeat(64) })),
    (error: unknown) => isFoundationError(error) && error.code === "backpressure",
  )

  const leased = queue.lease("worker-a")!
  assert.equal(leased.id, first.job.id)
  assert.equal(queue.lease("worker-b"), null)
  now = new Date(now.getTime() + 500)
  assert.equal(queue.heartbeat(leased.id, "worker-a").leaseOwner, "worker-a")
  const completed = queue.complete(leased.id, "worker-a", { digest: "e".repeat(64), observationIds: ["obs-output-1"] })
  assert.equal(completed.outputAdmission, "UNADMITTED")
  assert.deepEqual(completed.inputObservationIds, ["obs-1", "obs-partial"])
  assert.equal(queue.pendingOutbox()[0]?.topic, "compute.completed")
  assert.equal(queue.publishOutbox(`${leased.id}:completed`).publishedAt != null, true)

  const retryLease = queue.lease("worker-b")!
  const retry = queue.fail(retryLease.id, "worker-b", { code: "kernel-timeout", detail: "Julia exceeded its declared timeout." })
  assert.equal(retry.state, "retry")
  assert.equal(queue.lease("worker-c"), null)
  now = new Date(now.getTime() + 500)
  const finalLease = queue.lease("worker-c")!
  assert.equal(finalLease.attempt, 2)
  now = new Date(now.getTime() + 1_001)
  const recovered = queue.recoverExpired()
  assert.equal(recovered[0]?.state, "retry")
  const thirdLease = queue.lease("worker-d")!
  now = new Date(now.getTime() + 1_001)
  assert.equal(queue.recoverExpired()[0]?.state, "dead-letter")
  assert.equal(queue.pendingOutbox().some((event) => event.id === `${thirdLease.id}:dead-letter`), true)
})

test("the compute worker dispatches only registered transformations and cannot self-admit", async () => {
  const registry = new TransformationRegistry()
  registry.register(transformation())
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId: "tenant-a", maxQueued: 4, maxActive: 1, maxPayloadBytes: 1024 })
  const first = queue.enqueue(input("worker-job-1"))
  const worker = new ComputeWorker(queue, registry, "worker-julia-1")
  worker.register("projection.corridor-delay.julia", "projection.corridor-delay.julia.v1", async ({ job, spec }) => ({
    digest: "f".repeat(64),
    observationIds: [`obs-output-${spec.runtime}-${job.id}`],
  }))

  const result = await worker.runOnce()
  assert.equal(result.status, "succeeded")
  if (result.status !== "succeeded") assert.fail("Expected a successful transformation.")
  assert.equal(result.job.id, first.job.id)
  assert.equal(result.job.outputAdmission, "UNADMITTED")

  queue.enqueue(input("worker-job-2", { inputDigest: "c".repeat(64) }))
  const missingHandler = new ComputeWorker(queue, registry, "worker-empty")
  const failed = await missingHandler.runOnce()
  if (failed.status === "idle") assert.fail("Expected a failed transformation attempt.")
  assert.equal(failed.status, "retry")
  assert.equal(failed.job.errorCode, "worker-handler-missing")
})

test("PostgreSQL persists compute leases, idempotency, lineage, cache, and outbox", { skip: !process.env.CLOSURE_PG_URL }, async () => {
  const store = new PostgresComputeStore(process.env.CLOSURE_PG_URL!)
  try {
    await store.resetForRehearsal()
    await store.registerTransformation(transformation())
    await store.setQuota({ tenantId: "tenant-a", maxQueued: 3, maxActive: 2, maxPayloadBytes: 4096 })
    await store.setBudget("tenant-a", 10_000)
    const start = new Date("2026-10-26T14:00:00.000Z")
    const proposal = {
      actionDigest: "9".repeat(64),
      tenantId: "tenant-a",
      actionType: "shadow.evaluate",
      resource: "shadow/pg-run-1",
      scope: "corridor:huron-south/commodity:PE-HD-4360",
      purpose: "evaluate-held-shadow-opportunity",
      inputDigest: "8".repeat(64),
      requestedBy: "operator-1",
      payload: { operationalDecision: "HELD" },
      at: start,
    }
    assert.equal((await store.recordActionProposal(proposal)).duplicate, false)
    assert.equal((await store.recordActionProposal(proposal)).duplicate, true)
    const reviewExpiry = new Date(start.getTime() + 86_400_000)
    const reviews = []
    for (const [index, kind] of (["source-rights", "security-review", "recovery-exercise", "operations-readiness"] as const).entries()) {
      reviews.push(await store.recordActionReview({
        tenantId: "tenant-a",
        actionDigest: proposal.actionDigest,
        kind,
        decision: "APPROVED",
        approvedBy: `owner-${kind}`,
        approverRole: "pilot:review",
        evidenceDigest: String(index + 1).repeat(64),
        reviewedAt: new Date(start.getTime() + 10 + index),
        expiresAt: reviewExpiry,
      }))
    }
    assert.equal((await store.actionReviewStatus("tenant-a", proposal.actionDigest, new Date(start.getTime() + 100))).ready, true)
    const refusal = await store.recordActionReview({
      tenantId: "tenant-a",
      actionDigest: proposal.actionDigest,
      kind: "security-review",
      decision: "REFUSED",
      approvedBy: "security-owner",
      approverRole: "pilot:review",
      evidenceDigest: "f".repeat(64),
      reviewedAt: new Date(start.getTime() + 101),
      expiresAt: reviewExpiry,
    })
    const refused = await store.actionReviewStatus("tenant-a", proposal.actionDigest, new Date(start.getTime() + 102))
    assert.equal(refused.ready, false)
    assert.deepEqual(refused.refused, ["security-review"])
    assert.equal((await store.revokeActionReview({ tenantId: "tenant-a", reviewSeq: refusal.seq, revokedBy: "security-owner", reason: "Superseded test refusal.", at: new Date(start.getTime() + 103) })).duplicate, false)
    assert.equal((await store.actionReviewStatus("tenant-a", proposal.actionDigest, new Date(start.getTime() + 104))).ready, true)
    const receiptA = await store.recordReadReceipt({ tenantId: "tenant-a", subject: "reviewer-1", surface: "api", purpose: "review-action-status", resource: `actions/${proposal.actionDigest}`, decision: "ALLOWED", resultDigest: "a".repeat(64), resultCount: reviews.length, at: new Date(start.getTime() + 105) })
    const receiptB = await store.recordReadReceipt({ tenantId: "tenant-a", subject: "reviewer-1", surface: "api", purpose: "review-action-status", resource: `actions/${proposal.actionDigest}`, decision: "ALLOWED", resultDigest: "b".repeat(64), resultCount: reviews.length, at: new Date(start.getTime() + 106) })
    assert.notEqual(receiptA.receiptHash, receiptB.receiptHash)
    const receiptRows = await store.pool.query<{ previous_hash: string; receipt_hash: string }>("SELECT previous_hash, receipt_hash FROM scale_runtime.read_receipt ORDER BY seq")
    assert.equal(receiptRows.rows[0]?.previous_hash, "0".repeat(64))
    assert.equal(receiptRows.rows[1]?.previous_hash, receiptRows.rows[0]?.receipt_hash)
    const first = await store.enqueue({ ...input("pg-job-1"), id: "pg-job-1", now: start })
    const duplicate = await store.enqueue({ ...input("pg-job-1"), id: "ignored", now: start })
    const second = await store.enqueue({ ...input("pg-job-2", { inputDigest: "c".repeat(64) }), id: "pg-job-2", now: start })
    assert.equal(first.duplicate, false)
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.job.id, "pg-job-1")
    assert.equal(second.duplicate, false)

    const [leaseA, leaseB] = await Promise.all([
      store.lease("pg-worker-a", { now: start, leaseMs: 1_000 }),
      store.lease("pg-worker-b", { now: start, leaseMs: 1_000 }),
    ])
    assert.deepEqual(new Set([leaseA?.id, leaseB?.id]), new Set(["pg-job-1", "pg-job-2"]))
    const completedLease = leaseA!
    const failedLease = leaseB!
    const completed = await store.complete(completedLease.id, completedLease.leaseOwner!, {
      digest: "e".repeat(64),
      observationIds: ["obs-pg-output"],
      now: new Date(start.getTime() + 100),
    })
    assert.equal(completed.outputAdmission, "UNADMITTED")
    await store.recordCost({ tenantId: "tenant-a", jobId: completed.id, runtime: "julia", estimatedMicrousd: 100, actualMicrousd: 80 })
    await store.recordCost({ tenantId: "tenant-a", jobId: completed.id, runtime: "julia", estimatedMicrousd: 100 })
    const cost = await store.pool.query<{ charged: string }>("SELECT COALESCE(actual_microusd, estimated_microusd)::text AS charged FROM scale_runtime.compute_cost WHERE job_id = $1", [completed.id])
    assert.equal(cost.rows[0]?.charged, "80")
    const audit = await store.recordAudit({ tenantId: "tenant-a", actorId: "pg-worker-a", serviceId: "pg-worker-a", action: "compute.execute", resource: completed.id, outcome: "succeeded", detail: { admission: "UNADMITTED" }, at: new Date(start.getTime() + 110) })
    assert.match(audit.eventHash, /^[a-f0-9]{64}$/)
    const retry = await store.fail(failedLease.id, failedLease.leaseOwner!, {
      code: "kernel-timeout",
      detail: "The bounded worker timed out.",
      now: new Date(start.getTime() + 100),
      retryBaseMs: 100,
    })
    assert.equal(retry.state, "retry")
    const retryLease = await store.lease("pg-worker-c", { now: new Date(start.getTime() + 200), leaseMs: 1_000 })
    assert.equal(retryLease?.id, failedLease.id)

    const events = await store.leaseOutbox("publisher-a", { now: new Date(start.getTime() + 200), limit: 10 })
    assert.equal(events.length, 1)
    assert.equal(events[0].topic, "compute.completed")
    const published = await store.markPublished(events[0].id, "publisher-a", new Date(start.getTime() + 300))
    assert.equal(published.publishedAt != null, true)
    assert.equal((await store.stateCounts()).succeeded, 1)
    const cache = await store.pool.query<{ tenant_id: string }>("SELECT tenant_id FROM scale_runtime.transformation_cache")
    assert.deepEqual(cache.rows.map((row) => row.tenant_id), ["tenant-a"])
    const policies = await store.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM pg_policies WHERE schemaname = 'scale_runtime'")
    assert.equal(Number(policies.rows[0]?.count), 12)
    const versions = await store.pool.query<{ version: string }>("SELECT version FROM scale_runtime.schema_version ORDER BY version")
    assert.deepEqual(versions.rows.map((row) => row.version), ["0004"])
  } finally {
    await store.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE")
    await store.close()
  }
})
