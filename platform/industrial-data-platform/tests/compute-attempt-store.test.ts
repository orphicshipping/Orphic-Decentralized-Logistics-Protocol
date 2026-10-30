import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createServer } from "node:http"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { Pool } from "pg"
import { FoundationError, hashCanonical, sha256 } from "../src/foundation/canonical"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { ComputeWorker } from "../src/scaling/worker"
import { TransformationRegistry } from "../src/scaling/contracts"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { GET as readCompute } from "../src/app/api/pilot/compute/route"
import { serveSurfaceRead } from "../src/pilot/surface-read"

const enabled = process.env.ORPHIC_COMPUTE_ATTEMPT_TEST === "true"
const forbidden = (error: unknown) => (error as { code?: string }).code === "42501"

test("actual PostgreSQL leases retain immutable failures, real expiry, timeout, cancellation and success with fail-closed custody", { skip: !enabled, timeout: 30000 }, async () => {
  const ownerUrl = process.env.CLOSURE_PG_URL!
  assert.equal(new URL(ownerUrl).hostname, "127.0.0.1")
  const database = `temporal_${randomUUID().replaceAll("-", "")}`
  const admin = new Pool({ connectionString: ownerUrl })
  const url = new URL(ownerUrl); url.pathname = `/${database}`
  const runtimeUrl = (role: string) => { const u = new URL(url); u.username = role; u.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!; return u.href }
  const owner = new PostgresComputeStore(url.href)
  const api = new PostgresComputeStore(runtimeUrl("pilot_api"))
  const worker = new PostgresComputeStore(runtimeUrl("pilot_worker_node"))
  const tenantId = "tenant-attempt-custody", workerId = "pilot-worker-node:attempt-test"
  let restoreDatabase: string | null = null
  let restored: PostgresComputeStore | null = null
  let scratch: string | null = null
  try {
    await admin.query(`CREATE DATABASE ${database}`)
    await owner.install()
    await owner.setQuota({ tenantId, maxQueued: 8, maxActive: 2, maxPayloadBytes: 65536 })
    await owner.setQuota({ tenantId: "tenant-other", maxQueued: 8, maxActive: 2, maxPayloadBytes: 65536 })
    await owner.setBudget(tenantId, 1000000)
    const base = scalingTransformationCatalog(process.cwd()).find(s => s.id === "measurement.calibration-affine")!
    assert.ok(base)
    const spec = (await owner.registerTransformation({ ...base, deployment: "immutable-image", imageDigest: `sha256:${"1".repeat(64)}`, resources: { ...base.resources, timeoutMs: 100 } })).spec
    await owner.replaceWorkerContractBindings([spec])
    const enqueue = async (id: string, maxAttempts = 4) => owner.enqueue({ id, tenantId, contractId: spec.id, contractVersion: spec.version, idempotencyKey: id, inputDigest: "a".repeat(64), parameters: { bounded: true }, inputObservationIds: ["synthetic-source"], payload: { synthetic: true, secret: "excluded-from-attempts" }, maxAttempts })
    const lease = (leaseMs = 10000) => worker.lease(workerId, { leaseMs, runtime: "node", transformations: [spec] })
    const history = (id: string) => api.tenantAttemptHistory(tenantId, id)
    const fail = (id: string, token: string, code = "synthetic-failure") => worker.failWithAudit(id, workerId, token, { code, detail: "excluded diagnostic payload", retryBaseMs: 1 }, { serviceId: "pilot-worker-node", runtime: "node" })
    const complete = (id: string, token: string, resultKey = `compute/${id}/results/${"b".repeat(64)}.json`) => worker.completeWithAudit(id, workerId, token, { digest: "b".repeat(64), observationIds: ["output-observation"], artifactIds: ["output-artifact"] }, { serviceId: "pilot-worker-node", runtime: "node", resultKey })

    await enqueue("attempt-chain")
    assert.deepEqual((await history("attempt-chain")).events, [])
    const first = (await lease())!
    await assert.rejects(fail(first.id, "forged-fence"), e => e instanceof FoundationError && e.code === "compute-lease")
    assert.equal((await history(first.id)).events.length, 1)
    await fail(first.id, first.leaseToken!)
    await delay(5)
    const second = (await lease(100))!
    assert.equal(second.attempt, 2)
    const expiryWaitStarted = Date.now()
    await delay(Math.max(0, Date.parse(second.leaseUntil!) - Date.now()) + 20)
    assert.equal((await owner.recoverExpired()).length, 1)
    const expiryWaitMs = Date.now() - expiryWaitStarted
    const third = (await lease())!
    assert.equal(third.attempt, 3)
    const beforeFailedCompletion = await history(third.id)
    // The queue transition fires first, then audit/result-key validation fails:
    // the transaction must remove the new terminal custody row as well.
    await assert.rejects(complete(third.id, third.leaseToken!, "wrong-result-key"), /result key/)
    assert.deepEqual(await history(third.id), beforeFailedCompletion)
    assert.equal((await owner.job(third.id)).state, "leased")
    await complete(third.id, third.leaseToken!)
    const chain = await history(third.id)
    assert.equal(chain.events.length, 6)
    assert.deepEqual(chain.events.filter(e => e.phase === "terminal").map(e => e.outcome), ["failed", "lease-expired", "succeeded"])
    assert.equal(new Set(chain.events.map(e => e.attemptId)).size, 3)
    for (const generation of [1, 2, 3]) {
      const pair = chain.events.filter(e => e.generation === generation)
      assert.equal(pair[0].attemptId, pair[1].attemptId)
      assert.equal(pair[0].leaseTokenHash, sha256([first, second, third][generation - 1].leaseToken!))
      assert.equal(pair[0].selection.specDigest, spec.specDigest)
      assert.equal(pair[0].selection.sourceDigest, spec.sourceDigest)
      assert.equal(pair[0].selection.imageDigest, spec.imageDigest)
      assert.deepEqual(pair[0].selection.resources, spec.resources)
      assert.equal(pair[0].inputDigest, first.inputDigest)
      assert.equal(pair[0].parameterDigest, first.parameterDigest)
      assert.ok(pair.every(e => e.admission === "UNADMITTED" && !e.authoritative && e.partialResult === "none-retained"))
    }
    const success = chain.events.at(-1)!
    assert.deepEqual(success.outputObservationIds, ["output-observation"])
    assert.deepEqual(success.outputArtifactIds, ["output-artifact"])
    assert.equal(success.resultKey, `compute/${third.id}/results/${"b".repeat(64)}.json`)
    assert.equal(success.outputDigest, "b".repeat(64))
    assert.doesNotMatch(JSON.stringify(chain), /excluded|secret|diagnostic/)
    await verifyProtectedStatus(owner, runtimeUrl("pilot_api"), tenantId, first.id, chain)

    await assert.rejects(api.tenantAttemptHistory("tenant-other", first.id), e => e instanceof FoundationError && e.http === 404)
    const apiClient = await api.pool.connect()
    try {
      await apiClient.query("BEGIN")
      await apiClient.query("SELECT set_config('app.tenant_id','tenant-other',true)")
      assert.equal((await apiClient.query("SELECT * FROM scale_runtime.compute_attempt_event WHERE job_id=$1", [first.id])).rowCount, 0)
      await apiClient.query("ROLLBACK")
    } finally { apiClient.release() }
    for (const query of [
      "INSERT INTO scale_runtime.compute_attempt_event SELECT * FROM scale_runtime.compute_attempt_event LIMIT 1",
      "UPDATE scale_runtime.compute_attempt_event SET outcome='succeeded'",
      "DELETE FROM scale_runtime.compute_attempt_event",
      "TRUNCATE scale_runtime.compute_attempt_event",
      "SELECT scale_runtime.retain_compute_attempt_transition_v1()",
    ]) await assert.rejects(api.pool.query(query), forbidden)
    await assert.rejects(worker.pool.query("SELECT * FROM scale_runtime.compute_attempt_event"), forbidden)
    await assert.rejects(owner.pool.query("UPDATE scale_runtime.compute_attempt_event SET outcome='failed' WHERE phase='terminal'"), forbidden)

    // Force a real custody write failure, rather than inventing an execution.
    await enqueue("attempt-custody-rollback")
    await owner.pool.query("CREATE FUNCTION public.reject_attempt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture-custody-rejected';END$$;CREATE TRIGGER reject_attempt BEFORE INSERT ON scale_runtime.compute_attempt_event FOR EACH ROW EXECUTE FUNCTION public.reject_attempt()")
    await assert.rejects(lease(), /fixture-custody-rejected/)
    assert.equal((await owner.job("attempt-custody-rollback")).state, "queued")
    assert.deepEqual((await history("attempt-custody-rollback")).events, [])
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_cost WHERE job_id='attempt-custody-rollback'")).rows[0].n, 0)
    await owner.pool.query("DROP TRIGGER reject_attempt ON scale_runtime.compute_attempt_event;DROP FUNCTION public.reject_attempt()")
    const cancelled = (await lease())!
    await owner.cancel(tenantId, cancelled.id)
    assert.equal((await history(cancelled.id)).events.at(-1)!.outcome, "cancelled")
    await assert.rejects(complete(cancelled.id, cancelled.leaseToken!), e => e instanceof FoundationError && e.code === "compute-lease")
    await assert.rejects(api.cancel(tenantId, first.id), forbidden)

    // A genuine bounded handler timeout is reported by the existing worker.
    await enqueue("attempt-timeout", 1)
    const registry = new TransformationRegistry(); registry.register(spec)
    const computeWorker = new ComputeWorker({ lease: () => lease(), complete: () => { throw new Error("Unexpected success") }, fail: (id, _workerId, token, error) => fail(id, token, error.code) }, registry, workerId, { shutdownGraceMs: 10 })
    computeWorker.register(spec.id, spec.version, async ({ signal }) => { await delay(1000, undefined, { signal }); throw new Error("Handler should have been aborted") })
    assert.equal((await computeWorker.runOnce()).status, "dead-letter")
    assert.equal((await history("attempt-timeout")).events.at(-1)!.outcome, "timeout")
    const beforeInstall = await history(first.id)
    await owner.install()
    assert.deepEqual(await history(first.id), beforeInstall)
    const backupSource = await readFile(new URL("../scripts/pilot-backup.sh", import.meta.url), "utf8")
    const checkpointSql = backupSource.match(/checkpoint_sql="([\s\S]*?)"\n\ncapture_checkpoint/)![1].replaceAll('\\"', '"')
    const checkpoint = (await owner.pool.query(checkpointSql)).rows[0].json_build_object
    assert.equal(checkpoint.schemaVersion, SCALE_SCHEMA_VERSION)
    assert.equal(checkpoint.attemptEventCount, 10)
    assert.ok(checkpoint.attemptEventWatermark)
    for (const contract of scalingTransformationCatalog(process.cwd())) if (contract.id !== spec.id) await owner.registerTransformation(contract)
    const validationSql = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { encoding: "utf8" })
    await owner.pool.query(validationSql)
    for (const [damage, repair] of [
      ["ALTER POLICY compute_attempt_event_tenant ON scale_runtime.compute_attempt_event USING (true)", "DROP POLICY compute_attempt_event_tenant ON scale_runtime.compute_attempt_event;CREATE POLICY compute_attempt_event_tenant ON scale_runtime.compute_attempt_event USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'') AND EXISTS(SELECT 1 FROM scale_runtime.compute_job job WHERE job.id=job_id AND job.tenant_id=compute_attempt_event.tenant_id))"],
      ["ALTER TABLE scale_runtime.compute_job DISABLE TRIGGER compute_job_attempt_custody", "ALTER TABLE scale_runtime.compute_job ENABLE TRIGGER compute_job_attempt_custody"],
      ["ALTER TABLE scale_runtime.compute_attempt_event DISABLE TRIGGER compute_attempt_event_immutable", "ALTER TABLE scale_runtime.compute_attempt_event ENABLE TRIGGER compute_attempt_event_immutable"],
      ["ALTER TABLE scale_runtime.compute_attempt_event DISABLE TRIGGER compute_attempt_event_no_truncate", "ALTER TABLE scale_runtime.compute_attempt_event ENABLE TRIGGER compute_attempt_event_no_truncate"],
      ["GRANT INSERT ON scale_runtime.compute_attempt_event TO pilot_api", "REVOKE INSERT ON scale_runtime.compute_attempt_event FROM pilot_api"],
    ]) {
      await owner.pool.query(damage)
      try { await assert.rejects(owner.pool.query(validationSql), /compute attempt custody|direct table access/) }
      finally { await owner.pool.query("ROLLBACK"); await owner.pool.query(repair) }
    }
    await owner.pool.query(validationSql)
    // Optional native binaries perform a populated dump/restore, preserving ACLs.
    // Credentials go in the child environment and never in command arguments.
    const pgBin = process.env.ORPHIC_COMPUTE_ATTEMPT_PG_BIN
    if (pgBin) {
      restoreDatabase = `temporal_${randomUUID().replaceAll("-", "")}`
      await admin.query(`CREATE DATABASE ${restoreDatabase}`)
      scratch = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-attempt-restore-"))
      const dump = path.join(scratch, "attempts.dump")
      fs.writeFileSync(dump, "", { mode: 0o600 })
      const pgEnv = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password) }
      execFileSync(path.join(pgBin, "pg_dump"), ["--dbname", database, "--format=custom", "--file", dump], { env: pgEnv })
      execFileSync(path.join(pgBin, "pg_restore"), ["--dbname", restoreDatabase, "--no-owner", "--exit-on-error", dump], { env: pgEnv })
      const restoredUrl = new URL(url); restoredUrl.pathname = `/${restoreDatabase}`
      restored = new PostgresComputeStore(restoredUrl.href)
      assert.deepEqual(await restored.tenantAttemptHistory(tenantId, first.id), chain)
      assert.deepEqual((await restored.pool.query("SELECT * FROM scale_runtime.compute_attempt_event ORDER BY job_id,generation,phase")).rows, (await owner.pool.query("SELECT * FROM scale_runtime.compute_attempt_event ORDER BY job_id,generation,phase")).rows)
      await restored.pool.query(validationSql)
      await assert.rejects(restored.pool.query("DELETE FROM scale_runtime.compute_attempt_event"), forbidden)
      console.log(JSON.stringify({ case: "compute-attempt-native-populated-restore", result: "passed", tables: Number((await restored.pool.query("SELECT count(*) FROM information_schema.tables WHERE table_schema='scale_runtime'")).rows[0].count), retainedEvents: 10, aclPreserved: true, exactTenantJobPolicyVerified: true, immutableTriggersVerified: true }))
    }
    console.log(JSON.stringify({ case: "compute-attempt-native-custody", result: "passed", actualLeaseGenerations: 5, terminalOutcomes: ["failed", "lease-expired", "succeeded", "cancelled", "timeout"], realExpiryWaitMs: expiryWaitMs, forgedFenceRefused: true, wrongTenantRefused: true, custodyWriteFailureRolledBackLeaseAndReservation: true, failedAuditRolledBackTerminal: true, admission: "UNADMITTED" }))
  } finally {
    await restored?.close()
    await Promise.all([api.close(), worker.close(), owner.close()])
    if (restoreDatabase) await dropLocalRehearsalDatabase(admin, restoreDatabase)
    await dropLocalRehearsalDatabase(admin, database)
    await admin.end()
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true })
  }
})

async function verifyProtectedStatus(owner: PostgresComputeStore, apiUrl: string, tenantId: string, jobId: string, history: unknown) {
  const priorEnv = { ...process.env }
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const key = { ...await exportJWK(publicKey), kid: "attempt-status-test", alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ keys: [key] })) })
  await new Promise<void>(resolve => jwks.listen(0, "127.0.0.1", resolve))
  try {
    const address = jwks.address(); assert.ok(address && typeof address === "object")
    const issuer = `http://127.0.0.1:${address.port}/`
    Object.assign(process.env, {
      PILOT_DATABASE_URL: apiUrl, PILOT_SERVICE_ID: "pilot-api", PILOT_METRICS_TOKEN: "synthetic-status-only",
      PILOT_LOCAL_REHEARSAL: "true", PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "attempt-status", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "minio", PILOT_OBJECT_ENDPOINT: "http://127.0.0.1:1", PILOT_OBJECT_BUCKET: "unused-status-only",
      PILOT_OBJECT_ACCESS_KEY: "unused-status-only", PILOT_OBJECT_SECRET_KEY: "unused-status-only", PILOT_OBJECT_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      PILOT_OBJECT_RETENTION_MODE: "object-lock",
    })
    const token = async (tenant: string) => new SignJWT({ tenant_id: tenant, roles: ["pilot:compute-read", "pilot:export"] })
      .setProtectedHeader({ alg: "RS256", kid: key.kid }).setIssuer(issuer).setAudience("attempt-status").setSubject("attempt-inspector").setIssuedAt().setExpirationTime("5m").sign(privateKey)
    const bearer = await token(tenantId)
    const request = (tenant: string, auth: string, purpose: string, url: string) => new Request(url, { headers: { authorization: `Bearer ${auth}`, "x-tenant-id": tenant, "x-read-purpose": purpose } })
    const response = await readCompute(request(tenantId, bearer, "compute-status", `http://pilot.example/api/pilot/compute?jobId=${jobId}`))
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.attemptHistory, history)
    assert.equal(response.headers.get("x-result-digest"), hashCanonical(body))
    const receipt = (await owner.pool.query("SELECT result_digest FROM scale_runtime.read_receipt WHERE receipt_hash=$1", [response.headers.get("x-read-receipt-hash")])).rows[0]
    assert.equal(receipt.result_digest, hashCanonical(body))
    const exported = await serveSurfaceRead(request(tenantId, bearer, "read-surface:export", "http://pilot.example/api/pilot/read"), { surface: "export", source: { kind: "compute", jobId, include: "status" } })
    assert.equal(exported.status, 200)
    assert.deepEqual((await exported.json()).attemptHistory, history)
    const denied = await readCompute(request("tenant-other", await token("tenant-other"), "compute-status", `http://pilot.example/api/pilot/compute?jobId=${jobId}`))
    assert.equal(denied.status, 404)
    assert.equal(Object.hasOwn(await denied.json(), "attemptHistory"), false)
  } finally {
    await new Promise<void>((resolve, reject) => jwks.close(error => error ? reject(error) : resolve()))
    for (const name of Object.keys(process.env)) if (!(name in priorEnv)) delete process.env[name]
    Object.assign(process.env, priorEnv)
  }
}

test("legacy cutover preserves explicit unrecorded generations and the read model bounds actual retry history", { skip: !enabled, timeout: 30000 }, async () => {
  const database = `temporal_${randomUUID().replaceAll("-", "")}`
  const admin = new Pool({ connectionString: process.env.CLOSURE_PG_URL })
  const url = new URL(process.env.CLOSURE_PG_URL!); url.pathname = `/${database}`
  const workerUrl = new URL(url); workerUrl.username = "pilot_worker_node"; workerUrl.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
  const owner = new PostgresComputeStore(url.href), worker = new PostgresComputeStore(workerUrl.href)
  const tenantId = "tenant-attempt-cutover", workerId = "pilot-worker-node:cutover-test"
  try {
    await admin.query(`CREATE DATABASE ${database}`)
    // Historical rows are deliberately a frozen legacy migration fixture,
    // never presented as observed modern executions or backfilled outcomes.
    await owner.pool.query(await readFile(new URL("./fixtures/scale-runtime-0004.sql", import.meta.url), "utf8"))
    await owner.setQuota({ tenantId, maxQueued: 8, maxActive: 2, maxPayloadBytes: 65536 })
    const base = scalingTransformationCatalog(process.cwd()).find(s => s.id === "measurement.calibration-affine")!
    const spec = (await owner.registerTransformation({ ...base, deployment: "immutable-image", imageDigest: `sha256:${"2".repeat(64)}` })).spec
    for (const [id, state, attempt] of [["legacy-done", "succeeded", 2], ["legacy-running", "leased", 3]] as const) {
      await owner.pool.query(`INSERT INTO scale_runtime.compute_job(id,tenant_id,contract_id,contract_version,idempotency_key,input_digest,parameter_digest,input_observation_ids,payload,payload_bytes,state,attempt,max_attempts,available_at,lease_owner,lease_until,output_digest,output_observation_ids,created_at,updated_at)
        VALUES($1,$2,$3,$4,$1,repeat('a',64),repeat('c',64),ARRAY['legacy-source'],'{}'::jsonb,2,$5,$6,4,clock_timestamp(),CASE WHEN $5='leased' THEN 'legacy-worker' END,CASE WHEN $5='leased' THEN clock_timestamp()+interval '1 minute' END,CASE WHEN $5='succeeded' THEN repeat('b',64) END,CASE WHEN $5='succeeded' THEN ARRAY['legacy-output'] ELSE '{}'::text[] END,clock_timestamp(),clock_timestamp())`, [id, tenantId, spec.id, spec.version, state, attempt])
    }
    await owner.install()
    assert.equal((await owner.tenantAttemptHistory(tenantId, "legacy-done")).unrecordedThroughGeneration, 2)
    assert.deepEqual((await owner.tenantAttemptHistory(tenantId, "legacy-done")).events, [])
    assert.equal((await owner.job("legacy-done")).outputDigest, "b".repeat(64))
    assert.equal((await owner.tenantAttemptHistory(tenantId, "legacy-running")).unrecordedThroughGeneration, 3)
    await owner.cancel(tenantId, "legacy-running")
    assert.deepEqual((await owner.tenantAttemptHistory(tenantId, "legacy-running")).events, [])
    await owner.setBudget(tenantId, 1000000)
    await owner.replaceWorkerContractBindings([spec])
    await owner.enqueue({ id: "bounded-history", tenantId, contractId: spec.id, contractVersion: spec.version, idempotencyKey: "bounded-history", inputDigest: "d".repeat(64), parameters: {}, inputObservationIds: ["synthetic-source"], payload: {}, maxAttempts: 52 })
    const queueEpoch = Date.now()
    for (let generation = 1; generation <= 52; generation++) {
      // The existing installer queue clock advances retry backoff deterministically.
      // These are actual PG queue transactions, not solver or wall-clock evidence.
      const now = new Date(queueEpoch + generation * 61000)
      const lease = await owner.lease(workerId, { now, leaseMs: 10000, runtime: "node", transformations: [spec] })
      assert.equal(lease?.attempt, generation)
      await owner.fail(lease!.id, workerId, lease!.leaseToken!, { now: new Date(now.getTime() + 1), code: "synthetic-bounded-retry", detail: "retry history fixture", retryBaseMs: 1 })
    }
    const bounded = await owner.tenantAttemptHistory(tenantId, "bounded-history")
    assert.equal(bounded.events.length, 100)
    assert.equal(bounded.events[0].generation, 3)
    assert.equal(bounded.events.at(-1)!.generation, 52)
    assert.equal(bounded.truncated, true)
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_attempt_event WHERE job_id='bounded-history'")).rows[0].n, 104)
    await owner.install()
    assert.deepEqual(await owner.tenantAttemptHistory(tenantId, "bounded-history"), bounded)
    assert.equal((await owner.tenantAttemptHistory(tenantId, "legacy-done")).unrecordedThroughGeneration, 2)
    console.log(JSON.stringify({ case: "compute-attempt-cutover-and-bound", result: "passed", legacyGenerationsExplicitlyUnrecorded: [2, 3], queueClockLeasedRetryGenerations: 52, retainedEvents: 104, returnedEvents: 100, backfilledExecutions: 0 }))
  } finally {
    await Promise.all([owner.close(), worker.close()])
    await dropLocalRehearsalDatabase(admin, database)
    await admin.end()
  }
})
