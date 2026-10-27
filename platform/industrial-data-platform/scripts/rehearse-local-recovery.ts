/** Real, isolated local recovery of current-schema PostgreSQL, objects and journal.
 * Only loopback services and freshly generated databases/buckets are accepted.
 * This is not live R2, geographic disaster recovery or production acceptance.
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomBytes, randomUUID } from "node:crypto"
import { execFileSync } from "node:child_process"
import { Pool } from "pg"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { canonical, sha256 } from "../src/foundation/canonical"
import { Journal } from "../src/foundation/journal"
import { PilotObjectStore } from "../src/pilot/object-store"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { computeResultObjectKey, createOperationsRequestObservation, createRetainedObservationEnvelope, loadRetainedComputeResult, prepareGovernedComputeSubmission, retainedComputeResultDigest, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { exportObjectSnapshot, importObjectSnapshot, type SnapshotConfig, type SnapshotManifest } from "./pilot-object-snapshot"
import { exportJournalSnapshot, verifyJournalSnapshot } from "./pilot-journal-snapshot"
import { encrypt, decrypt } from "./pilot-crypt"
import { reconstructState } from "../src/state/bitemporal"
import { dropLocalRehearsalDatabase } from "./local-database-cleanup"

function loopback(raw: string, protocol: string[]) {
  const url = new URL(raw)
  if (!protocol.includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Local recovery rehearsal accepts loopback services only.")
  return url
}

async function main() {
  if (process.env.PILOT_LOCAL_REHEARSAL !== "true") throw new Error("PILOT_LOCAL_REHEARSAL=true is required.")
  const adminUrl = loopback(required("PILOT_REHEARSAL_PG_URL"), ["postgres:", "postgresql:"])
  const endpoint = loopback(required("PILOT_REHEARSAL_S3_ENDPOINT"), ["http:", "https:"]).origin
  const id = randomUUID(), nonce = id.replaceAll("-", ""), sourceDb = `recovery_source_${nonce}`, targetDb = `recovery_target_${nonce}`
  const sourceBucket = `recovery-source-${nonce}`, targetBucket = `recovery-target-${nonce}`
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-recovery-"))
  const admin = new Pool({ connectionString: adminUrl.href }), stores: PostgresComputeStore[] = []
  const client = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: {
    accessKeyId: process.env.PILOT_REHEARSAL_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey: process.env.PILOT_REHEARSAL_S3_SECRET_KEY ?? "orphic-secret-123",
  } })
  const config: SnapshotConfig = { provider: "r2", endpoint, region: "us-east-1", bucket: sourceBucket,
    accessKeyId: process.env.PILOT_REHEARSAL_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey: process.env.PILOT_REHEARSAL_S3_SECRET_KEY ?? "orphic-secret-123",
    forcePathStyle: true, retentionMode: "bucket-lock", retentionPolicyId: "synthetic-local-rehearsal", retentionDays: 1 }
  // Exercise the same client-encrypted R2 wire profile as local API tests;
  // the actual server is local and no live R2 qualification is claimed.
  const objectConfig = { ...config, provider: "r2" as const, encryptionKey: randomBytes(32), kmsKeyId: null }
  const started = Date.now()
  let succeeded = false
  let publishReceipt: (() => void) | null = null
  const connection = (database: string) => { const url = new URL(adminUrl); url.pathname = `/${database}`; return url.href }
  const pgEnv = { ...process.env, PGHOST: adminUrl.hostname, PGPORT: adminUrl.port || "5432", PGUSER: decodeURIComponent(adminUrl.username), PGPASSWORD: decodeURIComponent(adminUrl.password) }
  try {
    for (const database of [sourceDb, targetDb]) await admin.query(`CREATE DATABASE "${database}"`)
    for (const bucket of [sourceBucket, targetBucket]) await client.send(new CreateBucketCommand({ Bucket: bucket }))
    const source = new PostgresComputeStore(connection(sourceDb)); stores.push(source)
    await source.install()
    // Synthetic image bindings exercise the normal SQL fencing contract. They
    // do not identify physical images; no container qualification is claimed.
    const catalog = scalingTransformationCatalog(process.cwd()).map((entry) => ({ ...entry,
      deployment: "immutable-image" as const, imageDigest: `sha256:${sha256(`synthetic-recovery:${entry.runtime}`)}` }))
    const registered = []
    for (const spec of catalog) registered.push((await source.registerTransformation(spec)).spec)
    await source.replaceWorkerContractBindings(registered)
    await source.setQuota({ tenantId: "recovery-synthetic", maxQueued: 2, maxActive: 1, maxPayloadBytes: 65_536 })
    await source.setBudget("recovery-synthetic", 1_000_000)
    await source.recordAudit({ tenantId: "recovery-synthetic", actorId: "recovery-rehearsal", action: "recovery.seed", resource: "synthetic-only", outcome: "succeeded", detail: { synthetic: true } })
    const objects = new PilotObjectStore(objectConfig), payload = { contract: "recovery.synthetic.v1", partial: true, amount: null, standing: "UNADMITTED", authoritative: false }
    const key = "observations/synthetic.json", tenant = "recovery-synthetic"
    await objects.putJson(tenant, key, payload)
    const sourceJournal = path.join(work, "source-journal"), journal = new Journal(sourceJournal)
    journal.append("recovery.synthetic", { synthetic: true, tenantId: tenant, observationKey: key }, new Date().toISOString())
    const item = operationsRehearsalCases().find((entry) => entry.transformationId === "acquisition.extract-usgs")!
    const computePayload: Record<string, unknown> = { ...(item.payload as Record<string, unknown>), tenantId: tenant }
    const inputs = computePayload.inputObservationIds as string[]
    const references = []
    for (const observationId of inputs) {
      const envelope = createRetainedObservationEnvelope(tenant, { id: observationId, tenantId: tenant, synthetic: true, rawDocumentJson: computePayload.rawDocumentJson })
      await objects.putJson(tenant, envelope.objectKey, envelope)
      references.push({ observationId, observationDigest: envelope.observationDigest })
    }
    const request = createRetainedObservationEnvelope(tenant, createOperationsRequestObservation("request-recovery", tenant, computePayload))
    await objects.putJson(tenant, request.objectKey, request)
    const registry = new TransformationRegistry(), spec = registry.register(catalog.find((entry) => entry.id === item.transformationId)!).spec
    const submission = prepareGovernedComputeSubmission({ tenantId: tenant, contractId: spec.id, contractVersion: spec.version,
      idempotencyKey: "recovery-compute", payload: computePayload, sourceEvidence: references,
      requestEvidence: { observationId: request.observationId, observationDigest: request.observationDigest } })
    await verifyRetainedSourceEvidence(submission, tenant, (objectKey) => objects.getJson(tenant, objectKey))
    const enqueued = await source.enqueue({ ...submission, tenantId: tenant })
    const workerId = "pilot-worker-node:recovery"
    const worker = new ComputeWorker({
      lease: () => source.lease(workerId, { runtime: "node", transformations: [spec], leaseMs: 30_000 }),
      heartbeat: (job, owner, token) => source.heartbeat(job, owner, token, { leaseMs: 30_000 }),
      complete: (job, owner, token, output) => source.complete(job, owner, token, output),
      fail: (job, owner, token, error) => source.fail(job, owner, token, error),
    }, registry, workerId)
    worker.register(spec.id, spec.version, async ({ job, spec: declaration, signal }) => {
      const output = validateTransformationResult(job, declaration, await executeNodeTransformationIsolated(job, declaration, signal))
      const envelope = { jobId: job.id, contractId: declaration.id, contractVersion: declaration.version, imageDigest: declaration.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope)
      const retained = await objects.putJson(tenant, computeResultObjectKey(job.id, digest), envelope)
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    assert.equal((await worker.runOnce()).status, "succeeded")
    for (const event of await source.leaseOutbox("pilot-outbox", { limit: 10 })) {
      assert.ok(event.leaseToken)
      journal.append("compute.result.unadmitted", { eventId: event.id, tenantId: event.tenantId, jobId: event.jobId, topic: event.topic, payload: event.payload, admission: "UNADMITTED" }, new Date().toISOString())
      await source.markPublished(event.id, "pilot-outbox", event.leaseToken)
    }
    const sourceJob = await source.tenantJob(tenant, enqueued.job.id)
    assert.ok(sourceJob && sourceJob.state === "succeeded")
    const sourceResult = await loadRetainedComputeResult(sourceJob, (objectKey) => objects.getJson(tenant, objectKey))
    const read = await source.recordReadReceipt({ tenantId: tenant, subject: "recovery-reader", surface: "api", purpose: "compute-result-inspection",
      resource: `compute/${sourceJob.id}`, decision: "ALLOWED", resultDigest: sourceJob.outputDigest!, resultCount: 1 })
    const draft = { id: "recovery-state-old", entityId: "synthetic-shipment", predicate: "eta", value: null,
      valid: { from: "2026-10-26T00:00:00.000Z", to: null }, sourceEvidence: references, corrects: null, status: "ASSERTED" as const }
    const oldClaim = await source.appendTemporalClaim({ tenantId: tenant, subject: "recovery-reader", draft })
    await source.appendTemporalClaim({ tenantId: tenant, subject: "recovery-reader", draft: { ...draft, id: "recovery-state-correction", value: { partial: true, eta: null }, corrects: draft.id } })
    const temporalBefore = await source.temporalHistory(tenant, draft.entityId)
    const journalBefore = await verifyJournalSnapshot(sourceJournal)
    const before = await state(source)
    const archive = path.join(work, "backup"); fs.mkdirSync(archive)
    execFileSync("pg_dump", ["--format=custom", "--file", path.join(archive, "postgres.dump"), "--dbname", sourceDb], { env: pgEnv, stdio: ["ignore", "pipe", "pipe"] })
    const exported = await exportObjectSnapshot(client, config, path.join(archive, "objects"))
    await exportJournalSnapshot(sourceJournal, path.join(archive, "journal"))
    assert.equal(canonical(await state(source)), canonical(before), "Source database changed during backup.")
    assert.deepEqual(await verifyJournalSnapshot(sourceJournal), journalBefore)
    const tar = path.join(work, "backup.tar"), encrypted = path.join(work, "backup.enc"), restoredTar = path.join(work, "restored.tar"), backupKey = randomBytes(32)
    execFileSync("tar", ["-C", archive, "-cf", tar, "postgres.dump", "objects", "journal"])
    await encrypt(tar, encrypted, backupKey)
    // Authentication failure must leave no published plaintext.
    await assert.rejects(decrypt(encrypted, path.join(work, "wrong-key.tar"), randomBytes(32)))
    assert.equal(fs.existsSync(path.join(work, "wrong-key.tar")), false)
    await decrypt(encrypted, restoredTar, backupKey)
    assert.equal(sha256(fs.readFileSync(tar)), sha256(fs.readFileSync(restoredTar)))
    const restore = path.join(work, "restore"); fs.mkdirSync(restore)
    execFileSync("tar", ["-C", restore, "-xf", restoredTar]) // Only our own freshly generated archive.
    execFileSync("pg_restore", ["--no-owner", "--exit-on-error", "--dbname", targetDb, path.join(restore, "postgres.dump")], { env: pgEnv, stdio: ["ignore", "pipe", "pipe"] })
    const target = new PostgresComputeStore(connection(targetDb)); stores.push(target)
    const after = await state(target)
    assert.deepEqual(after, before); assert.equal(after.schemaVersion, SCALE_SCHEMA_VERSION)
    assert.equal(after.contracts, catalog.length); assert.ok(after.tables >= 18); assert.ok(after.auditRecords >= 1)
    const restoreConfig = { ...config, bucket: targetBucket }
    const imported = await importObjectSnapshot(client, restoreConfig, path.join(restore, "objects"))
    const repeated = await importObjectSnapshot(client, restoreConfig, path.join(restore, "objects"))
    assert.equal(imported.operation, "import"); assert.equal(repeated.operation, "import")
    if (imported.operation !== "import" || repeated.operation !== "import") throw new Error("Unexpected snapshot receipt.")
    assert.ok(imported.restored >= 4); assert.equal(repeated.duplicates, imported.restored); assert.equal(repeated.restored, 0)
    const restoredObjects = new PilotObjectStore({ ...objectConfig, bucket: targetBucket })
    assert.deepEqual(await restoredObjects.getJson(tenant, key), payload)
    await assert.rejects(restoredObjects.getJson("foreign-tenant", key))
    const restoredJob = await target.tenantJob(tenant, sourceJob.id)
    assert.ok(restoredJob && restoredJob.state === "succeeded")
    await assert.rejects(target.tenantJob("foreign-tenant", sourceJob.id), /tenant-bound compute job does not exist/)
    const restoredResult = await loadRetainedComputeResult(restoredJob, (objectKey) => restoredObjects.getJson(tenant, objectKey))
    assert.deepEqual(restoredResult, sourceResult)
    assert.equal((await target.pool.query("SELECT receipt_hash FROM scale_runtime.read_receipt WHERE tenant_id=$1", [tenant])).rows[0]?.receipt_hash, read.receiptHash)
    assert.equal(after.succeededJobs, 1); assert.equal(after.publishedOutbox, 1); assert.ok(after.artifactLineage >= 1)
    const temporalAfter = await target.temporalHistory(tenant, draft.entityId)
    assert.deepEqual(temporalAfter, temporalBefore)
    assert.equal(after.temporalClaims, 2)
    assert.deepEqual(reconstructState(temporalAfter, { tenantId: tenant, validAt: draft.valid.from, knownAt: oldClaim.claim.recordedAt }).claims.map((claim) => claim.id), [draft.id])
    const journalAfter = await verifyJournalSnapshot(path.join(restore, "journal"))
    assert.equal(journalAfter.headHash, journalBefore.headHash)
    const manifest = JSON.parse(fs.readFileSync(path.join(restore, "objects/manifest.json"), "utf8")) as SnapshotManifest
    const firstFile = path.join(restore, "objects", manifest.objects[0].file)
    const saved = fs.readFileSync(firstFile); fs.writeFileSync(firstFile, "tampered")
    await assert.rejects(importObjectSnapshot(client, restoreConfig, path.join(restore, "objects")), /digest/i)
    fs.writeFileSync(firstFile, saved)
    const receipt = { contract: "pilot.local-recovery-rehearsal.v1", sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), sourceDirty: Boolean(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()),
      implementationFiles: Object.fromEntries(["scripts/rehearse-local-recovery.ts", "scripts/local-database-cleanup.ts", "scripts/pilot-crypt.ts", "scripts/pilot-object-snapshot.ts", "scripts/pilot-journal-snapshot.ts", "src/scaling/postgres.ts", "src/pilot/object-store.ts", "src/pilot/governed-compute.ts", "src/state/temporal-schema.ts", "src/state/temporal-draft.ts", "src/state/bitemporal.ts"]
        .map((file) => [file, sha256(fs.readFileSync(file))])),
      generatedAt: new Date().toISOString(), result: "passed", schema: after, objectSnapshot: exported, objectRestore: imported,
      repeatedRestore: repeated, journalHeadPreserved: true, encryptedArchiveSha256: sha256(fs.readFileSync(encrypted)),
      authenticationFailureRefused: true, tamperedSnapshotRefused: true, foreignTenantObjectReadRefused: true,
      completedResultRestored: true, readCustodyPreserved: true, artifactLineagePreserved: true,
      temporalHistoryRestored: true, previousKnowledgePreserved: true,
      generatedResourcesRemoved: true,
      syntheticImageBindings: true,
      durationMs: Date.now() - started, productionQualified: false,
      limitations: ["Synthetic quiescent catalog, completed isolated Node job, encrypted source/request/result, read receipt and published journal/outbox. This is not live R2, hosted IAM/bucket-lock proof, a production Unix-socket/container topology, cross-region failure, PITR or production RPO/RTO acceptance."] }
    const output = path.resolve(process.argv[2] || path.join(work, "receipt.json"))
    // Publish a passing receipt only after successful resource cleanup below.
    publishReceipt = () => {
      fs.writeFileSync(output, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
      console.log(JSON.stringify({ contract: receipt.contract, result: receipt.result, schemaVersion: after.schemaVersion, contracts: after.contracts, tables: after.tables, output }))
    }
    succeeded = true
  } finally {
    const cleanupErrors: unknown[] = []
    for (const store of stores) { try { await store.close() } catch (error) { cleanupErrors.push(error) } }
    for (const database of [sourceDb, targetDb]) { try { await dropLocalRehearsalDatabase(admin, database) } catch (error) { cleanupErrors.push(error) } }
    try { await admin.end() } catch (error) { cleanupErrors.push(error) }
    for (const bucket of [sourceBucket, targetBucket]) {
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
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, `Local recovery resource cleanup failed; scratch retained at ${work}.`)
    if (succeeded && process.argv[2]) fs.rmSync(work, { recursive: true, force: true })
    else console.error(`Recovery scratch retained: ${work}`)
  }
  publishReceipt?.()
}

async function state(store: PostgresComputeStore) {
  const query = await store.pool.query(`SELECT (SELECT max(version) FROM scale_runtime.schema_version) AS "schemaVersion",
    (SELECT count(*)::int FROM information_schema.tables WHERE table_schema='scale_runtime') AS tables,
    (SELECT count(*)::int FROM scale_runtime.transformation_contract) AS contracts,
    (SELECT count(*)::int FROM scale_runtime.tenant_quota) AS tenants,
    (SELECT count(*)::int FROM scale_runtime.audit_log) AS "auditRecords",
    (SELECT count(*)::int FROM scale_runtime.compute_job WHERE state='succeeded') AS "succeededJobs",
    (SELECT count(*)::int FROM scale_runtime.compute_outbox WHERE published_at IS NOT NULL) AS "publishedOutbox",
    (SELECT count(*)::int FROM scale_runtime.compute_artifact_lineage) AS "artifactLineage",
    (SELECT count(*)::int FROM scale_runtime.temporal_claim) AS "temporalClaims"`)
  return query.rows[0] as { schemaVersion: string; tables: number; contracts: number; tenants: number; auditRecords: number; succeededJobs: number; publishedOutbox: number; artifactLineage: number; temporalClaims: number }
}
function required(name: string) { const value = process.env[name]; if (!value) throw new Error(`${name} is required.`); return value }
main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
