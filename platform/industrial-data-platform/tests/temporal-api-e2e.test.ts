import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { createServer } from "node:http"
import { spawn, type ChildProcess } from "node:child_process"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { POST as retainObservationRoute } from "../src/app/api/pilot/observations/route"
import { GET as readStateRoute, POST as appendClaimRoute } from "../src/app/api/pilot/state/route"
import { PostgresComputeStore } from "../src/scaling/postgres"
import type { TemporalClaim } from "../src/state/bitemporal"
import { hashCanonical } from "../src/foundation/canonical"

const database = process.env.CLOSURE_TEMPORAL_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
test("OIDC state API verifies retained source custody, records durable reads and refuses tenant/time/authority forgery", { skip: !database || !endpoint }, async () => {
  const url = new URL(database!), objectUrl = new URL(endpoint!)
  for (const value of [url, objectUrl]) assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(value.hostname))
  const priorEnv = { ...process.env }, nonce = randomUUID().replaceAll("-", ""), name = `temporal_api_${nonce}`, bucket = `temporal-api-${nonce}`
  const admin = new Pool({ connectionString: url.href })
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const jwk = { ...(await exportJWK(publicKey)), kid: nonce, alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => response.end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", resolve))
  const address = jwks.address(); assert.ok(address && typeof address === "object")
  const issuer = `http://127.0.0.1:${address.port}/`
  const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123"
  const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
  let owner: PostgresComputeStore | null = null
  let server: ChildProcess | null = null, origin: string | null = null
  const invoke = async (handler: (request: Request) => Promise<Response>, request: Request) => {
    if (!origin) return handler(request)
    const url = new URL(request.url)
    return fetch(`${origin}${url.pathname}${url.search}`, { method: request.method, headers: request.headers, ...(request.body ? { body: await request.text() } : {}), signal: AbortSignal.timeout(10_000) })
  }
  const retainObservation = (request: Request) => invoke(retainObservationRoute, request)
  const appendClaim = (request: Request) => invoke(appendClaimRoute, request)
  const readState = (request: Request) => invoke(readStateRoute, request)
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    owner = new PostgresComputeStore(url.href); await owner.install()
    for (const tenantId of ["tenant-a", "tenant-b"]) await owner.setQuota({ tenantId, maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    const api = new URL(url); api.username = "pilot_api"; api.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    Object.assign(process.env, {
      PILOT_DATABASE_URL: api.href, PILOT_SERVICE_ID: "pilot-api", PILOT_METRICS_TOKEN: "local-temporal-test",
      PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket,
      PILOT_OBJECT_ACCESS_KEY: accessKeyId, PILOT_OBJECT_SECRET_KEY: secretAccessKey, PILOT_OBJECT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-temporal-retention", PILOT_RETENTION_DAYS: "1",
      PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true",
    })
    if (process.env.CLOSURE_TEMPORAL_HTTP === "true") {
      const probe = createServer()
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
      const bound = probe.address(); assert.ok(bound && typeof bound === "object")
      await new Promise<void>((resolve) => probe.close(() => resolve()))
      origin = `http://127.0.0.1:${bound.port}`
      server = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(bound.port), "-H", "127.0.0.1"], {
        env: { ...process.env, ORPHIC_BUILD_TARGET: "host", PILOT_DEPLOYMENT: "true" }, detached: true, stdio: "ignore",
      })
      let ready = false
      for (let attempt = 0; attempt < 50; attempt++) {
        if (server.exitCode !== null) throw new Error("The compiled local app exited before readiness.")
        try { ready = (await fetch(`${origin}/api/pilot/live`, { signal: AbortSignal.timeout(1000) })).ok } catch { /* Startup is bounded below. */ }
        if (ready) break
        await delay(100)
      }
      assert.ok(ready, "The compiled local app must become live before API assertions.")
    }
    const roles = ["pilot:observation-retain", "pilot:state-write", "pilot:state-read"]
    const sign = (tenant = "tenant-a", permissions = roles) => new SignJWT({ tenant_id: tenant, roles: permissions }).setProtectedHeader({ alg: "RS256", kid: nonce }).setIssuer(issuer).setAudience("orphic-pilot").setSubject("state-reader").setIssuedAt().setExpirationTime("5m").sign(privateKey)
    const token = await sign(), foreign = await sign("tenant-b")
    const request = (path: string, body?: unknown, auth = token, tenant = "tenant-a", readPurpose = "temporal-state-inspection") => new Request(`http://local.test/api/pilot/${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${auth}`, "x-tenant-id": tenant, "x-read-purpose": readPurpose, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const retained = await retainObservation(request("observations", { observation: { id: "obs-1", partial: true, amount: null } }))
    assert.equal(retained.status, 201)
    const source = await retained.json() as { observationId: string; observationDigest: string }
    const draft = { id: "old", entityId: "shipment-1", predicate: "eta", value: null,
      valid: { from: "2026-10-26T00:00:00Z", to: null }, sourceEvidence: [{ observationId: source.observationId, observationDigest: source.observationDigest }], corrects: null, status: "ASSERTED" }
    const first = await appendClaim(request("state", draft)), body = await first.json() as { claim: TemporalClaim; authoritative: boolean }
    assert.equal(first.status, 201, JSON.stringify(body)); assert.equal(body.authoritative, false); assert.equal(body.claim.publishedAt, null)
    const original = body.claim
    assert.equal((await appendClaim(request("state", draft))).status, 200)
    assert.equal((await appendClaim(request("state", { ...draft, value: 123 }))).status, 409)
    for (const changed of [{ recordedAt: "1900-01-01T00:00:00Z" }, { tenantId: "tenant-b" }, { authoritative: true }, { publishedAt: new Date().toISOString() }]) assert.equal((await appendClaim(request("state", { ...draft, ...changed }))).status, 400)
    const missing = await appendClaim(request("state", { ...draft, id: "missing", sourceEvidence: [{ ...draft.sourceEvidence[0], observationDigest: `sha256:${"0".repeat(64)}` }] }))
    assert.ok(missing.status >= 400)
    assert.equal((await appendClaim(request("state", { ...draft, id: "wrong-source-id", sourceEvidence: [{ ...draft.sourceEvidence[0], observationId: "different-observation" }] }))).status, 409)
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.temporal_claim")).rows[0].count, 1)
    assert.ok((await appendClaim(request("state", { ...draft, id: "foreign" }, foreign, "tenant-b"))).status >= 400)
    assert.equal((await appendClaim(request("state", draft, await sign("tenant-a", ["pilot:state-read"])))).status, 403)
    const query = (knownAt: string) => `state?entityId=shipment-1&validAt=${encodeURIComponent(draft.valid.from)}&knownAt=${encodeURIComponent(knownAt)}`
    const earlyRead = await readState(request(query(original.recordedAt)))
    assert.equal(earlyRead.status, 200, JSON.stringify(await earlyRead.clone().json())); assert.match(earlyRead.headers.get("x-read-receipt-hash")!, /^[a-f0-9]{64}$/)
    const earlyBody = await earlyRead.json()
    assert.deepEqual(earlyBody.sourceEvidence, [{ claimId: "old", observations: draft.sourceEvidence }])
    assert.equal(earlyRead.headers.get("x-result-digest"), hashCanonical(earlyBody))
    const corrected = await appendClaim(request("state", { ...draft, id: "new", value: 123, corrects: "old" }))
    const updated = await corrected.json() as { claim: TemporalClaim }
    assert.equal(corrected.status, 201)
    // Old knowledge remains reproducible after a later correction and a fresh connection.
    assert.deepEqual((await (await readState(request(query(original.recordedAt)))).json()).state, earlyBody.state)
    assert.deepEqual((await (await readState(request(query(updated.claim.recordedAt)))).json()).state.claims.map((claim: TemporalClaim) => claim.id), ["new"])
    assert.equal((await readState(request(query(updated.claim.recordedAt), undefined, foreign, "tenant-b"))).status, 404)
    assert.equal((await readState(request(query(updated.claim.recordedAt), undefined, token, "tenant-a", "arbitrary"))).status, 403)
    assert.equal((await readState(request(query(updated.claim.recordedAt), undefined, token, "tenant-b"))).status, 403)
    assert.equal((await readState(request(query(updated.claim.recordedAt), undefined, await sign("tenant-a", ["pilot:state-write"])))).status, 403)
    assert.equal((await readState(request(query(updated.claim.recordedAt) + "&knownAt=extra"))).status, 400)
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.audit_log WHERE action='state.read'")).rows[0].count, 3)
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise<void>((resolve) => server!.once("exit", () => resolve()))
      try { process.kill(-server.pid, "SIGTERM") } catch { /* Already terminated. */ }
      const timeout = setTimeout(() => { try { process.kill(-server!.pid!, "SIGKILL") } catch { /* Already terminated. */ } }, 2000)
      await exited; clearTimeout(timeout)
    }
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
    await owner?.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
    await new Promise<void>((resolve, reject) => jwks.close((error) => error ? reject(error) : resolve()))
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket }))
    if (page.Contents?.length) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: page.Contents.map((entry) => ({ Key: entry.Key! })) } }))
    await s3.send(new DeleteBucketCommand({ Bucket: bucket })); s3.destroy()
  }
})
