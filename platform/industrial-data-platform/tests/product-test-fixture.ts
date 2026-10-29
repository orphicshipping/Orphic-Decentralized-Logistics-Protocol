import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { createServer } from "node:http"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, HeadBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { PostgresComputeStore } from "../src/scaling/postgres"

type Handler = (request: Request) => Promise<Response>
export async function verifyProductFixtureRemoved(database: string, endpoint: string, resources: { database: string; bucket: string }) {
  assert.match(resources.database, /^product_api_[a-f0-9]{32}$/)
  assert.match(resources.bucket, /^product-api-[a-f0-9]{32}$/)
  for (const value of [database, endpoint]) assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname))
  const admin = new Pool({ connectionString: database })
  const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId: process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey: process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123" } })
  try {
    assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [resources.database])).rowCount, 0)
    await assert.rejects(s3.send(new HeadBucketCommand({ Bucket: resources.bucket })), (error: unknown) => Boolean(error && typeof error === "object" && "$metadata" in error && (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404))
    return { databaseRemoved: true, bucketRemoved: true }
  } finally { await admin.end(); s3.destroy() }
}
export type ProductFixture = {
  owner: PostgresComputeStore; worker: PostgresComputeStore; bucket: string;
  sign(subject: string, roles: string[], tenant?: string, scope?: { client_id: string; workflow_plan?: string; alert_rule?: string }): Promise<string>;
  invoke(handler: Handler, request: Request, reviewer?: boolean): Promise<Response>;
}

export async function withProductFixture(database: string, endpoint: string, callback: (fixture: ProductFixture) => Promise<void>) {
  const url = new URL(database), objectUrl = new URL(endpoint)
  for (const value of [url, objectUrl]) assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(value.hostname))
  const priorEnv = { ...process.env }, nonce = randomUUID().replaceAll("-", ""), name = `product_api_${nonce}`, bucket = `product-api-${nonce}`
  const admin = new Pool({ connectionString: url.href }), servers: ChildProcess[] = []
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const jwk = { ...(await exportJWK(publicKey)), kid: nonce, alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => response.end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", resolve))
  const address = jwks.address(); assert.ok(address && typeof address === "object")
  const issuer = `http://127.0.0.1:${address.port}/`
  const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123"
  const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
  let owner: PostgresComputeStore | null = null, worker: PostgresComputeStore | null = null, bucketCreated = false
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    owner = new PostgresComputeStore(url.href); await owner.install()
    for (const tenantId of ["tenant-a", "tenant-b"]) await owner.setQuota({ tenantId, maxQueued: 4, maxActive: 1, maxPayloadBytes: 65536 })
    await owner.setBudget("tenant-a", 1_000_000)
    const connection = (username: string) => { const next = new URL(url); next.username = username; next.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"; return next.href }
    worker = new PostgresComputeStore(connection("pilot_worker_node"))
    await s3.send(new CreateBucketCommand({ Bucket: bucket })); bucketCreated = true
    Object.assign(process.env, {
      PILOT_DATABASE_URL: connection("pilot_api"), PILOT_REVIEWER_DATABASE_URL: connection("pilot_reviewer"), PILOT_SERVICE_ID: "pilot-api", PILOT_METRICS_TOKEN: "local-product-test",
      PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket,
      PILOT_OBJECT_ACCESS_KEY: accessKeyId, PILOT_OBJECT_SECRET_KEY: secretAccessKey, PILOT_OBJECT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-product-retention", PILOT_RETENTION_DAYS: "1",
      PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true",
    })
    let appOrigin: string | null = null, reviewOrigin: string | null = null
    if (process.env.CLOSURE_PRODUCT_HTTP === "true") {
      const mainEnv = { ...process.env, PILOT_REVIEWER_DATABASE_URL: "", PILOT_REVIEWER_DATABASE_URL_FILE: "" }
      appOrigin = await start(mainEnv)
      const reviewEnv: NodeJS.ProcessEnv = { ...process.env, PILOT_DATABASE_URL: "", PILOT_DATABASE_URL_FILE: "", PILOT_SERVICE_ID: "pilot-reviewer" }
      // The reviewer process receives no object-store credentials or API login.
      for (const key of Object.keys(reviewEnv)) if (key.startsWith("PILOT_OBJECT_")) reviewEnv[key] = ""
      reviewOrigin = await start(reviewEnv)
    }
    await callback({ owner, worker, bucket,
      sign: (subject, roles, tenant = "tenant-a", scope) => new SignJWT({ ...scope, tenant_id: tenant, roles }).setProtectedHeader({ alg: "RS256", kid: nonce }).setIssuer(issuer).setAudience("orphic-pilot").setSubject(subject).setIssuedAt().setExpirationTime("5m").sign(privateKey),
      invoke: async (handler, request, reviewer = false) => {
        const origin = reviewer ? reviewOrigin : appOrigin
        if (!origin) return handler(request)
        const url = new URL(request.url)
        return fetch(`${origin}${url.pathname}${url.search}`, { method: request.method, headers: request.headers, ...(request.body ? { body: await request.text() } : {}), signal: AbortSignal.timeout(15_000) })
      },
    })
  } finally {
    for (const server of servers) {
      if (!server.pid || server.exitCode !== null || server.signalCode !== null) continue
      const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()))
      try { process.kill(-server.pid, "SIGTERM") } catch { /* Already stopped. */ }
      const timeout = setTimeout(() => { try { process.kill(-server.pid!, "SIGKILL") } catch { /* Already stopped. */ } }, 2000)
      await exited; clearTimeout(timeout)
    }
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
    await worker?.close(); await owner?.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
    await new Promise<void>((resolve, reject) => jwks.close((error) => error ? reject(error) : resolve()))
    if (bucketCreated) {
      let token: string | undefined
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }))
        if (page.Contents?.length) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: page.Contents.map((entry) => ({ Key: entry.Key! })) } }))
        token = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (token)
      await s3.send(new DeleteBucketCommand({ Bucket: bucket }))
    }
    s3.destroy()
  }

  async function start(env: NodeJS.ProcessEnv) {
    const probe = createServer()
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
    const bound = probe.address(); assert.ok(bound && typeof bound === "object")
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const origin = `http://127.0.0.1:${bound.port}`
    const child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(bound.port), "-H", "127.0.0.1"], {
      env: { ...env, ORPHIC_BUILD_TARGET: "host", PILOT_DEPLOYMENT: "true" }, detached: true, stdio: "ignore",
    }); servers.push(child)
    let failed: Error | null = null; child.on("error", (error) => { failed = error })
    for (let attempt = 0; attempt < 50; attempt++) {
      if (failed) throw failed
      if (child.exitCode !== null) throw new Error("Compiled local product service exited before readiness.")
      try { if ((await fetch(`${origin}/api/pilot/live`, { signal: AbortSignal.timeout(1000) })).ok) return origin } catch { /* Bounded startup. */ }
      await delay(100)
    }
    throw new Error("Compiled local product service did not become live.")
  }
}
