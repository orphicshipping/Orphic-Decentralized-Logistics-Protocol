import assert from "node:assert/strict"
import { createServer } from "node:http"
import test from "node:test"
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { GET as readCompute, POST as submitCompute } from "../src/app/api/pilot/compute/route"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { POST as replayCompute } from "../src/app/api/pilot/replay/route"
import { canonical } from "../src/foundation/canonical"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, createOperationsRequestObservation, prepareGovernedComputeSubmission, retainedComputeResultDigest, type RetainedComputeResult, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { computeSubmissionCustodyKey } from "../src/pilot/instrument-replay"
import { instrumentReplayRehearsalCases } from "../src/pilot/instrument-replay-rehearsal"
import { instrumentWorkflowRehearsalCases } from "../src/pilot/instrument-workflows-rehearsal"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore } from "../src/pilot/object-store"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const databaseUrl = process.env.CLOSURE_REPLAY_PG_URL
const endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = Boolean(databaseUrl && endpoint)
const tenantId = "tenant-replay"
const roles = ["pilot:compute", "pilot:compute-read", "pilot:observation-retain"]

test("actual pilot API replays a large retained identified workflow into distinct durable jobs/results without executing reads", { skip: !enabled, timeout: 120_000 }, async () => {
  const priorEnv = { ...process.env }, owner = new PostgresComputeStore(databaseUrl!)
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const publicJwk = { ...(await exportJWK(publicKey)), kid: "replay-e2e", alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ keys: [publicJwk] })) })
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", () => resolve()))
  const address = jwks.address(); assert.ok(address && typeof address === "object")
  const issuer = `http://127.0.0.1:${address.port}/`
  const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123"
  const bucket = "instrument-replay-e2e"
  const apiUrl = process.env.CLOSURE_REPLAY_API_PG_URL ?? (() => {
    const url = new URL(databaseUrl!); url.username = "pilot_api"; url.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"; return url.href
  })()
  try {
    const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
    try { await s3.send(new CreateBucketCommand({ Bucket: bucket })) }
    catch (error) { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 409) throw error }
    finally { s3.destroy() }
    Object.assign(process.env, {
      PILOT_DATABASE_URL: apiUrl, PILOT_METRICS_TOKEN: "replay-e2e-metrics", PILOT_SERVICE_ID: "pilot-api",
      PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket,
      PILOT_OBJECT_ACCESS_KEY: accessKeyId, PILOT_OBJECT_SECRET_KEY: secretAccessKey, PILOT_OBJECT_ENCRYPTION_KEY: Buffer.alloc(32, 17).toString("base64"),
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-replay-retention", PILOT_RETENTION_DAYS: "1",
      PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true",
    })
    await owner.resetForRehearsal()
    await owner.pool.query("ALTER ROLE pilot_api PASSWORD 'closure-runtime-role-password'")
    const ids = ["instrumentation.identified-design", "instrumentation.replay-check", "spatial.crs-project"]
    const registry = new TransformationRegistry(), specs: RegisteredTransformation[] = []
    for (const id of ids) {
      const candidate = scalingTransformationCatalog(repoRoot).find((spec) => spec.id === id); assert.ok(candidate)
      const spec = (await owner.registerTransformation({ ...candidate, deployment: "immutable-image", imageDigest: `sha256:${(id === "instrumentation.replay-check" ? "9" : "7").repeat(64)}`,
        resources: { ...candidate.resources, timeoutMs: 30_000 } })).spec
      registry.register(spec); specs.push(spec)
    }
    await owner.replaceWorkerContractBindings(specs)
    await owner.setQuota({ tenantId, maxQueued: 4, maxActive: 1, maxPayloadBytes: 65_536 })
    await owner.setBudget(tenantId, 1_000_000)
    const objects = new PilotObjectStore(loadObjectStoreConfig())
    let kernelCalls = 0
    const workerId = "pilot-worker-node:replay-e2e"
    const worker = new ComputeWorker({
      lease: () => owner.lease(workerId, { runtime: "node", transformations: specs, leaseMs: 30_000 }),
      heartbeat: (id, worker, token) => owner.heartbeat(id, worker, token, { leaseMs: 30_000 }),
      complete: (id, worker, token, output) => owner.complete(id, worker, token, output),
      fail: (id, worker, token, failure) => owner.fail(id, worker, token, failure),
    }, registry, workerId)
    for (const spec of specs) worker.register(spec.id, spec.version, async ({ job, spec, signal }) => {
      kernelCalls++
      const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
      const retained: RetainedComputeResult = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
      const resultDigest = retainedComputeResultDigest(retained)
      const stored = await objects.putJson(tenantId, computeResultObjectKey(job.id, resultDigest), retained, new Date(), signal)
      return { digest: stored.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    const token = await sign(roles), otherTenant = await sign(roles, "other-tenant")
    async function sign(granted: string[], tenant = tenantId) {
      const now = Math.floor(Date.now() / 1000)
      return new SignJWT({ tenant_id: tenant, roles: granted, client_id: "replay-e2e-client" }).setProtectedHeader({ alg: "RS256", kid: "replay-e2e" })
        .setSubject("replay-e2e-operator").setIssuer(issuer).setAudience("orphic-pilot").setIssuedAt(now).setExpirationTime(now + 600).sign(privateKey)
    }
    async function retain(observation: Record<string, unknown>) {
      const response = await retainObservation(request("/api/pilot/observations", token, { observation }))
      const value = await response.json() as RetainedObservationReceipt; assert.ok(response.ok, JSON.stringify(value)); return value
    }
    const item = instrumentWorkflowRehearsalCases().find((fixture) => fixture.transformationId === "instrumentation.identified-design")!
    const payload = JSON.parse(JSON.stringify(item.payload).replaceAll("pilot-huron-south", tenantId)) as Record<string, unknown>
    const sourceEvidence = []
    for (const id of payload.inputObservationIds as string[]) sourceEvidence.push(await retain({ id, tenantId, kind: "synthetic-retained-replay-source" }))
    const originalRequest = await retain(createOperationsRequestObservation("request-replay-original-identified", tenantId, payload))
    const originalSubmission = { contractId: item.transformationId, contractVersion: `${item.transformationId}.v1`, idempotencyKey: "replay-original-identified", payload,
      sourceEvidence: sourceEvidence.map(ref), requestEvidence: ref(originalRequest) }
    const realPut = PilotObjectStore.prototype.putJson
    try {
      PilotObjectStore.prototype.putJson = function (...args: Parameters<PilotObjectStore["putJson"]>) {
        if (/^compute\/[^/]+\/inputs\//.test(args[1])) return Promise.reject(new Error("Synthetic submission custody write failure"))
        return realPut.apply(this, args)
      }
      const failed = await submitCompute(request("/api/pilot/compute", token, originalSubmission))
      assert.equal(failed.status, 500)
    } finally { PilotObjectStore.prototype.putJson = realPut }
    const admittedBeforeCustody = await owner.pool.query<{ id: string; state: string }>("SELECT id,state FROM scale_runtime.compute_job WHERE tenant_id=$1 AND idempotency_key=$2", [tenantId, originalSubmission.idempotencyKey])
    assert.equal(admittedBeforeCustody.rowCount, 1); assert.equal(admittedBeforeCustody.rows[0]!.state, "queued")
    const submitted = await submitCompute(request("/api/pilot/compute", token, originalSubmission))
    const submittedBody = await submitted.json() as { job: { id: string }; duplicate: boolean }
    assert.equal(submitted.status, 200, JSON.stringify(submittedBody)); assert.equal(submittedBody.duplicate, true)
    assert.equal(submittedBody.job.id, admittedBeforeCustody.rows[0]!.id, "Same-key retry must repair custody on the already admitted job.")
    const originalId = submittedBody.job.id
    assert.equal((await replayCompute(request("/api/pilot/replay", token, { jobId: originalId, idempotencyKey: "pending-replay" }))).status, 409)
    assert.equal((await worker.runOnce()).status, "succeeded")
    const originalJob = await owner.tenantJob(tenantId, originalId)
    const originalObjectKey = computeResultObjectKey(originalId, originalJob.outputDigest!)
    const originalResult = await objects.getJson(tenantId, originalObjectKey) as RetainedComputeResult
    const originalBytes = canonical(originalResult)
    assert.ok(Buffer.byteLength(originalBytes) > 60 * 1024, "The real workflow original must exercise replay beyond the retained-observation byte cap.")
    const originalCustody = await objects.getJson(tenantId, computeSubmissionCustodyKey(originalId, originalJob.inputDigest))
    assert.ok(originalCustody)
    const beforeRead = kernelCalls
    const beforeJobs = (await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.compute_job")).rows[0]!.count
    for (let i = 0; i < 2; i++) assert.equal((await readCompute(readRequest(originalId, token))).status, 200)
    assert.equal(kernelCalls, beforeRead)
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.compute_job")).rows[0]!.count, beforeJobs)
    assert.equal((await replayCompute(request("/api/pilot/replay", otherTenant, { jobId: originalId, idempotencyKey: "foreign-replay" }, "other-tenant"))).status, 404)
    for (const missing of roles) {
      const restricted = await sign(roles.filter((role) => role !== missing))
      assert.equal((await replayCompute(request("/api/pilot/replay", restricted, { jobId: originalId, idempotencyKey: `missing-${missing.split(":")[1]}` }))).status, 403)
    }
    const replayIds: string[] = [], invocationIds: string[] = [], resultDigests: string[] = []
    for (const key of ["explicit-replay-a", "explicit-replay-b"]) {
      const replay = await replayCompute(request("/api/pilot/replay", token, { jobId: originalId, idempotencyKey: key }))
      const body = await replay.json() as { job: { id: string; inputDigest: string }; replay: { invocationId: string; originalResultDigest: string } }
      assert.equal(replay.status, 202, JSON.stringify(body)); assert.match(replay.headers.get("x-original-read-receipt-hash") ?? "", /^[a-f0-9]{64}$/)
      assert.notEqual(body.job.id, originalId); assert.notEqual(body.job.inputDigest, originalJob.inputDigest)
      const duplicate = await replayCompute(request("/api/pilot/replay", token, { jobId: originalId, idempotencyKey: key }))
      const duplicateBody = await duplicate.json() as { job: { id: string }; duplicate: boolean; replay: { invocationId: string } }
      assert.equal(duplicate.status, 200); assert.equal(duplicateBody.duplicate, true); assert.equal(duplicateBody.job.id, body.job.id); assert.equal(duplicateBody.replay.invocationId, body.replay.invocationId)
      assert.equal((await worker.runOnce()).status, "succeeded")
      const inspected = await readCompute(readRequest(body.job.id, token))
      const inspectedBody = await inspected.json() as { job: { outputDigest: string }; result: RetainedComputeResult & { value: { invocationId: string; numericalComparison: { match: boolean }; resultContentComparison: { match: boolean }; softwareBindingComparison: { sourceDigestMatch: null; imageDigestMatch: null; completeBindingIdentityEstablished: boolean } } } }
      assert.equal(inspected.status, 200, JSON.stringify(inspectedBody))
      assert.equal(inspectedBody.result.value.invocationId, body.replay.invocationId)
      assert.equal(inspectedBody.result.value.numericalComparison.match, true); assert.equal(inspectedBody.result.value.resultContentComparison.match, true)
      assert.equal(inspectedBody.result.value.softwareBindingComparison.sourceDigestMatch, null)
      assert.equal(inspectedBody.result.value.softwareBindingComparison.imageDigestMatch, null)
      assert.equal(inspectedBody.result.value.softwareBindingComparison.completeBindingIdentityEstablished, false)
      assert.notEqual(inspectedBody.result.imageDigest, originalResult.imageDigest)
      const replayJob = await owner.tenantJob(tenantId, body.job.id)
      assert.ok(replayJob.inputObservationIds.includes(originalRequest.observationId))
      assert.ok(replayJob.inputObservationIds.some((id) => id.startsWith("replay-result-")))
      assert.ok(await objects.getJson(tenantId, computeSubmissionCustodyKey(replayJob.id, replayJob.inputDigest)))
      assert.equal(canonical(await objects.getJson(tenantId, originalObjectKey)), originalBytes)
      assert.equal(canonical(await owner.tenantJob(tenantId, originalId)), canonical(originalJob))
      replayIds.push(body.job.id); invocationIds.push(body.replay.invocationId); resultDigests.push(inspectedBody.job.outputDigest)
    }
    assert.equal(new Set(replayIds).size, 2); assert.equal(new Set(invocationIds).size, 2); assert.equal(new Set(resultDigests).size, 2)
    assert.equal(kernelCalls, 3, "One original plus two new explicit invocations; reads and retries execute no kernel.")
    const durable = await owner.pool.query<{ jobs: number; outbox: number; custodyReads: number }>(`SELECT
      (SELECT count(*)::int FROM scale_runtime.compute_job) AS jobs,
      (SELECT count(*)::int FROM scale_runtime.compute_outbox WHERE topic='compute.completed') AS outbox,
      (SELECT count(*)::int FROM scale_runtime.read_receipt WHERE resource=$1) AS "custodyReads"`, [`compute/${originalId}`])
    assert.equal(durable.rows[0]!.jobs, 3); assert.equal(durable.rows[0]!.outbox, 3); assert.ok(durable.rows[0]!.custodyReads >= 6)
    // A historical integration that enqueued before submission manifests existed remains readable,
    // but cannot invent lost source/request digest preimages for explicit replay.
    const legacyPayload = JSON.parse(JSON.stringify((instrumentReplayRehearsalCases()[0]!.payload as { original: { payload: unknown } }).original.payload).replaceAll("pilot-huron-south", tenantId))
    const legacySource = await retain({ id: "obs-pilot-replay-source", value: "synthetic-legacy" })
    const legacyRequest = await retain(createOperationsRequestObservation("request-legacy-replay", tenantId, legacyPayload))
    const legacy = prepareGovernedComputeSubmission({ tenantId, contractId: "spatial.crs-project", contractVersion: "spatial.crs-project.v1", idempotencyKey: "legacy-without-submission-custody", payload: legacyPayload, sourceEvidence: [ref(legacySource)], requestEvidence: ref(legacyRequest) })
    const legacyJob = (await owner.enqueue({ ...legacy, tenantId })).job
    assert.equal((await worker.runOnce()).status, "succeeded")
    assert.equal((await readCompute(readRequest(legacyJob.id, token))).status, 200)
    const missingCustody = await replayCompute(request("/api/pilot/replay", token, { jobId: legacyJob.id, idempotencyKey: "historical-refused" }))
    assert.equal(missingCustody.status, 409); assert.equal((await missingCustody.json() as { error: string }).error, "instrument-replay-custody-missing")
  } finally {
    await owner.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE"); await owner.close()
    await new Promise<void>((resolve) => jwks.close(() => resolve()))
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
  }
})
function ref({ observationId, observationDigest }: RetainedObservationReceipt) { return { observationId, observationDigest } }
function request(path: string, token: string, body: Record<string, unknown>, tenant = tenantId) {
  return new Request(`https://pilot.example${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "content-type": "application/json" }, body: JSON.stringify(body) })
}
function readRequest(jobId: string, token: string) {
  return new Request(`https://pilot.example/api/pilot/compute?jobId=${jobId}&include=result`, { headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId, "x-read-purpose": "compute-result-inspection" } })
}
