import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import type { JournalSnapshotReport } from "./pilot-journal-snapshot"
import { validateSnapshotManifest, type SnapshotReport } from "./pilot-object-snapshot"
import { computeResultObjectKey } from "../src/pilot/governed-compute"
import { hashCanonical } from "../src/foundation/canonical"
import { buildAlertRecoveryProof, type AlertRecoveryProof } from "../src/pilot/alert-recovery"
import { validateBackupManifest, validateBackupVerification } from "./pilot-backup-manifest"

type RestoredComputeResult = { tenantId: string; jobId: string; outputDigest: string }

export type RecoveryReceipt = {
  contract: "pilot.restore-rehearsal.v4"
  backupId: string
  archivePlaintextSha256: string
  archiveCiphertextSha256: string
  backupManifestSha256: string
  checkpointWalLsn: string
  checkpointDigest: string
  alertRecovery: AlertRecoveryProof
  postgresDumpSha256: string
  objectManifestSha256: string
  objectCorpusSha256: string
  journalFileSha256: string
  journalCorpusSha256: string
  journalReplayed: true
  postgresTables: number
  schemaVersion: typeof SCALE_SCHEMA_VERSION
  objectFiles: number
  restoredObjectFiles: number
  duplicateObjectFiles: number
  recoveryBucket: string
  journalEntries: number
  journalHeadSeq: number
  journalHeadHash: string | null
  journalBlobs: number
  computeResults: number
  computeResultObjectsVerified: true
  liveVolumesModified: false
  result: "passed"
}

export function buildRecoveryReceipt(input: {
  postgresTables: number
  schemaVersion: unknown
  objectFiles: number
  recoveryBucket: string
  objectReport: unknown
  journalReport: unknown
  computeResults: unknown
  restoredAlerts: unknown
  alertEvidence: unknown
  objectManifest: unknown
  backupManifest: unknown
  backupVerification: unknown
  encryptionManifest: unknown
  archivePlaintextSha256: unknown
  archiveCiphertextSha256: unknown
}): RecoveryReceipt {
  if (!positiveInteger(input.postgresTables) || input.postgresTables !== SCALE_SCHEMA_TABLE_COUNT || input.schemaVersion !== SCALE_SCHEMA_VERSION
    || !nonnegativeInteger(input.objectFiles) || !bounded(input.recoveryBucket, 255)) {
    throw new Error("Recovery receipt inputs are invalid.")
  }
  const manifest = validateSnapshotManifest(input.objectManifest)
  if (manifest.objects.length !== input.objectFiles) throw new Error("Object snapshot manifest count differs from the recovery archive.")
  const backup = validateBackupManifest(input.backupManifest)
  const verification = validateBackupVerification(input.backupVerification)
  const encryption = validateEncryptionManifest(input.encryptionManifest)
  if (!digest(input.archivePlaintextSha256) || !digest(input.archiveCiphertextSha256)
    || input.archivePlaintextSha256 !== encryption.plaintextSha256
    || input.archiveCiphertextSha256 !== encryption.ciphertextSha256) {
    throw new Error("Encrypted backup manifest is not bound to the recovered archive bytes.")
  }
  if (verification.backupId !== backup.backupId
    || verification.backupManifestSha256 !== hashCanonical(backup)
    || verification.checkpointDigest !== backup.quiescence.checkpointDigest
    || verification.postgresDumpSha256 !== backup.postgres.sha256
    || verification.objectManifestSha256 !== backup.objects.manifestSha256
    || verification.objectCorpusSha256 !== backup.objects.digest
    || verification.journalFileSha256 !== backup.journal.journalSha256
    || verification.journalCorpusSha256 !== backup.journal.digest) {
    throw new Error("Backup verification is not bound to the retained backup manifest.")
  }
  const alertRecovery = buildAlertRecoveryProof(backup.quiescence.checkpoint, input.restoredAlerts, backup.quiescence.checkpointDigest, input.alertEvidence, backup.objects.manifestSha256, input.recoveryBucket)
  const computeResults = validateComputeResults(input.computeResults)
  const objectByKey = new Map(manifest.objects.map((entry) => [entry.key, entry]))
  for (const evidence of alertRecovery.evidence.objects) {
    const retained = objectByKey.get(`tenants/${evidence.tenantId}/${evidence.objectKey}`)
    if (!retained || retained.metadata.tenant !== evidence.tenantId || retained.metadata.sha256 !== evidence.envelopeSha256 || retained.ciphertextSha256 !== evidence.ciphertextSha256 || retained.bytes !== evidence.bytes) throw new Error("Verified alert evidence differs from the retained snapshot object.")
  }
  for (const result of computeResults) {
    const currentKey = `tenants/${result.tenantId}/${computeResultObjectKey(result.jobId, result.outputDigest)}`
    const legacyKey = `tenants/${result.tenantId}/compute/${result.jobId}/result.json`
    const object = objectByKey.get(currentKey) ?? objectByKey.get(legacyKey)
    if (!object || object.metadata.sha256 !== result.outputDigest) {
      throw new Error(`Succeeded compute result ${result.jobId} is missing or digest-mismatched in the object snapshot.`)
    }
  }
  const object = input.objectReport as Partial<Extract<SnapshotReport, { operation: "import" }>>
  if (
    object?.contract !== "pilot.object-restore.v1" || object.operation !== "import" || object.result !== "passed"
    || object.bucket !== input.recoveryBucket || object.objects !== input.objectFiles
    || !nonnegativeInteger(object.restored) || !nonnegativeInteger(object.duplicates)
    || object.restored + object.duplicates !== object.objects
  ) throw new Error("Object restore receipt is inconsistent with the recovery archive.")

  const journal = input.journalReport as Partial<JournalSnapshotReport>
  if (
    journal?.contract !== "pilot.journal-snapshot.v1" || journal.operation !== "verify" || journal.result !== "passed"
    || !nonnegativeInteger(journal.entries) || !nonnegativeInteger(journal.headSeq) || journal.headSeq !== journal.entries
    || !(journal.headHash === null && journal.headSeq === 0 || typeof journal.headHash === "string" && /^[a-f0-9]{64}$/.test(journal.headHash) && journal.headSeq > 0)
    || !nonnegativeInteger(journal.blobs) || !nonnegativeInteger(journal.blobBytes)
  ) throw new Error("Journal verification receipt is invalid.")
  if (journal.entries !== backup.journal.entries || journal.headSeq !== backup.journal.headSeq || journal.headHash !== backup.journal.headHash
    || journal.blobs !== backup.journal.blobs || journal.blobBytes !== backup.journal.blobBytes
    || verification.journalEntries !== journal.entries || verification.journalHeadSeq !== journal.headSeq
    || verification.journalHeadHash !== journal.headHash) throw new Error("Journal verification is not bound to the replayed backup manifest.")

  return {
    contract: "pilot.restore-rehearsal.v4",
    backupId: backup.backupId,
    archivePlaintextSha256: encryption.plaintextSha256,
    archiveCiphertextSha256: encryption.ciphertextSha256,
    backupManifestSha256: verification.backupManifestSha256,
    checkpointWalLsn: backup.quiescence.checkpoint.walLsn,
    checkpointDigest: backup.quiescence.checkpointDigest,
    alertRecovery,
    postgresDumpSha256: verification.postgresDumpSha256,
    objectManifestSha256: verification.objectManifestSha256,
    objectCorpusSha256: verification.objectCorpusSha256,
    journalFileSha256: verification.journalFileSha256,
    journalCorpusSha256: verification.journalCorpusSha256,
    journalReplayed: true,
    postgresTables: input.postgresTables,
    schemaVersion: SCALE_SCHEMA_VERSION,
    objectFiles: input.objectFiles,
    restoredObjectFiles: object.restored,
    duplicateObjectFiles: object.duplicates,
    recoveryBucket: input.recoveryBucket,
    journalEntries: journal.entries,
    journalHeadSeq: journal.headSeq,
    journalHeadHash: journal.headHash,
    journalBlobs: journal.blobs,
    computeResults: computeResults.length,
    computeResultObjectsVerified: true,
    liveVolumesModified: false,
    result: "passed",
  }
}

type EncryptionManifest = {
  contract: "pilot.encrypted-backup.v1"
  algorithm: "aes-256-gcm"
  iv: string
  tag: string
  plaintextSha256: string
  ciphertextSha256: string
}

function validateEncryptionManifest(value: unknown): EncryptionManifest {
  if (!plain(value) || !exactKeys(value, new Set(["contract", "algorithm", "iv", "tag", "plaintextSha256", "ciphertextSha256"]))
    || value.contract !== "pilot.encrypted-backup.v1" || value.algorithm !== "aes-256-gcm"
    || !base64Bytes(value.iv, 12) || !base64Bytes(value.tag, 16)
    || typeof value.plaintextSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.plaintextSha256)
    || typeof value.ciphertextSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.ciphertextSha256)) {
    throw new Error("Encrypted backup manifest is invalid.")
  }
  return structuredClone(value) as EncryptionManifest
}

function base64Bytes(value: unknown, length: number): boolean {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false
  try { return Buffer.from(value, "base64").length === length } catch { return false }
}

function validateComputeResults(value: unknown): RestoredComputeResult[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("Restored compute result inventory is invalid.")
  const seen = new Set<string>()
  return value.map((item) => {
    if (!plain(item) || !bounded(item.tenantId, 63) || !bounded(item.jobId, 256)
      || typeof item.outputDigest !== "string" || !/^[a-f0-9]{64}$/.test(item.outputDigest)) {
      throw new Error("Restored compute result inventory is invalid.")
    }
    const identity = `${item.tenantId}\u0000${item.jobId}`
    if (seen.has(identity)) throw new Error("Restored compute result inventory contains a duplicate job.")
    seen.add(identity)
    return { tenantId: item.tenantId, jobId: item.jobId, outputDigest: item.outputDigest }
  })
}

function readJson(file: string): unknown {
  const text = fs.readFileSync(path.resolve(file), "utf8").trim()
  if (!text) throw new Error(`Recovery report is empty: ${file}`)
  return JSON.parse(text)
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0
}

function nonnegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function bounded(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function exactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
}

async function digestFile(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(path.resolve(file))) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

async function main(): Promise<void> {
  const [postgresTables, schemaVersion, objectFiles, recoveryBucket, objectReportFile, journalReportFile, computeResultsFile, objectManifestFile, backupManifestFile, backupVerificationFile, encryptionManifestFile, encryptedArchiveFile, plaintextArchiveFile, restoredAlertsFile, alertEvidenceFile] = process.argv.slice(2)
  if (!encryptedArchiveFile || !plaintextArchiveFile || !restoredAlertsFile || !alertEvidenceFile) throw new Error("Recovery receipt requires archive paths, restored alert inventory and verified target evidence.")
  const [archiveCiphertextSha256, archivePlaintextSha256] = await Promise.all([
    digestFile(encryptedArchiveFile),
    digestFile(plaintextArchiveFile),
  ])
  const receipt = buildRecoveryReceipt({
    postgresTables: Number(postgresTables),
    schemaVersion,
    objectFiles: Number(objectFiles),
    recoveryBucket: recoveryBucket ?? "",
    objectReport: readJson(objectReportFile ?? ""),
    journalReport: readJson(journalReportFile ?? ""),
    computeResults: readJson(computeResultsFile ?? ""),
    restoredAlerts: readJson(restoredAlertsFile),
    alertEvidence: readJson(alertEvidenceFile),
    objectManifest: readJson(objectManifestFile ?? ""),
    backupManifest: readJson(backupManifestFile ?? ""),
    backupVerification: readJson(backupVerificationFile ?? ""),
    encryptionManifest: readJson(encryptionManifestFile ?? ""),
    archivePlaintextSha256,
    archiveCiphertextSha256,
  })
  console.log(JSON.stringify(receipt))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
