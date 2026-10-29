import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { Journal } from "../src/foundation/journal"
import { hashCanonical } from "../src/foundation/canonical"
import { buildBackupManifest, verifyBackup } from "../scripts/pilot-backup-manifest"
import { exportJournalSnapshot, verifyJournalSnapshot } from "../scripts/pilot-journal-snapshot"
import { buildRecoveryReceipt } from "../scripts/pilot-recovery-receipt"
import { computeRecoveryFixture } from "./fixtures/compute-result-recovery"
import { alertInventoryFromCheckpoint } from "../src/pilot/alert-recovery"

test("journal backup copies and verifies the authoritative chain and blobs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-journal-backup-"))
  try {
    const live = path.join(root, "live")
    const snapshot = path.join(root, "snapshot")
    const journal = new Journal(live)
    journal.append("compute.result.unadmitted", { eventId: "event-1", admission: "UNADMITTED" }, "2026-10-27T00:00:00.000Z")
    const blob = journal.putBlob(Buffer.from("retained evidence"))

    const exported = await exportJournalSnapshot(live, snapshot)
    assert.deepEqual({ entries: exported.entries, blobs: exported.blobs, headSeq: exported.headSeq }, { entries: 1, blobs: 1, headSeq: 1 })
    assert.equal(fs.readFileSync(path.join(snapshot, "blobs", blob), "utf8"), "retained evidence")
    const verified = await verifyJournalSnapshot(snapshot)
    assert.equal(verified.headHash, exported.headHash)

    fs.appendFileSync(path.join(snapshot, "journal.jsonl"), "{}\n")
    await assert.rejects(verifyJournalSnapshot(snapshot), /invalid contract|Journal prev hash|Journal hash/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("journal backup represents an empty initialized authority and rejects changed blobs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-journal-empty-"))
  try {
    const live = path.join(root, "live")
    const snapshot = path.join(root, "snapshot")
    fs.mkdirSync(path.join(live, "blobs"), { recursive: true })
    fs.writeFileSync(path.join(live, "journal.jsonl"), "")
    const exported = await exportJournalSnapshot(live, snapshot)
    assert.deepEqual({ entries: exported.entries, headHash: exported.headHash, blobs: exported.blobs }, { entries: 0, headHash: null, blobs: 0 })

    const journal = new Journal(path.join(root, "second-live"))
    const blob = journal.putBlob(Buffer.from("original"))
    fs.writeFileSync(path.join(journal.root, "journal.jsonl"), "")
    const second = path.join(root, "second-snapshot")
    await exportJournalSnapshot(journal.root, second)
    fs.writeFileSync(path.join(second, "blobs", blob), "changed")
    await assert.rejects(verifyJournalSnapshot(second), /content-address verification/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("journal backup refuses an uninitialized authority and missing referenced bytes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-journal-missing-"))
  try {
    const uninitialized = path.join(root, "uninitialized")
    fs.mkdirSync(path.join(uninitialized, "blobs"), { recursive: true })
    await assert.rejects(exportJournalSnapshot(uninitialized, path.join(root, "uninitialized-snapshot")), /missing journal\.jsonl/)

    const live = path.join(root, "live")
    const journal = new Journal(live)
    journal.append("blob.referenced", { idempotencyKey: "missing-1", hash: "a".repeat(64), outbox: "unpublished" }, "2026-10-27T00:00:00.000Z")
    await assert.rejects(exportJournalSnapshot(live, path.join(root, "snapshot")), /references missing blob/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("backup manifest binds a drained PostgreSQL checkpoint, exact component bytes, and replayed journal", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-bound-backup-"))
  try {
    fs.writeFileSync(path.join(root, "postgres.dump"), "database-dump")
    const objects = path.join(root, "objects")
    fs.mkdirSync(objects)
    const objectBytes = Buffer.alloc(16, 7)
    const object = plainObject("tenants/tenant-a/evidence/source.json")
    object.bytes = objectBytes.length
    object.ciphertextSha256 = createHash("sha256").update(objectBytes).digest("hex")
    fs.writeFileSync(path.join(objects, object.file), objectBytes)
    fs.writeFileSync(path.join(objects, "manifest.json"), `${JSON.stringify(objectManifest([object]), null, 2)}\n`)
    const journal = new Journal(path.join(root, "journal"))
    journal.append("compute.result.unadmitted", { eventId: "event-1", admission: "UNADMITTED" }, "2026-10-27T00:00:00.000Z")
    const journalReport = await verifyJournalSnapshot(journal.root)
    const checkpoint = backupCheckpoint()
    const manifest = await buildBackupManifest({
      root,
      backupId: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-10-27T00:00:00.000Z",
      checkpoints: [checkpoint, structuredClone(checkpoint), structuredClone(checkpoint)],
      journalBefore: journalReport,
      journalAfter: journalReport,
    })
    fs.writeFileSync(path.join(root, "backup-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
    const verified = await verifyBackup(root)
    assert.equal(verified.backupId, manifest.backupId)
    assert.equal(verified.backupManifestSha256, hashCanonical(manifest))
    assert.equal(verified.journalReplayed, true)
    assert.equal(verified.journalHeadHash, journalReport.headHash)
    await assert.rejects(buildBackupManifest({
      root,
      backupId: "22222222-2222-4222-8222-222222222222",
      createdAt: "2026-10-27T00:01:00.000Z",
      checkpoints: [checkpoint, { ...checkpoint, walLsn: "0/16B6C51" }, checkpoint],
      journalBefore: journalReport,
      journalAfter: journalReport,
    }), /PostgreSQL changed/)
    await assert.rejects(buildBackupManifest({
      root,
      backupId: "33333333-3333-4333-8333-333333333333",
      createdAt: "2026-10-27T00:02:00.000Z",
      checkpoints: [{ ...checkpoint, activeJobs: 1 }, checkpoint, checkpoint],
      journalBefore: journalReport,
      journalAfter: journalReport,
    }), /not drained/)

    await assert.rejects(buildBackupManifest({
      root, backupId: "44444444-4444-4444-8444-444444444444", createdAt: "2026-10-27T00:03:00.000Z",
      checkpoints: [{ ...checkpoint, activeAcquisitionRuns: 1 }, checkpoint, checkpoint], journalBefore: journalReport, journalAfter: journalReport,
    }), /not drained/)
    await assert.rejects(buildBackupManifest({
      root, backupId: "55555555-5555-4555-8555-555555555555", createdAt: "2026-10-27T00:04:00.000Z",
      checkpoints: [checkpoint, { ...checkpoint, acquisitionPageCount: 1 }, checkpoint], journalBefore: journalReport, journalAfter: journalReport,
    }), /PostgreSQL changed/)

    await assert.rejects(buildBackupManifest({root,backupId:"66666666-6666-4666-8666-666666666666",createdAt:"2026-10-27T00:05:00.000Z",checkpoints:[{...checkpoint,activeWorkflows:1},checkpoint,checkpoint],journalBefore:journalReport,journalAfter:journalReport}),/not drained/)
    await assert.rejects(buildBackupManifest({root,backupId:"77777777-7777-4777-8777-777777777777",createdAt:"2026-10-27T00:06:00.000Z",checkpoints:[checkpoint,{...checkpoint,workflowStepCount:1},checkpoint],journalBefore:journalReport,journalAfter:journalReport}),/PostgreSQL changed/)

    await assert.rejects(buildBackupManifest({root,backupId:"88888888-8888-4888-8888-888888888888",createdAt:"2026-10-29T00:00:00.000Z",checkpoints:[{...checkpoint,activeAlertDeliveries:1},checkpoint,checkpoint],journalBefore:journalReport,journalAfter:journalReport}),/not drained/)
    // Equal counts do not conceal a changed delivery lease, rule, or ACK.
    await assert.rejects(buildBackupManifest({root,backupId:"99999999-9999-4999-8999-999999999999",createdAt:"2026-10-29T00:01:00.000Z",checkpoints:[checkpoint,{...checkpoint,alertStateDigest:"1".repeat(64)},checkpoint],journalBefore:journalReport,journalAfter:journalReport}),/PostgreSQL changed/)

    fs.writeFileSync(path.join(root, "unexpected.txt"), "not in the archive contract")
    await assert.rejects(verifyBackup(root), /archive membership/)
    fs.rmSync(path.join(root, "unexpected.txt"))
    fs.appendFileSync(path.join(objects, object.file), "tamper")
    await assert.rejects(verifyBackup(root), /component digests/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("recovery receipt propagates actual object and journal results", () => {
  const manifest = objectManifest([computeObject("tenant-a", "job-1", "d".repeat(64)), plainObject("tenants/tenant-a/evidence/source.json")])
  const bound = recoveryBinding()
  const receipt = buildRecoveryReceipt({
    postgresTables: SCALE_SCHEMA_TABLE_COUNT,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: 2,
    recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 2, restored: 1, duplicates: 1, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8, result: "passed" },
    computeResults: [{ tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64) }],
    objectManifest: manifest,
    ...bound,
  })
  assert.equal(receipt.contract, "pilot.restore-rehearsal.v4")
  assert.equal(receipt.backupId, "11111111-1111-4111-8111-111111111111")
  assert.equal(receipt.journalReplayed, true)
  assert.equal(receipt.journalFileSha256, "5".repeat(64))
  assert.equal(receipt.archiveCiphertextSha256, "8".repeat(64))
  assert.equal(receipt.restoredObjectFiles, 1)
  assert.equal(receipt.duplicateObjectFiles, 1)
  assert.equal(receipt.journalHeadSeq, 2)
  assert.equal(receipt.computeResults, 1)
  assert.equal(receipt.computeResultObjectsVerified, true)
  assert.deepEqual(receipt.alertRecovery.restored, bound.restoredAlerts)
  assert.deepEqual(receipt.computeRecovery, bound.computeEvidence)
  const valid = {
    postgresTables: SCALE_SCHEMA_TABLE_COUNT, schemaVersion: SCALE_SCHEMA_VERSION, objectFiles: 2, recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 2, restored: 1, duplicates: 1, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8, result: "passed" },
    computeResults: [{ tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64) }], objectManifest: manifest, ...bound,
  }
  assert.throws(() => buildRecoveryReceipt({ ...valid, computeEvidence: undefined }), /compute-result recovery/)
  assert.throws(() => buildRecoveryReceipt({ ...valid, computeEvidence: { ...bound.computeEvidence, objects: [] } }), /Compute-result recovery/)
  assert.throws(() => buildRecoveryReceipt({ ...valid, computeResults: [] }), /Compute-result recovery/)
  const alteredWitness = structuredClone(bound.computeEvidence); alteredWitness.objects[0].ciphertextSha256 = "e".repeat(64)
  assert.throws(() => buildRecoveryReceipt({ ...valid, computeEvidence: alteredWitness }), /Verified compute-result evidence differs/)
  const alteredBinding = structuredClone(bound.computeEvidence); alteredBinding.bindings[0].payloadDigest = "f".repeat(64)
  assert.throws(() => buildRecoveryReceipt({ ...valid, computeEvidence: alteredBinding }), /actual restored database jobs/)
  assert.throws(() => buildRecoveryReceipt({ ...valid, restoredAlerts: undefined }), /alert recovery/)
  assert.throws(() => buildRecoveryReceipt({ ...valid, restoredAlerts: { ...bound.restoredAlerts, alertStateDigest: "c".repeat(64) } }), /Restored alert state differs/)
  assert.throws(() => buildRecoveryReceipt({ ...valid, restoredAlerts: { ...bound.restoredAlerts, alertDeliveryEventCount: bound.restoredAlerts.alertDeliveryEventCount + 1 } }), /Restored alert state differs/)
  assert.throws(() => buildRecoveryReceipt({
    postgresTables: SCALE_SCHEMA_TABLE_COUNT,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: 2,
    recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 2, restored: 2, duplicates: 1, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 0, headSeq: 0, headHash: null, blobs: 0, blobBytes: 0, result: "passed" },
    computeResults: valid.computeResults,
    objectManifest: manifest,
    ...bound,
  }), /inconsistent/)
  assert.throws(() => buildRecoveryReceipt({
    postgresTables: SCALE_SCHEMA_TABLE_COUNT,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: 1,
    recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 1, restored: 1, duplicates: 0, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 0, headSeq: 0, headHash: null, blobs: 0, blobBytes: 0, result: "passed" },
    computeResults: [{ tenantId: "tenant-a", jobId: "job-1", outputDigest: "e".repeat(64) }],
    objectManifest: objectManifest([computeObject("tenant-a", "job-1", "d".repeat(64))]),
    ...bound,
  }), /digest-mismatched/)
  assert.throws(() => buildRecoveryReceipt({
    postgresTables: SCALE_SCHEMA_TABLE_COUNT,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: 2,
    recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 2, restored: 1, duplicates: 1, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8, result: "passed" },
    computeResults: [],
    objectManifest: manifest,
    ...bound,
    backupVerification: { ...bound.backupVerification, postgresDumpSha256: "9".repeat(64) },
  }), /not bound/)
  assert.throws(() => buildRecoveryReceipt({
    postgresTables: SCALE_SCHEMA_TABLE_COUNT,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: 2,
    recoveryBucket: "pilot-recovery",
    objectReport: { contract: "pilot.object-restore.v1", operation: "import", bucket: "pilot-recovery", objects: 2, restored: 1, duplicates: 1, result: "passed" },
    journalReport: { contract: "pilot.journal-snapshot.v1", operation: "verify", entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8, result: "passed" },
    computeResults: [],
    objectManifest: manifest,
    ...bound,
    archiveCiphertextSha256: "9".repeat(64),
  }), /not bound to the recovered archive bytes/)
})

function backupCheckpoint() {
  return {
    contract: "pilot.backup-checkpoint.v5",
    schemaVersion: SCALE_SCHEMA_VERSION,
    walLsn: "0/16B6C50",
    activeJobs: 0,
    activeAlertDeliveries: 0, alertRuleRevisionCount: 2, alertOccurrenceCount: 2, alertDeliveryCount: 2, alertDeliveryEventCount: 4, alertStateDigest: "0".repeat(64), alertReferenceDigest: hashCanonical([]),
    activeWorkflows: 0,
    workflowDefinitionCount: 0,
    workflowRunCount: 0,
    workflowStepCount: 0,
    workflowOccurrenceCount: 0,
    workflowWatermark: null,
    activeAcquisitionRuns: 0,
    acquisitionRevisionCount: 0,
    acquisitionRunCount: 0,
    acquisitionPageCount: 0,
    acquisitionCheckpointCount: 0,
    acquisitionWatermark: null,
    unpublishedOutbox: 0,
    inFlightOutbox: 0,
    attemptEventCount: 2, attemptEventWatermark: "2026-10-28T00:00:00.000Z", jobCount: 1,
    outboxCount: 1,
    succeededJobs: 1,
    jobWatermark: "2026-10-27T00:00:00.000Z",
    outboxWatermark: "2026-10-27T00:00:00.000Z",
  } as const
}

function recoveryBinding() {
  const checkpoint = { ...backupCheckpoint(), alertRuleRevisionCount: 0, alertOccurrenceCount: 0, alertDeliveryCount: 0, alertDeliveryEventCount: 0 }
  const checkpointDigest = hashCanonical(checkpoint)
  const backupManifest = {
    contract: "pilot.backup-manifest.v1",
    backupId: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-10-27T00:00:00.000Z",
    quiescence: { composeWritersStopped: true, checkpoint, checkpointDigest },
    postgres: { file: "postgres.dump", bytes: 128, sha256: "1".repeat(64) },
    objects: { directory: "objects", files: 3, bytes: 256, digest: "2".repeat(64), manifestSha256: "3".repeat(64) },
    journal: { directory: "journal", files: 2, bytes: 64, digest: "4".repeat(64), journalSha256: "5".repeat(64), entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8 },
  }
  return {
    backupManifest,
    computeBindings: [{ tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64), contractId: "unit.synthetic", contractVersion: "1.0.0", payload: {} }],
    computeEvidence: computeRecoveryFixture([{ tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64) }], { checkpointDigest, objectManifestSha256: backupManifest.objects.manifestSha256, recoveryBucket: "pilot-recovery" }),
    restoredAlerts: alertInventoryFromCheckpoint(checkpoint),
    alertEvidence: { contract: "pilot.alert-evidence-recovery.v1", checkpointDigest, alertStateDigest: checkpoint.alertStateDigest, alertReferenceDigest: checkpoint.alertReferenceDigest, objectManifestSha256: backupManifest.objects.manifestSha256, recoveryBucket: "pilot-recovery", references: [], objects: [], result: "passed" },
    backupVerification: {
      contract: "pilot.backup-verification.v1",
      backupId: backupManifest.backupId,
      backupManifestSha256: hashCanonical(backupManifest),
      checkpointDigest,
      postgresDumpSha256: backupManifest.postgres.sha256,
      objectManifestSha256: backupManifest.objects.manifestSha256,
      objectCorpusSha256: backupManifest.objects.digest,
      journalFileSha256: backupManifest.journal.journalSha256,
      journalCorpusSha256: backupManifest.journal.digest,
      journalReplayed: true,
      journalEntries: 2,
      journalHeadSeq: 2,
      journalHeadHash: "a".repeat(64),
      result: "passed",
    },
    encryptionManifest: {
      contract: "pilot.encrypted-backup.v1",
      algorithm: "aes-256-gcm",
      iv: Buffer.alloc(12, 1).toString("base64"),
      tag: Buffer.alloc(16, 2).toString("base64"),
      plaintextSha256: "7".repeat(64),
      ciphertextSha256: "8".repeat(64),
    },
    archivePlaintextSha256: "7".repeat(64),
    archiveCiphertextSha256: "8".repeat(64),
  }
}

function computeObject(tenantId: string, jobId: string, outputDigest: string) {
  return { ...snapshotEntry(`tenants/${tenantId}/compute/${jobId}/results/${outputDigest}.json`, { sha256: outputDigest, tenant: tenantId, encryption: "aes-256-gcm" }), bytes: 256 }
}

function plainObject(key: string) {
  return snapshotEntry(key, { sha256: "f".repeat(64), tenant: "tenant-a" })
}

function snapshotEntry(key: string, metadata: Record<string, string>) {
  return {
    key,
    file: `${createHash("sha256").update(key).digest("hex")}.bin`,
    bytes: 16,
    ciphertextSha256: "c".repeat(64),
    etag: null,
    lastModified: "2026-10-27T00:00:00.000Z",
    contentType: "application/octet-stream",
    metadata,
  }
}

function objectManifest(objects: ReturnType<typeof snapshotEntry>[]) {
  return {
    contract: "pilot.object-snapshot.v1",
    generatedAt: "2026-10-27T00:00:00.000Z",
    source: { provider: "r2", endpoint: "https://account.r2.cloudflarestorage.com", bucket: "pilot-source", retentionMode: "bucket-lock", retentionPolicyId: "pilot-30d" },
    objects,
  }
}
