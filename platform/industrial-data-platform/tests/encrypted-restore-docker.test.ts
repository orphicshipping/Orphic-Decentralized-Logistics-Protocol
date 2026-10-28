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
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation } from "../src/scaling/contracts"
import { SCALE_SCHEMA_SQL, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { buildBackupManifest } from "../scripts/pilot-backup-manifest"
import { encrypt } from "../scripts/pilot-crypt"
import { exportJournalSnapshot, verifyJournalSnapshot } from "../scripts/pilot-journal-snapshot"
import { exportObjectSnapshot, type SnapshotConfig } from "../scripts/pilot-object-snapshot"

const POSTGRES_IMAGE = "postgres:16.10-bookworm@sha256:38471f330eb885e04de130b768d6db4e10469e2311879c7e5c699f6d2d8a1c74"
const NODE_IMAGE = "node@sha256:c921b97d4b74f51744057454b306b418cf693865e73b8100559189605f6955b8"
const OBJECT_IMAGE = "sha256:ebb528e4b10c99974dbfbe0bb699f40e487c09346e324d5791ba05060c0eaac0"
const DOCKER_SOCKET = "unix:///var/run/docker.sock"
const enabled = process.env.PILOT_ENCRYPTED_RESTORE_DOCKER === "true"
const BOUND_FILES = ["scripts/pilot-restore-rehearsal.sh", "scripts/verify-pilot-postgres-restore.sh", "scripts/pilot-backup-manifest.ts", "scripts/pilot-recovery-receipt.ts", "scripts/pilot-crypt.ts", "scripts/pilot-object-snapshot.ts", "scripts/pilot-journal-snapshot.ts", "src/foundation/canonical.ts", "src/scaling/catalog.ts", "src/scaling/postgres.ts", "src/governance/surface-schema.ts", "src/governance/observation-read-schema.ts", "src/governance/read-denial-schema.ts", "src/pilot/review-state-sql.ts", "src/products/schema.ts", "src/state/temporal-schema.ts", "tests/encrypted-restore-gate.test.ts", "tests/encrypted-restore-docker.test.ts"]

function docker(args: string[], input?: string | Buffer): string {
  return execFileSync("docker", ["--host", DOCKER_SOCKET, ...args], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 })
}
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
test("actual encrypted full restore qualifies exact database privileges before publishing any passing receipt", { skip: !enabled, timeout: 300_000 }, async t => {
  const repo = process.cwd(), nonce = randomUUID().replaceAll("-", ""), prefix = `orphic-full-restore-${nonce}`
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-full-restore-")), mirror = path.join(work, "project")
  const network = `${prefix}-net`, sourceContainer = `${prefix}-source`, objectContainer = `${prefix}-objects`
  const sourceBucket = `restore-source-${nonce}`, targetBucket = `restore-target-${nonce}`
  const accessKeyId = `synthetic-${nonce}`, secretAccessKey = randomBytes(32).toString("hex"), encryptionKey = randomBytes(32)
  const createdContainers: string[] = [], createdBuckets: string[] = [], outcomes: Record<string, unknown>[] = []
  const implementationFiles = Object.fromEntries(BOUND_FILES.map((file) => [file, sha256(fs.readFileSync(path.join(repo, file)))]))
  let client: S3Client | null = null, networkCreated = false, passed = false
  const sourceSql = (sql: string) => docker(["exec", "-i", sourceContainer, "psql", "--username", "postgres", "--dbname", "pilot_source", "--quiet", "--tuples-only", "--no-align", "--set", "ON_ERROR_STOP=1"], sql)
  const catalog = scalingTransformationCatalog(repo).map(registerTransformation)
  const beforeRestores = docker(["ps", "--all", "--filter", "name=^/idp-pilot-restore-pg-", "--format", "{{.Names}}"]).trim()
  try {
    docker(["info", "--format", "{{.ServerVersion}}"])
    for (const image of [POSTGRES_IMAGE, NODE_IMAGE, OBJECT_IMAGE]) docker(["image", "inspect", image, "--format", "{{.Id}}"])
    docker(["network", "create", "--internal", network]); networkCreated = true
    docker(["run", "--detach", "--rm", "--name", sourceContainer, "--network", network, "--env", "POSTGRES_HOST_AUTH_METHOD=trust", POSTGRES_IMAGE,
      "postgres", "-c", "autovacuum=off", "-c", "checkpoint_timeout=1h"]); createdContainers.push(sourceContainer)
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
    fs.writeFileSync(credentials, JSON.stringify({ identities: [{ name: "synthetic-recovery", credentials: [{ accessKey: accessKeyId, secretKey: secretAccessKey }], actions: ["Admin", "Read", "Write", "List", "Tagging"] }] }), { mode: 0o600 })
    docker(["run", "--detach", "--rm", "--name", objectContainer, "--hostname", "objectstore", "--network", network, "--network-alias", "objectstore", "--mount", `type=bind,src=${credentials},dst=/run/s3.json,readonly`, "--tmpfs", "/data", OBJECT_IMAGE,
      "server", "-ip=127.0.0.1", "-ip.bind=0.0.0.0", "-dir=/data", "-s3", "-s3.port=8333", "-s3.config=/run/s3.json", "-master.volumeSizeLimitMB=1", "-volume.max=128"]); createdContainers.push(objectContainer)
    // Internal Docker networks deliberately do not publish host ports. The
    // Docker host can reach this freshly owned bridge address directly; no
    // existing service or external endpoint is selected here.
    const ownNetwork = JSON.parse(docker(["inspect", objectContainer]))[0].NetworkSettings.Networks[network]
    assert.match(ownNetwork.IPAddress, /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)[0-9.]+$/)
    const endpoint = `http://${ownNetwork.IPAddress}:8333`
    const createClient = () => new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, maxAttempts: 3, credentials: { accessKeyId, secretAccessKey } })
    client = createClient()
    let objectReady = false, objectReadinessError = ""
    for (let attempt = 0; attempt < 600; attempt++) {
      try { await client.send(new CreateBucketCommand({ Bucket: sourceBucket }), { abortSignal: AbortSignal.timeout(1000) }); createdBuckets.push(sourceBucket); objectReady = true; break }
      catch (error) { objectReadinessError = error instanceof Error ? `${error.name}: ${error.message}` : "Object readiness request failed."; await delay(100) }
    }
    if (!objectReady) {
      const diagnostic = spawnSync("docker", ["--host", DOCKER_SOCKET, "logs", "--tail", "120", objectContainer], { encoding: "utf8" })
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

    fs.mkdirSync(path.join(mirror, "scripts"), { recursive: true })
    fs.mkdirSync(path.join(mirror, "deploy/pilot/backups"), { recursive: true, mode: 0o700 })
    fs.mkdirSync(path.join(mirror, "deploy/pilot/secrets"), { recursive: true, mode: 0o700 })
    for (const name of ["src", "python", "julia", "rust", "node_modules", "tsconfig.json", "package.json"]) fs.symlinkSync(path.join(repo, name), path.join(mirror, name))
    for (const name of ["pilot-restore-rehearsal.sh", "verify-pilot-postgres-restore.sh", "pilot-crypt.ts", "pilot-backup-manifest.ts", "pilot-journal-snapshot.ts", "pilot-recovery-receipt.ts", "pilot-object-snapshot.ts"]) fs.copyFileSync(path.join(repo, "scripts", name), path.join(mirror, "scripts", name))
    fs.writeFileSync(path.join(mirror, "deploy/pilot/secrets/backup_encryption_key"), `${encryptionKey.toString("base64")}\n`, { mode: 0o600 })
    const accessKeyFile = path.join(work, "access_key"), secretKeyFile = path.join(work, "secret_key")
    fs.writeFileSync(accessKeyFile, accessKeyId, { mode: 0o600 }); fs.writeFileSync(secretKeyFile, secretAccessKey, { mode: 0o600 })
    const compose = { name: `restore-fixture-${nonce}`, services: { "object-restore": { profiles: ["recovery"], image: NODE_IMAGE,
      user: `${process.getuid!()}:${process.getgid!()}`, working_dir: "/app", entrypoint: ["node", "--import", "tsx", "scripts/pilot-object-snapshot.ts"],
      environment: { PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: targetBucket, PILOT_LOCAL_REHEARSAL: "true",
        PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-full-restore", PILOT_RETENTION_DAYS: "1",
        PILOT_OBJECT_ACCESS_KEY_FILE: "/run/access_key", PILOT_OBJECT_SECRET_KEY_FILE: "/run/secret_key" },
      volumes: [`${repo}:/app:ro`, `${path.join(mirror, "deploy/pilot/backups")}:/backups:ro`, `${accessKeyFile}:/run/access_key:ro`, `${secretKeyFile}:/run/secret_key:ro`],
      networks: ["fixture"], read_only: true, tmpfs: ["/tmp"], security_opt: ["no-new-privileges:true"], cap_drop: ["ALL"] } },
      networks: { fixture: { external: true, name: network } } }
    fs.writeFileSync(path.join(mirror, "deploy/pilot/compose.yml"), JSON.stringify(compose))
    const journal = new Journal(path.join(work, "source-journal"))
    journal.append("recovery.synthetic", { tenantId: tenant, synthetic: true, amount: null }, new Date().toISOString())
    const checkpointSql = `SELECT json_build_object('contract','pilot.backup-checkpoint.v4','schemaVersion',(SELECT max(version) FROM scale_runtime.schema_version),'walLsn',pg_current_wal_lsn()::text,'activeJobs',0,'activeWorkflows',0,'workflowDefinitionCount',0,'workflowRunCount',0,'workflowStepCount',0,'workflowOccurrenceCount',0,'workflowWatermark',NULL,'activeAcquisitionRuns',0,'acquisitionRevisionCount',0,'acquisitionRunCount',0,'acquisitionPageCount',0,'acquisitionCheckpointCount',0,'acquisitionWatermark',NULL,'unpublishedOutbox',0,'inFlightOutbox',0,'attemptEventCount',0,'attemptEventWatermark',NULL,'jobCount',0,'outboxCount',0,'succeededJobs',0,'jobWatermark',NULL,'outboxWatermark',NULL)::text;`
    const restoreEnvironment = { ...process.env, DOCKER_HOST: DOCKER_SOCKET, DOCKER_CONTEXT: "", DOCKER_TLS: "", DOCKER_TLS_VERIFY: "", DOCKER_CERT_PATH: "",
      PILOT_RESTORE_OBJECT_ENDPOINT: endpoint, PILOT_RESTORE_OBJECT_BUCKET: targetBucket }
    const dumpSource = () => execFileSync("docker", ["--host", DOCKER_SOCKET, "exec", sourceContainer, "pg_dump", "--username", "postgres", "--dbname", "pilot_source", "--format=custom"], { maxBuffer: 16 * 1024 * 1024 })
    async function archive(label: string) {
      const root = path.join(work, `archive-${label}`); fs.mkdirSync(root)
      // A first read of freshly changed catalogs may WAL-log Heap2 pruning.
      // Settle that synthetic setup before the strict three-checkpoint window;
      // the retained archive always comes from the separate, subsequent dump.
      dumpSource()
      sourceSql("CHECKPOINT;")
      const checkpoints = [JSON.parse(sourceSql(checkpointSql))]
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
      await encrypt(tar, encrypted, encryptionKey)
      return encrypted
    }
    const runRestore = (backup: string) => spawnSync("bash", [path.join(mirror, "scripts/pilot-restore-rehearsal.sh"), backup], {
      cwd: mirror, env: restoreEnvironment, encoding: "utf8", timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
    })
    await t.test("current complete archive restores original ACLs into a fixed unprivileged owner", async () => {
      const restored = runRestore(await archive("valid"))
      assert.equal(restored.status, 0, restored.stderr)
      const receipt = JSON.parse(restored.stdout)
      assert.equal(receipt.contract, "pilot.restore-rehearsal.v5"); assert.equal(receipt.schemaVersion, SCALE_SCHEMA_VERSION)
      assert.equal(receipt.databaseAclsPreserved, true); assert.equal(receipt.databaseOwner, "pilot_admin")
      assert.equal(receipt.sourceRoleCredentialsRestored, false); assert.equal(receipt.generatedResourcesRemoved, true)
      assert.equal(receipt.databaseValidation.currentCatalogContracts, catalog.length); assert.equal(receipt.databaseValidation.exactCatalogIdentities, "passed")
      assert.equal(receipt.databaseValidation.apiReviewerAclPreflight, "passed"); assert.equal(receipt.databaseValidation.metricsAclPreflight, "passed")
      assert.equal(receipt.objectFiles, 1); assert.equal(receipt.journalEntries, 1)
      const recovered = new PilotObjectStore({ ...config, provider: "r2", bucket: targetBucket, encryptionKey, kmsKeyId: null })
      assert.deepEqual(await recovered.getJson(tenant, "observations/synthetic.json"), retainedValue)
      outcomes.push({ case: "valid", result: "passed", receipt })
    })
    const native = catalog.find((spec) => spec.id === "projection.corridor-delay.julia")!
    const nativeInsert = `INSERT INTO scale_runtime.transformation_contract(contract_id,contract_version,spec_digest,spec,runtime,deterministic,cacheable,max_concurrency) VALUES(${literal(native.id)},${literal(native.version)},${literal(native.specDigest)},${literal(JSON.stringify(native))}::jsonb,${literal(native.runtime)},${native.deterministic},${native.cacheable},${native.resources.maxConcurrency})`
    for (const [label, mutate, undo, expected] of [
      ["missing-native-version", `DELETE FROM scale_runtime.transformation_contract WHERE contract_id=${literal(native.id)} AND contract_version=${literal(native.version)}`, nativeInsert, /exact current catalog/],
      ["missing-projection-grant", "REVOKE EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) FROM pilot_api", "GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) TO pilot_api", /exact hardened function signatures/],
      ["leaked-receipt-select", "GRANT SELECT ON scale_runtime.read_receipt TO pilot_api", "REVOKE SELECT ON scale_runtime.read_receipt FROM pilot_api", /direct table access/],
      ["lost-temporal-rls", "ALTER TABLE scale_runtime.temporal_claim DISABLE ROW LEVEL SECURITY", "ALTER TABLE scale_runtime.temporal_claim ENABLE ROW LEVEL SECURITY", /direct table access/],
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
    assert.equal(outcomes.length, 5, "Every required success/refusal witness must exist before evidence publication.")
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
    for (const container of createdContainers.reverse()) { try { docker(["rm", "--force", container]) } catch (error) { cleanupErrors.push(error) } }
    if (networkCreated) { try { docker(["network", "rm", network]) } catch (error) { cleanupErrors.push(error) } }
    try { fs.rmSync(work, { recursive: true, force: true }) } catch (error) { cleanupErrors.push(error) }
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Isolated encrypted restore fixture cleanup failed; no evidence was published.")
    const evidence = process.env.PILOT_ENCRYPTED_RESTORE_EVIDENCE
    if (passed && evidence) {
      assert.deepEqual(Object.fromEntries(BOUND_FILES.map((file) => [file, sha256(fs.readFileSync(path.join(repo, file)))])), implementationFiles,
        "Restore sources changed during qualification; rerun against frozen files before publishing evidence.")
      const receipt = { contract: "pilot.encrypted-restore-gate-qualification.v1", generatedAt: new Date().toISOString(), result: "passed", syntheticOnly: true,
        sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), sourceDirty: Boolean(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()),
        implementationFiles,
        images: { postgres: POSTGRES_IMAGE, objectRestoreRuntime: NODE_IMAGE, syntheticObjectService: OBJECT_IMAGE }, schemaVersion: SCALE_SCHEMA_VERSION, expectedCatalogContracts: catalog.length,
        sourcePreparation: { syntheticCatalogWarmupDump: true, autovacuumDisabledInSyntheticSource: true, retainedDumpCheckpointCaptures: 3, backupConsistencyGateRelaxed: false },
        outcomes, ownResourcesRemoved: true, existingServiceVolumesModified: false, sourceRolePasswordsRestored: false, productionQualified: false,
        limitations: ["Synthetic quiescent catalog/privilege fixtures, one client-encrypted partial object and one journal event on newly created local Docker resources. Object import executes the real snapshot importer in a read-only pinned Node base image with a fixture Compose file, not a built production worker image. This does not qualify production R2/IAM, customer data, a completed worker result, cross-region recovery, PITR or operational RPO/RTO."] }
      fs.writeFileSync(path.resolve(evidence), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
    }
  }
})
