import assert from "node:assert/strict"
import { createServer } from "node:http"
import test from "node:test"
import { CreateBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { POST as acquire } from "../src/app/api/pilot/acquire/route"
import { GET as readCompute } from "../src/app/api/pilot/compute/route"
import { canonical, sha256 } from "../src/foundation/canonical"
import { prepareAcquisitionCapture } from "../src/pilot/acquisition-capture"
import { carrierSaferRehearsalCases } from "../src/pilot/carrier-safer-rehearsal"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, createRetainedObservationEnvelope, retainedComputeResultDigest, type RetainedComputeResult, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore } from "../src/pilot/object-store"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import type { AcquisitionExtractorReceipt } from "../src/scientific/acquisition-extractors"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const databaseUrl = process.env.CLOSURE_ACQUIRE_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = Boolean(databaseUrl && endpoint), tenantId = "tenant-acquire"
const roles = ["pilot:compute", "pilot:compute-read", "pilot:observation-retain"]
type CaptureBody = {
  format: string; source: RetainedObservationReceipt; request: RetainedObservationReceipt; duplicate: boolean
  job: { id: string; state: string }; rawUtf8Digest: string; authoritative: false; sourceAuthenticityEstablished: false
}
type FailedCapture = { error: string; phase: string; partialCapture: { source: RetainedObservationReceipt | null; request: RetainedObservationReceipt | null }; jobMayExist: boolean }
const usgsRaw = '{\r\n"type":"FeatureCollection",\r\n"features":[{"type":"Feature","id":"synthetic-event","properties":{"mag":4.5,"magType":"mw","time":1793098800000,"updated":1793102400000,"place":"Synthetic corridor","status":"reviewed"},"geometry":{"type":"Point","coordinates":[10,45,8]}}]\r\n}'
const noaaRaw = '{\r\n"metadata":{"id":"synthetic-station","name":"Synthetic terminal","lat":"45","lon":"10"},\r\n"data":[{"t":"2026-10-27 00:00","v":"1.25","s":"0.02","f":"0,0,0,0","q":"v"}]\r\n}'

test("actual pilot_api acquisition capture retains raw/source/request custody and drives USGS/NOAA/SAFER through PostgreSQL isolated workers", { skip: !enabled, timeout: 120_000 }, async () => {
  const owner = new PostgresComputeStore(databaseUrl!), priorEnv = { ...process.env }
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const key = { ...(await exportJWK(publicKey)), kid: "capture-e2e", alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ keys: [key] })) })
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", () => resolve()))
  const address = jwks.address(); assert.ok(address && typeof address === "object")
  const issuer = `http://127.0.0.1:${address.port}/`, bucket = "acquisition-capture-e2e"
  const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123"
  const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
  const apiUrl = process.env.CLOSURE_ACQUIRE_API_PG_URL ?? (() => {
    const url = new URL(databaseUrl!); url.username = "pilot_api"; url.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"; return url.href
  })()
  try {
    try { await s3.send(new CreateBucketCommand({ Bucket: bucket })) }
    catch (error) { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 409) throw error }
    Object.assign(process.env, {
      PILOT_DATABASE_URL: apiUrl, PILOT_METRICS_TOKEN: "acquisition-e2e-metrics", PILOT_SERVICE_ID: "pilot-api",
      PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket,
      PILOT_OBJECT_ACCESS_KEY: accessKeyId, PILOT_OBJECT_SECRET_KEY: secretAccessKey,
      PILOT_OBJECT_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString("base64"), PILOT_OBJECT_RETENTION_MODE: "bucket-lock",
      PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-capture-retention", PILOT_RETENTION_DAYS: "1", PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true",
    })
    await owner.resetForRehearsal()
    await owner.pool.query("ALTER ROLE pilot_api PASSWORD 'closure-runtime-role-password'")
    const registry = new TransformationRegistry(), specs: RegisteredTransformation[] = []
    for (const id of ["acquisition.extract-usgs", "acquisition.extract-noaa", "carrier.safer-extract"]) {
      const candidate = scalingTransformationCatalog(repoRoot).find((spec) => spec.id === id); assert.ok(candidate)
      const spec = (await owner.registerTransformation({ ...candidate, deployment: "immutable-image", imageDigest: `sha256:${"6".repeat(64)}`, resources: { ...candidate.resources, timeoutMs: 30_000 } })).spec
      registry.register(spec); specs.push(spec)
    }
    await owner.replaceWorkerContractBindings(specs)
    await owner.setQuota({ tenantId, maxQueued: 4, maxActive: 1, maxPayloadBytes: 65_536 })
    await owner.setBudget(tenantId, 1_000_000)
    const objects = new PilotObjectStore(loadObjectStoreConfig()), workerId = "pilot-worker-node:acquisition-e2e"
    let calls = 0
    const worker = new ComputeWorker({
      lease: () => owner.lease(workerId, { runtime: "node", transformations: specs, leaseMs: 30_000 }),
      heartbeat: (id, worker, token) => owner.heartbeat(id, worker, token, { leaseMs: 30_000 }),
      complete: (id, worker, token, output) => owner.complete(id, worker, token, output),
      fail: (id, worker, token, failure) => owner.fail(id, worker, token, failure),
    }, registry, workerId)
    for (const spec of specs) worker.register(spec.id, spec.version, async ({ job, spec, signal }) => {
      calls++
      const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
      const envelope: RetainedComputeResult = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope), retained = await objects.putJson(job.tenantId, computeResultObjectKey(job.id, digest), envelope, new Date(), signal)
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    async function sign(granted = roles, tenant = tenantId) {
      const now = Math.floor(Date.now() / 1000)
      return new SignJWT({ tenant_id: tenant, roles: granted, client_id: "capture-e2e-client" }).setProtectedHeader({ alg: "RS256", kid: "capture-e2e" })
        .setSubject("capture-e2e-operator").setIssuer(issuer).setAudience("orphic-pilot").setIssuedAt(now).setExpirationTime(now + 600).sign(privateKey)
    }
    const token = await sign()
    const countJobs = async () => (await owner.pool.query<{ count: number }>("SELECT count(*)::int AS count FROM scale_runtime.compute_job")).rows[0]!.count
    const keys = async () => (await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `tenants/${tenantId}/` }))).Contents?.map((item) => item.Key!).sort() ?? []
    const base = (suffix: string, documentJson = usgsRaw) => ({ format: "USGS_GEOJSON", sourceId: `obs-capture-${suffix}`, requestId: `request-capture-${suffix}`,
      idempotencyKey: `capture-${suffix}`, documentJson, sourceReference: "https://source.example.test/declared-reference-only" })

    const beforeAuth = await keys()
    assert.equal((await acquire(request(base("refused"), "local.fixture"))).status, 401)
    for (const role of roles) assert.equal((await acquire(request(base("refused"), await sign(roles.filter((item) => item !== role))))).status, 403)
    assert.equal((await acquire(request(base("refused"), token, "foreign-tenant"))).status, 403)
    assert.deepEqual(await keys(), beforeAuth); assert.equal(await countJobs(), 0)
    assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.audit_log")).rowCount, 0, "Refused identities cannot create retained-claim audit writes, even when duplicate S3 keys already exist.")

    const firstInput = base("usgs"), first = await acquire(request(firstInput, token)), firstBody = await first.json() as CaptureBody
    assert.equal(first.status, 202, JSON.stringify(firstBody))
    assert.equal(firstBody.rawUtf8Digest, `sha256:${sha256(Buffer.from(usgsRaw, "utf8"))}`)
    assert.equal(firstBody.authoritative, false); assert.equal(firstBody.sourceAuthenticityEstablished, false)
    const retainedSource = await objects.getJson(tenantId, firstBody.source.objectKey) as { observation: { rawDocumentJson: string; rawUtf8Digest: string; sourceReference: string; coverage: string } }
    assert.equal(retainedSource.observation.rawDocumentJson, usgsRaw); assert.ok(retainedSource.observation.rawDocumentJson.includes("\r\n"))
    assert.equal(retainedSource.observation.rawUtf8Digest, firstBody.rawUtf8Digest)
    assert.equal(retainedSource.observation.sourceReference, firstInput.sourceReference)
    assert.equal(retainedSource.observation.coverage, "PARTIAL_OR_UNKNOWN")
    const retainedRequest = await objects.getJson(tenantId, firstBody.request.objectKey) as { observation: { request: { rawDocumentJson: string; partial: boolean; retrievedAt: null } } }
    assert.equal(retainedRequest.observation.request.rawDocumentJson, usgsRaw); assert.equal(retainedRequest.observation.request.partial, true); assert.equal(retainedRequest.observation.request.retrievedAt, null)
    const duplicate = await acquire(request(firstInput, token)), duplicateBody = await duplicate.json() as CaptureBody
    assert.equal(duplicate.status, 200, JSON.stringify(duplicateBody)); assert.equal(duplicateBody.duplicate, true); assert.equal(duplicateBody.job.id, firstBody.job.id)
    assert.equal(await countJobs(), 1)
    const originalQueuedJob = await owner.tenantJob(tenantId, firstBody.job.id)
    const changed = await acquire(request({ ...firstInput, documentJson: usgsRaw.replace("4.5", "4.6") }, token)), changedBody = await changed.json() as FailedCapture
    assert.equal(changed.status, 409, JSON.stringify(changedBody)); assert.equal(changedBody.phase, "compute")
    assert.ok(changedBody.partialCapture.source && changedBody.partialCapture.request); assert.equal(changedBody.jobMayExist, false)
    assert.notEqual(changedBody.partialCapture.source.observationDigest, firstBody.source.observationDigest)
    assert.equal(await countJobs(), 1); assert.equal(canonical(await owner.tenantJob(tenantId, firstBody.job.id)), canonical(originalQueuedJob))
    assert.equal((await worker.runOnce()).status, "succeeded")
    const firstRead = await readCompute(readRequest(firstBody.job.id, token)), firstResult = await firstRead.json() as { result: RetainedComputeResult & { value: AcquisitionExtractorReceipt } }
    assert.equal(firstRead.status, 200); assert.equal(firstResult.result.value.contract, "acquisition.extract-usgs.receipt.v1")
    assert.equal(firstResult.result.value.rawUtf8Digest, firstBody.rawUtf8Digest)
    assert.equal(firstResult.result.value.records[0]!.kind, "USGS_EARTHQUAKE")
    assert.equal((firstResult.result.value.records[0]!.fields.magnitude as { value: number; unit: string; logarithmic: boolean }).value, 4.5)
    assert.equal(firstResult.result.value.coverage.completenessEstablished, false)
    assert.deepEqual(firstResult.result.value.sourceObservationIds, [firstInput.sourceId])
    assert.match(firstRead.headers.get("x-read-receipt-hash") ?? "", /^[a-f0-9]{64}$/)

    const noaaInput = { ...base("noaa", noaaRaw), format: "NOAA_WATER_LEVEL", requestContext: { stationId: "synthetic-station", datum: "MLLW", units: "metric", timeZone: "gmt", product: "water_level", window: { start: "2026-10-27 00:00", end: "2026-10-27 00:06" } } }
    const noaa = await acquire(request(noaaInput, token)), noaaBody = await noaa.json() as CaptureBody
    assert.equal(noaa.status, 202, JSON.stringify(noaaBody)); assert.equal((await worker.runOnce()).status, "succeeded")
    const noaaRead = await readCompute(readRequest(noaaBody.job.id, token)), noaaResult = await noaaRead.json() as { result: RetainedComputeResult & { value: AcquisitionExtractorReceipt } }
    assert.equal(noaaRead.status, 200); assert.equal(noaaResult.result.value.records[0]!.kind, "NOAA_WATER_LEVEL")
    assert.equal(noaaResult.result.value.rawUtf8Digest, `sha256:${sha256(Buffer.from(noaaRaw))}`)
    const fields = noaaResult.result.value.records[0]!.fields
    assert.equal(fields.value, 1.25); assert.equal(fields.unit, "m"); assert.equal(fields.datum, "MLLW")
    assert.equal((fields.dispersion as { uncertaintyOfReportedMean: null }).uncertaintyOfReportedMean, null)
    assert.equal((fields.quality as { independentlyVerified: boolean }).independentlyVerified, false)
    assert.equal((fields.time as { utcInstant: string }).utcInstant, "2026-10-27T00:00:00.000Z")

    const saferFixture = carrierSaferRehearsalCases()[0]!.payload as { rawDocumentHtml: string }
    const saferRaw = "\ufeff" + saferFixture.rawDocumentHtml.replaceAll("><", ">\r\n<")
    const saferInput = { ...base("safer", saferRaw), format: "DOT_SAFER_HTML", expectedUsdot: "1234567" }
    const safer = await acquire(request(saferInput, token)), saferBody = await safer.json() as CaptureBody
    assert.equal(safer.status, 202, JSON.stringify(saferBody)); assert.equal(saferBody.format, "DOT_SAFER_HTML")
    const rawDigest = `sha256:${sha256(Buffer.from(saferRaw, "utf8"))}`
    assert.equal(saferBody.rawUtf8Digest, rawDigest)
    const saferSource = await objects.getJson(tenantId, saferBody.source.objectKey) as { observation: { rawDocumentHtml: string; expectedUsdot: string } }
    assert.equal(saferSource.observation.rawDocumentHtml, saferRaw); assert.equal(saferSource.observation.expectedUsdot, "1234567")
    const saferRequest = await objects.getJson(tenantId, saferBody.request.objectKey) as { observation: { request: { rawDocumentHtml: string; operationId: string; expectedUsdot: string } } }
    assert.equal(saferRequest.observation.request.rawDocumentHtml, saferRaw)
    assert.equal(saferRequest.observation.request.operationId, saferInput.requestId)
    assert.equal(saferRequest.observation.request.expectedUsdot, "1234567")
    const saferRetry = await acquire(request(saferInput, token)), saferRetryBody = await saferRetry.json() as CaptureBody
    assert.equal(saferRetry.status, 200); assert.equal(saferRetryBody.duplicate, true)
    assert.equal(saferRetryBody.job.id, saferBody.job.id)
    const changedIdentity = await acquire(request({ ...saferInput, expectedUsdot: "7654321" }, token))
    assert.equal(changedIdentity.status, 409)
    assert.equal((await worker.runOnce()).status, "succeeded")
    const saferRead = await readCompute(readRequest(saferBody.job.id, token))
    const saferResult = await saferRead.json() as { result: RetainedComputeResult & { value: {
      contract: string; document: { rawUtf8Digest: string; rawByteCount: number }; fields: { usdot: { value: string }; legalName: { value: string } }
      identity: { binding: string; sourceIdentityAuthenticated: boolean }; sourceObservationIds: string[]; standing: string; authoritative: boolean; executionAuthorized: boolean
    } } }
    assert.equal(saferRead.status, 200); assert.equal(saferResult.result.value.contract, "carrier.safer-extract.receipt.v1")
    assert.equal(saferResult.result.value.document.rawUtf8Digest, rawDigest)
    assert.equal(saferResult.result.value.document.rawByteCount, Buffer.byteLength(saferRaw, "utf8"))
    assert.equal(saferResult.result.value.fields.usdot.value, "1234567")
    assert.equal(saferResult.result.value.fields.legalName.value, "SYNTHETIC TEST CARRIER")
    assert.equal(saferResult.result.value.identity.binding, "MATCHED_DECLARATION")
    assert.equal(saferResult.result.value.identity.sourceIdentityAuthenticated, false)
    assert.deepEqual(saferResult.result.value.sourceObservationIds, [saferInput.sourceId])
    assert.equal(saferResult.result.value.standing, "UNADMITTED")
    assert.equal(saferResult.result.value.authoritative, false); assert.equal(saferResult.result.value.executionAuthorized, false)

    const beforeMalformed = await countJobs(), malformed = await acquire(request(base("malformed", '{"type":"FeatureCollection","features":['), token)), malformedBody = await malformed.json() as FailedCapture
    assert.equal(malformed.status, 400, JSON.stringify(malformedBody)); assert.equal(malformedBody.phase, "compute")
    assert.ok(malformedBody.partialCapture.source && malformedBody.partialCapture.request); assert.equal(malformedBody.jobMayExist, false)
    assert.ok(await objects.getJson(tenantId, malformedBody.partialCapture.source.objectKey))
    assert.ok(await objects.getJson(tenantId, malformedBody.partialCapture.request.objectKey)); assert.equal(await countJobs(), beforeMalformed)

    const beforeOversize = await keys(), oversized = await acquire(request(base("oversize", JSON.stringify('"'.repeat(18_000))), token)), oversizedBody = await oversized.json() as FailedCapture
    assert.equal(oversized.status, 413, JSON.stringify(oversizedBody)); assert.equal(oversizedBody.phase, "validation")
    assert.deepEqual(oversizedBody.partialCapture, { source: null, request: null }); assert.deepEqual(await keys(), beforeOversize)
    assert.equal(await countJobs(), 3)

    const limitedTenant = "tenant-acquire-limited", limitedToken = await sign(roles, limitedTenant)
    await owner.setQuota({ tenantId: limitedTenant, maxQueued: 4, maxActive: 1, maxPayloadBytes: 128 })
    await owner.setBudget(limitedTenant, 1_000_000)
    const refusedQuota = await acquire(request(base("quota"), limitedToken, limitedTenant)), quotaBody = await refusedQuota.json() as FailedCapture
    assert.equal(refusedQuota.status, 413, JSON.stringify(quotaBody)); assert.equal(quotaBody.phase, "compute")
    assert.ok(quotaBody.partialCapture.source && quotaBody.partialCapture.request)
    assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.compute_job WHERE tenant_id=$1", [limitedTenant])).rowCount, 0)
    assert.ok(await objects.getJson(limitedTenant, quotaBody.partialCapture.source.objectKey))

    const outageInput = base("audit-outage"), prepared = prepareAcquisitionCapture(tenantId, outageInput)
    const expectedOrphan = createRetainedObservationEnvelope(tenantId, prepared.sourceObservation)
    process.env.PILOT_DATABASE_URL = "postgres://unavailable:unavailable@127.0.0.1:1/unavailable"
    let failedAudit: Response
    try { failedAudit = await acquire(request(outageInput, token)) }
    finally { process.env.PILOT_DATABASE_URL = apiUrl }
    const failedAuditBody = await failedAudit!.json() as FailedCapture
    assert.equal(failedAudit!.status, 500); assert.equal(failedAuditBody.phase, "source-retention")
    assert.equal(failedAuditBody.partialCapture.source, null); assert.equal(failedAuditBody.jobMayExist, false)
    assert.ok(await objects.getJson(tenantId, expectedOrphan.objectKey), "A failed audit cannot retroactively erase an immutable object already retained.")
    const recovered = await acquire(request(outageInput, token)), recoveredBody = await recovered.json() as CaptureBody
    assert.equal(recovered.status, 202, JSON.stringify(recoveredBody)); assert.equal(recoveredBody.source.duplicate, true)
    assert.equal(recoveredBody.source.observationDigest, expectedOrphan.observationDigest)
    assert.equal((await worker.runOnce()).status, "succeeded")
    assert.equal((await readCompute(readRequest(recoveredBody.job.id, token))).status, 200)
    assert.equal(calls, 4); assert.equal(await countJobs(), 4)
    const lineage = await owner.pool.query<{ input_observation_id: string }>("SELECT input_observation_id FROM scale_runtime.compute_artifact_lineage WHERE job_id=$1", [firstBody.job.id])
    assert.deepEqual(lineage.rows.map((item) => item.input_observation_id), [firstInput.sourceId])
    assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.compute_outbox WHERE topic='compute.completed'")).rowCount, 4)
  } finally {
    await owner.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE"); await owner.close(); s3.destroy()
    await new Promise<void>((resolve) => jwks.close(() => resolve()))
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
  }
})
function request(body: Record<string, unknown>, token: string, tenant = tenantId) {
  return new Request("https://pilot.example/api/pilot/acquire", { method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "content-type": "application/json" }, body: JSON.stringify(body) })
}
function readRequest(jobId: string, token: string) {
  return new Request(`https://pilot.example/api/pilot/compute?jobId=${jobId}&include=result`, { headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId, "x-read-purpose": "compute-result-inspection" } })
}
