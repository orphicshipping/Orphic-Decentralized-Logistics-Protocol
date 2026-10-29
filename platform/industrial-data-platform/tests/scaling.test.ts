import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { Pool } from "pg"

import { canonical, hashCanonical, isFoundationError, sha256, type Clock } from "../src/foundation/canonical"
import { estimateMaximumCostMicrousd } from "../src/pilot/cost-control"
import { createRetainedDecisionEnvelope } from "../src/pilot/governed-compute"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { SCALE_CONTRACT_VERSION, TransformationRegistry, type TransformationSpec } from "../src/scaling/contracts"
import { PostgresComputeStore, SCALE_SCHEMA, SCALE_SCHEMA_SQL, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { ReferenceComputeQueue, type ComputeJobState } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"

const SCALE_SCHEMA_0004_SQL = fs.readFileSync(path.join(repoRoot, "tests/fixtures/scale-runtime-0004.sql"), "utf8")
const WORKER_ROLES = ["pilot_worker_node", "pilot_worker_python", "pilot_worker_rust", "pilot_worker_julia"] as const
const JULIA_WORKER_SERVICE = "pilot-worker-julia"
const NODE_WORKER_SERVICE = "pilot-worker-node"
const OUTBOX_PUBLISHER_SERVICE = "pilot-outbox"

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

function immutableBindingTransformation(overrides: Partial<TransformationSpec> = {}): TransformationSpec {
  return transformation({
    id: "binding.node",
    version: "binding.node.v1",
    runtime: "node",
    imageDigest: `sha256:${"1".repeat(64)}`,
    deployment: "immutable-image",
    ...overrides,
  })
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

test("worker startup binds immutable local transformations to exact stored contracts", async () => {
  const local = new TransformationRegistry().register(immutableBindingTransformation()).spec
  let rows: Record<string, unknown>[] = []
  const store = new PostgresComputeStore({ query: async () => ({ rows }) } as never)
  const storedRow = (overrides: Record<string, unknown> = {}) => ({
    contract_id: local.id,
    contract_version: local.version,
    spec_digest: local.specDigest,
    runtime: local.runtime,
    deterministic: local.deterministic,
    cacheable: local.cacheable,
    max_concurrency: local.resources.maxConcurrency,
    spec: structuredClone(local),
    ...overrides,
  })
  const rejectsBinding = (message: RegExp) => assert.rejects(
    store.assertWorkerTransformationCatalog([local]),
    (error: unknown) => isFoundationError(error)
      && error.code === "worker-catalog-binding"
      && error.http === 503
      && message.test(error.message),
  )

  rows = [storedRow()]
  await store.assertWorkerTransformationCatalog([local])
  rows = []
  await rejectsBinding(/is missing/)
  rows = [storedRow({ spec_digest: "2".repeat(64) })]
  await rejectsBinding(/different spec digest/)
  rows = [storedRow({ runtime: "python" })]
  await rejectsBinding(/different runtime/)
  rows = [storedRow({ max_concurrency: local.resources.maxConcurrency + 1 })]
  await rejectsBinding(/different scheduler or cache controls/)
  rows = [storedRow({ spec: { ...local, sourceDigest: "4".repeat(64) } })]
  await rejectsBinding(/different stored specification/)
  rows = [storedRow({ spec: { ...local, imageDigest: `sha256:${"3".repeat(64)}` } })]
  await rejectsBinding(/different image digest/)
})

test("worker contract authorization refuses local-rehearsal specifications", async () => {
  const local = new TransformationRegistry().register(transformation()).spec
  const store = new PostgresComputeStore({ query: async () => ({ rows: [] }) } as never)
  await assert.rejects(
    store.replaceWorkerContractBindings([local]),
    (error: unknown) => isFoundationError(error)
      && error.code === "worker-catalog-binding"
      && /immutable production image/.test(error.message),
  )
  const forged = {
    ...local,
    deployment: "immutable-image" as const,
    imageDigest: `sha256:${"8".repeat(64)}`,
    productionReady: true,
  }
  await assert.rejects(
    store.replaceWorkerContractBindings([forged]),
    (error: unknown) => isFoundationError(error)
      && error.code === "worker-catalog-binding"
      && /immutable production image/.test(error.message),
    "Mutating derived readiness fields without recomputing the specification digest must not authorize a local contract.",
  )
})

test("the scaling catalog pins every implemented compute runtime by source digest", () => {
  const catalog = scalingTransformationCatalog(repoRoot)
  assert.deepEqual(catalog.map((item) => item.runtime).sort(), ["julia", "julia", ...Array<string>(114).fill("node"), "python", "rust"])
  assert.equal(catalog.every((item) => /^[a-f0-9]{64}$/.test(item.sourceDigest)), true)
  assert.equal(catalog.every((item) => item.outputAdmission === "UNADMITTED" && item.deployment === "local-rehearsal"), true)
  const registry = new TransformationRegistry()
  for (const spec of catalog) registry.register(spec)
  assert.equal(registry.list().length, 118)
})

test("schema 0014 retains typed lineage, temporal history and governed product custody and keeps exact-action reviews in a tenant-scoped reviewer role", () => {
  assert.equal(SCALE_SCHEMA_VERSION, "0014")
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_proposal/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_review/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.action_review_revocation/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.read_receipt/)
  assert.match(SCALE_SCHEMA_SQL, /FOREIGN KEY \(action_digest, tenant_id\)/)
  assert.match(SCALE_SCHEMA_SQL, /FOREIGN KEY \(review_seq, tenant_id\)/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE POLICY action_review_isolation/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.compute_artifact_lineage/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.worker_principal/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS scale_runtime\.worker_contract_binding/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE POLICY worker_contract_binding_session/)
  assert.match(SCALE_SCHEMA_SQL, /output_artifact_ids text\[\]/)
  assert.match(SCALE_SCHEMA_SQL, /lease_token text/)
  assert.match(SCALE_SCHEMA_SQL, /input_ready boolean NOT NULL DEFAULT true/)
  assert.match(SCALE_SCHEMA_SQL, /CONSTRAINT compute_job_lease_identity_check/)
  assert.match(SCALE_SCHEMA_SQL, /CONSTRAINT compute_job_input_ready_contract_check/)
  assert.match(SCALE_SCHEMA_SQL, /Cannot add retained-input readiness while legacy settlement jobs are nonterminal/)
  assert.match(SCALE_SCHEMA_SQL, /\('spatial\.rtree', 'spatial\.rtree\.v1'\)/)
  assert.match(SCALE_SCHEMA_SQL, /\('cost\.volume-breakpoint', 'cost\.volume-breakpoint\.v1'\)/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT SELECT ON scale_runtime\.compute_job TO pilot_api/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*(?:INSERT|UPDATE|DELETE)[^;]*TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT SELECT ON scale_runtime\.action_proposal, scale_runtime\.action_review, scale_runtime\.action_review_revocation TO pilot_reviewer/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*(?:INSERT|UPDATE|DELETE)[^;]*TO pilot_reviewer/)
  for (const capability of [
    "api_enqueue_compute_job_v1", "api_activate_retained_compute_job_v1", "api_record_action_proposal_v1", "api_append_audit_v1",
    "record_read_receipt_v1", "reviewer_record_action_review_v1", "reviewer_revoke_action_review_v1",
  ]) {
    assert.match(SCALE_SCHEMA_SQL, new RegExp(`CREATE OR REPLACE FUNCTION scale_runtime\\.${capability}\\([\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = pg_catalog`))
  }
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.api_enqueue_compute_job_v1\([^;]+ TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.api_activate_retained_compute_job_v1\([^;]+ TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.api_record_action_proposal_v1\([^;]+ TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.api_append_audit_v1\([^;]+ TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.record_read_receipt_v1\([^;]+ TO pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.reviewer_record_action_review_v1\([^;]+ TO pilot_reviewer/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.reviewer_revoke_action_review_v1\([^;]+ TO pilot_reviewer/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL TABLES IN SCHEMA scale_runtime FROM pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL SEQUENCES IN SCHEMA scale_runtime FROM pilot_api/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL TABLES IN SCHEMA scale_runtime FROM pilot_reviewer/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL SEQUENCES IN SCHEMA scale_runtime FROM pilot_reviewer/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON SCHEMA scale_runtime FROM PUBLIC/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL TABLES IN SCHEMA scale_runtime FROM PUBLIC/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL FUNCTIONS IN SCHEMA scale_runtime FROM PUBLIC/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL SEQUENCES IN SCHEMA scale_runtime FROM PUBLIC/)
  assert.match(SCALE_SCHEMA_SQL, /LOCK TABLE scale_runtime\.worker_contract_binding IN ROW SHARE MODE/)
  assert.match(SCALE_SCHEMA_SQL, /DO \$ownership_guard\$[\s\S]*?Every scale_runtime object must be owned by the authenticated installer role/)
  assert.match(SCALE_SCHEMA_SQL, /Runtime service roles cannot install or own scale_runtime/)
  assert.doesNotMatch(fs.readFileSync(path.join(repoRoot, "src/scaling/postgres.ts"), "utf8"), /FOR SHARE/, "The insert-only reviewer must not require table UPDATE privilege merely to validate foreign-key parents.")
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*ALL TABLES[^;]*TO pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON\s+scale_runtime\.transformation_contract,[\s\S]*?scale_runtime\.audit_log\s+FROM pilot_worker;/)
  assert.match(SCALE_SCHEMA_SQL, /ALTER ROLE pilot_worker NOLOGIN[\s\S]*?NOBYPASSRLS/)
  assert.match(SCALE_SCHEMA_SQL, /'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia'/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT SELECT ON scale_runtime\.transformation_contract, scale_runtime\.worker_contract_binding TO %I/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*SELECT[^;]*scale_runtime\.compute_job[^;]*TO pilot_worker/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*UPDATE[^;]*scale_runtime\.compute_job[^;]*TO pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /SECURITY DEFINER\s+SET search_path = pg_catalog/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.worker_complete_job_v1\(text, text, text, text, text\[\], text\[\]\) FROM PUBLIC;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.worker_complete_job_v1\(text, text, text, text, text\[\], text\[\]\) FROM pilot_worker;/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.worker_complete_with_audit_v1\(text, text, text, text, text\[\], text\[\], text, text, text\) TO %I/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.worker_fail_with_audit_v1\(text, text, text, text, text, integer, text, text\) TO %I/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*(?:SELECT|INSERT|UPDATE)[^;]*scale_runtime\.compute_cost[^;]*TO pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.worker_record_cost_v1\(text, text, integer, text, text, text, bigint, bigint\) TO %I/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*(?:SELECT|INSERT|UPDATE|DELETE)[^;]*scale_runtime\.audit_log[^;]*TO pilot_worker/)
  for (const table of ["transformation_contract", "tenant_quota", "tenant_budget"]) {
    assert.doesNotMatch(SCALE_SCHEMA_SQL, new RegExp(`GRANT[^;]*(?:INSERT|UPDATE)[^;]*scale_runtime\\.${table}[^;]*TO pilot_worker`))
  }
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON scale_runtime\.compute_outbox, scale_runtime\.tenant_quota, scale_runtime\.audit_log FROM pilot_publisher;/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*SELECT[^;]*scale_runtime\.compute_outbox[^;]*TO pilot_publisher/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*(?:SELECT|INSERT|UPDATE|DELETE)[^;]*scale_runtime\.audit_log[^;]*TO pilot_publisher/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.lease_compute_outbox\(text, bigint, integer\) FROM PUBLIC;/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.lease_compute_outbox\(text, bigint, integer\) TO pilot_publisher;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.mark_compute_outbox_published\(text, text, text\) FROM pilot_publisher;/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.publisher_mark_with_audit_v1\(text, text, text, text, boolean\) TO pilot_publisher;/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*scale_runtime\.tenant_quota[^;]*TO pilot_publisher/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*INSERT[^;]*scale_runtime\.compute_outbox[^;]*TO pilot_publisher/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*UPDATE[^;]*scale_runtime\.audit_log[^;]*TO pilot_publisher/)
  const isolationVerifier = fs.readFileSync(path.join(repoRoot, "scripts/verify-pilot-isolation.sh"), "utf8")
  assert.match(isolationVerifier, /pilot\.tenant-isolation\.v5/)
  assert.match(isolationVerifier, /pilot_worker_node/)
  assert.match(isolationVerifier, /verify-pilot-postgres-restore\.sh[^\n]*--emit-validation-sql/)
  assert.match(isolationVerifier, /--command "\$\{capability_sql\}" >\/dev\/null/)
  assert.match(isolationVerifier, /has_table_privilege\(runtime_role,c\.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'\)/)
  assert.doesNotMatch(isolationVerifier, /function_row\.proname NOT IN/, "Overloaded names cannot stand in for exact approved function signatures.")
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON scale_runtime\.action_proposal, scale_runtime\.action_review FROM pilot_worker/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE OR REPLACE FUNCTION scale_runtime\.metrics_job_state_counts_v1\(\)[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = pg_catalog/)
  assert.match(SCALE_SCHEMA_SQL, /CREATE OR REPLACE FUNCTION scale_runtime\.metrics_current_month_costs_v1\(\)[\s\S]*?created_at >= billing_start[\s\S]*?created_at < billing_end/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.metrics_job_state_counts_v1\(\) FROM PUBLIC;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON FUNCTION scale_runtime\.metrics_current_month_costs_v1\(\) FROM PUBLIC;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL TABLES IN SCHEMA scale_runtime FROM pilot_metrics;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL FUNCTIONS IN SCHEMA scale_runtime FROM pilot_metrics;/)
  assert.match(SCALE_SCHEMA_SQL, /REVOKE ALL ON ALL SEQUENCES IN SCHEMA scale_runtime FROM pilot_metrics;/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.metrics_job_state_counts_v1\(\) TO pilot_metrics;/)
  assert.match(SCALE_SCHEMA_SQL, /GRANT EXECUTE ON FUNCTION scale_runtime\.metrics_current_month_costs_v1\(\) TO pilot_metrics;/)
  assert.doesNotMatch(SCALE_SCHEMA_SQL, /GRANT[^;]*SELECT[^;]*TO pilot_metrics/)
  const runtimeRolesScript = fs.readFileSync(path.join(repoRoot, "deploy/pilot/postgres/010-runtime-roles.sh"), "utf8")
  const postgresHealthcheck = fs.readFileSync(path.join(repoRoot, "deploy/pilot/postgres/healthcheck.sh"), "utf8")
  assert.match(runtimeRolesScript, /ensure_login_role pilot_metrics \/run\/secrets\/postgres_metrics_password NOBYPASSRLS/)
  assert.match(postgresHealthcheck, /role\.rolname = 'pilot_metrics'[\s\S]*?NOT role\.rolbypassrls/)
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
  assert.equal(queue.heartbeat(leased.id, "worker-a", leased.leaseToken!).leaseOwner, "worker-a")
  assert.throws(
    () => queue.complete(leased.id, "worker-a", leased.leaseToken!, { digest: "e".repeat(64), observationIds: ["same-output"], artifactIds: ["same-output"] }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-output",
  )
  const completed = queue.complete(leased.id, "worker-a", leased.leaseToken!, { digest: "e".repeat(64), observationIds: [], artifactIds: ["artifact-output-1"] })
  assert.equal(completed.outputAdmission, "UNADMITTED")
  assert.deepEqual(completed.outputArtifactIds, ["artifact-output-1"])
  assert.deepEqual(completed.inputObservationIds, ["obs-1", "obs-partial"])
  assert.equal(queue.pendingOutbox()[0]?.topic, "compute.completed")
  assert.equal(queue.publishOutbox(`${leased.id}:completed`).publishedAt != null, true)

  const retryLease = queue.lease("worker-b")!
  const retry = queue.fail(retryLease.id, "worker-b", retryLease.leaseToken!, { code: "kernel-timeout", detail: "Julia exceeded its declared timeout." })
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

test("lease fencing rejects stale work after the same worker identity reacquires an expired job", () => {
  let now = new Date("2026-10-27T12:00:00.000Z")
  const registry = new TransformationRegistry()
  registry.register(transformation())
  const queue = new ReferenceComputeQueue({ registry, clock: () => new Date(now), leaseMs: 1_000 })
  queue.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  queue.enqueue(input("lease-fence"))

  const firstLease = queue.lease("restarted-worker")!
  assert.match(firstLease.leaseToken ?? "", /^[0-9a-f-]{36}$/)
  now = new Date(now.getTime() + 1_001)
  const replacementLease = queue.lease("restarted-worker")!
  assert.equal(replacementLease.id, firstLease.id)
  assert.notEqual(replacementLease.leaseToken, firstLease.leaseToken)

  const staleLease = (run: () => unknown) => assert.throws(
    run,
    (error: unknown) => isFoundationError(error) && error.code === "compute-lease" && error.http === 409,
  )
  staleLease(() => queue.heartbeat(firstLease.id, "restarted-worker", firstLease.leaseToken!))
  staleLease(() => queue.complete(firstLease.id, "restarted-worker", firstLease.leaseToken!, {
    digest: "e".repeat(64), observationIds: ["stale-observation"], artifactIds: [],
  }))
  staleLease(() => queue.fail(firstLease.id, "restarted-worker", firstLease.leaseToken!, {
    code: "stale-worker", detail: "The previous process tried to fail its replacement's lease.",
  }))

  const completed = queue.complete(replacementLease.id, "restarted-worker", replacementLease.leaseToken!, {
    digest: "f".repeat(64), observationIds: ["fresh-observation"], artifactIds: [],
  })
  assert.equal(completed.state, "succeeded")
  assert.equal(completed.leaseToken, null)
})

test("the compute worker dispatches only registered transformations and cannot self-admit", async () => {
  const registry = new TransformationRegistry()
  registry.register(transformation())
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId: "tenant-a", maxQueued: 4, maxActive: 1, maxPayloadBytes: 1024 })
  const first = queue.enqueue(input("worker-job-1"))
  const worker = new ComputeWorker(queue, registry, "worker-julia-1")
  worker.register("projection.corridor-delay.julia", "projection.corridor-delay.julia.v1", async ({ job, spec }) => {
    assert.equal(job.leaseToken, null, "Transformation handlers must not receive the lease capability.")
    return {
      digest: "f".repeat(64),
      observationIds: [`obs-output-${spec.runtime}-${job.id}`],
      artifactIds: [],
    }
  })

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

test("a timed-out worker waits for handler shutdown before recording the durable failure", async () => {
  const registry = new TransformationRegistry()
  registry.register(transformation({ resources: { cpuMillis: 1000, memoryMiB: 512, gpuCount: 0, timeoutMs: 100, maxConcurrency: 1 } }))
  const reference = new ReferenceComputeQueue({ registry })
  reference.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  reference.enqueue(input("worker-timeout"))
  let handlerSettled = false
  let failureSawSettledHandler = false
  const queue = {
    lease: (workerId: string) => reference.lease(workerId),
    heartbeat: (jobId: string, workerId: string, leaseToken: string) => reference.heartbeat(jobId, workerId, leaseToken),
    complete: (jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }) => reference.complete(jobId, workerId, leaseToken, output),
    fail: (jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string }) => {
      failureSawSettledHandler = handlerSettled
      return reference.fail(jobId, workerId, leaseToken, error)
    },
  }
  const worker = new ComputeWorker(queue, registry, "worker-timeout")
  worker.register("projection.corridor-delay.julia", "projection.corridor-delay.julia.v1", async ({ signal }) => {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1_000)
      signal.addEventListener("abort", () => {
        clearTimeout(timer)
        setTimeout(resolve, 5)
      }, { once: true })
    })
    handlerSettled = true
    return { digest: "f".repeat(64), observationIds: ["late-output"], artifactIds: [] }
  })
  const result = await worker.runOnce()
  assert.equal(result.status, "retry")
  assert.equal(result.job.errorCode, "worker-timeout")
  assert.equal(failureSawSettledHandler, true)
})

test("an uncooperative handler cannot block timeout settlement past the cleanup grace", async () => {
  const registry = new TransformationRegistry()
  registry.register(transformation({ resources: { cpuMillis: 1000, memoryMiB: 512, gpuCount: 0, timeoutMs: 100, maxConcurrency: 1 } }))
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  queue.enqueue(input("worker-uncooperative"))
  const worker = new ComputeWorker(queue, registry, "worker-uncooperative", { shutdownGraceMs: 20 })
  worker.register("projection.corridor-delay.julia", "projection.corridor-delay.julia.v1", async () => new Promise(() => undefined))
  const started = Date.now()
  const result = await worker.runOnce()
  assert.equal(result.status, "retry")
  assert.equal(result.status === "retry" ? result.job.errorCode : null, "worker-timeout")
  assert.ok(Date.now() - started < 500, "The supervisor must not wait indefinitely for an uncooperative handler.")
})

test("heartbeat failure aborts the handler and becomes a bounded durable failure", async () => {
  const registry = new TransformationRegistry()
  const spec = registry.register(transformation()).spec
  const reference = new ReferenceComputeQueue({ registry })
  reference.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  reference.enqueue(input("heartbeat-loss"))
  let aborted = false
  const queue = {
    lease: (workerId: string) => reference.lease(workerId),
    heartbeat: async () => { throw new Error("database lease connection failed") },
    complete: (jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }) => reference.complete(jobId, workerId, leaseToken, output),
    fail: (jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string }) => reference.fail(jobId, workerId, leaseToken, error),
  }
  const worker = new ComputeWorker(queue, registry, "worker-heartbeat-loss", { shutdownGraceMs: 50 })
  worker.register(spec.id, spec.version, async ({ signal }) => {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => { aborted = true; resolve() }, { once: true }))
    return { digest: "f".repeat(64), observationIds: ["late-output"], artifactIds: [] }
  })
  const result = await worker.runOnce()
  assert.equal(result.status, "retry")
  assert.equal(result.status === "retry" ? result.job.errorCode : null, "worker-failed")
  assert.equal(aborted, true)
})

test("a synchronous heartbeat throw on a later pulse is contained by the supervisor", async () => {
  const registry = new TransformationRegistry()
  const spec = registry.register(transformation()).spec
  const reference = new ReferenceComputeQueue({ registry })
  reference.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  reference.enqueue(input("sync-heartbeat-loss"))
  let pulses = 0
  const queue = {
    lease: (workerId: string) => reference.lease(workerId),
    heartbeat: (jobId: string, workerId: string, leaseToken: string) => {
      pulses += 1
      if (pulses > 1) throw new Error("synchronous heartbeat failure")
      return reference.heartbeat(jobId, workerId, leaseToken)
    },
    complete: (jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }) => reference.complete(jobId, workerId, leaseToken, output),
    fail: (jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string }) => reference.fail(jobId, workerId, leaseToken, error),
  }
  const worker = new ComputeWorker(queue, registry, "worker-sync-heartbeat-loss", { heartbeatIntervalMs: 10, shutdownGraceMs: 20 })
  worker.register(spec.id, spec.version, async ({ signal }) => {
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }))
    return { digest: "f".repeat(64), observationIds: ["late-output"], artifactIds: [] }
  })
  const result = await worker.runOnce()
  assert.equal(result.status, "retry")
  assert.ok(pulses > 1)
})

test("hung completion and failure transitions settle as bounded lease loss", async () => {
  const registry = new TransformationRegistry()
  const spec = registry.register(transformation()).spec
  const reference = new ReferenceComputeQueue({ registry })
  reference.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 1024 })
  reference.enqueue(input("hung-transitions"))
  const queue = {
    lease: (workerId: string) => reference.lease(workerId),
    complete: async () => new Promise<never>(() => undefined),
    fail: async () => new Promise<never>(() => undefined),
  }
  const worker = new ComputeWorker(queue, registry, "worker-hung-transitions", { transitionDeadlineMs: 20 })
  worker.register(spec.id, spec.version, async () => ({ digest: "f".repeat(64), observationIds: ["output"], artifactIds: [] }))
  const started = Date.now()
  const result = await worker.runOnce()
  assert.equal(result.status, "lease-lost")
  assert.ok(Date.now() - started < 500, "Unknown transition commits must not hang the supervisor.")
  if (result.status === "lease-lost") assert.match(result.failure.detail, /commit status is unknown/)
})

test("lease loss becomes a bounded worker result instead of terminating the supervisor", async () => {
  const registry = new TransformationRegistry()
  const spec = registry.register(transformation()).spec
  const now = "2026-10-27T12:00:00.000Z"
  const leased = {
    id: "job-lost-lease",
    tenantId: "tenant-a",
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: "lost-lease",
    inputDigest: "b".repeat(64),
    parameterDigest: "c".repeat(64),
    inputObservationIds: ["obs-1"],
    payload: {},
    payloadBytes: 2,
    priority: 0,
    state: "leased" as const,
    attempt: 1,
    maxAttempts: 3,
    availableAt: now,
    leaseOwner: "worker-lost",
    leaseToken: "lost-lease-token",
    leaseUntil: now,
    outputDigest: null,
    outputObservationIds: [],
    outputArtifactIds: [],
    outputAdmission: "UNADMITTED" as const,
    errorCode: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  }
  const queue = {
    lease: () => leased,
    complete: () => { throw new Error("lease already reassigned") },
    fail: () => { throw new Error("lease already reassigned") },
  }
  const worker = new ComputeWorker(queue, registry, "worker-lost")
  worker.register(spec.id, spec.version, async () => ({ digest: "f".repeat(64), observationIds: ["obs-output"], artifactIds: [] }))
  const result = await worker.runOnce()
  assert.equal(result.status, "lease-lost")
  if (result.status !== "lease-lost") assert.fail("Expected the worker to surface lease loss.")
  assert.match(result.failure.detail, /lease already reassigned/)
})

test("PostgreSQL persists compute leases, idempotency, lineage, cache, and outbox", { skip: !process.env.CLOSURE_PG_URL }, async () => {
  const admin = new Pool({ connectionString: process.env.CLOSURE_PG_URL! })
  const connection = new URL(process.env.CLOSURE_PG_URL!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname))
  const database = `temporal_${randomUUID().replaceAll("-", "")}`
  connection.pathname = `/${database}`
  const store = new PostgresComputeStore(connection.href)
  const runtimePassword = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD
  assert.ok(runtimePassword, "Native scaling qualification requires the configured runtime password; it never rotates shared credentials.")
  const delegateRole = `pilot_scaling_delegate_${randomUUID().replaceAll("-", "")}`
  let delegateCreated = false
  let roleChangesAllowed = false
  const runtimeNames = [...WORKER_ROLES, "pilot_worker", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]
  const roleState = await admin.query<{ rolname: string; rolcanlogin: boolean; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolreplication: boolean; rolinherit: boolean; rolbypassrls: boolean }>(
    "SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname", [runtimeNames],
  )
  const passwordDigests = async () => (await admin.query<{ digest: string }>(
    "SELECT md5(coalesce(rolpassword,'')) AS digest FROM pg_authid WHERE rolname=ANY($1::text[]) ORDER BY rolname", [runtimeNames],
  )).rows.map(row => row.digest)
  const passwordsBefore = await passwordDigests()
  const retiredFixtures: string[] = []
  const retireFixture = async (tenantId: string, jobId: string) => {
    const before = await store.tenantAttemptHistory(tenantId, jobId)
    const priorJob = await store.tenantJob(tenantId, jobId)
    const costs = await store.pool.query("SELECT * FROM scale_runtime.compute_cost WHERE job_id=$1 ORDER BY attempt", [jobId])
    const cancelled = await store.cancel(tenantId, jobId)
    assert.equal(cancelled.state, "cancelled")
    const after = await store.tenantAttemptHistory(tenantId, jobId)
    assert.deepEqual(after.events.slice(0, before.events.length), before.events, "Fixture retirement must preserve earlier attempt events.")
    if (priorJob.state === "leased") {
      assert.equal(after.events.length, before.events.length + 1)
      assert.equal(after.events.at(-1)?.outcome, "cancelled", "Retiring a live lease must close its actual attempt.")
    } else assert.deepEqual(after, before, "Unleased fixture retirement must not invent a compute attempt.")
    assert.deepEqual((await store.pool.query("SELECT * FROM scale_runtime.compute_cost WHERE job_id=$1 ORDER BY attempt", [jobId])).rows, costs.rows, "Fixture retirement must preserve lease reservations and charges.")
    retiredFixtures.push(jobId)
  }
  const runtimeStores: PostgresComputeStore[] = []
  let workerRuntimeStore = store
  let nodeWorkerRuntimeStore = store
  let publisherRuntimeStore = store
  let metricsRuntimeStore = store
  let apiRuntimeStore = store
  let reviewerRuntimeStore = store
  let runtimeRoles = new Set<string>()
  const tablePrivilege = async (role: string, table: string, privilege: string) => {
    const result = await store.pool.query<{ allowed: boolean }>(
      "SELECT has_table_privilege($1::name, $2::text, $3::text) AS allowed",
      [role, `scale_runtime.${table}`, privilege],
    )
    return result.rows[0]?.allowed ?? false
  }
  const sequencePrivilege = async (role: string, sequence: string, privilege: string) => {
    const result = await store.pool.query<{ allowed: boolean }>(
      "SELECT has_sequence_privilege($1::name, $2::text, $3::text) AS allowed",
      [role, `scale_runtime.${sequence}`, privilege],
    )
    return result.rows[0]?.allowed ?? false
  }
  const functionPrivilege = async (role: string, signature: string, privilege: string) => {
    const result = await store.pool.query<{ allowed: boolean }>(
      "SELECT has_function_privilege($1::name, $2::text, $3::text) AS allowed",
      [role, `scale_runtime.${signature}`, privilege],
    )
    return result.rows[0]?.allowed ?? false
  }
  const schemaPrivilege = async (role: string, privilege: string) => {
    const result = await store.pool.query<{ allowed: boolean }>(
      "SELECT has_schema_privilege($1::name, $2::text, $3::text) AS allowed",
      [role, SCALE_SCHEMA, privilege],
    )
    return result.rows[0]?.allowed ?? false
  }
  const assertRuntimeRolePrivileges = async () => {
    const tableExpectations: Array<readonly [string, string, string, boolean]> = []
    const sequenceExpectations: Array<readonly [string, string, string, boolean]> = []
    const functionExpectations: Array<readonly [string, string, string, boolean]> = []
    for (const workerRole of WORKER_ROLES.filter((role) => runtimeRoles.has(role))) {
      tableExpectations.push(
        [workerRole, "transformation_contract", "SELECT", true],
        [workerRole, "transformation_contract", "INSERT", false],
        [workerRole, "transformation_contract", "UPDATE", false],
        [workerRole, "worker_principal", "SELECT", false],
        [workerRole, "worker_contract_binding", "SELECT", true],
        [workerRole, "worker_contract_binding", "INSERT", false],
        [workerRole, "worker_contract_binding", "UPDATE", false],
        [workerRole, "tenant_quota", "SELECT", false],
        [workerRole, "tenant_quota", "INSERT", false],
        [workerRole, "tenant_quota", "UPDATE", false],
        [workerRole, "tenant_budget", "SELECT", false],
        [workerRole, "tenant_budget", "INSERT", false],
        [workerRole, "tenant_budget", "UPDATE", false],
        [workerRole, "compute_job", "SELECT", false],
        [workerRole, "compute_job", "INSERT", false],
        [workerRole, "compute_job", "UPDATE", false],
        [workerRole, "compute_lineage", "SELECT", false],
        [workerRole, "compute_lineage", "INSERT", false],
        [workerRole, "compute_lineage", "UPDATE", false],
        [workerRole, "compute_artifact_lineage", "SELECT", false],
        [workerRole, "compute_artifact_lineage", "INSERT", false],
        [workerRole, "compute_artifact_lineage", "UPDATE", false],
        [workerRole, "transformation_cache", "SELECT", false],
        [workerRole, "transformation_cache", "INSERT", false],
        [workerRole, "transformation_cache", "UPDATE", false],
        [workerRole, "compute_outbox", "SELECT", false],
        [workerRole, "compute_outbox", "INSERT", false],
        [workerRole, "compute_outbox", "UPDATE", false],
        [workerRole, "compute_cost", "SELECT", false],
        [workerRole, "compute_cost", "INSERT", false],
        [workerRole, "compute_cost", "UPDATE", false],
        [workerRole, "audit_log", "SELECT", false],
        [workerRole, "audit_log", "INSERT", false],
        [workerRole, "audit_log", "UPDATE", false],
      )
      sequenceExpectations.push(
        [workerRole, "compute_cost_id_seq", "USAGE", false],
        [workerRole, "compute_cost_id_seq", "SELECT", false],
        [workerRole, "audit_log_seq_seq", "USAGE", false],
        [workerRole, "audit_log_seq_seq", "SELECT", false],
      )
      functionExpectations.push(
        [workerRole, "worker_recover_expired_v1()", "EXECUTE", false],
        [workerRole, "worker_lease_next_v1(text,integer,text,text[],text[])", "EXECUTE", true],
        [workerRole, "worker_heartbeat_job_v1(text,text,text,integer)", "EXECUTE", true],
        [workerRole, "worker_complete_job_v1(text,text,text,text,text[],text[])", "EXECUTE", false],
        [workerRole, "worker_fail_job_v1(text,text,text,text,text,integer)", "EXECUTE", false],
        [workerRole, "worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)", "EXECUTE", true],
        [workerRole, "worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)", "EXECUTE", true],
        [workerRole, "worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)", "EXECUTE", true],
        [workerRole, "resolve_worker_principal_v1(text,text)", "EXECUTE", false],
        [workerRole, "contract_maximum_cost_microusd_v1(jsonb,text)", "EXECUTE", false],
        [workerRole, "canonical_jsonb_v1(jsonb)", "EXECUTE", false],
        [workerRole, "append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", false],
        [workerRole, "lease_compute_outbox(text,bigint,integer)", "EXECUTE", false],
        [workerRole, "mark_compute_outbox_published(text,text,text)", "EXECUTE", false],
        [workerRole, "api_activate_retained_compute_job_v1(text,text,text,text,text)", "EXECUTE", false],
      )
    }
    if (runtimeRoles.has("pilot_publisher")) {
      tableExpectations.push(
        ["pilot_publisher", "compute_outbox", "SELECT", false],
        ["pilot_publisher", "compute_outbox", "INSERT", false],
        ["pilot_publisher", "compute_outbox", "UPDATE", false],
        ["pilot_publisher", "compute_outbox", "DELETE", false],
        ["pilot_publisher", "tenant_quota", "SELECT", false],
        ["pilot_publisher", "tenant_quota", "INSERT", false],
        ["pilot_publisher", "tenant_quota", "UPDATE", false],
        ["pilot_publisher", "tenant_quota", "DELETE", false],
        ["pilot_publisher", "audit_log", "SELECT", false],
        ["pilot_publisher", "audit_log", "INSERT", false],
        ["pilot_publisher", "audit_log", "UPDATE", false],
        ["pilot_publisher", "audit_log", "DELETE", false],
      )
      sequenceExpectations.push(
        ["pilot_publisher", "audit_log_seq_seq", "USAGE", false],
        ["pilot_publisher", "audit_log_seq_seq", "SELECT", false],
        ["pilot_publisher", "compute_cost_id_seq", "USAGE", false],
      )
      functionExpectations.push(
        ["pilot_publisher", "lease_compute_outbox(text,bigint,integer)", "EXECUTE", true],
        ["pilot_publisher", "mark_compute_outbox_published(text,text,text)", "EXECUTE", false],
        ["pilot_publisher", "publisher_mark_with_audit_v1(text,text,text,text,boolean)", "EXECUTE", true],
        ["pilot_publisher", "canonical_jsonb_v1(jsonb)", "EXECUTE", false],
        ["pilot_publisher", "append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", false],
        ["pilot_publisher", "worker_recover_expired_v1()", "EXECUTE", false],
        ["pilot_publisher", "worker_lease_next_v1(text,integer,text,text[],text[])", "EXECUTE", false],
        ["pilot_publisher", "worker_complete_job_v1(text,text,text,text,text[],text[])", "EXECUTE", false],
        ["pilot_publisher", "worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)", "EXECUTE", false],
        ["pilot_publisher", "contract_maximum_cost_microusd_v1(jsonb,text)", "EXECUTE", false],
        ["pilot_publisher", "api_activate_retained_compute_job_v1(text,text,text,text,text)", "EXECUTE", false],
      )
    }
    if (runtimeRoles.has("pilot_metrics")) {
      for (const table of [
        "transformation_contract", "worker_principal", "worker_contract_binding", "tenant_quota",
        "compute_job", "compute_lineage", "compute_artifact_lineage", "compute_attempt_event", "transformation_cache",
        "compute_outbox", "tenant_budget", "compute_cost", "audit_log", "action_proposal",
        "action_review", "action_review_revocation", "read_receipt",
      ]) {
        for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
          tableExpectations.push(["pilot_metrics", table, privilege, false])
        }
      }
      for (const sequence of ["compute_cost_id_seq", "audit_log_seq_seq"]) {
        for (const privilege of ["USAGE", "SELECT", "UPDATE"]) {
          sequenceExpectations.push(["pilot_metrics", sequence, privilege, false])
        }
      }
      functionExpectations.push(
        ["pilot_metrics", "metrics_job_state_counts_v1()", "EXECUTE", true],
        ["pilot_metrics", "metrics_current_month_costs_v1()", "EXECUTE", true],
        ["pilot_metrics", "worker_recover_expired_v1()", "EXECUTE", false],
        ["pilot_metrics", "worker_lease_next_v1(text,integer,text,text[],text[])", "EXECUTE", false],
        ["pilot_metrics", "worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)", "EXECUTE", false],
        ["pilot_metrics", "contract_maximum_cost_microusd_v1(jsonb,text)", "EXECUTE", false],
        ["pilot_metrics", "worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)", "EXECUTE", false],
        ["pilot_metrics", "lease_compute_outbox(text,bigint,integer)", "EXECUTE", false],
        ["pilot_metrics", "publisher_mark_with_audit_v1(text,text,text,text,boolean)", "EXECUTE", false],
        ["pilot_metrics", "api_activate_retained_compute_job_v1(text,text,text,text,text)", "EXECUTE", false],
      )
    }
    const capabilityTables = [
      "transformation_contract", "worker_principal", "worker_contract_binding", "tenant_quota",
      "compute_job", "compute_lineage", "compute_artifact_lineage", "compute_attempt_event", "transformation_cache",
      "compute_outbox", "tenant_budget", "compute_cost", "audit_log", "action_proposal",
      "action_review", "action_review_revocation", "read_receipt",
    ] as const
    const capabilitySequences = [
      "compute_cost_id_seq", "audit_log_seq_seq", "action_review_seq_seq",
      "action_review_revocation_seq_seq", "read_receipt_seq_seq",
    ] as const
    if (runtimeRoles.has("pilot_api")) {
      for (const table of capabilityTables) {
        for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
          tableExpectations.push(["pilot_api", table, privilege, privilege === "SELECT" && (table === "compute_job" || table === "compute_attempt_event")])
        }
      }
      for (const sequence of capabilitySequences) {
        for (const privilege of ["USAGE", "SELECT", "UPDATE"]) sequenceExpectations.push(["pilot_api", sequence, privilege, false])
      }
      functionExpectations.push(
        ["pilot_api", "api_enqueue_compute_job_v1(text,text,text,text,text,text,text,text[],text,integer,integer)", "EXECUTE", true],
        ["pilot_api", "api_activate_retained_compute_job_v1(text,text,text,text,text)", "EXECUTE", true],
        ["pilot_api", "api_record_action_proposal_v1(text,text,text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", true],
        ["pilot_api", "api_append_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", true],
        ["pilot_api", "record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamp with time zone)", "EXECUTE", true],
        ["pilot_api", "reviewer_record_action_review_v1(text,text,text,text,text,text,text,timestamp with time zone,timestamp with time zone)", "EXECUTE", false],
        ["pilot_api", "reviewer_revoke_action_review_v1(text,bigint,text,text,timestamp with time zone)", "EXECUTE", false],
        ["pilot_api", "canonical_jsonb_v1(jsonb)", "EXECUTE", false],
        ["pilot_api", "append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", false],
      )
    }
    if (runtimeRoles.has("pilot_reviewer")) {
      const readable = new Set(["action_proposal", "action_review", "action_review_revocation"])
      for (const table of capabilityTables) {
        for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
          tableExpectations.push(["pilot_reviewer", table, privilege, privilege === "SELECT" && readable.has(table)])
        }
      }
      for (const sequence of capabilitySequences) {
        for (const privilege of ["USAGE", "SELECT", "UPDATE"]) sequenceExpectations.push(["pilot_reviewer", sequence, privilege, false])
      }
      functionExpectations.push(
        ["pilot_reviewer", "record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamp with time zone)", "EXECUTE", true],
        ["pilot_reviewer", "reviewer_record_action_review_v1(text,text,text,text,text,text,text,timestamp with time zone,timestamp with time zone)", "EXECUTE", true],
        ["pilot_reviewer", "reviewer_revoke_action_review_v1(text,bigint,text,text,timestamp with time zone)", "EXECUTE", true],
        ["pilot_reviewer", "api_enqueue_compute_job_v1(text,text,text,text,text,text,text,text[],text,integer,integer)", "EXECUTE", false],
        ["pilot_reviewer", "api_activate_retained_compute_job_v1(text,text,text,text,text)", "EXECUTE", false],
        ["pilot_reviewer", "api_record_action_proposal_v1(text,text,text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", false],
        ["pilot_reviewer", "api_append_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)", "EXECUTE", false],
        ["pilot_reviewer", "canonical_jsonb_v1(jsonb)", "EXECUTE", false],
      )
    }
    const tableResults = await Promise.all(tableExpectations.map(async ([role, table, privilege, allowed]) => ({
      role, table, privilege, allowed, actual: await tablePrivilege(role, table, privilege),
    })))
    for (const result of tableResults) assert.equal(result.actual, result.allowed, `${result.role} ${result.privilege} on ${result.table}`)
    const sequenceResults = await Promise.all(sequenceExpectations.map(async ([role, sequence, privilege, allowed]) => ({
      role, sequence, privilege, allowed, actual: await sequencePrivilege(role, sequence, privilege),
    })))
    for (const result of sequenceResults) assert.equal(result.actual, result.allowed, `${result.role} ${result.privilege} on ${result.sequence}`)
    const functionResults = await Promise.all(functionExpectations.map(async ([role, signature, privilege, allowed]) => ({
      role, signature, privilege, allowed, actual: await functionPrivilege(role, signature, privilege),
    })))
    for (const result of functionResults) assert.equal(result.actual, result.allowed, `${result.role} ${result.privilege} on ${result.signature}`)
    const attributes = await store.pool.query<{
      rolname: string; rolcanlogin: boolean; rolbypassrls: boolean; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolreplication: boolean; rolinherit: boolean
    }>(
      "SELECT rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolinherit FROM pg_roles WHERE rolname = ANY($1::text[])",
      [[...WORKER_ROLES, "pilot_worker", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]],
    )
    for (const role of attributes.rows) {
      if (role.rolname === "pilot_worker") assert.equal(role.rolcanlogin, false)
      else assert.equal(role.rolcanlogin, true)
      assert.equal(role.rolbypassrls, false, `${role.rolname} must not bypass RLS`)
      assert.equal(role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolreplication || role.rolinherit, false, `${role.rolname} retains elevated or inherited role attributes`)
    }
    for (const role of [...WORKER_ROLES, "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"].filter((name) => runtimeRoles.has(name))) {
      assert.equal(await schemaPrivilege(role, "USAGE"), true, `${role} needs schema usage for its approved capabilities`)
      assert.equal(await schemaPrivilege(role, "CREATE"), false, `${role} must not create objects in the runtime schema`)
    }
    if (runtimeRoles.has("pilot_worker")) {
      assert.equal(await schemaPrivilege("pilot_worker", "USAGE"), false)
      assert.equal(await schemaPrivilege("pilot_worker", "CREATE"), false)
    }
    const memberships = await store.pool.query<{ member_role: string; granted_role: string }>(
      `SELECT member.rolname AS member_role, granted.rolname AS granted_role
       FROM pg_auth_members membership
       JOIN pg_roles member ON member.oid = membership.member
       JOIN pg_roles granted ON granted.oid = membership.roleid
       WHERE member.rolname = ANY($1::text[]) OR granted.rolname = ANY($1::text[])`,
      [[...WORKER_ROLES, "pilot_worker", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]],
    )
    assert.deepEqual(memberships.rows, [], "Service principals must not retain memberships that can be activated with SET ROLE.")
    const columnAcls = await store.pool.query<{ grantee: string; table_name: string; column_name: string; privilege_type: string }>(
      `SELECT COALESCE(grantee.rolname, 'PUBLIC') AS grantee, table_row.relname AS table_name,
              attribute_row.attname AS column_name, column_acl.privilege_type
       FROM pg_attribute attribute_row
       JOIN pg_class table_row ON table_row.oid = attribute_row.attrelid
       JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
       CROSS JOIN LATERAL aclexplode(attribute_row.attacl) column_acl
       LEFT JOIN pg_roles grantee ON grantee.oid = column_acl.grantee
       WHERE namespace_row.nspname = 'scale_runtime'
         AND attribute_row.attnum > 0 AND NOT attribute_row.attisdropped
         AND (
           column_acl.grantee = 0
           OR grantee.rolname = ANY($1::text[])
         )`,
      [[...WORKER_ROLES, "pilot_worker", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]],
    )
    assert.deepEqual(columnAcls.rows, [], "Runtime services and PUBLIC must not retain explicit column-level ACLs.")
  }
  try {
    const membershipsBefore = await admin.query(
      "SELECT 1 FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.member JOIN pg_roles b ON b.oid=m.roleid WHERE a.rolname=ANY($1::text[]) OR b.rolname=ANY($1::text[])", [runtimeNames],
    )
    assert.equal(membershipsBefore.rowCount, 0, "Scaling hardening probes require the canonical runtime membership boundary before changing any shared role.")
    roleChangesAllowed = true
    await admin.query(`CREATE DATABASE ${database}`)
    await store.resetForRehearsal()
    const requiredRuntimeRoles = [...WORKER_ROLES, "pilot_worker", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]
    const roleRows = await store.pool.query<{ rolname: string }>("SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])", [requiredRuntimeRoles])
    runtimeRoles = new Set(roleRows.rows.map((row) => row.rolname))
    assert.deepEqual([...runtimeRoles].sort(), [...requiredRuntimeRoles].sort(), "The PostgreSQL qualification needs every split runtime role and the retired legacy role.")
    await assertRuntimeRolePrivileges()
    const runtimeStore = (role: typeof WORKER_ROLES[number] | "pilot_publisher" | "pilot_metrics" | "pilot_api" | "pilot_reviewer", max = 3) => {
      const runtimeConnection = new URL(connection)
      runtimeConnection.username = role
      runtimeConnection.password = runtimePassword
      const roleStore = new PostgresComputeStore(new Pool({ connectionString: runtimeConnection.toString(), max }))
      runtimeStores.push(roleStore)
      return roleStore
    }
    workerRuntimeStore = runtimeStore("pilot_worker_julia")
    nodeWorkerRuntimeStore = runtimeStore("pilot_worker_node")
    publisherRuntimeStore = runtimeStore("pilot_publisher")
    metricsRuntimeStore = runtimeStore("pilot_metrics", 1)
    apiRuntimeStore = runtimeStore("pilot_api")
    reviewerRuntimeStore = runtimeStore("pilot_reviewer")
    for (const [role, roleStore] of [["pilot_api", apiRuntimeStore], ["pilot_reviewer", reviewerRuntimeStore]] as const) {
      const identity = await roleStore.pool.query<{ session_user: string; current_user: string }>(
        "SELECT session_user::text, current_user::text",
      )
      assert.deepEqual(identity.rows[0], { session_user: role, current_user: role })
    }
    const metricsIdentity = await metricsRuntimeStore.pool.query<{ session_user: string; current_user: string }>(
      "SELECT session_user::text, current_user::text",
    )
    assert.deepEqual(metricsIdentity.rows[0], { session_user: "pilot_metrics", current_user: "pilot_metrics" })
    for (const query of [
      "SELECT * FROM scale_runtime.transformation_contract",
      "SELECT * FROM scale_runtime.tenant_quota",
      "SELECT payload, lease_token FROM scale_runtime.compute_job",
      "SELECT payload, lease_token FROM scale_runtime.compute_outbox",
      "SELECT * FROM scale_runtime.tenant_budget",
      "SELECT * FROM scale_runtime.compute_cost",
    ]) {
      await assert.rejects(
        metricsRuntimeStore.pool.query(query),
        (error: unknown) => (error as { code?: string }).code === "42501",
      )
    }
    assert.deepEqual(await metricsRuntimeStore.stateCounts(), {
      queued: 0, leased: 0, retry: 0, succeeded: 0, "dead-letter": 0, cancelled: 0,
    })
    assert.deepEqual(await metricsRuntimeStore.monthlyComputeCosts(), [])
    const juliaSpec = (await store.registerTransformation(transformation({
      imageDigest: `sha256:${"a".repeat(64)}`,
      deployment: "immutable-image",
    }))).spec
    const requiredJuliaEstimate = estimateMaximumCostMicrousd(juliaSpec)
    for (const catalogInput of scalingTransformationCatalog(repoRoot)) {
      const catalogSpec = new TransformationRegistry().register(catalogInput).spec
      const databaseEstimate = await store.pool.query<{ microusd: string }>(
        "SELECT scale_runtime.contract_maximum_cost_microusd_v1($1::jsonb, $2)::text AS microusd",
        [JSON.stringify(catalogSpec), catalogSpec.runtime],
      )
      assert.equal(
        Number(databaseEstimate.rows[0]?.microusd),
        estimateMaximumCostMicrousd(catalogSpec),
        `Database and worker maximum-cost estimates must match for ${catalogSpec.id}@${catalogSpec.version}.`,
      )
    }
    const bindingInput = immutableBindingTransformation()
    const bindingSpec = new TransformationRegistry().register(bindingInput).spec
    await store.registerTransformation(bindingInput)
    await store.replaceWorkerContractBindings([juliaSpec, bindingSpec])
    const leaseJulia = (suffix: string, leaseMs: number) => workerRuntimeStore.lease(`${JULIA_WORKER_SERVICE}:${suffix}`, {
      runtime: "julia",
      transformations: [juliaSpec],
      leaseMs,
    })
    await nodeWorkerRuntimeStore.assertWorkerTransformationCatalog([bindingSpec])
    const bindingFailure = (message: RegExp) => (error: unknown) => isFoundationError(error)
      && error.code === "worker-catalog-binding"
      && error.http === 503
      && message.test(error.message)
    const missingBinding = new TransformationRegistry().register(immutableBindingTransformation({
      id: "binding.missing",
      version: "binding.missing.v1",
    })).spec
    await assert.rejects(store.assertWorkerTransformationCatalog([missingBinding]), bindingFailure(/is missing/))
    const bindingKey = [bindingSpec.id, bindingSpec.version]
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec_digest = $3 WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, "2".repeat(64)],
    )
    await assert.rejects(store.assertWorkerTransformationCatalog([bindingSpec]), bindingFailure(/different spec digest/))
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec_digest = $3 WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, bindingSpec.specDigest],
    )
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET runtime = 'python' WHERE contract_id = $1 AND contract_version = $2",
      bindingKey,
    )
    await assert.rejects(store.assertWorkerTransformationCatalog([bindingSpec]), bindingFailure(/different runtime/))
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET runtime = $3 WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, bindingSpec.runtime],
    )
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec = jsonb_set(spec, '{imageDigest}', to_jsonb($3::text)) WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, `sha256:${"3".repeat(64)}`],
    )
    await assert.rejects(store.assertWorkerTransformationCatalog([bindingSpec]), bindingFailure(/different image digest/))
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec = $3::jsonb WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, JSON.stringify(bindingSpec)],
    )
    await nodeWorkerRuntimeStore.assertWorkerTransformationCatalog([bindingSpec])
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec = jsonb_set(spec, '{productionReady}', 'false'::jsonb) WHERE contract_id = $1 AND contract_version = $2",
      bindingKey,
    )
    await assert.rejects(
      store.replaceWorkerContractBindings([juliaSpec, bindingSpec]),
      bindingFailure(/do not match the registered transformation catalog/),
      "Binding replacement must validate immutable readiness from the retained database specification.",
    )
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.worker_contract_binding")).rowCount, 2, "A refused replacement must preserve the prior binding set.")
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET spec = $3::jsonb WHERE contract_id = $1 AND contract_version = $2",
      [...bindingKey, JSON.stringify(bindingSpec)],
    )
    await store.setQuota({ tenantId: "tenant-a", maxQueued: 3, maxActive: 2, maxPayloadBytes: 4096 })
    await store.setBudget("tenant-a", 10_000)
    const start = new Date("2026-10-26T14:00:00.000Z")
    await store.enqueue({ ...input("binding-removal-guard"), id: "binding-removal-guard", now: start })
    await assert.rejects(
      store.replaceWorkerContractBindings([bindingSpec]),
      bindingFailure(/would strand nonterminal compute jobs/),
      "A catalog replacement cannot remove the only runtime binding for queued, leased, or retry work.",
    )
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.worker_contract_binding")).rowCount, 2)
    await retireFixture("tenant-a", "binding-removal-guard")
    await store.enqueue({
      ...input("pg-catalog-scope", { contractId: bindingSpec.id, contractVersion: bindingSpec.version }),
      id: "pg-catalog-scope",
      now: start,
    })
    await assert.rejects(
      workerRuntimeStore.lease(`${JULIA_WORKER_SERVICE}:cross-runtime`, {
        runtime: "node", transformations: [bindingSpec], leaseMs: 1_000,
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "A Julia database identity cannot select the Node runtime even when the contract is registered.",
    )
    await assert.rejects(
      nodeWorkerRuntimeStore.lease(`${NODE_WORKER_SERVICE}:unbound`, {
        runtime: "node", transformations: [missingBinding], leaseMs: 1_000,
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "Historical or otherwise unbound contracts must be rejected before leasing.",
    )
    const boundLease = await nodeWorkerRuntimeStore.lease(`${NODE_WORKER_SERVICE}:binding`, {
      runtime: "node", transformations: [bindingSpec], leaseMs: 1_000,
    })
    assert.equal(boundLease?.id, "pg-catalog-scope")
    await retireFixture("tenant-a", "pg-catalog-scope")
    await store.setQuota({ tenantId: "tenant-lease-limit", maxQueued: 3, maxActive: 1, maxPayloadBytes: 4096 })
    await store.setBudget("tenant-lease-limit", 10_000)
    await store.enqueue({ ...input("lease-limit-a", { tenantId: "tenant-lease-limit" }), id: "lease-limit-a", now: start })
    await store.enqueue({ ...input("lease-limit-b", { tenantId: "tenant-lease-limit", inputDigest: "4".repeat(64) }), id: "lease-limit-b", now: start })
    const competingLeases = await Promise.all([
      leaseJulia("limit-a", 1_000),
      leaseJulia("limit-b", 1_000),
    ])
    assert.equal(competingLeases.filter((job) => job != null).length, 1, "The capability must serialize tenant capacity checks across distinct job rows.")
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_job WHERE tenant_id = 'tenant-lease-limit' AND state = 'leased'")).rowCount, 1)
    for (const jobId of ["lease-limit-a", "lease-limit-b"]) await retireFixture("tenant-lease-limit", jobId)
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
    assert.equal((await store.actionReviewStatus("tenant-a", proposal.actionDigest, new Date(start.getTime() + 104))).ready, false, "Withdrawing a latest refusal must require a fresh disposition, not revive an older approval.")
    await store.recordActionReview({ tenantId: "tenant-a", actionDigest: proposal.actionDigest, kind: "security-review", decision: "APPROVED", approvedBy: "security-owner", approverRole: "pilot:review", evidenceDigest: "f".repeat(64), reviewedAt: new Date(start.getTime() + 105), expiresAt: reviewExpiry })
    assert.equal((await store.actionReviewStatus("tenant-a", proposal.actionDigest, new Date(start.getTime() + 106))).ready, true)
    const receiptA = await store.recordReadReceipt({ tenantId: "tenant-a", subject: "reviewer-1", surface: "api", purpose: "review-action-status", resource: `actions/${proposal.actionDigest}`, decision: "ALLOWED", resultDigest: "a".repeat(64), resultCount: reviews.length, at: new Date(start.getTime() + 105) })
    const receiptB = await store.recordReadReceipt({ tenantId: "tenant-a", subject: "reviewer-1", surface: "api", purpose: "review-action-status", resource: `actions/${proposal.actionDigest}`, decision: "ALLOWED", resultDigest: "b".repeat(64), resultCount: reviews.length, at: new Date(start.getTime() + 106) })
    assert.notEqual(receiptA.receiptHash, receiptB.receiptHash)
    const receiptRows = await store.pool.query<{ previous_hash: string; receipt_hash: string }>("SELECT previous_hash, receipt_hash FROM scale_runtime.read_receipt ORDER BY seq")
    assert.equal(receiptRows.rows[0]?.previous_hash, "0".repeat(64))
    assert.equal(receiptRows.rows[1]?.previous_hash, receiptRows.rows[0]?.receipt_hash)

    const capabilityTenant = "tenant-capability"
    await store.setQuota({ tenantId: capabilityTenant, maxQueued: 1, maxActive: 1, maxPayloadBytes: 4096 })
    const capabilityInput = {
      ...input("api-capability", {
        tenantId: capabilityTenant,
        contractId: bindingSpec.id,
        contractVersion: bindingSpec.version,
        inputDigest: "6".repeat(64),
        inputObservationIds: ["obs-api-capability"],
        payload: { corridor: "capability", partial: true },
      }),
      id: "api-capability-job",
    }
    const capabilityEnqueue = await apiRuntimeStore.enqueue(capabilityInput)
    assert.equal(capabilityEnqueue.duplicate, false)
    assert.equal(capabilityEnqueue.job.tenantId, capabilityTenant)
    assert.equal((await apiRuntimeStore.enqueue(capabilityInput)).duplicate, true)
    await assert.rejects(
      apiRuntimeStore.enqueue({ ...capabilityInput, payload: { corridor: "changed", partial: true } }),
      (error: unknown) => isFoundationError(error) && error.code === "idempotency" && error.http === 409,
    )
    await assert.rejects(
      apiRuntimeStore.enqueue({ ...capabilityInput, id: "api-capability-overflow", idempotencyKey: "api-capability-overflow" }),
      (error: unknown) => isFoundationError(error) && error.code === "backpressure" && error.http === 429,
    )
    assert.equal((await apiRuntimeStore.tenantJob(capabilityTenant, capabilityEnqueue.job.id)).id, capabilityEnqueue.job.id)
    await assert.rejects(
      apiRuntimeStore.tenantJob("tenant-a", capabilityEnqueue.job.id),
      (error: unknown) => isFoundationError(error) && error.code === "compute-job" && error.http === 404,
    )

    const capabilityDescriptor = {
      contract: "pilot.action.v1",
      tenantId: capabilityTenant,
      action: "shadow.evaluate",
      resource: "shadow/capability-run",
      scope: "corridor:capability",
      purpose: "evaluate-held-shadow-opportunity",
      inputDigest: "7".repeat(64),
    }
    const capabilityActionDigest = hashCanonical(capabilityDescriptor)
    const capabilityProposal = {
      actionDigest: capabilityActionDigest,
      tenantId: capabilityTenant,
      actionType: capabilityDescriptor.action,
      resource: capabilityDescriptor.resource,
      scope: capabilityDescriptor.scope,
      purpose: capabilityDescriptor.purpose,
      inputDigest: capabilityDescriptor.inputDigest,
      requestedBy: "operator-capability",
      payload: { operationalDecision: "HELD" },
    }
    assert.equal((await apiRuntimeStore.recordActionProposal(capabilityProposal)).duplicate, false)
    assert.equal((await apiRuntimeStore.recordActionProposal(capabilityProposal)).duplicate, true)
    await assert.rejects(
      apiRuntimeStore.recordActionProposal({ ...capabilityProposal, payload: { operationalDecision: "RELEASED" } }),
      (error: unknown) => isFoundationError(error) && error.code === "action-proposal-conflict" && error.http === 409,
    )

    const apiAudit = await apiRuntimeStore.recordAudit({
      tenantId: capabilityTenant,
      actorId: "operator-capability",
      serviceId: "pilot-api",
      action: "shadow.evaluate",
      resource: "capability-run",
      outcome: "succeeded",
      detail: { operationalDecision: "HELD" },
    })
    const storedApiAudit = await store.pool.query<{
      tenant_id: string; actor_id: string; service_id: string; action: string; resource: string; outcome: string
      detail: unknown; previous_hash: string; event_hash: string; occurred_at: Date
    }>("SELECT * FROM scale_runtime.audit_log WHERE seq = $1", [apiAudit.seq])
    const auditRow = storedApiAudit.rows[0]!
    assert.equal(apiAudit.eventHash, hashCanonical({
      tenantId: auditRow.tenant_id,
      actorId: auditRow.actor_id,
      serviceId: auditRow.service_id,
      action: auditRow.action,
      resource: auditRow.resource,
      outcome: auditRow.outcome,
      detail: auditRow.detail,
      previousHash: auditRow.previous_hash,
      occurredAt: auditRow.occurred_at.toISOString(),
    }))
    const retainedObservationDigest = `sha256:${"f".repeat(64)}`
    const retainedObservationResource = `observations/by-digest/${retainedObservationDigest.slice(7)}.json`
    const retainedObservationDetail = {
      observationId: "obs-capability-retained",
      observationDigest: retainedObservationDigest,
      objectKey: retainedObservationResource,
      retainedObjectDigest: "e".repeat(64),
      duplicate: false,
      standing: "UNADMITTED",
      authoritative: false,
    }
    const retentionAudit = await apiRuntimeStore.recordAudit({
      tenantId: capabilityTenant,
      actorId: "operator-capability",
      serviceId: "pilot-api",
      action: "observation.retain",
      resource: retainedObservationResource,
      outcome: "succeeded",
      detail: retainedObservationDetail,
    })
    assert.match(retentionAudit.eventHash, /^[0-9a-f]{64}$/)
    await assert.rejects(
      apiRuntimeStore.recordAudit({
        tenantId: capabilityTenant,
        actorId: "operator-capability",
        serviceId: "pilot-api",
        action: "observation.retain",
        resource: retainedObservationResource,
        outcome: "succeeded",
        detail: { ...retainedObservationDetail, authoritative: true },
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    const apiReceipt = await apiRuntimeStore.recordReadReceipt({
      tenantId: capabilityTenant,
      subject: "operator-capability",
      surface: "api",
      purpose: "compute-status",
      resource: `compute/${capabilityEnqueue.job.id}`,
      decision: "ALLOWED",
      resultDigest: "8".repeat(64),
      resultCount: 1,
    })
    assert.match(apiReceipt.receiptHash, /^[0-9a-f]{64}$/)

    const capabilityReview = await reviewerRuntimeStore.recordActionReview({
      tenantId: capabilityTenant,
      actionDigest: capabilityActionDigest,
      kind: "security-review",
      decision: "APPROVED",
      approvedBy: "reviewer-capability",
      approverRole: "pilot:review",
      evidenceDigest: "9".repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    const copiedReview = await store.pool.query<{ scope: string; purpose: string }>(
      "SELECT scope, purpose FROM scale_runtime.action_review WHERE seq = $1",
      [capabilityReview.seq],
    )
    assert.deepEqual(copiedReview.rows[0], { scope: capabilityDescriptor.scope, purpose: capabilityDescriptor.purpose })
    const reviewerReceipt = await reviewerRuntimeStore.recordReadReceipt({
      tenantId: capabilityTenant,
      subject: "reviewer-capability",
      surface: "api",
      purpose: "review-action-status",
      resource: `actions/${capabilityActionDigest}`,
      decision: "ALLOWED",
      resultDigest: "a".repeat(64),
      resultCount: 1,
    })
    assert.match(reviewerReceipt.receiptHash, /^[0-9a-f]{64}$/)
    const capabilityRevocation = await reviewerRuntimeStore.revokeActionReview({
      tenantId: capabilityTenant,
      reviewSeq: capabilityReview.seq,
      revokedBy: "reviewer-capability",
      reason: "Capability revocation test.",
    })
    assert.equal(capabilityRevocation.duplicate, false)
    assert.equal((await reviewerRuntimeStore.revokeActionReview({
      tenantId: capabilityTenant,
      reviewSeq: capabilityReview.seq,
      revokedBy: "reviewer-capability",
      reason: "Capability revocation test.",
    })).duplicate, true)
    await assert.rejects(
      reviewerRuntimeStore.revokeActionReview({ tenantId: capabilityTenant, reviewSeq: capabilityReview.seq, revokedBy: "different-reviewer", reason: "Conflicting retry." }),
      (error: unknown) => isFoundationError(error) && error.code === "action-review-revocation-conflict" && error.http === 409,
    )
    await assert.rejects(
      reviewerRuntimeStore.recordActionReview({
        tenantId: capabilityTenant, actionDigest: capabilityActionDigest, kind: "source-rights", decision: "APPROVED",
        approvedBy: "reviewer-capability", approverRole: "pilot:review", evidenceDigest: "b".repeat(64),
        expiresAt: new Date(Date.now() + 91 * 86_400_000),
      }),
      (error: unknown) => (error as { code?: string }).code === "22023",
    )

    for (const [roleStore, query] of [
      [apiRuntimeStore, "INSERT INTO scale_runtime.tenant_quota (tenant_id, max_queued, max_active, max_payload_bytes) VALUES ('forged-api', 1, 1, 1)"],
      [apiRuntimeStore, "INSERT INTO scale_runtime.compute_job DEFAULT VALUES"],
      [apiRuntimeStore, "INSERT INTO scale_runtime.audit_log (tenant_id, actor_id, action, resource, outcome, detail, previous_hash, event_hash) VALUES ('tenant-capability', 'forged', 'forged', 'forged', 'allowed', '{}'::jsonb, repeat('0',64), repeat('1',64))"],
      [apiRuntimeStore, "INSERT INTO scale_runtime.action_proposal (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest, requested_by, payload) VALUES (repeat('c',64), 'tenant-capability', 'shadow.evaluate', 'shadow/forged', 'forged', 'forged', repeat('d',64), 'forged', '{}'::jsonb)"],
      [apiRuntimeStore, "SELECT nextval('scale_runtime.audit_log_seq_seq')"],
      [reviewerRuntimeStore, "INSERT INTO scale_runtime.action_review_revocation (review_seq, tenant_id, revoked_by, reason) VALUES (1, 'tenant-capability', 'forged', 'forged')"],
      [reviewerRuntimeStore, "INSERT INTO scale_runtime.read_receipt (tenant_id, subject, surface, purpose, resource, decision, previous_hash, receipt_hash) VALUES ('tenant-capability', 'forged', 'api', 'forged', 'forged', 'ALLOWED', repeat('0',64), repeat('1',64))"],
      [reviewerRuntimeStore, "SELECT nextval('scale_runtime.action_review_seq_seq')"],
    ] as const) {
      await assert.rejects(roleStore.pool.query(query), (error: unknown) => (error as { code?: string }).code === "42501")
    }
    await assert.rejects(
      apiRuntimeStore.recordActionReview({
        tenantId: capabilityTenant, actionDigest: capabilityActionDigest, kind: "source-rights", decision: "APPROVED",
        approvedBy: "api-forged-review", approverRole: "pilot:review", evidenceDigest: "c".repeat(64), expiresAt: new Date(Date.now() + 86_400_000),
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      reviewerRuntimeStore.recordActionProposal(capabilityProposal),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    const crossTenantClient = await apiRuntimeStore.pool.connect()
    try {
      await crossTenantClient.query("BEGIN")
      await crossTenantClient.query("SELECT set_config('app.tenant_id', 'tenant-a', true)")
      await assert.rejects(
        crossTenantClient.query(
          "SELECT * FROM scale_runtime.api_enqueue_compute_job_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
          [capabilityTenant, "cross-tenant-job", bindingSpec.id, bindingSpec.version, "cross-tenant-job", "d".repeat(64), "e".repeat(64), ["obs-cross"], "{}", 0, 3],
        ),
        (error: unknown) => (error as { code?: string }).code === "42501",
      )
    } finally {
      await crossTenantClient.query("ROLLBACK")
      crossTenantClient.release()
    }
    await retireFixture(capabilityTenant, capabilityEnqueue.job.id)
    const bindingRaceClient = await apiRuntimeStore.pool.connect()
    try {
      await bindingRaceClient.query("BEGIN")
      await bindingRaceClient.query("SELECT set_config('app.tenant_id', $1, true)", [capabilityTenant])
      await bindingRaceClient.query(
        "SELECT * FROM scale_runtime.api_enqueue_compute_job_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          capabilityTenant, "api-binding-race-job", bindingSpec.id, bindingSpec.version,
          "api-binding-race", "d".repeat(64), "e".repeat(64), ["obs-binding-race"], "{}", 0, 3,
        ],
      )
      let replacementSettled = false
      const replacementCheck = assert.rejects(
        store.replaceWorkerContractBindings([juliaSpec]),
        bindingFailure(/would strand nonterminal compute jobs/),
      ).finally(() => { replacementSettled = true })
      let replacementWaiting = false
      for (let attempt = 0; attempt < 50 && !replacementWaiting; attempt += 1) {
        const waiting = await store.pool.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_locks
             WHERE relation = 'scale_runtime.worker_contract_binding'::regclass
               AND mode = 'ExclusiveLock' AND NOT granted
           ) AS waiting`,
        )
        replacementWaiting = waiting.rows[0]?.waiting === true
        if (!replacementWaiting) await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(replacementWaiting, true, "Binding replacement must wait on the enqueue capability's binding predicate lock.")
      assert.equal(replacementSettled, false)
      await bindingRaceClient.query("COMMIT")
      await replacementCheck
    } catch (error) {
      await bindingRaceClient.query("ROLLBACK")
      throw error
    } finally {
      bindingRaceClient.release()
    }
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.worker_contract_binding")).rowCount, 2)
    await retireFixture(capabilityTenant, "api-binding-race-job")

    const settlementInput = scalingTransformationCatalog(repoRoot).find((candidate) => candidate.id === "decision.settlement-capture")
    assert.ok(settlementInput)
    const settlementSpec = (await store.registerTransformation({
      ...settlementInput,
      deployment: "immutable-image",
      imageDigest: `sha256:${"6".repeat(64)}`,
    })).spec
    await store.replaceWorkerContractBindings([juliaSpec, bindingSpec, settlementSpec])
    const stagedTenant = "tenant-staged-settlement"
    await store.setQuota({ tenantId: stagedTenant, maxQueued: 1, maxActive: 1, maxPayloadBytes: 16_384 })
    await store.setBudget(stagedTenant, 10_000)
    const stagedEnvelope = createRetainedDecisionEnvelope(stagedTenant, {
      id: "case-staged-unicode",
      production: "NO-GO",
      admission: "UNADMITTED",
      observations: [{
        id: "obs-staged",
        smallExponent: 1e-7,
        largeExponent: 1e21,
        negativeZero: -0,
        "évidence": "航運",
        "\uffff": "utf16-order-high",
        "𐀀": "surrogate-pair-order",
      }],
    } as never)
    const stagedRetainedDigest = sha256(`${canonical(stagedEnvelope)}\n`)
    const stagedPayload = {
      tenantId: stagedTenant,
      decisionEnvelope: stagedEnvelope,
      retainedInputDigest: stagedRetainedDigest,
      settlement: { deliveredAt: { sourceIds: ["obs-staged"] } },
    }
    const stagedInput = {
      id: "staged-settlement-job",
      tenantId: stagedTenant,
      contractId: settlementSpec.id,
      contractVersion: settlementSpec.version,
      idempotencyKey: "staged-settlement-request",
      inputDigest: hashCanonical({ payload: stagedPayload, sourceEvidence: [] }),
      parameters: { tenantBound: true, sourceEvidence: [] },
      inputObservationIds: ["obs-staged"],
      payload: stagedPayload,
    }
    const staged = await apiRuntimeStore.enqueue(stagedInput)
    assert.equal(staged.duplicate, false)
    assert.equal((await apiRuntimeStore.enqueue(stagedInput)).duplicate, true, "A retry after retention failure must recover the exact staged job.")
    await assert.rejects(
      apiRuntimeStore.enqueue({ ...stagedInput, payload: { ...stagedPayload, settlement: { rejected: { sourceIds: ["obs-staged"] } } } }),
      (error: unknown) => isFoundationError(error) && error.code === "idempotency" && error.http === 409,
    )
    assert.equal((await store.pool.query<{ input_ready: boolean }>(
      "SELECT input_ready FROM scale_runtime.compute_job WHERE id = $1",
      [staged.job.id],
    )).rows[0]?.input_ready, false)
    assert.equal(await nodeWorkerRuntimeStore.lease(`${NODE_WORKER_SERVICE}:staged-blocked`, {
      runtime: "node", transformations: [settlementSpec], leaseMs: 1_000,
    }), null, "A staged settlement must not be visible to a worker before immutable input retention.")
    await assert.rejects(
      apiRuntimeStore.pool.query("UPDATE scale_runtime.compute_job SET input_ready = true WHERE id = $1", [staged.job.id]),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    const activation = {
      tenantId: stagedTenant,
      jobId: staged.job.id,
      idempotencyKey: stagedInput.idempotencyKey,
      inputDigest: stagedInput.inputDigest,
      retainedObjectDigest: stagedRetainedDigest,
    }
    await assert.rejects(
      apiRuntimeStore.activateRetainedInput({ ...activation, retainedObjectDigest: "0".repeat(64) }),
      (error: unknown) => isFoundationError(error) && error.code === "retained-input" && error.http === 409,
    )
    await assert.rejects(
      apiRuntimeStore.activateRetainedInput({ ...activation, tenantId: "tenant-a" }),
      (error: unknown) => isFoundationError(error) && error.code === "compute-job" && error.http === 404,
    )
    await assert.rejects(
      apiRuntimeStore.activateRetainedInput({ ...activation, idempotencyKey: "different-request" }),
      (error: unknown) => isFoundationError(error) && error.code === "retained-input" && error.http === 409,
    )
    assert.equal((await apiRuntimeStore.activateRetainedInput(activation)).id, staged.job.id)
    assert.equal((await apiRuntimeStore.activateRetainedInput(activation)).id, staged.job.id, "Activation must be idempotent after a lost response.")
    assert.equal((await store.pool.query<{ input_ready: boolean }>(
      "SELECT input_ready FROM scale_runtime.compute_job WHERE id = $1",
      [staged.job.id],
    )).rows[0]?.input_ready, true)
    const stagedLease = await nodeWorkerRuntimeStore.lease(`${NODE_WORKER_SERVICE}:staged-ready`, {
      runtime: "node", transformations: [settlementSpec], leaseMs: 1_000,
    })
    assert.equal(stagedLease?.id, staged.job.id)
    await retireFixture(stagedTenant, staged.job.id)

    await assert.rejects(
      store.enqueue({ ...input("pg-duplicate-inputs", { inputObservationIds: ["obs-duplicate", "obs-duplicate"] }), id: "pg-duplicate-inputs", now: start }),
      (error: unknown) => isFoundationError(error) && error.code === "compute-job",
    )
    await assert.rejects(
      store.enqueue({ ...input("pg-invalid-input", { inputObservationIds: [" obs-invalid"] }), id: "pg-invalid-input", now: start }),
      (error: unknown) => isFoundationError(error) && error.code === "compute-job",
    )
    const first = await store.enqueue({ ...input("pg-job-1"), id: "pg-job-1", now: start })
    const duplicate = await store.enqueue({ ...input("pg-job-1"), id: "ignored", now: start })
    const second = await store.enqueue({ ...input("pg-job-2", { inputDigest: "c".repeat(64) }), id: "pg-job-2", now: start })
    assert.equal(first.duplicate, false)
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.job.id, "pg-job-1")
    assert.equal(second.duplicate, false)
    const checkViolation = (error: unknown) => typeof error === "object" && error !== null
      && "code" in error && (error as { code?: unknown }).code === "23514"
    await assert.rejects(
      store.pool.query("UPDATE scale_runtime.compute_job SET output_observation_ids = ARRAY['duplicate-output', 'duplicate-output'] WHERE id = 'pg-job-1'"),
      checkViolation,
    )
    await assert.rejects(
      store.pool.query("UPDATE scale_runtime.compute_job SET output_observation_ids = ARRAY['overlap-output'], output_artifact_ids = ARRAY['overlap-output'] WHERE id = 'pg-job-1'"),
      checkViolation,
    )
    assert.equal((await store.tenantJob("tenant-a", "pg-job-1")).id, "pg-job-1")
    await assert.rejects(
      store.tenantJob("tenant-b", "pg-job-1"),
      (error: unknown) => isFoundationError(error) && error.code === "compute-job" && error.http === 404,
    )
    await assert.rejects(
      workerRuntimeStore.pool.query("SELECT * FROM scale_runtime.compute_job WHERE id = 'pg-job-1'"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.pool.query("UPDATE scale_runtime.compute_job SET state = 'cancelled' WHERE id = 'pg-job-1'"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.pool.query("SELECT * FROM scale_runtime.worker_recover_expired_v1()"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.recordAudit({ tenantId: "tenant-a", actorId: `${JULIA_WORKER_SERVICE}:probe`, serviceId: JULIA_WORKER_SERVICE, action: "compute.execute", resource: "probe", outcome: "failed", detail: {} }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.lease("pg-worker:forged-prefix", { runtime: "julia", transformations: [juliaSpec], leaseMs: 1_000 }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "A worker cannot forge a service identity outside its authenticated database principal.",
    )

    const [leaseA, leaseB] = await Promise.all([
      leaseJulia("a", 1_000),
      leaseJulia("b", 1_000),
    ])
    assert.deepEqual(new Set([leaseA?.id, leaseB?.id]), new Set(["pg-job-1", "pg-job-2"]))
    const completedLease = leaseA!
    const failedLease = leaseB!
    assert.match(completedLease.leaseToken ?? "", /^[0-9a-f-]{36}$/)
    const completedCost = {
      tenantId: completedLease.tenantId,
      jobId: completedLease.id,
      attempt: completedLease.attempt,
      workerId: completedLease.leaseOwner!,
      leaseToken: completedLease.leaseToken!,
      runtime: "julia" as const,
      estimatedMicrousd: requiredJuliaEstimate,
    }
    const automaticReservation = await store.pool.query<{ estimated_microusd: string; actual_microusd: string | null }>(
      "SELECT estimated_microusd::text, actual_microusd::text FROM scale_runtime.compute_cost WHERE job_id = $1 AND attempt = $2",
      [completedLease.id, completedLease.attempt],
    )
    assert.deepEqual(automaticReservation.rows[0], { estimated_microusd: String(requiredJuliaEstimate), actual_microusd: null })
    await assert.rejects(
      workerRuntimeStore.recordCost({ ...completedCost, runtime: "node" }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "The Julia login cannot relabel its cost record as another runtime.",
    )
    await assert.rejects(
      nodeWorkerRuntimeStore.heartbeat(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, { leaseMs: 1_000 }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "A Node login cannot operate a Julia service identity.",
    )
    await assert.rejects(
      workerRuntimeStore.recordCost({ ...completedCost, leaseToken: "wrong-lease-token" }),
      (error: unknown) => isFoundationError(error) && error.code === "cost-lease" && error.http === 409,
    )
    await assert.rejects(
      workerRuntimeStore.recordCost({ ...completedCost, tenantId: "tenant-b" }),
      (error: unknown) => isFoundationError(error) && error.code === "cost-lease" && error.http === 409,
    )
    const completionOutput = { digest: "e".repeat(64), observationIds: ["obs-pg-output"], artifactIds: ["artifact-pg-output"] }
    await store.pool.query("DELETE FROM scale_runtime.compute_cost WHERE job_id = $1 AND attempt = $2", [completedLease.id, completedLease.attempt])
    await assert.rejects(
      workerRuntimeStore.completeWithAudit(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, completionOutput, {
        serviceId: JULIA_WORKER_SERVICE,
        runtime: "julia",
        resultKey: `compute/${completedLease.id}/results/${completionOutput.digest}.json`,
      }),
      (error: unknown) => isFoundationError(error) && error.code === "cost-reservation" && error.http === 409,
      "Completion must fail closed when its lease-time cost reservation is missing.",
    )
    assert.equal((await store.tenantJob("tenant-a", completedLease.id)).state, "leased")
    for (const invalidEstimate of [0, requiredJuliaEstimate - 1]) {
      await assert.rejects(
        workerRuntimeStore.recordCost({ ...completedCost, estimatedMicrousd: invalidEstimate }),
        (error: unknown) => isFoundationError(error) && error.code === "cost-estimate" && error.http === 409,
      )
    }
    await assert.rejects(
      workerRuntimeStore.recordCost({ ...completedCost, actualMicrousd: 0 }),
      (error: unknown) => isFoundationError(error) && error.code === "cost-conflict" && error.http === 409,
      "An active reservation cannot be discounted through a caller-supplied actual cost.",
    )
    await workerRuntimeStore.recordCost(completedCost)
    await assert.rejects(
      workerRuntimeStore.pool.query("SELECT * FROM scale_runtime.compute_cost WHERE job_id = $1", [completedLease.id]),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.pool.query("UPDATE scale_runtime.compute_cost SET estimated_microusd = 0 WHERE job_id = $1", [completedLease.id]),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      workerRuntimeStore.completeWithAudit(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, completionOutput, {
        serviceId: NODE_WORKER_SERVICE,
        runtime: "julia",
        resultKey: `compute/${completedLease.id}/results/${completionOutput.digest}.json`,
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "The worker audit capability cannot forge another service identity.",
    )
    await assert.rejects(
      workerRuntimeStore.completeWithAudit(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, completionOutput, {
        serviceId: JULIA_WORKER_SERVICE,
        runtime: "julia",
        resultKey: "compute/wrong/results/key.json",
      }),
      (error: unknown) => (error as { code?: string }).code === "22023",
    )
    assert.equal((await store.tenantJob("tenant-a", completedLease.id)).state, "leased", "Invalid audit metadata must roll back the job transition.")
    await store.pool.query(`
      CREATE FUNCTION scale_runtime.reject_test_audit() RETURNS trigger LANGUAGE plpgsql AS $reject$
      BEGIN RAISE EXCEPTION 'test audit rejection'; END
      $reject$;
      CREATE TRIGGER reject_test_audit BEFORE INSERT ON scale_runtime.audit_log
      FOR EACH ROW EXECUTE FUNCTION scale_runtime.reject_test_audit()
    `)
    try {
      await assert.rejects(
        workerRuntimeStore.completeWithAudit(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, completionOutput, {
          serviceId: JULIA_WORKER_SERVICE,
          runtime: "julia",
          resultKey: `compute/${completedLease.id}/results/${completionOutput.digest}.json`,
        }),
        /test audit rejection/,
      )
      assert.equal((await store.tenantJob("tenant-a", completedLease.id)).state, "leased", "An audit insert failure must roll back completion.")
      assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_outbox WHERE job_id = $1", [completedLease.id])).rowCount, 0)
      assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_lineage WHERE job_id = $1", [completedLease.id])).rowCount, 0)
    } finally {
      await store.pool.query("DROP TRIGGER reject_test_audit ON scale_runtime.audit_log; DROP FUNCTION scale_runtime.reject_test_audit()")
    }
    const completed = await workerRuntimeStore.completeWithAudit(completedLease.id, completedLease.leaseOwner!, completedLease.leaseToken!, completionOutput, {
      serviceId: JULIA_WORKER_SERVICE,
      runtime: "julia",
      resultKey: `compute/${completedLease.id}/results/${completionOutput.digest}.json`,
    })
    assert.equal(completed.outputAdmission, "UNADMITTED")
    await workerRuntimeStore.recordCost({ ...completedCost, actualMicrousd: 80 })
    await workerRuntimeStore.recordCost(completedCost)
    const cost = await store.pool.query<{ charged: string; attempt: number; token_hash: string }>(
      "SELECT COALESCE(actual_microusd, estimated_microusd)::text AS charged, attempt, lease_token_hash AS token_hash FROM scale_runtime.compute_cost WHERE job_id = $1",
      [completed.id],
    )
    assert.equal(cost.rows[0]?.charged, "80")
    assert.equal(cost.rows[0]?.attempt, completedLease.attempt)
    assert.match(cost.rows[0]?.token_hash ?? "", /^[a-f0-9]{64}$/)
    assert.notEqual(cost.rows[0]?.token_hash, completedLease.leaseToken)
    const completionAudit = await store.pool.query<{
      actor_id: string; service_id: string; action: string; resource: string; outcome: "succeeded" | "failed"
      detail: Record<string, unknown>; previous_hash: string; event_hash: string; occurred_at: Date
    }>("SELECT actor_id, service_id, action, resource, outcome, detail, previous_hash, event_hash, occurred_at FROM scale_runtime.audit_log WHERE resource = $1", [completed.id])
    assert.equal(completionAudit.rowCount, 1)
    const audit = completionAudit.rows[0]
    assert.equal(audit.event_hash, hashCanonical({
      tenantId: "tenant-a",
      actorId: audit.actor_id,
      serviceId: audit.service_id,
      action: audit.action,
      resource: audit.resource,
      outcome: audit.outcome,
      detail: audit.detail,
      previousHash: audit.previous_hash,
      occurredAt: audit.occurred_at.toISOString(),
    }), "PostgreSQL service audit hashing must exactly match the JavaScript canonical hash contract.")
    const failedCost = {
      tenantId: failedLease.tenantId,
      jobId: failedLease.id,
      attempt: failedLease.attempt,
      workerId: failedLease.leaseOwner!,
      leaseToken: failedLease.leaseToken!,
      runtime: "julia" as const,
      estimatedMicrousd: requiredJuliaEstimate,
    }
    await workerRuntimeStore.recordCost(failedCost)
    const retry = await workerRuntimeStore.failWithAudit(failedLease.id, failedLease.leaseOwner!, failedLease.leaseToken!, {
      code: "kernel-timeout",
      detail: "The bounded worker timed out.",
      retryBaseMs: 10,
    }, { serviceId: JULIA_WORKER_SERVICE, runtime: "julia" })
    assert.equal(retry.state, "retry")
    await new Promise((resolve) => setTimeout(resolve, 20))
    const retryLease = await leaseJulia("c", 100)
    assert.equal(retryLease?.id, failedLease.id)
    const retryCost = {
      ...failedCost,
      attempt: retryLease!.attempt,
      workerId: retryLease!.leaseOwner!,
      leaseToken: retryLease!.leaseToken!,
    }
    await assert.rejects(
      workerRuntimeStore.recordCost({ ...retryCost, workerId: failedLease.leaseOwner!, leaseToken: failedLease.leaseToken! }),
      (error: unknown) => isFoundationError(error) && error.code === "cost-lease" && error.http === 409,
    )
    await workerRuntimeStore.recordCost(retryCost)
    const retryCosts = await store.pool.query<{ attempts: string; charged: string }>(
      "SELECT COUNT(*)::text AS attempts, SUM(COALESCE(actual_microusd, estimated_microusd))::text AS charged FROM scale_runtime.compute_cost WHERE job_id = $1",
      [failedLease.id],
    )
    assert.deepEqual(retryCosts.rows[0], { attempts: "2", charged: String(requiredJuliaEstimate * 2) })

    await store.setQuota({ tenantId: "tenant-billing", maxQueued: 4, maxActive: 3, maxPayloadBytes: 4096 })
    await store.setBudget("tenant-billing", 10_000)
    for (const [id, digestValue] of [
      ["billing-period-target", "1".repeat(64)],
      ["billing-period-companion", "2".repeat(64)],
      ["billing-current-companion", "3".repeat(64)],
    ] as const) {
      await store.enqueue({
        ...input(id, { tenantId: "tenant-billing", inputDigest: digestValue, priority: 100 }),
        id,
        now: start,
      })
    }
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET max_concurrency = 4 WHERE contract_id = $1 AND contract_version = $2",
      [transformation().id, transformation().version],
    )
    const billingLeases = await Promise.all([
      leaseJulia("billing-target", 60_000),
      leaseJulia("billing-companion", 60_000),
      leaseJulia("billing-current", 60_000),
    ])
    await store.pool.query(
      "UPDATE scale_runtime.transformation_contract SET max_concurrency = $3 WHERE contract_id = $1 AND contract_version = $2",
      [transformation().id, transformation().version, transformation().resources.maxConcurrency],
    )
    const billingById = new Map(billingLeases.map((job) => [job?.id, job!]))
    const billingCost = (jobId: string) => {
      const job = billingById.get(jobId)!
      assert.ok(job)
      return {
        tenantId: "tenant-billing",
        jobId,
        attempt: job.attempt,
        workerId: job.leaseOwner!,
        leaseToken: job.leaseToken!,
        runtime: "julia" as const,
        estimatedMicrousd: requiredJuliaEstimate,
      }
    }
    const periodTargetCost = billingCost("billing-period-target")
    await workerRuntimeStore.recordCost(periodTargetCost)
    await workerRuntimeStore.recordCost(billingCost("billing-period-companion"))
    await workerRuntimeStore.recordCost(billingCost("billing-current-companion"))
    await store.pool.query(
      `UPDATE scale_runtime.compute_cost
       SET actual_microusd = CASE job_id
             WHEN 'billing-period-companion' THEN 70
             WHEN 'billing-current-companion' THEN 1000
             ELSE NULL
           END,
           created_at = CASE job_id
         WHEN 'billing-period-target' THEN '2025-01-01T00:30:00Z'::timestamptz
         WHEN 'billing-period-companion' THEN '2025-01-31T23:30:00Z'::timestamptz
         ELSE clock_timestamp()
       END
       WHERE tenant_id = 'tenant-billing'`,
    )
    await Promise.all(billingLeases.map((job) => workerRuntimeStore.failWithAudit(
      job!.id,
      job!.leaseOwner!,
      job!.leaseToken!,
      { code: "billing-boundary-test", detail: "Release the billing boundary test lease.", retryBaseMs: 60_000 },
      { serviceId: JULIA_WORKER_SERVICE, runtime: "julia" },
    )))
    await store.setBudget("tenant-billing", 900)
    const timezoneClient = await workerRuntimeStore.pool.connect()
    try {
      await timezoneClient.query("BEGIN")
      await timezoneClient.query("SET LOCAL TIME ZONE 'Pacific/Kiritimati'")
      await assert.rejects(
        timezoneClient.query(
          "SELECT scale_runtime.worker_record_cost_v1($1, $2, $3, $4, $5, $6, $7, $8)",
          [periodTargetCost.tenantId, periodTargetCost.jobId, periodTargetCost.attempt, periodTargetCost.workerId,
            periodTargetCost.leaseToken, periodTargetCost.runtime, periodTargetCost.estimatedMicrousd, 840],
        ),
        (error: unknown) => (error as { code?: string }).code === "P1004",
      )
      await timezoneClient.query("ROLLBACK")
    } finally {
      timezoneClient.release()
    }
    await workerRuntimeStore.recordCost({ ...periodTargetCost, actualMicrousd: 800 })
    const finalizedPriorPeriod = await store.pool.query<{ actual_microusd: string }>(
      "SELECT actual_microusd::text FROM scale_runtime.compute_cost WHERE job_id = 'billing-period-target'",
    )
    assert.equal(finalizedPriorPeriod.rows[0]?.actual_microusd, "800", "A prior-period finalization must use its original UTC month, not the current billing month.")

    await store.setQuota({ tenantId: "tenant-budget-blocked", maxQueued: 2, maxActive: 1, maxPayloadBytes: 4096 })
    await store.setQuota({ tenantId: "tenant-budget-open", maxQueued: 2, maxActive: 1, maxPayloadBytes: 4096 })
    await store.setBudget("tenant-budget-blocked", requiredJuliaEstimate - 1)
    await store.setBudget("tenant-budget-open", requiredJuliaEstimate * 2)
    await store.enqueue({
      ...input("budget-blocked", { tenantId: "tenant-budget-blocked", inputDigest: "4".repeat(64), priority: 100 }),
      id: "budget-blocked",
      now: start,
    })
    await store.enqueue({
      ...input("budget-open", { tenantId: "tenant-budget-open", inputDigest: "5".repeat(64), priority: 90 }),
      id: "budget-open",
      now: start,
    })
    const affordableLease = await leaseJulia("budget-open", 60_000)
    assert.equal(affordableLease?.id, "budget-open", "An over-budget high-priority tenant must not starve an affordable candidate.")
    const affordableReservation = await store.pool.query<{ estimated_microusd: string }>(
      "SELECT estimated_microusd::text FROM scale_runtime.compute_cost WHERE job_id = 'budget-open' AND attempt = $1",
      [affordableLease!.attempt],
    )
    assert.equal(affordableReservation.rows[0]?.estimated_microusd, String(requiredJuliaEstimate))
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_cost WHERE job_id = 'budget-blocked'")).rowCount, 0)
    await workerRuntimeStore.failWithAudit(
      affordableLease!.id,
      affordableLease!.leaseOwner!,
      affordableLease!.leaseToken!,
      { code: "budget-filter-test", detail: "Release the affordable budget test lease.", retryBaseMs: 60_000 },
      { serviceId: JULIA_WORKER_SERVICE, runtime: "julia" },
    )

    const lineageInputs = Array.from({ length: 101 }, (_, index) => `obs-lineage-input-${index}`)
    await store.enqueue({
      ...input("pg-lineage-limit", { inputDigest: "d".repeat(64), inputObservationIds: lineageInputs }),
      id: "pg-lineage-limit",
      now: new Date(start.getTime() + 201),
    })
    const lineageLease = await leaseJulia("lineage", 100)
    assert.equal(lineageLease?.id, "pg-lineage-limit")
    await assert.rejects(
      workerRuntimeStore.completeWithAudit(lineageLease!.id, lineageLease!.leaseOwner!, lineageLease!.leaseToken!, {
        digest: "d".repeat(64),
        observationIds: Array.from({ length: 1_000 }, (_, index) => `obs-lineage-output-${index}`),
        artifactIds: [],
      }, { serviceId: JULIA_WORKER_SERVICE, runtime: "julia", resultKey: `compute/${lineageLease!.id}/results/${"d".repeat(64)}.json` }),
      (error: unknown) => isFoundationError(error) && error.code === "compute-lineage-limit",
    )
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_lineage WHERE job_id = 'pg-lineage-limit'")).rowCount, 0)
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_artifact_lineage WHERE job_id = 'pg-lineage-limit'")).rowCount, 0)

    await assert.rejects(
      publisherRuntimeStore.leaseOutbox("publisher-a", { limit: 10, leaseMs: 50 }),
      (error: unknown) => (error as { code?: string }).code === "42501",
      "The publisher login cannot select an arbitrary service identity.",
    )
    const events = await publisherRuntimeStore.leaseOutbox(OUTBOX_PUBLISHER_SERVICE, { limit: 10, leaseMs: 50 })
    assert.equal(events.length, 1)
    assert.equal(events[0].topic, "compute.completed")
    assert.match(events[0].leaseToken ?? "", /^[0-9a-f-]{36}$/)
    await assert.rejects(
      publisherRuntimeStore.pool.query("SELECT * FROM scale_runtime.compute_outbox WHERE event_id = $1", [events[0].id]),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      publisherRuntimeStore.pool.query("UPDATE scale_runtime.compute_outbox SET attempts = attempts + 1 WHERE event_id = $1", [events[0].id]),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      publisherRuntimeStore.markPublishedWithAudit(events[0].id, "publisher-without-lease", events[0].leaseToken!, { serviceId: "publisher-without-lease", duplicateAppendAvoided: false }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      publisherRuntimeStore.markPublishedWithAudit(events[0].id, OUTBOX_PUBLISHER_SERVICE, "stale-outbox-lease-token", { serviceId: OUTBOX_PUBLISHER_SERVICE, duplicateAppendAvoided: false }),
      (error: unknown) => isFoundationError(error) && error.code === "outbox-lease" && error.http === 409,
    )
    await new Promise((resolve) => setTimeout(resolve, 60))
    const replacementEvents = await publisherRuntimeStore.leaseOutbox(OUTBOX_PUBLISHER_SERVICE, { limit: 10, leaseMs: 1_000 })
    assert.equal(replacementEvents.length, 1)
    assert.notEqual(replacementEvents[0].leaseToken, events[0].leaseToken)
    await assert.rejects(
      publisherRuntimeStore.markPublishedWithAudit(events[0].id, OUTBOX_PUBLISHER_SERVICE, events[0].leaseToken!, { serviceId: OUTBOX_PUBLISHER_SERVICE, duplicateAppendAvoided: false }),
      (error: unknown) => isFoundationError(error) && error.code === "outbox-lease" && error.http === 409,
    )
    const published = await publisherRuntimeStore.markPublishedWithAudit(replacementEvents[0].id, OUTBOX_PUBLISHER_SERVICE, replacementEvents[0].leaseToken!, { serviceId: OUTBOX_PUBLISHER_SERVICE, duplicateAppendAvoided: true })
    assert.equal(published.publishedAt != null, true)
    assert.equal(published.leaseToken, null)
    await assert.rejects(
      publisherRuntimeStore.markPublishedWithAudit(replacementEvents[0].id, OUTBOX_PUBLISHER_SERVICE, replacementEvents[0].leaseToken!, { serviceId: OUTBOX_PUBLISHER_SERVICE, duplicateAppendAvoided: true }),
      (error: unknown) => isFoundationError(error) && error.code === "outbox-lease" && error.http === 409,
    )
    await assert.rejects(
      publisherRuntimeStore.recordAudit({ tenantId: "tenant-a", actorId: OUTBOX_PUBLISHER_SERVICE, serviceId: OUTBOX_PUBLISHER_SERVICE, action: "outbox.publish", resource: events[0].id, outcome: "succeeded", detail: {} }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.audit_log WHERE resource = $1 AND action = 'outbox.publish'", [events[0].id])).rowCount, 1)

    await new Promise((resolve) => setTimeout(resolve, 120))
    const replacementLease = await leaseJulia("c", 1_000)
    assert.equal(replacementLease?.id, retryLease?.id)
    assert.notEqual(replacementLease?.leaseToken, retryLease?.leaseToken)
    const rejectsStaleLease = (promise: Promise<unknown>) => assert.rejects(
      promise,
      (error: unknown) => isFoundationError(error) && error.code === "compute-lease" && error.http === 409,
    )
    await rejectsStaleLease(workerRuntimeStore.heartbeat(retryLease!.id, retryLease!.leaseOwner!, retryLease!.leaseToken!, { leaseMs: 1_000 }))
    await rejectsStaleLease(workerRuntimeStore.completeWithAudit(retryLease!.id, retryLease!.leaseOwner!, retryLease!.leaseToken!, {
      digest: "f".repeat(64), observationIds: ["stale-pg-observation"], artifactIds: [],
    }, { serviceId: JULIA_WORKER_SERVICE, runtime: "julia", resultKey: `compute/${retryLease!.id}/results/${"f".repeat(64)}.json` }))
    await rejectsStaleLease(workerRuntimeStore.failWithAudit(retryLease!.id, retryLease!.leaseOwner!, retryLease!.leaseToken!, {
      code: "stale-worker", detail: "The expired PostgreSQL lease must be fenced.",
    }, { serviceId: JULIA_WORKER_SERVICE, runtime: "julia" }))
    const fencedFailure = await workerRuntimeStore.failWithAudit(replacementLease!.id, replacementLease!.leaseOwner!, replacementLease!.leaseToken!, {
      code: "fresh-worker", detail: "The current fenced lease may transition the job.",
    }, { serviceId: JULIA_WORKER_SERVICE, runtime: "julia" })
    assert.equal(fencedFailure.state, "dead-letter")
    assert.equal(fencedFailure.leaseToken, null)
    assert.equal((await store.stateCounts()).succeeded, 1)
    await store.setQuota({ tenantId: "tenant-metrics", maxQueued: 4, maxActive: 1, maxPayloadBytes: 4096 })
    await store.setQuota({ tenantId: "tenant-metrics-outside", maxQueued: 1, maxActive: 1, maxPayloadBytes: 4096 })
    const metricsJobs = [
      ["metrics-before-month", "tenant-metrics", "1"],
      ["metrics-at-month-start", "tenant-metrics", "2"],
      ["metrics-before-month-end", "tenant-metrics", "3"],
      ["metrics-at-next-month", "tenant-metrics", "4"],
      ["metrics-outside-only", "tenant-metrics-outside", "5"],
    ] as const
    for (const [jobId, tenantId, digestCharacter] of metricsJobs) {
      await store.enqueue({
        ...input(jobId, {
          tenantId,
          inputDigest: digestCharacter.repeat(64),
          payload: { tenantSecret: `${tenantId}:${jobId}` },
        }),
        id: jobId,
      })
    }
    await store.pool.query(
      `WITH utc_bounds AS (
         SELECT utc_month_start AT TIME ZONE 'UTC' AS month_start,
                (utc_month_start + interval '1 month') AT TIME ZONE 'UTC' AS month_end
         FROM (
           SELECT date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AS utc_month_start
         ) anchor
       ), metric_cost(job_id, tenant_id, estimated_microusd, actual_microusd, boundary) AS (
         VALUES
           ('metrics-before-month', 'tenant-metrics', 1000::bigint, NULL::bigint, 'before'),
           ('metrics-at-month-start', 'tenant-metrics', 10::bigint, NULL::bigint, 'start'),
           ('metrics-before-month-end', 'tenant-metrics', 20::bigint, 25::bigint, 'inside-end'),
           ('metrics-at-next-month', 'tenant-metrics', 2000::bigint, NULL::bigint, 'end'),
           ('metrics-outside-only', 'tenant-metrics-outside', 500::bigint, NULL::bigint, 'before')
       )
       INSERT INTO scale_runtime.compute_cost
         (tenant_id, job_id, attempt, worker_id, lease_token_hash, runtime,
          estimated_microusd, actual_microusd, created_at)
       SELECT metric_cost.tenant_id, metric_cost.job_id, 1, 'metrics-fixture', repeat('9', 64), 'julia',
              metric_cost.estimated_microusd, metric_cost.actual_microusd,
              CASE metric_cost.boundary
                WHEN 'before' THEN utc_bounds.month_start - interval '1 microsecond'
                WHEN 'start' THEN utc_bounds.month_start
                WHEN 'inside-end' THEN utc_bounds.month_end - interval '1 microsecond'
                ELSE utc_bounds.month_end
              END
       FROM metric_cost CROSS JOIN utc_bounds`,
    )
    await assert.rejects(
      metricsRuntimeStore.pool.query("SELECT tenant_id, payload, lease_token FROM scale_runtime.compute_job"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await assert.rejects(
      metricsRuntimeStore.pool.query("SELECT * FROM scale_runtime.compute_cost"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    await metricsRuntimeStore.pool.query("SET TIME ZONE 'Pacific/Kiritimati'")
    const metricsTimezone = await metricsRuntimeStore.pool.query<{ TimeZone: string }>("SHOW TIME ZONE")
    assert.equal(metricsTimezone.rows[0]?.TimeZone, "Pacific/Kiritimati")
    const rawStateMetrics = await metricsRuntimeStore.pool.query("SELECT * FROM scale_runtime.metrics_job_state_counts_v1()")
    assert.deepEqual(Object.keys(rawStateMetrics.rows[0] ?? {}).sort(), ["job_count", "job_state"])
    const adminStateRows = await store.pool.query<{ state: ComputeJobState; count: string }>(
      "SELECT state, count(*)::text AS count FROM scale_runtime.compute_job GROUP BY state",
    )
    const expectedStateCounts: Record<ComputeJobState, number> = {
      queued: 0, leased: 0, retry: 0, succeeded: 0, "dead-letter": 0, cancelled: 0,
    }
    for (const row of adminStateRows.rows) expectedStateCounts[row.state] = Number(row.count)
    assert.deepEqual(await metricsRuntimeStore.stateCounts(), expectedStateCounts)
    const rawCostMetrics = await metricsRuntimeStore.pool.query("SELECT * FROM scale_runtime.metrics_current_month_costs_v1()")
    assert.deepEqual(Object.keys(rawCostMetrics.rows[0] ?? {}).sort(), ["microusd", "tenant_id"])
    const monthlyCosts = await metricsRuntimeStore.monthlyComputeCosts()
    assert.equal(monthlyCosts.find((row) => row.tenantId === "tenant-metrics")?.microusd, 35)
    assert.equal(monthlyCosts.some((row) => row.tenantId === "tenant-metrics-outside"), false)
    const cache = await store.pool.query<{ tenant_id: string }>("SELECT tenant_id FROM scale_runtime.transformation_cache")
    assert.deepEqual(cache.rows.map((row) => row.tenant_id), ["tenant-a"])
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_artifact_lineage WHERE output_artifact_id = 'artifact-pg-output'")).rowCount, 2)
    const policies = await store.pool.query<{ policyname: string }>("SELECT policyname FROM pg_policies WHERE schemaname = 'scale_runtime' ORDER BY policyname")
    assert.deepEqual(policies.rows.map((row) => row.policyname), [
      "acquisition_checkpoint_tenant",
      "acquisition_page_tenant",
      "acquisition_plan_revision_tenant",
      "acquisition_run_tenant",
      "action_proposal_isolation",
      "action_review_isolation",
      "action_review_revocation_isolation",
      "audit_log_isolation",
      "compute_artifact_lineage_isolation",
      "compute_attempt_event_tenant",
      "compute_cost_isolation",
      "compute_job_isolation",
      "compute_lineage_isolation",
      "compute_outbox_isolation",
      "product_correction_ack_isolation",
      "product_correction_isolation",
      "product_correction_notice_isolation",
      "product_delivery_ack_isolation",
      "product_delivery_isolation",
      "product_grant_isolation",
      "product_grant_revocation_isolation",
      "product_package_isolation",
      "read_receipt_isolation",
      "temporal_claim_isolation",
      "tenant_budget_isolation",
      "tenant_quota_isolation",
      "transformation_cache_isolation",
      "worker_contract_binding_session",
      "workflow_definition_revision_tenant",
      "workflow_occurrence_tenant",
      "workflow_run_tenant",
      "workflow_step_tenant",
    ])
    const versions = await store.pool.query<{ version: string }>("SELECT version FROM scale_runtime.schema_version ORDER BY version")
    assert.deepEqual(versions.rows.map((row) => row.version), Array.from({length:Number(SCALE_SCHEMA_VERSION)-4},(_,i)=>String(i+5).padStart(4,"0")))

    const readMixedOutputState = async () => {
      const job = await store.pool.query<{ output_observation_ids: string[]; output_artifact_ids: string[] }>(
        "SELECT output_observation_ids, output_artifact_ids FROM scale_runtime.compute_job WHERE id = $1",
        [completed.id],
      )
      const cache = await store.pool.query<{ output_observation_ids: string[]; output_artifact_ids: string[] }>(
        "SELECT output_observation_ids, output_artifact_ids FROM scale_runtime.transformation_cache WHERE source_job_id = $1",
        [completed.id],
      )
      const observationLineage = await store.pool.query<{ input_observation_id: string; output_observation_id: string }>(
        "SELECT input_observation_id, output_observation_id FROM scale_runtime.compute_lineage WHERE job_id = $1 ORDER BY input_observation_id, output_observation_id",
        [completed.id],
      )
      const artifactLineage = await store.pool.query<{ input_observation_id: string; output_artifact_id: string }>(
        "SELECT input_observation_id, output_artifact_id FROM scale_runtime.compute_artifact_lineage WHERE job_id = $1 ORDER BY input_observation_id, output_artifact_id",
        [completed.id],
      )
      return {
        job: job.rows[0],
        cache: cache.rows[0],
        observationLineage: observationLineage.rows,
        artifactLineage: artifactLineage.rows,
      }
    }
    const mixedBeforeReinstall = await readMixedOutputState()
    assert.deepEqual(mixedBeforeReinstall.job, {
      output_observation_ids: ["obs-pg-output"],
      output_artifact_ids: ["artifact-pg-output"],
    })
    assert.deepEqual(mixedBeforeReinstall.cache, mixedBeforeReinstall.job)
    assert.equal(mixedBeforeReinstall.observationLineage.length, 2)
    assert.equal(mixedBeforeReinstall.artifactLineage.length, 2)
    await store.install()
    assert.deepEqual(await readMixedOutputState(), mixedBeforeReinstall, "Reinstalling 0007 must preserve valid typed mixed outputs and both lineage kinds.")

    await store.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE")
    await store.pool.query(SCALE_SCHEMA_0004_SQL)
    await store.pool.query("ALTER SCHEMA scale_runtime OWNER TO pilot_api")
    await assert.rejects(
      store.install(),
      (error: unknown) => (error as { code?: string; message?: string }).code === "42501"
        && /owned by the authenticated installer role/.test((error as { message?: string }).message ?? ""),
      "An upgrade must fail closed before replacing capabilities in a service-owned schema.",
    )
    await store.pool.query("DO $owner$ BEGIN EXECUTE format('ALTER SCHEMA scale_runtime OWNER TO %I', current_user); END $owner$")
    await store.pool.query("ALTER TABLE scale_runtime.transformation_contract OWNER TO pilot_reviewer")
    await assert.rejects(
      store.install(),
      (error: unknown) => (error as { code?: string; message?: string }).code === "42501"
        && /Every scale_runtime object must be owned/.test((error as { message?: string }).message ?? ""),
      "An upgrade must fail closed while a service role owns a protected runtime object.",
    )
    await store.pool.query("DO $owner$ BEGIN EXECUTE format('ALTER TABLE scale_runtime.transformation_contract OWNER TO %I', current_user); END $owner$")
    await store.pool.query("ALTER ROLE pilot_worker LOGIN SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("ALTER ROLE pilot_worker_julia SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("ALTER ROLE pilot_publisher SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("ALTER ROLE pilot_metrics SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("ALTER ROLE pilot_api SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("ALTER ROLE pilot_reviewer SUPERUSER CREATEDB CREATEROLE REPLICATION INHERIT BYPASSRLS")
    await store.pool.query("GRANT pilot_publisher TO pilot_worker_julia")
    await store.pool.query("GRANT pilot_publisher TO pilot_metrics")
    await store.pool.query("GRANT pilot_publisher TO pilot_api, pilot_reviewer")
    await store.pool.query(`CREATE ROLE ${delegateRole} NOLOGIN`)
    delegateCreated = true
    await store.pool.query(`GRANT pilot_api TO ${delegateRole}`)
    await store.pool.query("GRANT CREATE ON SCHEMA scale_runtime TO pilot_worker, pilot_worker_julia, pilot_publisher, pilot_metrics, pilot_api, pilot_reviewer")
    await store.pool.query("GRANT ALL ON scale_runtime.transformation_contract, scale_runtime.tenant_quota TO pilot_worker_julia")
    await store.pool.query("GRANT ALL ON ALL FUNCTIONS IN SCHEMA scale_runtime TO pilot_worker_julia")
    await store.pool.query("GRANT ALL ON ALL TABLES IN SCHEMA scale_runtime TO pilot_metrics")
    await store.pool.query("GRANT ALL ON ALL FUNCTIONS IN SCHEMA scale_runtime TO pilot_metrics")
    await store.pool.query("GRANT ALL ON ALL SEQUENCES IN SCHEMA scale_runtime TO pilot_metrics")
    await store.pool.query("GRANT ALL ON SCHEMA scale_runtime TO PUBLIC")
    await store.pool.query("GRANT ALL ON ALL TABLES IN SCHEMA scale_runtime TO PUBLIC")
    await store.pool.query("GRANT ALL ON ALL FUNCTIONS IN SCHEMA scale_runtime TO PUBLIC")
    await store.pool.query("GRANT ALL ON ALL SEQUENCES IN SCHEMA scale_runtime TO PUBLIC")
    await store.pool.query("GRANT SELECT (payload) ON scale_runtime.compute_job TO PUBLIC, pilot_worker, pilot_worker_julia, pilot_publisher, pilot_metrics, pilot_api, pilot_reviewer")
    if (runtimeRoles.has("pilot_worker")) {
      assert.equal(await tablePrivilege("pilot_worker", "transformation_contract", "INSERT"), true, "The frozen 0004 fixture must reproduce its broad worker grant.")
      assert.equal(await tablePrivilege("pilot_worker", "tenant_budget", "UPDATE"), true, "The frozen 0004 fixture must reproduce its broad budget grant.")
    }
    if (runtimeRoles.has("pilot_publisher")) {
      assert.equal(await tablePrivilege("pilot_publisher", "tenant_quota", "UPDATE"), true, "The frozen 0004 fixture must reproduce its broad publisher grant.")
    }
    assert.equal(await tablePrivilege("pilot_metrics", "compute_job", "SELECT"), true, "The upgrade fixture must reproduce the legacy metrics data grant.")
    assert.equal(await tablePrivilege("pilot_api", "tenant_quota", "UPDATE"), true, "The upgrade fixture must reproduce inherited PUBLIC table access.")
    assert.equal(await sequencePrivilege("pilot_reviewer", "audit_log_seq_seq", "USAGE"), true, "The upgrade fixture must reproduce inherited PUBLIC sequence access.")
    assert.equal(await schemaPrivilege("pilot_metrics", "CREATE"), true, "The upgrade fixture must reproduce a dangerous manual schema grant.")
    const seededColumnAcls = await store.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM pg_attribute attribute_row
       CROSS JOIN LATERAL aclexplode(attribute_row.attacl) column_acl
       WHERE attribute_row.attrelid = 'scale_runtime.compute_job'::regclass
         AND attribute_row.attname = 'payload'`,
    )
    assert.ok(Number(seededColumnAcls.rows[0]?.count) >= 7, "The upgrade fixture must reproduce explicit service and PUBLIC column grants.")
    const legacyVersion = await store.pool.query<{ version: string }>("SELECT version FROM scale_runtime.schema_version")
    assert.deepEqual(legacyVersion.rows.map((row) => row.version), ["0004"])
    const legacyArtifactColumn = await store.pool.query<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'scale_runtime' AND table_name = 'compute_job' AND column_name = 'output_artifact_ids'
       ) AS present`,
    )
    assert.equal(legacyArtifactColumn.rows[0]?.present, false, "The migration fixture must be a real 0004 schema, not a relabelled 0005 install.")
    const artifactSpec = scalingTransformationCatalog(repoRoot).find((item) => item.id === "cost.volume-breakpoint")
    const legacySettlementSpec = scalingTransformationCatalog(repoRoot).find((item) => item.id === "decision.settlement-capture")
    assert.ok(artifactSpec)
    assert.ok(legacySettlementSpec)
    await store.registerTransformation(artifactSpec)
    await store.registerTransformation(legacySettlementSpec)
    await store.setQuota({ tenantId: "tenant-a", maxQueued: 3, maxActive: 2, maxPayloadBytes: 4096 })
    const legacyDigest = "7".repeat(64)
    const longLegacyJobId = `legacy-${"x".repeat(600)}`
    const longLegacyDigest = "8".repeat(64)
    await store.pool.query(
      `INSERT INTO scale_runtime.compute_job
        (id, tenant_id, contract_id, contract_version, idempotency_key, input_digest, parameter_digest,
         input_observation_ids, payload, payload_bytes, priority, state, attempt, max_attempts,
         available_at, output_digest, output_observation_ids, created_at, updated_at)
       VALUES
        ('legacy-artifact-job', 'tenant-a', $1, $2, 'legacy-artifact', $3, $4,
         ARRAY['obs-legacy'], '{}'::jsonb, 2, 0, 'succeeded', 1, 3,
         $5, $6, ARRAY['legacy-mislabelled-observation'], $5, $5)`,
      [artifactSpec.id, artifactSpec.version, "5".repeat(64), "6".repeat(64), start, legacyDigest],
    )
    await store.pool.query(
      `INSERT INTO scale_runtime.compute_job
        (id, tenant_id, contract_id, contract_version, idempotency_key, input_digest, parameter_digest,
         input_observation_ids, payload, payload_bytes, priority, state, attempt, max_attempts,
         available_at, output_digest, output_observation_ids, created_at, updated_at)
       VALUES
        ($1, 'tenant-a', $2, $3, 'legacy-long-artifact', $4, $5,
         ARRAY['obs-legacy-long'], '{}'::jsonb, 2, 0, 'succeeded', 1, 3,
         $6, $7, ARRAY['legacy-long-mislabelled-observation'], $6, $6)`,
      [longLegacyJobId, artifactSpec.id, artifactSpec.version, "9".repeat(64), "a".repeat(64), start, longLegacyDigest],
    )
    await store.pool.query(
      `INSERT INTO scale_runtime.compute_cost (tenant_id, job_id, runtime, estimated_microusd)
       VALUES ('tenant-a', 'legacy-artifact-job', 'node', 25)`,
    )
    await store.pool.query(
      "INSERT INTO scale_runtime.compute_lineage (job_id, input_observation_id, output_observation_id) VALUES ('legacy-artifact-job', 'obs-legacy', 'legacy-mislabelled-observation')",
    )
    await store.pool.query(
      `INSERT INTO scale_runtime.transformation_cache
        (tenant_id, contract_id, contract_version, input_digest, parameter_digest, output_digest,
         output_observation_ids, source_job_id)
       VALUES ('tenant-a', $1, $2, $3, $4, $5, ARRAY['legacy-mislabelled-observation'], 'legacy-artifact-job')`,
      [artifactSpec.id, artifactSpec.version, "5".repeat(64), "6".repeat(64), legacyDigest],
    )
    await store.pool.query(
      `INSERT INTO scale_runtime.compute_outbox
        (event_id, tenant_id, job_id, topic, payload, available_at, created_at)
       VALUES
        ('legacy-artifact-job:completed', 'tenant-a', 'legacy-artifact-job', 'compute.completed', $1::jsonb, $2, $2)`,
      [JSON.stringify({
        jobId: "legacy-artifact-job",
        outputDigest: legacyDigest,
        outputObservationIds: ["legacy-mislabelled-observation"],
        admission: "UNADMITTED",
      }), start],
    )
    await store.pool.query(
      `INSERT INTO scale_runtime.compute_job
        (id, tenant_id, contract_id, contract_version, idempotency_key, input_digest, parameter_digest,
         input_observation_ids, payload, payload_bytes, priority, state, attempt, max_attempts,
         available_at, created_at, updated_at)
       VALUES
        ('legacy-nonterminal-settlement', 'tenant-a', $1, $2, 'legacy-nonterminal-settlement', $3, $4,
         ARRAY['obs-legacy-settlement'], '{}'::jsonb, 2, 0, 'queued', 0, 3, $5, $5, $5)`,
      [legacySettlementSpec.id, legacySettlementSpec.version, "b".repeat(64), "c".repeat(64), start],
    )
    await assert.rejects(
      store.install(),
      (error: unknown) => (error as { code?: string }).code === "P2023",
      "An upgrade without a retained-input marker must fail closed while a legacy settlement can still be leased.",
    )
    await store.pool.query("DELETE FROM scale_runtime.compute_job WHERE id = 'legacy-nonterminal-settlement'")
    await store.install()
    await assertRuntimeRolePrivileges()
    assert.equal((await store.pool.query(
      `SELECT 1 FROM pg_auth_members membership
       JOIN pg_roles granted ON granted.oid = membership.roleid
       WHERE granted.rolname = 'pilot_api'`,
    )).rowCount, 0, "Upgrade reconciliation must revoke a service role granted to an unrelated login.")
    await store.pool.query(`DROP ROLE ${delegateRole}`)
    delegateCreated = false
    assert.equal((await metricsRuntimeStore.stateCounts()).succeeded, 2)
    await assert.rejects(
      metricsRuntimeStore.pool.query("SELECT payload, lease_token FROM scale_runtime.compute_job"),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    assert.equal(
      (await store.pool.query<{ count: string }>("SELECT count(*)::text AS count FROM scale_runtime.worker_contract_binding")).rows[0]?.count,
      "0",
      "A 0004 upgrade must fail closed until the installer authorizes exact immutable worker bindings.",
    )
    await assert.rejects(
      workerRuntimeStore.lease(`${JULIA_WORKER_SERVICE}:upgrade-without-binding`, {
        runtime: "julia",
        transformations: [{ id: artifactSpec.id, version: artifactSpec.version }],
        leaseMs: 1_000,
      }),
      (error: unknown) => (error as { code?: string }).code === "42501",
    )
    const migratedCost = await store.pool.query<{ attempt: number; worker_id: string; lease_token_hash: string }>(
      "SELECT attempt, worker_id, lease_token_hash FROM scale_runtime.compute_cost WHERE job_id = 'legacy-artifact-job'",
    )
    assert.equal(migratedCost.rows[0]?.attempt, 1)
    assert.equal(migratedCost.rows[0]?.worker_id, "legacy-migration")
    assert.match(migratedCost.rows[0]?.lease_token_hash ?? "", /^[a-f0-9]{64}$/)
    const migratedJob = await store.pool.query<{ output_observation_ids: string[]; output_artifact_ids: string[] }>(
      "SELECT output_observation_ids, output_artifact_ids FROM scale_runtime.compute_job WHERE id = 'legacy-artifact-job'",
    )
    const migratedArtifactId = `compute-result:legacy:${createHash("sha256").update(`legacy-artifact-job:${legacyDigest}`).digest("hex")}`
    assert.deepEqual(migratedJob.rows[0]?.output_observation_ids, [])
    assert.deepEqual(migratedJob.rows[0]?.output_artifact_ids, [migratedArtifactId])
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_lineage WHERE job_id = 'legacy-artifact-job'")).rowCount, 0)
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_artifact_lineage WHERE job_id = 'legacy-artifact-job' AND output_artifact_id = $1", [migratedArtifactId])).rowCount, 1)
    const migratedCache = await store.pool.query<{ output_observation_ids: string[]; output_artifact_ids: string[] }>(
      "SELECT output_observation_ids, output_artifact_ids FROM scale_runtime.transformation_cache WHERE source_job_id = 'legacy-artifact-job'",
    )
    assert.deepEqual(migratedCache.rows[0]?.output_observation_ids, [])
    assert.deepEqual(migratedCache.rows[0]?.output_artifact_ids, [migratedArtifactId])
    const migratedOutbox = await store.pool.query<{ payload: Record<string, unknown>; published_at: Date | null }>(
      "SELECT payload, published_at FROM scale_runtime.compute_outbox WHERE event_id = 'legacy-artifact-job:completed'",
    )
    assert.equal(migratedOutbox.rows[0]?.published_at, null)
    assert.deepEqual(migratedOutbox.rows[0]?.payload, {
      jobId: "legacy-artifact-job",
      outputDigest: legacyDigest,
      outputObservationIds: [],
      outputArtifactIds: [migratedArtifactId],
      admission: "UNADMITTED",
    })
    const migratedLongJob = await store.pool.query<{ output_observation_ids: string[]; output_artifact_ids: string[] }>(
      "SELECT output_observation_ids, output_artifact_ids FROM scale_runtime.compute_job WHERE id = $1",
      [longLegacyJobId],
    )
    const migratedLongArtifactId = `compute-result:legacy:${createHash("sha256").update(`${longLegacyJobId}:${longLegacyDigest}`).digest("hex")}`
    assert.deepEqual(migratedLongJob.rows[0], { output_observation_ids: [], output_artifact_ids: [migratedLongArtifactId] })
    assert.ok(migratedLongArtifactId.length <= 512)
    assert.equal((await store.pool.query(
      "SELECT 1 FROM scale_runtime.compute_artifact_lineage WHERE job_id = $1 AND output_artifact_id = $2",
      [longLegacyJobId, migratedLongArtifactId],
    )).rowCount, 1)
    const migratedVersions = await store.pool.query<{ version: string }>("SELECT version FROM scale_runtime.schema_version ORDER BY version")
    assert.deepEqual(migratedVersions.rows.map((row) => row.version), Array.from({length:Number(SCALE_SCHEMA_VERSION)-3},(_,i)=>String(i+4).padStart(4,"0")))
    await store.install()
    await assertRuntimeRolePrivileges()
    assert.equal((await metricsRuntimeStore.stateCounts()).succeeded, 2, "Reinstalling 0007 must preserve data and the metrics capability boundary.")
    await store.pool.query("DO $grant$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO pilot_api', current_database()); END $grant$")
    try {
      await store.pool.query("DROP SCHEMA scale_runtime CASCADE")
      await store.pool.query("CREATE SCHEMA scale_runtime AUTHORIZATION pilot_api")
      await assert.rejects(
        apiRuntimeStore.install(),
        (error: unknown) => (error as { code?: string; message?: string }).code === "42501"
          && /Runtime service roles cannot install/.test((error as { message?: string }).message ?? ""),
        "An actual API login must not bootstrap service-owned tables and definer functions in an empty schema.",
      )
    } finally {
      await store.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE")
      await store.pool.query("DO $grant$ BEGIN EXECUTE format('REVOKE CREATE ON DATABASE %I FROM pilot_api', current_database()); END $grant$")
    }
  } finally {
    await Promise.all(runtimeStores.map((runtimeStore) => runtimeStore.close()))
    await store.close()
    try {
      // The migration-hardening probes deliberately change global role flags.
      // Always undo their bounded changes even when an earlier assertion fails.
      if (roleChangesAllowed) await admin.query("REVOKE pilot_publisher FROM pilot_worker_julia,pilot_metrics,pilot_api,pilot_reviewer")
      if (delegateCreated) await admin.query(`DROP ROLE ${delegateRole}`)
      for (const row of roleChangesAllowed ? roleState.rows : []) {
        await admin.query(`ALTER ROLE ${row.rolname} ${row.rolcanlogin ? "LOGIN" : "NOLOGIN"} ${row.rolsuper ? "SUPERUSER" : "NOSUPERUSER"} ${row.rolcreatedb ? "CREATEDB" : "NOCREATEDB"} ${row.rolcreaterole ? "CREATEROLE" : "NOCREATEROLE"} ${row.rolreplication ? "REPLICATION" : "NOREPLICATION"} ${row.rolinherit ? "INHERIT" : "NOINHERIT"} ${row.rolbypassrls ? "BYPASSRLS" : "NOBYPASSRLS"}`)
      }
      assert.ok(JSON.stringify(await passwordDigests()) === JSON.stringify(passwordsBefore), "Scaling probes must preserve every shared runtime credential.")
      await dropLocalRehearsalDatabase(admin, database)
      assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [database])).rowCount, 0)
      console.log(JSON.stringify({ case: "scaling-owned-fixture-custody-cleanup", ownedDatabaseRemoved: true, sharedRuntimeCredentialsChanged: false, retiredFixtureJobs: retiredFixtures.length, retirement: "installer cancellation preserves jobs, attempts and cost reservations" }))
    } finally { await admin.end() }
  }
})
