import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { hashCanonical, sha256 } from "../src/foundation/canonical"
import { Journal } from "../src/foundation/journal"
import { PilotObjectStore } from "../src/pilot/object-store"
import { computeResultObjectKey, retainedComputeResultDigest } from "../src/pilot/governed-compute"
import { calculateDockerFixtureCapacity, checkoutCurrentDockerRelease, currentBackupCheckpointSql, loadCurrentDockerRelease, loopbackObjectEndpoint, preflightDockerFixtureCapacity } from "./current-release-docker-fixture"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation } from "../src/scaling/contracts"
import { SCALE_SCHEMA_SQL, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { buildBackupManifest } from "../scripts/pilot-backup-manifest"
import { encrypt } from "../scripts/pilot-crypt"
import { exportJournalSnapshot, verifyJournalSnapshot } from "../scripts/pilot-journal-snapshot"
import { exportObjectSnapshot, type SnapshotConfig } from "../scripts/pilot-object-snapshot"

const DOCKER_SOCKET = "unix:///var/run/docker.sock"
const enabled = process.env.PILOT_ENCRYPTED_RESTORE_DOCKER === "true"
const dockerEnvironment = { ...process.env }
for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete dockerEnvironment[key]
const BOUND_FILES = ["scripts/pilot-compute-result-evidence.ts", "src/pilot/compute-result-recovery.ts", "src/pilot/object-store.ts", "src/pilot/governed-compute.ts", "scripts/pilot-alert-evidence.ts", "src/pilot/alert-evidence-recovery.ts", "src/pilot/alert-recovery.ts", "tests/alert-recovery.test.ts", "scripts/bind-restore-release.ts", "src/pilot/restore-release-custody.ts", "scripts/pilot-backup.sh", "scripts/pilot-compose.ts", "scripts/pilot-compose-common.sh", "src/pilot/release-lock-file.ts", "src/pilot/release-launch.ts", "src/pilot/release-inventory.ts", "src/pilot/release-image-map.ts", "src/pilot/release-source.ts", "src/pilot/release-readiness.ts", "src/pilot/local-docker.ts", "tests/current-release-docker-fixture.ts", "scripts/pilot-restore-rehearsal.sh", "scripts/verify-pilot-postgres-restore.sh", "scripts/pilot-backup-manifest.ts", "scripts/pilot-recovery-receipt.ts", "scripts/pilot-crypt.ts", "scripts/pilot-object-snapshot.ts", "scripts/pilot-journal-snapshot.ts", "src/foundation/canonical.ts", "src/scaling/catalog.ts", "src/scaling/postgres.ts", "src/scaling/schema-inventory.ts", "src/pilot/alert-schema.ts", "src/scaling/attempt-schema.ts", "src/scaling/attempt-history.ts", "src/governance/surface-schema.ts", "src/governance/observation-read-schema.ts", "src/governance/read-denial-schema.ts", "src/pilot/review-state-sql.ts", "src/products/schema.ts", "src/state/temporal-schema.ts", "tests/encrypted-restore-gate.test.ts", "tests/encrypted-restore-docker.test.ts"]

function docker(args: string[], input?: string | Buffer): string {
  return execFileSync("docker", ["--host", DOCKER_SOCKET, ...args], { env: dockerEnvironment, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 })
}
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
test("disabled Docker release selection does not inspect a checkout or generated lock", async () => {
  assert.equal(await loadCurrentDockerRelease(false, "/does-not-exist/no-release-lock"), null)
})

test("Docker capacity reserves 1.4 times peak full image copies plus 512 MiB before admitting a fixture", () => {
  const peak = [{ sizeBytes: 100, copies: 2 }, { sizeBytes: 50, copies: 1 }, { sizeBytes: 25, copies: 2 }]
  const required = 536_871_332 // (2*100 + 50 + 2*25) * 1.4 + 512 MiB
  const receipt = calculateDockerFixtureCapacity(required, peak)
  assert.equal(receipt.estimatedContainerCopiesBytes, 300)
  assert.equal(receipt.requiredBytes, required); assert.equal(receipt.availableBytes, required)
  assert.equal(receipt.reserveBytes, 536_870_912); assert.equal(receipt.safetyFactor, 1.4)
  assert.throws(() => calculateDockerFixtureCapacity(required - 1, peak), /Insufficient Docker root capacity/)
  assert.equal(calculateDockerFixtureCapacity(536_870_914, [{ sizeBytes: 1, copies: 1 }]).requiredBytes, 536_870_914, "Fractional byte estimates round up.")
  for (const copies of [0, -1, 1.5, 257, NaN, Infinity]) assert.throws(() => calculateDockerFixtureCapacity(required, [{ sizeBytes: 1, copies }]), /copy counts/)
  for (const sizeBytes of [0, -1, 1.5, NaN, Infinity]) assert.throws(() => calculateDockerFixtureCapacity(required, [{ sizeBytes, copies: 1 }]), /image size/)
  for (const available of [-1, 1.5, NaN, Infinity]) assert.throws(() => calculateDockerFixtureCapacity(available, peak), /available capacity/)
  assert.throws(() => calculateDockerFixtureCapacity(required, []), /nonempty/)
  assert.throws(() => calculateDockerFixtureCapacity(Number.MAX_SAFE_INTEGER, [{ sizeBytes: Number.MAX_SAFE_INTEGER, copies: 2 }]), /safe byte bound/)
})

test("host object clients require one owned loopback port instead of an internal bridge route", () => {
  assert.equal(loopbackObjectEndpoint([{ HostIp: "127.0.0.1", HostPort: "41723" }]), "http://127.0.0.1:41723")
  for (const HostIp of ["0.0.0.0", "::", "172.18.0.2", "remote.invalid"]) {
    assert.throws(() => loopbackObjectEndpoint([{ HostIp, HostPort: "41723" }]), /only loopback/)
  }
  for (const HostPort of ["0", "65536", "08333", "8333/path", ""]) {
    assert.throws(() => loopbackObjectEndpoint([{ HostIp: "127.0.0.1", HostPort }]))
  }
  for (const bindings of [null, undefined, [], [{ HostIp: "127.0.0.1", HostPort: "41723" }, { HostIp: "0.0.0.0", HostPort: "41723" }]]) {
    assert.throws(() => loopbackObjectEndpoint(bindings), /one published socket/)
  }
})

test("Docker fixture selection requires a strict complete lock from the harness's clean source commit", async () => {
  const { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } = await import("../src/pilot/release-inventory")
  const { RELEASE_IMAGE_NAMES, RELEASE_SERVICES } = await import("../src/pilot/release-image-map")
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-release-selection-")), deployment = path.join(root, "deploy/pilot")
  const cloneRoot = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-release-checkout-"))
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[key]
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Recovery fixture", "-c", "user.email=fixture@example.invalid", ...args], { env, encoding: "utf8", stdio: "pipe" }).trim()
  try {
    fs.mkdirSync(deployment, { recursive: true })
    fs.writeFileSync(path.join(root, ".gitignore"), "deploy/pilot/image-lock.json\n/node_modules\n")
    git("init", "--initial-branch=main"); git("add", "."); git("commit", "--no-gpg-sign", "-m", "Retain synthetic lock-selection fixture")
    const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
    const lock = createCompleteReleaseLock({ release: "selection-unit-test", commit: git("rev-parse", "HEAD"), images,
      configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "c".repeat(64)])) })
    const file = path.join(deployment, "image-lock.json"), write = (value: unknown) => fs.writeFileSync(file, JSON.stringify(value))
    write(lock)
    const selected = (await loadCurrentDockerRelease(true, root))!
    assert.deepEqual({ ...selected.lock.images }, images)
    assert.deepEqual(selected.lock.services, RELEASE_SERVICES)
    assert.equal(Object.keys(selected.lock.images).length, 11); assert.equal(Object.keys(selected.lock.services).length, 28)
    fs.symlinkSync(fs.realpathSync("node_modules"), path.join(root, "node_modules"), "dir")
    const checkout = checkoutCurrentDockerRelease(selected, path.join(cloneRoot, "project"))
    assert.equal(execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { env, encoding: "utf8" }).trim(), lock.source.commit)
    assert.equal(execFileSync("git", ["-C", checkout, "status", "--porcelain"], { env, encoding: "utf8" }).trim(), "")
    assert.equal(fs.existsSync(path.join(checkout, "deploy/pilot/image-lock.json")), false, "Ignored historical locks cannot enter the new checkout implicitly.")
    selected.validate()
    const incomplete = structuredClone(lock); delete (incomplete.images as Partial<typeof images>).postgres
    write(incomplete); await assert.rejects(loadCurrentDockerRelease(true, root), /missing release image role/)
    fs.writeFileSync(file, JSON.stringify(lock).replace('"contract":', '"contract":"pilot.image-lock.v2","contract":'))
    await assert.rejects(loadCurrentDockerRelease(true, root), /[Dd]uplicate/)
    write({ ...lock, source: { ...lock.source, commit: "0".repeat(40) } })
    await assert.rejects(loadCurrentDockerRelease(true, root), /same clean source commit/)
    write(lock); fs.appendFileSync(path.join(root, ".gitignore"), "changed\n")
    await assert.rejects(loadCurrentDockerRelease(true, root), /must remain clean/)
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(cloneRoot, { recursive: true, force: true }) }
})

test("recovery fixture consumes the backup producer's literal checkpoint SQL with shell quote semantics", () => {
  const script = fs.readFileSync(path.resolve("scripts/pilot-backup.sh"), "utf8")
  const start = script.indexOf('checkpoint_sql="'), end = script.indexOf("\n\ncapture_checkpoint()", start)
  assert.ok(start >= 0 && end > start)
  const shellSql = execFileSync("bash", ["-c", `${script.slice(start, end)}\nprintf '%s' "$checkpoint_sql"`], { encoding: "utf8" })
  assert.equal(currentBackupCheckpointSql(script).trim(), shellSql.trim())
  assert.match(shellSql, /FROM scale_runtime\.compute_job/)
  assert.match(shellSql, /'succeededJobs', job_state\.succeeded_jobs/)
  assert.throws(() => currentBackupCheckpointSql('checkpoint_sql="\nWITH $(unsafe) SELECT 1 FROM job_state;"\n\ncapture_checkpoint()'), /literal/)
  assert.throws(() => currentBackupCheckpointSql("checkpoint disappeared"), /literal/)
})

test("actual sealed encrypted restore of synthetic recovery seeds qualifies exact database privileges before publishing any passing receipt", { skip: !enabled, timeout: 600_000 }, async t => {
  const release = (await loadCurrentDockerRelease(enabled))!
  const { postgres: POSTGRES_IMAGE, node: NODE_IMAGE, object: OBJECT_IMAGE } = release.lock.images
  const capacityPreflight = preflightDockerFixtureCapacity(docker, release.lock.images, { postgres: 2, object: 1, node: 2 })
  const repo = process.cwd(), nonce = randomUUID().replaceAll("-", ""), prefix = `orphic-full-restore-${nonce}`
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-full-restore-"))
  const mirror = checkoutCurrentDockerRelease(release, path.join(work, "project")), project = `restore-fixture-${nonce}`
  const network = `${prefix}-net`, sourceContainer = `${prefix}-source`, objectContainer = `${prefix}-objects`
  const sourceBucket = `restore-source-${nonce}`, targetBucket = `restore-target-${nonce}`
  const accessKeyId = `synthetic-${nonce}`, secretAccessKey = randomBytes(32).toString("hex"), encryptionKey = randomBytes(32), backupEncryptionKey = randomBytes(32)
  const createdContainers: string[] = [], createdBuckets: string[] = [], outcomes: Record<string, unknown>[] = []
  const implementationFiles = Object.fromEntries(BOUND_FILES.map((file) => [file, sha256(fs.readFileSync(path.join(repo, file)))]))
  let client: S3Client | null = null, networkCreated = false, projectPrepared = false, objectConnected = false, passed = false
  const restoreEnvironment: NodeJS.ProcessEnv = { ...process.env, PILOT_COMPOSE_PROJECT: project,
    PILOT_BACKUP_UID: String(process.getuid!()), PILOT_BACKUP_GID: String(process.getgid!()),
    PILOT_RESTORE_OBJECT_ENDPOINT: "http://minio:8333", PILOT_RESTORE_OBJECT_BUCKET: targetBucket,
    PILOT_RESTORE_OBJECT_PROVIDER: "r2", PILOT_RESTORE_OBJECT_FORCE_PATH_STYLE: "true", PILOT_RESTORE_OBJECT_RETENTION_MODE: "bucket-lock",
    PILOT_RESTORE_OBJECT_REGION: "us-east-1", PILOT_RESTORE_OBJECT_RETENTION_POLICY_ID: "synthetic-full-restore", PILOT_RETENTION_DAYS: "1" }
  for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH", "COMPOSE_FILE", "COMPOSE_ENV_FILES", "COMPOSE_PROJECT_NAME", "COMPOSE_PROFILES", "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete restoreEnvironment[key]
  const compose = (...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", "scripts/pilot-compose.ts", "--project", project, "--profile", "recovery", "--", ...args], {
    cwd: mirror, env: restoreEnvironment, encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
  })
  const sourceSql = (sql: string) => docker(["exec", "-i", sourceContainer, "psql", "--username", "postgres", "--dbname", "pilot_source", "--quiet", "--tuples-only", "--no-align", "--set", "ON_ERROR_STOP=1"], sql)
  const catalog = scalingTransformationCatalog(repo).map(spec => registerTransformation({ ...spec, imageDigest: release.lock.images[spec.runtime], deployment: "immutable-image" }))
  const beforeRestores = docker(["ps", "--all", "--filter", "name=^/idp-pilot-restore-pg-", "--format", "{{.Names}}"]).trim()
  try {
    docker(["info", "--format", "{{.ServerVersion}}"])
    for (const image of Object.values(release.lock.images)) assert.equal(docker(["image", "inspect", image, "--format", "{{.Id}}"] ).trim(), image)
    // Source fixtures use a private bridge with only the object's random
    // loopback socket published for host SDKs. The real restore script creates
    // its PostgreSQL server on a separate internal network with no host ports.
    docker(["network", "create", network]); networkCreated = true
    docker(["run", "--detach", "--rm", "--name", sourceContainer, "--network", network, "--env", "POSTGRES_HOST_AUTH_METHOD=trust", "--mount", "type=tmpfs,destination=/var/lib/postgresql/data", POSTGRES_IMAGE,
      "postgres", "-c", "autovacuum=off", "-c", "checkpoint_timeout=1h"]); createdContainers.push(sourceContainer)
    const sourceStorage = JSON.parse(docker(["inspect", sourceContainer]))[0] as { Config: { Env: string[] }; HostConfig: { Mounts: { Type: string; Target: string }[] }; Mounts: { Type: string }[] }
    assert.equal(sourceStorage.Config.Env.find(value => value.startsWith("PGDATA=")), "PGDATA=/var/lib/postgresql/data")
    assert.deepEqual(sourceStorage.HostConfig.Mounts.filter(mount => mount.Target === "/var/lib/postgresql/data").map(mount => mount.Type), ["tmpfs"], "Owned PostgreSQL data must use the exact tmpfs mount.")
    assert.equal(sourceStorage.Mounts.some(mount => mount.Type === "volume"), false, "Owned PostgreSQL must not create anonymous data volumes.")
    let ready = false
    for (let attempt = 0; attempt < 100; attempt++) {
      try { docker(["exec", sourceContainer, "pg_isready", "--host", "127.0.0.1", "--username", "postgres"]); ready = true; break } catch { await delay(100) }
    }
    assert.equal(ready, true, "Isolated PostgreSQL source did not become ready.")
    docker(["exec", sourceContainer, "createdb", "--username", "postgres", "pilot_source"])
    const roles = ["pilot_worker_node", "pilot_worker_python", "pilot_worker_rust", "pilot_worker_julia", "pilot_publisher", "pilot_metrics", "pilot_api", "pilot_reviewer"]
    sourceSql(`CREATE ROLE pilot_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;\n${roles.map((role) => `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;`).join("\n")}`)
    // The installer uses transaction-scoped temporary migration relations;
    // match the single-query transaction used by PostgresComputeStore.install.
    sourceSql(`BEGIN;\n${SCALE_SCHEMA_SQL}\nCOMMIT;`)
    sourceSql(catalog.map((spec) => `INSERT INTO scale_runtime.transformation_contract(contract_id,contract_version,spec_digest,spec,runtime,deterministic,cacheable,max_concurrency) VALUES(${literal(spec.id)},${literal(spec.version)},${literal(spec.specDigest)},${literal(JSON.stringify(spec))}::jsonb,${literal(spec.runtime)},${spec.deterministic},${spec.cacheable},${spec.resources.maxConcurrency});`).join("\n"))
    const auditAt = new Date().toISOString(), tenant = "recovery-synthetic"
    const seedAudit = { tenantId: tenant, actorId: "synthetic-full-restore", serviceId: null, action: "recovery.seed", resource: "synthetic-only", outcome: "succeeded", detail: { synthetic: true }, previousHash: "0".repeat(64), occurredAt: auditAt }
    sourceSql(`INSERT INTO scale_runtime.tenant_quota(tenant_id,max_queued,max_active,max_payload_bytes) VALUES('${tenant}',1,1,65536); INSERT INTO scale_runtime.audit_log(tenant_id,actor_id,service_id,action,resource,outcome,detail,previous_hash,event_hash,occurred_at) VALUES('${tenant}',${literal(seedAudit.actorId)},NULL,'recovery.seed','synthetic-only','succeeded','{"synthetic":true}'::jsonb,${literal(seedAudit.previousHash)},${literal(hashCanonical(seedAudit))},${literal(auditAt)});`)

    const credentials = path.join(work, "s3.json")
    fs.writeFileSync(credentials, JSON.stringify({ identities: [{ name: "synthetic-recovery", credentials: [{ accessKey: accessKeyId, secretKey: secretAccessKey }], actions: ["Admin", "Read", "Write", "List", "Tagging"] }] }), { mode: 0o644 })
    docker(["run", "--detach", "--rm", "--name", objectContainer, "--hostname", "objectstore", "--network", network, "--network-alias", "objectstore", "--publish", "127.0.0.1::8333", "--mount", `type=bind,src=${credentials},dst=/run/s3.json,readonly`, "--tmpfs", "/data:mode=1777", "--tmpfs", "/tmp", OBJECT_IMAGE,
      "server", "-ip=127.0.0.1", "-ip.bind=0.0.0.0", "-dir=/data", "-s3", "-s3.port=8333", "-s3.config=/run/s3.json", "-master.volumeSizeLimitMB=1", "-volume.max=128"]); createdContainers.push(objectContainer)
    const objectInspection = JSON.parse(docker(["inspect", objectContainer]))[0]
    const endpoint = loopbackObjectEndpoint(objectInspection.NetworkSettings.Ports["8333/tcp"])
    const createClient = () => new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, maxAttempts: 3, credentials: { accessKeyId, secretAccessKey } })
    client = createClient()
    let objectReady = false, objectReadinessError = ""
    for (let attempt = 0; attempt < 600; attempt++) {
      try { await client.send(new CreateBucketCommand({ Bucket: sourceBucket }), { abortSignal: AbortSignal.timeout(1000) }); createdBuckets.push(sourceBucket); objectReady = true; break }
      catch (error) { objectReadinessError = error instanceof Error ? `${error.name}: ${error.message}` : "Object readiness request failed."; await delay(100) }
    }
    if (!objectReady) {
      const diagnostic = spawnSync("docker", ["--host", DOCKER_SOCKET, "logs", "--tail", "120", objectContainer], { env: dockerEnvironment, encoding: "utf8" })
      fs.writeFileSync(path.join(os.tmpdir(), "orphic-full-restore-object-startup.log"), `${diagnostic.stdout}\n${diagnostic.stderr}`, { mode: 0o600 })
    }
    assert.equal(objectReady, true, `Isolated object service did not become ready: ${objectReadinessError}`)
    await client.send(new CreateBucketCommand({ Bucket: targetBucket })); createdBuckets.push(targetBucket)
    client.destroy(); client = createClient()
    const config: SnapshotConfig = { provider: "r2", endpoint, region: "us-east-1", bucket: sourceBucket, accessKeyId, secretAccessKey,
      forcePathStyle: true, retentionMode: "bucket-lock", retentionPolicyId: "synthetic-full-restore", retentionDays: 1 }
    const objects = new PilotObjectStore({ ...config, provider: "r2", encryptionKey, kmsKeyId: null })
    const retainedValue = { contract: "recovery.synthetic.v1", amount: null, partial: true, standing: "UNADMITTED", authoritative: false }
    await objects.putJson(tenant, "observations/synthetic.json", retainedValue)
    // This is a retained completed-job fixture, not a claim that a worker ran.
    const completed = catalog.find(spec => spec.runtime === "node")!, jobId = `recovery-job-${nonce}`
    const retainedResult = { jobId, contractId: completed.id, contractVersion: completed.version, imageDigest: NODE_IMAGE, admission: "UNADMITTED", value: retainedValue }
    // Result custody binds the retained canonical JSON bytes, including its newline.
    const resultDigest = retainedComputeResultDigest(retainedResult), resultKey = computeResultObjectKey(jobId, resultDigest)
    assert.equal((await objects.putJson(tenant, resultKey, retainedResult)).digest, resultDigest)
    sourceSql(`INSERT INTO scale_runtime.compute_job(id,tenant_id,contract_id,contract_version,idempotency_key,input_digest,parameter_digest,input_observation_ids,payload,payload_bytes,state,attempt,max_attempts,available_at,created_at,updated_at)
      VALUES(${literal(jobId)},${literal(tenant)},${literal(completed.id)},${literal(completed.version)},'synthetic-recovery',${literal("a".repeat(64))},${literal("b".repeat(64))},ARRAY['recovery-synthetic-input'],'{"synthetic":true}'::jsonb,18,'queued',0,1,${literal(auditAt)},${literal(auditAt)},${literal(auditAt)});
      UPDATE scale_runtime.compute_job SET state='leased',attempt=1,lease_owner='pilot-worker-node:synthetic-recovery',lease_token=${literal(randomUUID())},lease_until=clock_timestamp()+interval '1 minute' WHERE id=${literal(jobId)};
      UPDATE scale_runtime.compute_job SET state='succeeded',lease_owner=NULL,lease_token=NULL,lease_until=NULL,output_digest=${literal(resultDigest)},output_artifact_ids=ARRAY['recovery-synthetic-result'] WHERE id=${literal(jobId)};`)

    const deployment = path.join(mirror, "deploy/pilot")
    fs.mkdirSync(path.join(deployment, "backups"), { recursive: true, mode: 0o700 })
    fs.mkdirSync(path.join(deployment, "secrets"), { recursive: true, mode: 0o700 })
    const { renderReleaseImageEnvironment, renderReleaseOverlay } = await import("../src/pilot/release-readiness")
    fs.writeFileSync(path.join(deployment, "image-lock.json"), fs.readFileSync(release.file), { mode: 0o600 })
    fs.writeFileSync(path.join(deployment, ".image-digests.env"), renderReleaseImageEnvironment(release.lock.images), { mode: 0o600 })
    fs.writeFileSync(path.join(deployment, "compose.images.yml"), renderReleaseOverlay(release.lock.images), { mode: 0o600 })
    fs.copyFileSync(path.join(deployment, ".env.pilot.example"), path.join(deployment, ".env.pilot"))
    fs.chmodSync(path.join(deployment, ".env.pilot"), 0o600)
    fs.writeFileSync(path.join(deployment, "secrets/backup_encryption_key"), `${backupEncryptionKey.toString("base64")}\n`, { mode: 0o600 })
    fs.writeFileSync(path.join(deployment, "secrets/object_encryption_key"), `${encryptionKey.toString("base64")}\n`, { mode: 0o600 })
    fs.writeFileSync(path.join(deployment, "secrets/restore_object_access_key"), accessKeyId, { mode: 0o600 })
    fs.writeFileSync(path.join(deployment, "secrets/restore_object_secret_key"), secretAccessKey, { mode: 0o600 })
    // Generated configuration stays ignored; every tracked source/configuration
    // byte remains at the original release commit throughout sealed preflight.
    projectPrepared = true
    compose("up", "--no-start", "--no-deps", "object-restore")
    docker(["network", "connect", "--alias", "minio", `${project}_backend`, objectContainer])
    objectConnected = true
    const journal = new Journal(path.join(work, "source-journal"))
    journal.append("recovery.synthetic", { tenantId: tenant, synthetic: true, amount: null }, new Date().toISOString())
    const checkpointSql = currentBackupCheckpointSql(fs.readFileSync(path.join(mirror, "scripts/pilot-backup.sh"), "utf8"))
    const dumpSource = () => execFileSync("docker", ["--host", DOCKER_SOCKET, "exec", sourceContainer, "pg_dump", "--username", "postgres", "--dbname", "pilot_source", "--format=custom"], { env: dockerEnvironment, maxBuffer: 16 * 1024 * 1024 })
    async function archive(label: string) {
      const root = path.join(work, `archive-${label}`); fs.mkdirSync(root)
      // A first read of freshly changed catalogs may WAL-log Heap2 pruning.
      // Settle that synthetic setup before the strict three-checkpoint window;
      // the retained archive always comes from the separate, subsequent dump.
      dumpSource()
      sourceSql("CHECKPOINT;")
      const checkpoints = [JSON.parse(sourceSql(checkpointSql))]
      assert.equal(checkpoints[0].contract, "pilot.backup-checkpoint.v5")
      assert.equal(checkpoints[0].schemaVersion, SCALE_SCHEMA_VERSION)
      assert.equal(checkpoints[0].succeededJobs, 1); assert.equal(checkpoints[0].attemptEventCount, 2)
      fs.writeFileSync(path.join(root, "postgres.dump"), dumpSource())
      checkpoints.push(JSON.parse(sourceSql(checkpointSql)))
      // Each export follows a long, isolated Docker restore. Give it a fresh
      // client instead of reusing idle fixture sockets across those services.
      const snapshotClient = createClient()
      try { await exportObjectSnapshot(snapshotClient, config, path.join(root, "objects")) }
      finally { snapshotClient.destroy() }
      const journalBefore = await verifyJournalSnapshot(journal.root)
      await exportJournalSnapshot(journal.root, path.join(root, "journal"))
      checkpoints.push(JSON.parse(sourceSql(checkpointSql)))
      fs.writeFileSync(path.join(os.tmpdir(), `orphic-encrypted-restore-checkpoints-${label}.json`), JSON.stringify(checkpoints), { mode: 0o600 })
      const manifest = await buildBackupManifest({ root, backupId: randomUUID(), createdAt: new Date().toISOString(), checkpoints,
        journalBefore, journalAfter: await verifyJournalSnapshot(journal.root) })
      fs.writeFileSync(path.join(root, "backup-manifest.json"), JSON.stringify(manifest))
      const tar = path.join(work, `${label}.tar`), encrypted = `${tar}.enc`
      execFileSync("tar", ["-C", root, "-cf", tar, "backup-manifest.json", "postgres.dump", "objects", "journal"])
      await encrypt(tar, encrypted, backupEncryptionKey)
      return encrypted
    }
    const runRestore = (backup: string) => spawnSync("bash", [path.join(mirror, "scripts/pilot-restore-rehearsal.sh"), backup], {
      cwd: mirror, env: restoreEnvironment, encoding: "utf8", timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
    })
    await t.test("current complete archive restores original ACLs into a fixed unprivileged owner", async () => {
      const restored = runRestore(await archive("valid"))
      assert.equal(restored.status, 0, restored.stderr)
      const receipt = JSON.parse(restored.stdout)
      assert.equal(receipt.contract, "pilot.restore-rehearsal.v6"); assert.equal(receipt.schemaVersion, SCALE_SCHEMA_VERSION)
      assert.equal(receipt.sourceCommit, release.source.commit); assert.equal(receipt.imageLockSha256, release.sha256)
      assert.deepEqual(receipt.images, release.lock.images)
      assert.equal(receipt.sourceDirty, false); assert.equal(receipt.sourceUnchangedAtCompletion, true)
      assert.deepEqual(receipt.restoredComputeResults, [{ tenantId: tenant, jobId, outputDigest: resultDigest }])
      assert.equal(receipt.admission, "UNADMITTED"); assert.equal(receipt.productionAuthorized, false); assert.equal(receipt.physicalActionAuthorized, false)
      assert.equal(receipt.executionProvenance, "CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT")
      assert.equal(new Date(receipt.generatedAt).toISOString(), receipt.generatedAt)
      assert.equal(receipt.databaseAclsPreserved, true); assert.equal(receipt.databaseOwner, "pilot_admin")
      assert.equal(receipt.sourceRoleCredentialsRestored, false); assert.equal(receipt.generatedResourcesRemoved, true)
      assert.equal(receipt.databaseValidation.currentCatalogContracts, catalog.length); assert.equal(receipt.databaseValidation.exactCatalogIdentities, "passed")
      assert.equal(receipt.databaseValidation.apiReviewerAclPreflight, "passed"); assert.equal(receipt.databaseValidation.metricsAclPreflight, "passed")
      assert.equal(receipt.objectFiles, 2); assert.equal(receipt.journalEntries, 1)
      assert.equal(receipt.computeResults, 1); assert.equal(receipt.computeResultObjectsVerified, true)
      assert.equal(receipt.computeRecovery.contract, "pilot.compute-result-recovery.v1")
      assert.equal(receipt.computeRecovery.recoveryBucket, targetBucket)
      assert.equal(receipt.computeRecovery.checkpointDigest, receipt.checkpointDigest)
      assert.equal(receipt.computeRecovery.objectManifestSha256, receipt.objectManifestSha256)
      assert.deepEqual(receipt.computeRecovery.bindings, [{ tenantId: tenant, jobId, outputDigest: resultDigest,
        contractId: completed.id, contractVersion: completed.version, payloadDigest: hashCanonical({ synthetic: true }) }])
      assert.equal(receipt.computeRecovery.objects.length, 1)
      assert.equal(receipt.computeRecovery.objects[0].authenticatedDecryption, true)
      assert.equal(receipt.computeRecovery.objects[0].objectKey, resultKey)
      assert.equal(receipt.postgresTables, SCALE_SCHEMA_TABLE_COUNT, "The restored schema must contain every exact current table.")
      const recovered = new PilotObjectStore({ ...config, provider: "r2", bucket: targetBucket, encryptionKey, kmsKeyId: null })
      assert.deepEqual(await recovered.getJson(tenant, "observations/synthetic.json"), retainedValue)
      assert.deepEqual(await recovered.getJson(tenant, resultKey), retainedResult)
      outcomes.push({ case: "valid", result: "passed", receipt })
    })
    await t.test("authenticated archive refuses an incorrect object decryption key before publishing a receipt", async () => {
      const objectKeyFile = path.join(deployment, "secrets/object_encryption_key")
      fs.writeFileSync(objectKeyFile, `${randomBytes(32).toString("base64")}\n`, { mode: 0o600 })
      try {
        const restored = runRestore(await archive("wrong-object-decryption-key"))
        assert.notEqual(restored.status, 0, "A readable backup with unreadable retained results must not pass recovery.")
        assert.match(restored.stderr, /authenticated decryption|compute.*result/i)
        assert.equal(restored.stdout.trim(), "", "Unreadable results must not produce a passing restore receipt.")
        outcomes.push({ case: "wrong-object-decryption-key", result: "refused-before-receipt" })
      } finally {
        fs.writeFileSync(objectKeyFile, `${encryptionKey.toString("base64")}\n`, { mode: 0o600 })
      }
    })
    const native = catalog.find((spec) => spec.id === "projection.corridor-delay.julia")!
    const nativeInsert = `INSERT INTO scale_runtime.transformation_contract(contract_id,contract_version,spec_digest,spec,runtime,deterministic,cacheable,max_concurrency) VALUES(${literal(native.id)},${literal(native.version)},${literal(native.specDigest)},${literal(JSON.stringify(native))}::jsonb,${literal(native.runtime)},${native.deterministic},${native.cacheable},${native.resources.maxConcurrency})`
    for (const [label, mutate, undo, expected] of [
      ["missing-native-version", `DELETE FROM scale_runtime.transformation_contract WHERE contract_id=${literal(native.id)} AND contract_version=${literal(native.version)}`, nativeInsert, /exact current catalog/],
      ["missing-projection-grant", "REVOKE EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) FROM pilot_api", "GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) TO pilot_api", /exact hardened function signatures/],
      ["leaked-receipt-select", "GRANT SELECT ON scale_runtime.read_receipt TO pilot_api", "REVOKE SELECT ON scale_runtime.read_receipt FROM pilot_api", /direct table access/],
      ["lost-temporal-rls", "ALTER TABLE scale_runtime.temporal_claim DISABLE ROW LEVEL SECURITY", "ALTER TABLE scale_runtime.temporal_claim ENABLE ROW LEVEL SECURITY", /direct table access/],
      ["public-schema-grant", "GRANT USAGE ON SCHEMA scale_runtime TO PUBLIC", "REVOKE USAGE ON SCHEMA scale_runtime FROM PUBLIC", /PUBLIC grants/],
      ["public-procedure", "CREATE PROCEDURE scale_runtime.synthetic_restore_bypass() LANGUAGE SQL AS 'SELECT 1'", "DROP PROCEDURE scale_runtime.synthetic_restore_bypass()", /capabilities|PUBLIC grants/],
      ["broadened-workflow-policy", "ALTER POLICY workflow_step_tenant ON scale_runtime.workflow_step USING (true)", "ALTER POLICY workflow_step_tenant ON scale_runtime.workflow_step USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))", /workflow table identities or tenant RLS/],
    ] as const) await t.test(`authenticated complete archive refuses ${label}`, async () => {
      sourceSql(mutate)
      try {
        const restored = runRestore(await archive(label))
        assert.notEqual(restored.status, 0, "An encrypted archive with a broken database boundary must fail.")
        assert.match(restored.stderr, expected)
        assert.equal(restored.stdout.trim(), "", "A refused database must not print a passing full-restore receipt.")
        outcomes.push({ case: label, result: "refused-before-object-import", qualificationMessage: restored.stderr.split("\n").find((line) => line.includes("ERROR:"))?.trim() })
      } finally { sourceSql(undo) }
    })
    assert.equal(docker(["ps", "--all", "--filter", "name=^/idp-pilot-restore-pg-", "--format", "{{.Names}}"]).trim(), beforeRestores)
    assert.equal(fs.readdirSync(path.join(mirror, "deploy/pilot/backups")).length, 0)
    assert.equal(outcomes.length, 9, "Every required success/refusal witness must exist before evidence publication.")
    release.validate()
    passed = true
  } finally {
    const cleanupErrors: unknown[] = []
    if (client) {
      for (const bucket of createdBuckets) {
        try {
          let token: string | undefined
          do {
            const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }))
            if (page.Contents?.length) await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: page.Contents.map((object) => ({ Key: object.Key! })) } }))
            token = page.IsTruncated ? page.NextContinuationToken : undefined
          } while (token)
          await client.send(new DeleteBucketCommand({ Bucket: bucket }))
        } catch (error) { cleanupErrors.push(error) }
      }
      client.destroy()
    }
    if (projectPrepared) {
      if (objectConnected) try {
        // Disconnect the independently owned object service before removing
        // only this fixture's canonical Compose networks and stopped service.
        docker(["network", "disconnect", "--force", `${project}_backend`, objectContainer])
      } catch (error) { cleanupErrors.push(error) }
      try { compose("down", "--volumes", "--remove-orphans") } catch (error) { cleanupErrors.push(error) }
    }
    for (const container of createdContainers.reverse()) { try { docker(["rm", "--force", "--volumes", container]) } catch (error) { cleanupErrors.push(error) } }
    if (networkCreated) { try { docker(["network", "rm", network]) } catch (error) { cleanupErrors.push(error) } }
    try { fs.rmSync(work, { recursive: true, force: true }) } catch (error) { cleanupErrors.push(error) }
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Isolated encrypted restore fixture cleanup failed; no evidence was published.")
    const evidence = process.env.PILOT_ENCRYPTED_RESTORE_EVIDENCE
    if (passed && evidence) {
      release.validate()
      assert.deepEqual(Object.fromEntries(BOUND_FILES.map((file) => [file, sha256(fs.readFileSync(path.join(repo, file)))])), implementationFiles,
        "Restore sources changed during qualification; rerun against frozen files before publishing evidence.")
      const receipt = { contract: "pilot.encrypted-restore-gate-qualification.v2", generatedAt: new Date().toISOString(), result: "passed", syntheticOnly: true,
        sourceCommit: release.source.commit, sourceDirty: false,
        implementationFiles, releaseLockSha256: release.sha256, release: release.lock.release, completeReleaseImages: release.lock.images, capacityPreflight,
        images: { postgres: POSTGRES_IMAGE, objectRestoreRuntime: NODE_IMAGE, syntheticObjectService: OBJECT_IMAGE }, schemaVersion: SCALE_SCHEMA_VERSION, expectedCatalogContracts: catalog.length,
        sourcePreparation: { syntheticCatalogWarmupDump: true, autovacuumDisabledInSyntheticSource: true, retainedDumpCheckpointCaptures: 3, backupConsistencyGateRelaxed: false,
          sourceNetwork: "private-bridge-with-loopback-object-port", restorePostgresNetwork: "internal-without-published-ports", completedJobSeed: "synthetic-sql-transitions", actualWorkerExecution: false },
        outcomes, ownResourcesRemoved: true, existingServiceVolumesModified: false, sourceRolePasswordsRestored: false, productionQualified: false,
        limitations: ["Synthetic quiescent catalog/privilege fixtures, two client-encrypted retained objects and one journal event on newly created local Docker resources. A synthetic completed job and encrypted retained result are restored through the actual sealed release launcher, canonical Compose and qualified Node/PostgreSQL/object images. This does not qualify worker execution, production R2/IAM, customer data, cross-region recovery, PITR or operational RPO/RTO."] }
      fs.writeFileSync(path.resolve(evidence), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
    }
  }
})
