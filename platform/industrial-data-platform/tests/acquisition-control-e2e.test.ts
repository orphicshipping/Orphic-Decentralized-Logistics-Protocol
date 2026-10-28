import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { Pool } from "pg"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, HeadBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { POST as acquisitionPost, GET as acquisitionGet } from "../src/app/api/pilot/acquisition/route"
import { POST as readPost } from "../src/app/api/pilot/read/route"
import { POST as mcpPost } from "../src/app/api/pilot/mcp/route"
import { POST as observationPost } from "../src/app/api/pilot/observations/route"
import { acquisitionDigest, type AcquisitionPlanControl } from "../src/pilot/acquisition-control"
import { AcquisitionController, callAcquisitionApi, fetchSyntheticAcquisitionPage, type AcquisitionControllerConfig } from "../src/pilot/acquisition-controller"
import { startAcquisitionFixture } from "../src/pilot/acquisition-fixture"
import { loadPilotConfig } from "../src/pilot/config"
import { computeResultObjectKey, retainedComputeResultDigest, type RetainedComputeResult } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore } from "../src/pilot/object-store"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const enabled = process.env.ORPHIC_ACQUISITION_TEST === "true"
const crashRecovery = process.env.ORPHIC_ACQUISITION_FAST_CHECK !== "true"

test(crashRecovery ? "signed narrow controller drives real PostgreSQL/encrypted object capture and isolated extraction, survives actual lease expiry and installs one fenced checkpoint" : "signed narrow controller drives real capture/extraction and scoped fresh read/export/MCP custody without the separate crash exercise", { skip: !enabled, timeout: 210000 }, async () => {
  const priorEnv = { ...process.env }, ownerUrl = process.env.CLOSURE_PG_URL!, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT!
  assert.ok(ownerUrl && endpoint)
  assert.equal(new URL(ownerUrl).hostname, "127.0.0.1"); assert.equal(new URL(endpoint).hostname, "127.0.0.1")
  const suffix = randomBytes(6).toString("hex"), database = `orphic_acq_${suffix}`, bucket = `orphic-acq-${suffix}`, directory = await mkdtemp(path.join(tmpdir(), "orphic-acquisition-e2e-"))
  const admin = new Pool({ connectionString: ownerUrl }), url = new URL(ownerUrl); url.pathname = `/${database}`
  const apiUrl = new URL(url); apiUrl.username = "pilot_api"; apiUrl.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!
  const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY!, secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY!
  const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
  const tenantId = "tenant-acq-local", planId = "synthetic-huron-usgs"
  let owner: PostgresComputeStore | null = null, api: PostgresComputeStore | null = null, workerPromise: Promise<void> | null = null, stopWorker = false, workerFailure: unknown = null
  const { privateKey, publicKey } = await generateKeyPair("RS256"), jwk = { ...(await exportJWK(publicKey)), kid: `acq-${suffix}`, alg: "RS256", use: "sig" }
  const jwks = createServer((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>(resolve => jwks.listen(0, "127.0.0.1", resolve)); const jwksAddress = jwks.address(); assert.ok(jwksAddress && typeof jwksAddress !== "string")
  const issuer = `http://127.0.0.1:${jwksAddress.port}/`
  const broker = createServer(async (req, res) => {
    try {
      const parts = []; let bytes = 0
      for await (const part of req) { bytes += part.length; if (bytes > 128 * 1024) throw Error("bounded request"); parts.push(part) }
      const headers = new Headers(); for (const [key, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(key, value)
      const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, ...(req.method === "POST" ? { body: Buffer.concat(parts) } : {}) })
      const reply = req.method === "GET" ? await acquisitionGet(request) : await acquisitionPost(request)
      res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()))
    } catch { res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "fixture-boundary" })) }
  })
  await new Promise<void>(resolve => broker.listen(0, "127.0.0.1", resolve)); const brokerAddress = broker.address(); assert.ok(brokerAddress && typeof brokerAddress !== "string")
  const fixture = await startAcquisitionFixture(0)
  try {
    await admin.query(`CREATE DATABASE ${database}`); owner = new PostgresComputeStore(url.href); await owner.install(); api = new PostgresComputeStore(apiUrl.href)
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    Object.assign(process.env, { PILOT_DATABASE_URL: apiUrl.href, PILOT_METRICS_TOKEN: "acquisition-test-metrics", PILOT_SERVICE_ID: "pilot-api", PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: `${issuer}jwks`, PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket, PILOT_OBJECT_ACCESS_KEY: accessKeyId, PILOT_OBJECT_SECRET_KEY: secretAccessKey, PILOT_OBJECT_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-local-only", PILOT_RETENTION_DAYS: "1", PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true", PILOT_ACQUISITION_SYNTHETIC: "true" })
    await owner.setQuota({ tenantId, maxQueued: 8, maxActive: 2, maxPayloadBytes: 65536 }); await owner.setBudget(tenantId, 1000000)
    async function sign(roles: string[], scope?: string, service = "acquisition-controller") { const now = Math.floor(Date.now() / 1000); return new SignJWT({ tenant_id: tenantId, roles, client_id: service, ...(scope ? { acquisition_plan: scope } : {}) }).setProtectedHeader({ alg: "RS256", kid: jwk.kid }).setSubject(scope ? "local-controller" : "local-operator").setIssuer(issuer).setAudience("orphic-pilot").setIssuedAt(now).setExpirationTime(now + 600).sign(privateKey) }
    const operator = await sign(["pilot:acquisition-manage", "pilot:acquisition-read", "pilot:observation-retain", "pilot:export", "pilot:agent-read"]), controllerToken = await sign(["pilot:acquisition-run", "pilot:acquisition-read"], planId)
    const request = (body: unknown, token = operator) => new Request("http://127.0.0.1/api/pilot/acquisition", { method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId, "content-type": "application/json" }, body: JSON.stringify(body) })
    const source = await observationPost(new Request("http://127.0.0.1/api/pilot/observations", { method: "POST", headers: { authorization: `Bearer ${operator}`, "x-tenant-id": tenantId, "content-type": "application/json" }, body: JSON.stringify({ observation: { id: "synthetic-plan-evidence", tenantId, synthetic: true, partial: true, sourceRightsEstablished: false } }) }))
    assert.equal(source.status, 201); const sourceReceipt = await source.json() as { observationId: string; observationDigest: string }
    const control: AcquisitionPlanControl = { contract: "pilot.acquisition-plan-control.v1", controllerServiceId: "acquisition-controller", bounds: { maxPages: 4, maxItems: 8, maxBytes: 65536, maxDurationMs: 180000, maxAttempts: 3 }, plan: { planId, enabled: false, sourceEnabled: true, mode: "incremental", intervalSeconds: 1, source: { sourceId: "synthetic-usgs", adapterId: "synthetic.usgs-pages.v1", adapterVersion: "1", configurationDigest: acquisitionDigest({ portfolio: planId }), parameters: { portfolio: planId } }, cursorPolicy: { kind: "opaque", parameterName: "cursor", lookbackSeconds: 0 }, sourceObservationIds: [sourceReceipt.observationId] }, sourceEvidence: [{ observationId: sourceReceipt.observationId, observationDigest: sourceReceipt.observationDigest }] }
    assert.equal((await acquisitionPost(request({ operation: "configure", expectedRevision: 0, control: { ...control, plan: { ...control.plan, enabled: true } } }))).status, 409)
    let configured = await acquisitionPost(request({ operation: "configure", expectedRevision: 0, control })); assert.equal(configured.status, 200, JSON.stringify(await configured.clone().json()))
    control.plan.enabled = true; configured = await acquisitionPost(request({ operation: "configure", expectedRevision: 1, control })); assert.equal(configured.status, 200, JSON.stringify(await configured.clone().json()))
    assert.equal((await acquisitionPost(request({ operation: "claim", planId }, await sign(["pilot:acquisition-run"], "foreign-plan")))).status, 403)
    assert.equal((await acquisitionPost(request({ operation: "claim", planId }, await sign(["pilot:acquisition-run"], planId, "foreign-controller")))).status, 403)
    await assert.rejects(api.pool.query("SELECT * FROM scale_runtime.acquisition_plan_revision"), (e: unknown) => Boolean(e && typeof e === "object" && "code" in e && e.code === "42501"))
    await assert.rejects(api.pool.query("INSERT INTO scale_runtime.acquisition_run(tenant_id) VALUES($1)", [tenantId]), (e: unknown) => Boolean(e && typeof e === "object" && "code" in e && e.code === "42501"))
    await assert.rejects(api.pool.query("SELECT scale_runtime.acquisition_status_value_v1($1,$2)", [tenantId, planId]), (e: unknown) => Boolean(e && typeof e === "object" && "code" in e && e.code === "42501"))
    const registered = await owner.registerTransformation({ ...scalingTransformationCatalog(repoRoot).find(v => v.id === "acquisition.extract-usgs")!, deployment: "immutable-image", imageDigest: `sha256:${"8".repeat(64)}` })
    await owner.replaceWorkerContractBindings([registered.spec])
    const registry = new TransformationRegistry(); registry.register(registered.spec)
    const objects = new PilotObjectStore(loadPilotConfig().objectStore), workerId = "pilot-worker-node:acquisition-local"
    const worker = new ComputeWorker({ lease: () => owner!.lease(workerId, { runtime: "node", transformations: [registered.spec], leaseMs: 30000 }), heartbeat: (id, worker, token) => owner!.heartbeat(id, worker, token, { leaseMs: 30000 }), complete: (id, worker, token, output) => owner!.complete(id, worker, token, output), fail: (id, worker, token, failure) => owner!.fail(id, worker, token, failure) }, registry, workerId)
    worker.register(registered.spec.id, registered.spec.version, async ({ job, spec, signal }) => {
      const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
      const retained: RetainedComputeResult = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }, digest = retainedComputeResultDigest(retained)
      const saved = await objects.putJson(job.tenantId, computeResultObjectKey(job.id, digest), retained, new Date(), signal)
      return { digest: saved.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    workerPromise = (async () => { while (!stopWorker) { await worker.runOnce(); await delay(100) } })().catch(e => { workerFailure = e; console.error("isolated-worker-test-error", e instanceof Error ? e.stack : String(e)) })
    const tokenFile = path.join(directory, "controller.jwt"); await writeFile(tokenFile, controllerToken, { mode: 0o600 })
    const config: AcquisitionControllerConfig = { api: `http://127.0.0.1:${brokerAddress.port}/api/pilot/acquisition`, tokenFile, tenantId, planId, syntheticSource: fixture.endpoint, local: true, pollMs: 1000 }
    const cancellation = new AbortController(); let firstCaptured = false; const fetches: number[] = []
    const interrupted = new AcquisitionController(config, { call: async (body, signal) => { const response = await callAcquisitionApi(config, body, signal); if (body.operation === "page" && !firstCaptured) { firstCaptured = true; cancellation.abort(new Error("owned controller interruption after captured page commit")) } return response }, fetchPage: async (run, index, token, signal) => { fetches.push(index); return fetchSyntheticAcquisitionPage(config, run, index, token, signal) } })
    let runId:string, attempts=1, leaseSecret:string|null=null
    if(crashRecovery) {
    await assert.rejects(interrupted.runOnce(cancellation.signal).then(result => { console.log("interrupted-controller-return", result); return result })); assert.equal(firstCaptured, true)
    const before = await owner.pool.query("SELECT run_id,attempt,lease_until,lease_token FROM scale_runtime.acquisition_run WHERE tenant_id=$1 AND plan_id=$2", [tenantId, planId]); assert.equal(before.rowCount, 1); assert.equal(before.rows[0].attempt, 1)
    const pausedClaim = await acquisitionPost(request({ operation: "claim", planId }, controllerToken)); assert.equal((await pausedClaim.json() as { claimed: boolean }).claimed, false)
    const waitMs = Math.max(0, new Date(before.rows[0].lease_until).getTime() - Date.now()) + 1200
    console.log(JSON.stringify({ case: "real-controller-lease-expiry", waitMs: Math.round(waitMs), sqlStateModified: false }))
    await delay(waitMs)
    const resumed = new AcquisitionController(config, { fetchPage: async (run, index, token, signal) => { fetches.push(index); return fetchSyntheticAcquisitionPage(config, run, index, token, signal) } })
    assert.deepEqual(await resumed.runOnce(new AbortController().signal), { state: "succeeded", runId: before.rows[0].run_id })
    runId=before.rows[0].run_id; attempts=2; leaseSecret=before.rows[0].lease_token
    } else {
      const direct = new AcquisitionController(config,{fetchPage:async(run,index,token,signal)=>{fetches.push(index);return fetchSyntheticAcquisitionPage(config,run,index,token,signal)}})
      const result=await direct.runOnce(new AbortController().signal);assert.equal(result.state,"succeeded");assert.ok(result.runId);runId=result.runId
    }
    assert.deepEqual(fetches, [0, 1], "Committed first page must be recovered from PostgreSQL without refetch")
    assert.equal(workerFailure, null)
    const rows = await owner.pool.query("SELECT value FROM scale_runtime.acquisition_checkpoint WHERE tenant_id=$1 AND plan_id=$2", [tenantId, planId]); assert.equal(rows.rowCount, 1)
    const head = rows.rows[0].value; assert.equal(head.sequence, 1); assert.equal(head.position, "synthetic-revision-2"); assert.equal(head.authoritative, false); assert.equal(head.scientificCompletenessEstablished, false); assert.equal(head.bucketPolicyEnforcementVerified, false)
    const after = await owner.pool.query("SELECT attempt,state,lease_token FROM scale_runtime.acquisition_run WHERE tenant_id=$1 AND run_id=$2", [tenantId, runId]); assert.equal(after.rows[0].attempt, attempts); assert.equal(after.rows[0].state, "succeeded"); assert.equal(after.rows[0].lease_token, null)
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.acquisition_page")).rows[0].n, 4)
    const inspect = new Request(`http://127.0.0.1/api/pilot/acquisition?planId=${planId}`, { headers: { authorization: `Bearer ${operator}`, "x-tenant-id": tenantId, "x-read-purpose": "acquisition-status-inspection" } })
    const read = await acquisitionGet(inspect); assert.equal(read.status, 200, JSON.stringify(await read.clone().json())); assert.match(read.headers.get("x-read-receipt-hash")!, /^[a-f0-9]{64}$/)
    const status = await read.json() as { checkpoint: { contentDigest: string } }; assert.equal(status.checkpoint.contentDigest, head.contentDigest); if(leaseSecret) assert.ok(!JSON.stringify(status).includes(leaseSecret))
    for(const surface of ["ui","export"] as const) {
      const response=await readPost(new Request("http://127.0.0.1/api/pilot/read",{method:"POST",headers:{authorization:`Bearer ${operator}`,"x-tenant-id":tenantId,"x-read-purpose":`read-surface:${surface}`,"content-type":"application/json"},body:JSON.stringify({surface,source:{kind:"acquisition",planId}})}))
      assert.equal(response.status,200,JSON.stringify(await response.clone().json()));assert.equal(response.headers.get("x-read-surface"),surface);assert.notEqual(response.headers.get("x-read-receipt-hash"),response.headers.get("x-source-read-receipt-hash"));assert.equal((await response.json() as {checkpoint:{contentDigest:string}}).checkpoint.contentDigest,head.contentDigest)
    }
    const mcp=await mcpPost(new Request("http://127.0.0.1/api/pilot/mcp",{method:"POST",headers:{authorization:`Bearer ${operator}`,"x-tenant-id":tenantId,"x-read-purpose":"read-surface:mcp","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:"acquisition-status",method:"tools/call",params:{name:"inspect_retained",arguments:{source:{kind:"acquisition",planId}}}})}))
    assert.equal(mcp.status,200);const mcpValue=await mcp.json() as {result:{isError:boolean;structuredContent:{checkpoint:{contentDigest:string}}}};assert.equal(mcpValue.result.isError,false);assert.equal(mcpValue.result.structuredContent.checkpoint.contentDigest,head.contentDigest)
    const refused = await acquisitionGet(new Request(inspect, { headers: { authorization: `Bearer ${operator}`, "x-tenant-id": tenantId, "x-read-purpose": "wrong" } })); assert.equal(refused.status, 403); assert.match(refused.headers.get("x-denied-read-receipt-hash")!, /^[a-f0-9]{64}$/)
    // A fresh run is fenced by a new disabled control revision even if the
    // underlying stream binding did not change.
    await delay(1100)
    const claims = await Promise.all([0,1].map(() => acquisitionPost(request({ operation: "claim", planId }, controllerToken)).then(r => r.json() as Promise<{ claimed: boolean; lease: unknown }>)))
    assert.equal(claims.filter(v => v.claimed).length, 1); const active = claims.find(v => v.claimed); assert.ok(active)
    control.plan.enabled = false; assert.equal((await acquisitionPost(request({ operation: "configure", expectedRevision: 2, control }))).status, 200)
    const stale = await acquisitionPost(request({ operation: "heartbeat", planId, lease: active.lease }, controllerToken)); assert.equal(stale.status, 409); assert.equal((await stale.json() as { error: string }).error, "acquisition-stale-lease")
    assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.acquisition_checkpoint")).rows[0].n, 1)
    const controllerRead=(token:string)=>new Request(`http://127.0.0.1/api/pilot/acquisition?planId=${planId}`,{headers:{authorization:`Bearer ${token}`,"x-tenant-id":tenantId,"x-read-purpose":"acquisition-status-inspection"}})
    assert.equal((await acquisitionGet(controllerRead(controllerToken))).status,200)
    control.controllerServiceId="replacement-controller"
    assert.equal((await acquisitionPost(request({operation:"configure",expectedRevision:3,control}))).status,200)
    const revokedControllerRead=await acquisitionGet(controllerRead(controllerToken));assert.equal(revokedControllerRead.status,403);assert.match(revokedControllerRead.headers.get("x-denied-read-receipt-hash")!,/^[a-f0-9]{64}$/)
    assert.equal((await acquisitionGet(controllerRead(operator))).status,200,"An ordinary authorized operator is not a scoped controller identity.")
    const replacement=await sign(["pilot:acquisition-read"],planId,"replacement-controller");assert.equal((await acquisitionGet(controllerRead(replacement))).status,200)
    const oldExportToken=await sign(["pilot:acquisition-read","pilot:export"],planId)
    const oldExport=await readPost(new Request("http://127.0.0.1/api/pilot/read",{method:"POST",headers:{authorization:`Bearer ${oldExportToken}`,"x-tenant-id":tenantId,"x-read-purpose":"read-surface:export","content-type":"application/json"},body:JSON.stringify({surface:"export",source:{kind:"acquisition",planId}})}));assert.equal(oldExport.status,403);assert.match(oldExport.headers.get("x-denied-read-receipt-hash")!,/^[a-f0-9]{64}$/)
    assert.ok((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.audit_log WHERE action LIKE 'acquisition.%'")).rows[0].n >= 10)
    console.log(JSON.stringify({ case: "acquisition-real-local-integration", schema: "0010", pages: 2, checkpoints: 1, attempts, realLeaseExpiry:crashRecovery, jobCount: (await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job")).rows[0].n, sourceRefetchesAfterCommittedPage: 0, broadComputeTokenRoles: false, result: "passed", limits: "Host-isolated exact source kernel with synthetic image binding; immutable controller-image and browser/gateway release qualification remain separate." }))
  } catch (error) {
    console.error("acquisition-test-error", error instanceof Error ? error.stack : String(error)); throw error
  } finally {
    stopWorker = true; await workerPromise?.catch(() => undefined); await api?.close(); await owner?.close()
    for (const key of Object.keys(process.env)) if (!Object.hasOwn(priorEnv,key)) delete process.env[key]; Object.assign(process.env, priorEnv)
    await new Promise<void>(resolve => broker.close(() => resolve())); await new Promise<void>(resolve => jwks.close(() => resolve())); await fixture.close()
    let token: string | undefined
    do { const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token })).catch(() => null); if (!page) break; for (const object of page.Contents ?? []) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key })); token = page.NextContinuationToken } while(token)
    await s3.send(new DeleteBucketCommand({ Bucket: bucket })).catch(error => { if (error?.$metadata?.httpStatusCode !== 404) throw error })
    await assert.rejects(s3.send(new HeadBucketCommand({ Bucket: bucket })), (error: unknown) => Boolean(error && typeof error === "object" && "$metadata" in error && (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404)); s3.destroy()
    await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`); assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [database])).rowCount, 0); await admin.end(); await rm(directory, { recursive: true, force: true })
    console.log(JSON.stringify({ case: "owned-acquisition-fixture-cleanup", databaseRemoved: true, privateDirectoryRemoved: true, bucketRemoved: true }))
  }
})
