import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, type PutObjectCommandInput, type S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"

import { isFoundationError } from "../src/foundation/canonical"
import { evaluatePilotApprovals, PILOT_APPROVALS, type PilotApproval } from "../src/pilot/approval"
import { authenticatePilotRequest } from "../src/pilot/auth"
import { authorizeEstimatedCost } from "../src/pilot/cost-control"
import { loadObjectStoreConfig, loadPilotConfig, loadPilotPublisherConfig, loadPilotReviewerConfig } from "../src/pilot/config"
import { PilotLifecycle } from "../src/pilot/lifecycle"
import { PilotObjectStore, tenantKey } from "../src/pilot/object-store"
import { parsePilotRequestBytes } from "../src/pilot/request-json"
import { pilotRehearsalPayload, verifyPilotRehearsalOutput } from "../src/pilot/rehearsal"
import { createShadowPilotAction, runShadowPilot } from "../src/pilot/shadow"
import { parseStrictJson } from "../src/pilot/strict-json"
import { PilotTelemetry } from "../src/pilot/telemetry"
import { GET as pilotLiveness } from "../src/app/api/pilot/live/route"
import { repoRoot } from "./support"

test("pilot authentication verifies issuer, audience, tenant, and roles", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const jwk = await exportJWK(publicKey)
  const now = Math.floor(Date.now() / 1000)
  const token = await new SignJWT({ tenant_id: "tenant-a", roles: ["pilot:shadow"], client_id: "browser" })
    .setProtectedHeader({ alg: "RS256", kid: "pilot-test" })
    .setSubject("operator-1")
    .setIssuer("https://identity.example.test/")
    .setAudience("pilot")
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(privateKey)
  const config = { issuer: "https://identity.example.test/", audience: "pilot", jwksUrl: "https://identity.example.test/jwks", tenantClaim: "tenant_id", rolesClaim: "roles" }
  const principal = await authenticatePilotRequest(new Request("https://pilot.test/api", { headers: { authorization: `Bearer ${token}`, "x-tenant-id": "tenant-a" } }), config, ["pilot:shadow"], publicKey)
  assert.equal(principal.tenantId, "tenant-a")
  assert.equal(principal.assurance, "oidc-verified")
  assert.equal(jwk.kty, "RSA")
  await assert.rejects(
    authenticatePilotRequest(new Request("https://pilot.test/api", { headers: { authorization: `Bearer ${token}`, "x-tenant-id": "tenant-b" } }), config, ["pilot:shadow"], publicKey),
    (error: unknown) => isFoundationError(error) && error.code === "tenant-mismatch",
  )
  await assert.rejects(
    authenticatePilotRequest(new Request("https://pilot.test/api", { headers: { authorization: "Bearer local.ada", "x-tenant-id": "tenant-a" } }), config, [], publicKey),
    (error: unknown) => isFoundationError(error) && error.code === "fixture-token-refused",
  )
})

test("pilot configuration reads secrets from files and refuses weak boundaries", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-config-"))
  try {
    const values = {
      database: "postgresql://pilot@postgres/pilot",
      metrics: "metrics-secret",
      access: "access-key",
      object: "object-secret",
      encryption: Buffer.alloc(32, 7).toString("base64"),
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PILOT_DATABASE_URL_FILE: write(root, "database", values.database),
      PILOT_REVIEWER_DATABASE_URL_FILE: write(root, "reviewer-database", "postgresql://pilot_reviewer@postgres/pilot"),
      PILOT_PUBLISHER_DATABASE_URL_FILE: write(root, "publisher-database", "postgresql://pilot_publisher@postgres/pilot"),
      PILOT_METRICS_TOKEN_FILE: write(root, "metrics", values.metrics),
      PILOT_OBJECT_ACCESS_KEY_FILE: write(root, "access", values.access),
      PILOT_OBJECT_SECRET_KEY_FILE: write(root, "object", values.object),
      PILOT_OBJECT_ENCRYPTION_KEY_FILE: write(root, "encryption", values.encryption),
      PILOT_SERVICE_ID: "pilot-test",
      // This fixture tests production URL boundaries even when the runner uses
      // local services for other suites. The explicit rehearsal opt-in is tested below.
      PILOT_LOCAL_REHEARSAL: "false",
      PILOT_OIDC_ISSUER: "https://identity.example.test/",
      PILOT_OIDC_AUDIENCE: "pilot",
      PILOT_OBJECT_ENDPOINT: "http://minio:9000",
      PILOT_OBJECT_BUCKET: "pilot-evidence",
    }
    const config = loadPilotConfig(env)
    assert.equal(config.databaseUrl, values.database)
    assert.equal(loadPilotReviewerConfig(env).databaseUrl, "postgresql://pilot_reviewer@postgres/pilot")
    assert.deepEqual(loadPilotPublisherConfig(env), {
      databaseUrl: "postgresql://pilot_publisher@postgres/pilot",
      serviceId: "pilot-test",
    })
    assert.equal(config.objectStore.encryptionKey.length, 32)
    assert.throws(() => loadPilotConfig({ ...env, PILOT_OIDC_ISSUER: "http://identity.example.test/" }), (error: unknown) => isFoundationError(error) && error.code === "pilot-config")
    assert.throws(() => loadPilotConfig({ ...env, PILOT_OIDC_JWKS_URL: "http://identity.example.test/jwks" }), (error: unknown) => isFoundationError(error) && error.code === "pilot-config")
    assert.throws(() => loadObjectStoreConfig({ ...env, PILOT_OBJECT_ENDPOINT: "http://172.18.0.3:9000" }), (error: unknown) => isFoundationError(error) && error.code === "pilot-config")
    assert.equal(loadObjectStoreConfig({ ...env, PILOT_OBJECT_ENDPOINT: "http://172.18.0.3:9000", PILOT_LOCAL_REHEARSAL: "true" }).endpoint, "http://172.18.0.3:9000")
    const r2 = loadPilotConfig({
      ...env,
      PILOT_OBJECT_PROVIDER: "r2",
      PILOT_OBJECT_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock",
      PILOT_OBJECT_RETENTION_POLICY_ID: "pilot-evidence-30d",
    })
    assert.equal(r2.objectStore.region, "auto")
    assert.equal(r2.objectStore.retentionMode, "bucket-lock")
    assert.throws(
      () => loadPilotConfig({ ...env, PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: "https://account.r2.cloudflarestorage.com" }),
      (error: unknown) => isFoundationError(error) && error.code === "pilot-config",
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object results are tenant-prefixed, encrypted, immutable, and digest-checked", async () => {
  const fake = new FakeS3()
  const store = new PilotObjectStore({
    provider: "minio",
    endpoint: "http://minio:9000",
    region: "us-east-1",
    bucket: "pilot-evidence",
    accessKeyId: "access",
    secretAccessKey: "secret",
    encryptionKey: Buffer.alloc(32, 3),
    kmsKeyId: null,
    retentionDays: 30,
    retentionMode: "object-lock",
    retentionPolicyId: null,
    forcePathStyle: true,
  }, fake as unknown as S3Client)
  await store.health()
  const retained = await store.putJson("tenant-a", "compute/job-1/result.json", { secret: "plaintext-marker" }, new Date("2026-10-26T00:00:00Z"))
  assert.equal(retained.key, "tenants/tenant-a/compute/job-1/result.json")
  assert.equal(fake.body.includes(Buffer.from("plaintext-marker")), false)
  assert.equal(fake.putInput?.ObjectLockMode, "GOVERNANCE")
  assert.equal(fake.putInput?.IfNoneMatch, "*")
  assert.deepEqual(await store.getJson("tenant-a", "compute/job-1/result.json"), { secret: "plaintext-marker" })
  await assert.rejects(store.getJson("tenant-a", "compute/job-1/result.json", undefined, 1), (error: unknown) => isFoundationError(error) && error.code === "object-size")
  await assert.rejects(store.getJson("tenant-b", "compute/job-1/result.json"), (error: unknown) => isFoundationError(error) && error.code === "object-integrity")
  assert.equal((await store.putJson("tenant-a", "compute/job-1/result.json", { secret: "plaintext-marker" })).duplicate, true)
  await assert.rejects(store.putJson("tenant-a", "compute/job-1/result.json", { secret: "different" }), (error: unknown) => isFoundationError(error) && error.code === "object-conflict")
  assert.throws(() => tenantKey("tenant-a", "../escape"), (error: unknown) => isFoundationError(error) && error.code === "object-key")
})

test("concurrent immutable object writers cannot overwrite the winner", async () => {
  const fake = new FakeS3()
  const store = new PilotObjectStore({
    provider: "minio",
    endpoint: "http://minio:9000",
    region: "us-east-1",
    bucket: "pilot-evidence",
    accessKeyId: "access",
    secretAccessKey: "secret",
    encryptionKey: Buffer.alloc(32, 3),
    kmsKeyId: null,
    retentionDays: 30,
    retentionMode: "object-lock",
    retentionPolicyId: null,
    forcePathStyle: true,
  }, fake as unknown as S3Client)
  const outcomes = await Promise.allSettled([
    store.putJson("tenant-a", "compute/race/result.json", { winner: "a" }),
    store.putJson("tenant-a", "compute/race/result.json", { winner: "b" }),
  ])
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1)
  const rejection = outcomes.find((outcome) => outcome.status === "rejected")
  assert(rejection?.status === "rejected")
  assert(isFoundationError(rejection.reason) && rejection.reason.code === "object-conflict")
  assert.deepEqual(await store.getJson("tenant-a", "compute/race/result.json"), { winner: "a" })
})

test("object reads classify only an S3 missing-key response as not found", async () => {
  const config = {
    provider: "minio" as const,
    endpoint: "http://minio:9000",
    region: "us-east-1",
    bucket: "pilot-evidence",
    accessKeyId: "access",
    secretAccessKey: "secret",
    encryptionKey: Buffer.alloc(32, 3),
    kmsKeyId: null,
    retentionDays: 30,
    retentionMode: "object-lock" as const,
    retentionPolicyId: null,
    forcePathStyle: true,
  }
  const missing = Object.assign(new Error("missing"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
  const missingStore = new PilotObjectStore(config, { send: async () => { throw missing } } as unknown as S3Client)
  await assert.rejects(
    missingStore.getJson("tenant-a", "compute/job-missing/result.json"),
    (error: unknown) => isFoundationError(error) && error.code === "object-not-found" && error.http === 404,
  )

  const unavailable = Object.assign(new Error("unavailable"), { name: "InternalError", $metadata: { httpStatusCode: 503 } })
  const unavailableStore = new PilotObjectStore(config, { send: async () => { throw unavailable } } as unknown as S3Client)
  await assert.rejects(unavailableStore.getJson("tenant-a", "compute/job-missing/result.json"), (error: unknown) => error === unavailable)
})

test("Cloudflare R2 uses external bucket locks instead of unsupported S3 object-lock headers", async () => {
  const fake = new FakeS3()
  const store = new PilotObjectStore({
    provider: "r2",
    endpoint: "https://account.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "pilot-evidence",
    accessKeyId: "access",
    secretAccessKey: "secret",
    encryptionKey: Buffer.alloc(32, 4),
    kmsKeyId: null,
    retentionDays: 30,
    retentionMode: "bucket-lock",
    retentionPolicyId: "pilot-evidence-30d",
    forcePathStyle: true,
  }, fake as unknown as S3Client)
  await store.putJson("tenant-a", "r2/result.json", { retained: true }, new Date("2026-10-26T00:00:00Z"))
  assert.equal(fake.putInput?.ObjectLockMode, undefined)
  assert.equal(fake.putInput?.ObjectLockRetainUntilDate, undefined)
  assert.equal(fake.putInput?.Metadata?.["retention-mode"], "bucket-lock")
  assert.equal(fake.putInput?.Metadata?.["retention-policy"], "pilot-evidence-30d")
})

test("shadow decisions remain held while commercial approvals are absent", () => {
  const input = { runId: "run-1", tenantId: "tenant-a", corridor: "huron-south" as const, commodity: "PE-HD-4360" as const, sourceObservationIds: ["obs-1", "obs-2"], candidateMarginUsd: 125 }
  const action = createShadowPilotAction(input)
  assert.deepEqual(evaluatePilotApprovals([], action).missing.sort(), ["operations-readiness", "recovery-exercise", "security-review", "source-rights"])
  const result = runShadowPilot({ ...input, approvals: [], at: new Date().toISOString() })
  assert.equal(result.proposedDecision, "would-quote")
  assert.equal(result.operationalDecision, "HELD")
  assert.equal(result.executed, false)
  assert.equal(result.admission, "UNADMITTED")
  assert.equal(result.action.actionDigest, action.actionDigest)
  assert.throws(() => authorizeEstimatedCost({ estimatedMicrousd: 2, spentMicrousd: 9, reservedMicrousd: 0, monthlyLimitMicrousd: 10 }), (error: unknown) => isFoundationError(error) && error.code === "cost-budget")
})

test("pilot reviews authorize one exact tenant action and never execute a shadow decision", () => {
  const at = new Date("2026-10-26T12:00:00.000Z")
  const input = { runId: "run-bound", tenantId: "tenant-a", corridor: "huron-south" as const, commodity: "PE-HD-4360" as const, sourceObservationIds: ["obs-2", "obs-1", "obs-1"], candidateMarginUsd: 125 }
  const action = createShadowPilotAction(input)
  const approvals = PILOT_APPROVALS.map((kind): PilotApproval => ({
    kind,
    tenantId: action.tenantId,
    actionDigest: action.actionDigest,
    scope: action.scope,
    purpose: action.purpose,
    approvedBy: `owner-${kind}`,
    approverRole: `${kind}-owner`,
    evidenceDigest: "a".repeat(64),
    approvedAt: "2026-10-26T10:00:00.000Z",
    expiresAt: "2026-10-27T10:00:00.000Z",
  }))
  assert.equal(evaluatePilotApprovals(approvals, action, at).ready, true)

  const changedAction = createShadowPilotAction({ ...input, candidateMarginUsd: 126 })
  assert.equal(evaluatePilotApprovals(approvals, changedAction, at).ready, false)
  assert.equal(evaluatePilotApprovals(approvals.map((approval) => ({ ...approval, tenantId: "tenant-b" })), action, at).ready, false)

  const result = runShadowPilot({ ...input, approvals, at: at.toISOString() })
  assert.equal(result.approvalGate.ready, true)
  assert.equal(result.operationalDecision, "HELD")
  assert.equal(result.executed, false)
  assert.deepEqual(result.sourceObservationIds, ["obs-1", "obs-2"])
  assert.throws(
    () => evaluatePilotApprovals([{ ...approvals[0], approvedAt: "not-a-date" }], action, at),
    (error: unknown) => isFoundationError(error) && error.code === "pilot-approval",
  )
})

test("runtime rehearsal fixtures retain the non-authoritative boundary", () => {
  for (const runtime of ["node", "python", "rust", "julia"] as const) assert.ok(pilotRehearsalPayload(runtime))
  assert.doesNotThrow(() => verifyPilotRehearsalOutput("node", { contract: "cost.volume-breakpoint", admission: "UNADMITTED", authoritative: false }))
  assert.doesNotThrow(() => verifyPilotRehearsalOutput("python", { observation: { contract: "decision.observation", review: "unreviewed" } }))
  assert.doesNotThrow(() => verifyPilotRehearsalOutput("rust", { contract: "spatial.rtree", authoritative: false }))
  assert.doesNotThrow(() => verifyPilotRehearsalOutput("julia", { contract: "projection.corridor-delay.julia", admission: "UNADMITTED", authoritative: false }))
  assert.throws(() => verifyPilotRehearsalOutput("rust", { contract: "spatial.rtree", authoritative: true }), /non-authoritative boundary/)
})

test("native runtime JSON rejects duplicate members and ambiguous values", () => {
  assert.equal(
    JSON.stringify(parseStrictJson('{"outer":{"value":1},"items":[true,null,"ok"]}')),
    '{"outer":{"value":1},"items":[true,null,"ok"]}',
  )
  assert.throws(() => parseStrictJson('{"value":1,"value":2}'), /Duplicate JSON object member/)
  assert.throws(() => parseStrictJson('{"value":1} trailing'), /Unexpected trailing data/)
  assert.throws(() => parseStrictJson('{"value":1e999}'), /finite range/)
  assert.throws(() => parseStrictJson('{"value":"\\u12xz"}'), SyntaxError)
})

test("pilot request JSON rejects duplicate members and invalid UTF-8", () => {
  assert.equal(parsePilotRequestBytes(Buffer.from('{"runId":"one"}', "utf8")).runId, "one")
  assert.throws(
    () => parsePilotRequestBytes(Buffer.from('{"runId":"one","runId":"two"}', "utf8")),
    (error: unknown) => isFoundationError(error) && error.code === "pilot-json",
  )
  assert.throws(
    () => parsePilotRequestBytes(Uint8Array.from([0xc3, 0x28])),
    (error: unknown) => isFoundationError(error) && error.code === "pilot-json",
  )
})

test("pilot lifecycle withdraws readiness before termination", () => {
  const lifecycle = new PilotLifecycle()
  assert.equal(lifecycle.isDraining(), false)
  lifecycle.beginDrain()
  assert.equal(lifecycle.isDraining(), true)
})

test("pilot deployment metadata blocks external fonts and defines hardened services", () => {
  const layout = fs.readFileSync(path.join(repoRoot, "src/app/layout.tsx"), "utf8")
  const compose = fs.readFileSync(path.join(repoRoot, "deploy/pilot/compose.yml"), "utf8")
  const dockerfile = fs.readFileSync(path.join(repoRoot, "Dockerfile"), "utf8")
  const nodeDockerfile = fs.readFileSync(path.join(repoRoot, "deploy/pilot/workers/Dockerfile.node"), "utf8")
  const pythonDockerfile = fs.readFileSync(path.join(repoRoot, "deploy/pilot/workers/Dockerfile.python"), "utf8")
  const rustDockerfile = fs.readFileSync(path.join(repoRoot, "deploy/pilot/workers/Dockerfile.rust"), "utf8")
  const juliaDockerfile = fs.readFileSync(path.join(repoRoot, "deploy/pilot/workers/Dockerfile.julia"), "utf8")
  const juliaProject = fs.readFileSync(path.join(repoRoot, "julia/Project.toml"), "utf8")
  const imageScanner = fs.readFileSync(path.join(repoRoot, "scripts/scan-pilot-images.ts"), "utf8")
  const imageBuilder = fs.readFileSync(path.join(repoRoot, "scripts/build-pilot-images.sh"), "utf8")
  const imageLockWriter = fs.readFileSync(path.join(repoRoot, "scripts/write-image-lock.ts"), "utf8")
  const imageContentVerifier = fs.readFileSync(path.join(repoRoot, "scripts/verify-pilot-image-content.ts"), "utf8")
  const twinDockerfile = fs.readFileSync(path.join(repoRoot, "../../deploy/twin/Dockerfile"), "utf8")
  const twinNginx = fs.readFileSync(path.join(repoRoot, "../../deploy/twin/nginx.conf"), "utf8")
  const secretCreator = fs.readFileSync(path.join(repoRoot, "scripts/create-pilot-secrets.sh"), "utf8")
  const backupScript = fs.readFileSync(path.join(repoRoot, "scripts/pilot-backup.sh"), "utf8")
  const restoreScript = fs.readFileSync(path.join(repoRoot, "scripts/pilot-restore-rehearsal.sh"), "utf8")
  assert.equal(layout.includes("next/font/google"), false)
  assert.match(compose, /PILOT_DEPLOYMENT: "true"/)
  assert.match(compose, /no-new-privileges:true/)
  assert.match(compose, /cap_drop: \[ALL\]/)
  assert.match(compose, /stop_grace_period: 75s/, "Workers need enough drain time for the longest declared kernel timeout.")
  assert.match(compose, /stop_grace_period: 30s/, "The application needs a bounded window to publish drain state before termination.")
  assert.match(compose, /PILOT_APP_DRAIN_MS: "20000"/, "The application drain interval must remain shorter than its container stop grace period.")
  assert.match(compose, /api\/pilot\/health/, "The application container must use dependency-aware readiness.")
  assert.match(dockerfile, /USER 10001:10001/)
  assert.doesNotMatch(pythonDockerfile, /pip install[^\n]+&& npm ci/, "A failed pip install must not be masked by an AND-list followed by cleanup.")
  assert.doesNotMatch(dockerfile, /apt-get/, "The Node application image must not depend on a live OS package index for CA handling.")
  for (const source of [dockerfile, nodeDockerfile, pythonDockerfile, rustDockerfile, juliaDockerfile]) {
    assert.doesNotMatch(source, /^# syntax=/m, "Pilot builds must use the bundled BuildKit frontend instead of pulling one at build time.")
  }
  const runtimePin = /^ARG RUNTIME_IMAGE=(gcr\.io\/distroless\/cc-debian13:nonroot@sha256:[a-f0-9]{64})$/m.exec(dockerfile)
  assert.ok(runtimePin, "The minimal runtime must have a complete immutable reference.")
  assert.ok(compose.includes(`RUNTIME_IMAGE: \${PILOT_RUNTIME_BASE_IMAGE:-${runtimePin[1]}}`), "Compose must preserve the exact shared runtime base pin.")
  for (const source of [dockerfile, nodeDockerfile, pythonDockerfile, rustDockerfile, juliaDockerfile]) {
    assert.ok(source.includes(`ARG RUNTIME_IMAGE=${runtimePin[1]}`), "All application and worker images must share the same minimal glibc base.")
    const finalStage = source.split(/^FROM /m).at(-1)!
    assert.ok(finalStage.startsWith("${RUNTIME_IMAGE}"), "Build toolchains must stay outside the final runtime stage.")
    assert.doesNotMatch(finalStage, /^RUN /m, "Final stages must copy prepared runtime bytes without reintroducing OS acquisition tools.")
    assert.match(finalStage, /USER 10001:10001/, "Every application/worker final image must use its explicit non-root identity.")
  }
  assert.match(compose, /entrypoint: \[node, scripts\/initialize-pilot-volumes\.mjs\]/, "Volume initialization must work without a deployed shell.")
  assert.match(imageBuilder, /PILOT_BUILD_ATTEMPTS:-3/, "The release build must retry transient registry failures with a bounded default.")
  assert.match(imageBuilder, /attempts > 10/, "The release build retry count must remain bounded.")
  assert.match(imageBuilder, /PILOT_TWIN_OIDC_CLIENT_ID:-pilot-build/, "Image construction must not require a live IdP client registration just to interpolate Compose.")
  assert.match(imageBuilder, /PILOT_TWIN_PUBLIC_URL:-https:\/\/twin\.invalid/, "Image construction must use an inert public URL when no deployment URL exists.")
  assert.match(imageBuilder, /worker-julia twin/, "The integrated twin must be built with the platform release images.")
  assert.match(imageBuilder, /orphic-real-time-twin/, "The twin image content ID must be resolved after its release build.")
  for (const [runtime, image] of [["node", "node"], ["python", "python"], ["rust", "rust"], ["julia", "julia"]] as const) {
    assert.match(
      imageBuilder,
      new RegExp(`worker-${runtime}: \\{ image: "\\$\\{${image}\\}", build: null \\}[\\s\\S]*kernel-${runtime}: \\{ image: "\\$\\{${image}\\}" \\}`),
      `The ${runtime} supervisor and credential-free executor must deploy the same locked image ID.`,
    )
  }
  assert.match(imageLockWriter, /images: \{ app, node, python, rust, julia, twin, gateway \}/, "The release lock must bind the applications and session gateway.")
  assert.match(imageScanner, /RELEASE_IMAGE_NAMES\.map/, "Every required release image must receive the same SBOM and vulnerability scan gate.")
  assert.match(imageContentVerifier, /check-state-kernel-traces\.mjs/, "Final image checks must retain the pinned reference pattern.")
  assert.match(imageContentVerifier, /forbidden development paths/, "Final image checks must reject development-only content.")
  assert.match(imageContentVerifier, /requiredFiles/, "Final image checks must prove runtime-read files are present.")
  assert.match(imageContentVerifier, /\/usr\/share\/nginx\/html\/index\.html/, "The twin image gate must prove its compiled entry point is present.")
  assert.match(twinDockerfile, /node:24\.12\.0-alpine@sha256:/, "The twin build stage must have a digest-pinned default.")
  const twinRuntimeDefault = /^ARG NGINX_IMAGE=(nginxinc\/nginx-unprivileged:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64})$/m.exec(twinDockerfile)
  assert.ok(twinRuntimeDefault, "The twin runtime stage must have a complete digest-pinned default.")
  assert.match(twinDockerfile, /VITE_TWIN_SESSION_MODE=gateway-session/, "The deployed twin must select the server-side OIDC session transport.")
  assert.match(compose, /TWIN_NODE_BASE_IMAGE:-node:24\.12\.0-alpine@sha256:/, "Compose must not replace the twin's pinned build default with a mutable tag.")
  assert.ok(compose.includes(`TWIN_NGINX_BASE_IMAGE:-${twinRuntimeDefault[1]}}`), "Compose must preserve the exact Dockerfile runtime pin.")
  assert.match(compose, /dockerfile: deploy\/pilot\/gateway\/Dockerfile/, "The session gateway must be built from retained patched source.")
  assert.match(compose, /golang:1\.26\.10-trixie@sha256:[a-f0-9]{64}/, "The patched gateway toolchain must use an immutable source-build provider.")
  const gatewaySource = JSON.parse(fs.readFileSync(path.join(repoRoot, "vendor/oauth2-proxy/orphic-source.json"), "utf8")) as { toolchain: { image: string } }
  assert.equal(/GO_IMAGE: \$\{PILOT_GATEWAY_GO_IMAGE:-([^}]+)\}/.exec(compose)?.[1], gatewaySource.toolchain.image, "The default builder reference must exactly match the retained gateway source contract.")
  assert.match(compose, /--insecure-oidc-skip-nonce=false/, "The pinned gateway defaults to skipping OIDC nonce checks; the pilot must explicitly enforce them.")
  assert.match(compose, /--client-secret-file=\/run\/secrets\/twin_oidc_client_secret/, "The OIDC client secret must enter through a mounted secret file.")
  assert.match(compose, /--cookie-secret-file=\/run\/secrets\/twin_cookie_secret/, "The session cookie key must enter through a mounted secret file.")
  assert.match(compose, /--pass-access-token=true/, "The gateway must expose the access token only to Nginx's internal auth subrequest.")
  assert.match(compose, /--session-store-type=redis/, "OAuth tokens must remain in a server-side session store rather than the browser cookie.")
  assert.match(compose, /redis:7\.4\.6-alpine@sha256:[a-f0-9]{64}/, "The isolated identity session store must use an immutable image.")
  assert.match(compose, /identity: \{ internal: true \}/, "The identity session store must remain on its own internal network.")
  assert.match(twinNginx, /auth_request \/_internal\/oauth2\/auth;/, "Static and API routes must require the OIDC session subrequest.")
  assert.match(twinNginx, /\$upstream_http_x_auth_request_access_token/, "Nginx must capture the verified OAuth access token.")
  assert.match(twinNginx, /Authorization "Bearer \$session_access_token"/, "Nginx must inject the verified token into the internal platform request.")
  assert.doesNotMatch(twinNginx, /Authorization \$http_authorization/, "Nginx must never forward a browser-supplied bearer token.")
  assert.match(twinNginx, /auth_request \/_internal\/oauth2\/ready;/, "Twin readiness must depend on identity middleware readiness.")
  assert.match(twinNginx, /proxy_pass \$platform_api\/api\/pilot\/health;/, "Twin readiness must also depend on the platform readiness endpoint.")
  assert.match(twinNginx, /error_page 401 = \/oauth2\/sign_in;/, "Interactive document requests must enter the OIDC sign-in flow.")
  assert.match(twinNginx, /Content-Security-Policy/, "The authenticated twin must send a restrictive content security policy.")
  assert.match(secretCreator, /PILOT_TWIN_OIDC_CLIENT_SECRET_FILE/, "Secret setup must require an operator-provided OIDC client secret file.")
  for (const source of [nodeDockerfile, pythonDockerfile, rustDockerfile, juliaDockerfile]) {
    assert.doesNotMatch(source, /COPY --chown=10001:10001 \. \./, "Worker images must use an explicit runtime allowlist.")
  }
  assert.match(nodeDockerfile, /cp \/context\/deploy\/pilot\/workers\/package\.json/, "The Node payload must select its locked package metadata explicitly.")
  assert.match(nodeDockerfile, /chown -R 10001:10001 \/app; chmod -R a=rX \/app/, "Both supervisor and executor identities must be able to read the prepared Node payload.")
  assert.match(pythonDockerfile, /cp \/context\/deploy\/pilot\/workers\/package\.json/, "The non-root Python worker must be able to read package metadata.")
  assert.match(juliaDockerfile, /JULIA_DEPOT_PATH=\/opt\/julia-depot:\/tmp\/julia-depot/, "Julia must load immutable precompiled packages before using writable scratch space.")
  assert.match(juliaDockerfile, /JULIA_DEPOT_PATH=\/opt\/julia-depot julia --project=\/app\/julia/, "Julia dependencies must be installed in the persistent image depot.")
  assert.match(juliaDockerfile, /mount=type=bind,source=\.,target=\/context,ro/, "Julia runtime inputs must be assembled in one bounded payload layer.")
  assert.equal(juliaDockerfile.match(/^FROM \$\{JULIA_IMAGE\}/gm)?.length, 1, "Julia must not duplicate its large base image in a second runtime stage.")
  assert.match(juliaDockerfile, /rm -rf \/opt\/julia-depot\/registries/, "Julia must remove build-only registry data from the runtime image.")
  assert.match(juliaDockerfile, /USER 10001:10001/, "Julia must execute as the numeric non-root service identity.")
  assert.match(juliaProject, /Statistics = "10745b16-79ce-11e8-11f9-7d13ad32a3b2"/, "Every Julia package imported by the runtime must be declared and precompiled into the immutable depot.")
  assert.match(imageScanner, /PILOT_SCAN_CA_FILE/, "The image scanner must support an explicit enterprise proxy CA.")
  assert.match(imageScanner, /\["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"/, "The image scanner must pass configured proxy settings to the isolated scanner.")
  assert.match(compose, /PILOT_NPM_REGISTRY:-https:\/\/registry\.npmjs\.org\//, "Pilot builds need an explicit default npm registry.")
  assert.match(compose, /PILOT_NPM_REPLACE_REGISTRY_HOST:-never/, "Registry failover must remain opt-in.")
  for (const [name, source] of [["NODE", dockerfile], ["PYTHON", pythonDockerfile], ["RUST", rustDockerfile], ["JULIA", juliaDockerfile]]) {
    const pin = new RegExp(`^ARG ${name}_IMAGE=([A-Za-z0-9./:_-]+@sha256:[a-f0-9]{64})$`, "m").exec(source)
    assert.ok(pin, `${name} needs a complete immutable Dockerfile default.`)
    assert.ok(compose.includes(`PILOT_${name}_BASE_IMAGE:-${pin[1]}}`), `Compose must preserve the exact ${name} Dockerfile pin and its explicit override.`)
  }
  assert.match(compose, /-master\.volumePreallocate=false, -master\.volumeSizeLimitMB=64/, "The local object-store rehearsal must not preallocate multi-gigabyte volumes on bounded builders.")
  assert.match(compose, /NO_PROXY: "\*"/, "The single-container object store must keep its internal control-plane traffic away from host proxies.")
  assert.match(compose, /minio:[\s\S]*?networks: \[backend\][\s\S]*?minio-init:/, "The single-container object store must expose one deterministic internal interface.")
  assert.match(compose, /journal-backup:[\s\S]*?pilot-journal:\/ledger:ro/, "Backups must mount the authoritative journal read-only.")
  assert.match(backupScript, /postgres\.dump objects journal/, "The encrypted backup must contain PostgreSQL, object storage, and the journal.")
  assert.match(restoreScript, /pilot-journal-snapshot\.ts" verify/, "Recovery must verify the isolated journal snapshot.")
  for (const source of [dockerfile, nodeDockerfile, pythonDockerfile, rustDockerfile, juliaDockerfile]) {
    assert.match(source, /ARG NPM_CONFIG_REGISTRY/, "Every npm-consuming image must accept the locked registry override.")
    assert.match(source, /ARG NPM_CONFIG_REPLACE_REGISTRY_HOST/, "Every npm-consuming image must accept explicit registry-host replacement.")
  }
  const telemetry = new PilotTelemetry()
  telemetry.increment("pilot_test_total", { tenant: "tenant-a" })
  assert.match(telemetry.prometheus(), /pilot_test_total\{tenant="tenant-a"\} 1/)
})

test("pilot liveness is dependency-free and non-authoritative", async () => {
  const response = await pilotLiveness()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-store")
  assert.deepEqual(await response.json(), { status: "live", mode: "shadow", authority: "none" })
})

function write(root: string, name: string, value: string): string {
  const file = path.join(root, name)
  fs.writeFileSync(file, value)
  return file
}

class FakeS3 {
  body = Buffer.alloc(0)
  metadata: Record<string, string> = {}
  putInput: PutObjectCommandInput | null = null

  async send(command: unknown): Promise<Record<string, unknown>> {
    if (command instanceof HeadBucketCommand) return {}
    if (command instanceof HeadObjectCommand) {
      if (!this.body.length) throw { $metadata: { httpStatusCode: 404 } }
      return { Metadata: this.metadata }
    }
    if (command instanceof PutObjectCommand) {
      this.putInput = command.input
      if (command.input.IfNoneMatch === "*" && this.body.length) throw { $metadata: { httpStatusCode: 412 } }
      this.body = Buffer.from(command.input.Body as Uint8Array)
      this.metadata = command.input.Metadata ?? {}
      return {}
    }
    if (command instanceof GetObjectCommand) {
      const body = this.body
      return {
        ContentLength: body.length,
        Metadata: this.metadata,
        Body: {
          async *[Symbol.asyncIterator]() { yield body },
        },
      }
    }
    throw new Error("Unexpected S3 command")
  }
}
