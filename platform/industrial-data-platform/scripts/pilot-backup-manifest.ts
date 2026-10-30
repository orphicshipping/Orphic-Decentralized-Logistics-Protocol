import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { canonical, hashCanonical } from "../src/foundation/canonical"
import { foldJournal } from "../src/foundation/fold"
import { Journal } from "../src/foundation/journal"
import { verifyJournalSnapshot, type JournalSnapshotReport } from "./pilot-journal-snapshot"

const DIGEST = /^[a-f0-9]{64}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const WAL_LSN = /^[0-9A-F]+\/[0-9A-F]+$/
const MAX_FILES = 200_010
const MAX_COMPONENT_BYTES = 40 * 1024 * 1024 * 1024

export type BackupCheckpoint = {
  contract: "pilot.backup-checkpoint.v5"
  schemaVersion: typeof SCALE_SCHEMA_VERSION
  walLsn: string
  activeAcquisitionRuns: 0
  acquisitionRevisionCount: number
  acquisitionRunCount: number
  acquisitionPageCount: number
  acquisitionCheckpointCount: number
  acquisitionWatermark: string | null
  activeWorkflows: 0
  workflowDefinitionCount: number
  workflowRunCount: number
  workflowStepCount: number
  workflowOccurrenceCount: number
  workflowWatermark: string | null
  activeJobs: 0
  activeAlertDeliveries: 0
  alertRuleRevisionCount: number
  alertOccurrenceCount: number
  alertDeliveryCount: number
  alertDeliveryEventCount: number
  alertStateDigest: string
  alertReferenceDigest: string
  unpublishedOutbox: 0
  inFlightOutbox: 0
  attemptEventCount: number
  attemptEventWatermark: string | null
  jobCount: number
  outboxCount: number
  succeededJobs: number
  jobWatermark: string | null
  outboxWatermark: string | null
}

type FileInventory = {
  files: number
  bytes: number
  digest: string
}

export type BackupManifest = {
  contract: "pilot.backup-manifest.v1"
  backupId: string
  createdAt: string
  quiescence: {
    composeWritersStopped: true
    checkpoint: BackupCheckpoint
    checkpointDigest: string
  }
  postgres: { file: "postgres.dump"; bytes: number; sha256: string }
  objects: FileInventory & { directory: "objects"; manifestSha256: string }
  journal: FileInventory & {
    directory: "journal"
    journalSha256: string
    entries: number
    headSeq: number
    headHash: string | null
    blobs: number
    blobBytes: number
  }
}

export type BackupVerification = {
  contract: "pilot.backup-verification.v1"
  backupId: string
  backupManifestSha256: string
  checkpointDigest: string
  postgresDumpSha256: string
  objectManifestSha256: string
  objectCorpusSha256: string
  journalFileSha256: string
  journalCorpusSha256: string
  journalReplayed: true
  journalEntries: number
  journalHeadSeq: number
  journalHeadHash: string | null
  result: "passed"
}

export async function buildBackupManifest(input: {
  root: string
  backupId: string
  createdAt: string
  checkpoints: unknown[]
  journalBefore: unknown
  journalAfter: unknown
}): Promise<BackupManifest> {
  const root = path.resolve(input.root)
  if (!UUID.test(input.backupId) || !canonicalTimestamp(input.createdAt)) throw new Error("Backup identity or timestamp is invalid.")
  if (input.checkpoints.length !== 3) throw new Error("Backup creation requires start, post-dump, and final PostgreSQL checkpoints.")
  const checkpoints = input.checkpoints.map(validateCheckpoint)
  const checkpointDigest = hashCanonical(checkpoints[0])
  if (checkpoints.some((checkpoint) => hashCanonical(checkpoint) !== checkpointDigest)) {
    throw new Error("PostgreSQL changed during the cross-store backup window.")
  }
  const before = validateJournalReport(input.journalBefore)
  const after = validateJournalReport(input.journalAfter)
  if (!sameJournal(before, after)) throw new Error("The authoritative journal changed during the cross-store backup window.")

  const postgresFile = path.join(root, "postgres.dump")
  requireFile(postgresFile, "PostgreSQL dump")
  const postgresBytes = fs.statSync(postgresFile).size
  if (postgresBytes < 1 || postgresBytes > MAX_COMPONENT_BYTES) throw new Error("PostgreSQL dump is outside the backup byte boundary.")
  const objectsRoot = requireDirectory(path.join(root, "objects"), "object snapshot")
  const journalRoot = requireDirectory(path.join(root, "journal"), "journal snapshot")
  const objectManifestFile = path.join(objectsRoot, "manifest.json")
  const journalFile = path.join(journalRoot, "journal.jsonl")
  requireFile(objectManifestFile, "object manifest")
  requireFile(journalFile, "journal file")
  const [postgresSha256, objects, objectManifestSha256, journal, journalSha256, retainedJournal] = await Promise.all([
    digestFile(postgresFile),
    inventory(objectsRoot),
    digestFile(objectManifestFile),
    inventory(journalRoot),
    digestFile(journalFile),
    verifyJournalSnapshot(journalRoot),
  ])
  if (!sameJournal(after, retainedJournal)) throw new Error("The retained journal differs from its export receipt.")
  return validateBackupManifest({
    contract: "pilot.backup-manifest.v1",
    backupId: input.backupId,
    createdAt: input.createdAt,
    quiescence: { composeWritersStopped: true, checkpoint: checkpoints[0], checkpointDigest },
    postgres: { file: "postgres.dump", bytes: postgresBytes, sha256: postgresSha256 },
    objects: { directory: "objects", ...objects, manifestSha256: objectManifestSha256 },
    journal: {
      directory: "journal",
      ...journal,
      journalSha256,
      entries: after.entries,
      headSeq: after.headSeq,
      headHash: after.headHash,
      blobs: after.blobs,
      blobBytes: after.blobBytes,
    },
  })
}

export function validateBackupManifest(value: unknown): BackupManifest {
  if (!plain(value) || !exactKeys(value, new Set(["contract", "backupId", "createdAt", "quiescence", "postgres", "objects", "journal"]))) throw new Error("Backup manifest has an invalid shape.")
  if (value.contract !== "pilot.backup-manifest.v1" || typeof value.backupId !== "string" || !UUID.test(value.backupId)
    || typeof value.createdAt !== "string" || !canonicalTimestamp(value.createdAt)) throw new Error("Backup manifest identity is invalid.")
  if (!plain(value.quiescence) || !exactKeys(value.quiescence, new Set(["composeWritersStopped", "checkpoint", "checkpointDigest"]))
    || value.quiescence.composeWritersStopped !== true || !digest(value.quiescence.checkpointDigest)) throw new Error("Backup quiescence declaration is invalid.")
  const checkpoint = validateCheckpoint(value.quiescence.checkpoint)
  if (hashCanonical(checkpoint) !== value.quiescence.checkpointDigest) throw new Error("Backup checkpoint digest is invalid.")
  if (!plain(value.postgres) || !exactKeys(value.postgres, new Set(["file", "bytes", "sha256"]))
    || value.postgres.file !== "postgres.dump" || !positive(value.postgres.bytes) || !digest(value.postgres.sha256)) throw new Error("Backup PostgreSQL declaration is invalid.")
  if (!inventoryDeclaration(value.objects, "objects") || !exactKeys(value.objects, new Set(["directory", "files", "bytes", "digest", "manifestSha256"]))
    || !digest(value.objects.manifestSha256)) throw new Error("Backup object declaration is invalid.")
  if (!inventoryDeclaration(value.journal, "journal")
    || !exactKeys(value.journal, new Set(["directory", "files", "bytes", "digest", "journalSha256", "entries", "headSeq", "headHash", "blobs", "blobBytes"]))
    || !digest(value.journal.journalSha256)
    || !nonnegative(value.journal.entries) || !nonnegative(value.journal.headSeq) || value.journal.entries !== value.journal.headSeq
    || !validHead(value.journal.headHash, value.journal.headSeq) || !nonnegative(value.journal.blobs) || !nonnegative(value.journal.blobBytes)) {
    throw new Error("Backup journal declaration is invalid.")
  }
  return structuredClone(value) as BackupManifest
}

export async function verifyBackup(rootValue: string): Promise<BackupVerification> {
  const root = path.resolve(rootValue)
  requireDirectory(root, "backup root")
  const members = fs.readdirSync(root, { withFileTypes: true })
  const expected = new Set(["backup-manifest.json", "postgres.dump", "objects", "journal"])
  if (members.length !== expected.size || members.some((member) => !expected.has(member.name))) throw new Error("Backup archive membership differs from its contract.")
  const manifestFile = path.join(root, "backup-manifest.json")
  requireFile(manifestFile, "backup manifest")
  const manifest = validateBackupManifest(JSON.parse(fs.readFileSync(manifestFile, "utf8")) as unknown)
  const postgresFile = path.join(root, manifest.postgres.file)
  requireFile(postgresFile, "PostgreSQL dump")
  const objectsRoot = requireDirectory(path.join(root, manifest.objects.directory), "object snapshot")
  const journalRoot = requireDirectory(path.join(root, manifest.journal.directory), "journal snapshot")
  requireDirectory(path.join(journalRoot, "blobs"), "journal blob store")
  const backupManifestSha256 = hashCanonical(manifest)
  const [postgresDumpSha256, objects, objectManifestSha256, journal, journalSha256, retainedJournal] = await Promise.all([
    digestFile(postgresFile),
    inventory(objectsRoot),
    digestFile(path.join(objectsRoot, "manifest.json")),
    inventory(journalRoot),
    digestFile(path.join(journalRoot, "journal.jsonl")),
    verifyJournalSnapshot(journalRoot),
  ])
  if (fs.statSync(postgresFile).size !== manifest.postgres.bytes || postgresDumpSha256 !== manifest.postgres.sha256
    || canonical(objects) !== canonical({ files: manifest.objects.files, bytes: manifest.objects.bytes, digest: manifest.objects.digest })
    || objectManifestSha256 !== manifest.objects.manifestSha256
    || canonical(journal) !== canonical({ files: manifest.journal.files, bytes: manifest.journal.bytes, digest: manifest.journal.digest })
    || journalSha256 !== manifest.journal.journalSha256) throw new Error("Backup component digests do not match the backup manifest.")
  if (retainedJournal.entries !== manifest.journal.entries || retainedJournal.headSeq !== manifest.journal.headSeq
    || retainedJournal.headHash !== manifest.journal.headHash || retainedJournal.blobs !== manifest.journal.blobs
    || retainedJournal.blobBytes !== manifest.journal.blobBytes) throw new Error("Retained journal content differs from the backup manifest.")

  const replay = new Journal(journalRoot)
  const events = replay.read()
  const folded = foldJournal(events)
  if (events.length !== manifest.journal.entries || folded.head.seq !== manifest.journal.headSeq
    || (folded.head.hash || null) !== manifest.journal.headHash) throw new Error("Restored journal replay differs from the retained journal head.")
  return {
    contract: "pilot.backup-verification.v1",
    backupId: manifest.backupId,
    backupManifestSha256,
    checkpointDigest: manifest.quiescence.checkpointDigest,
    postgresDumpSha256,
    objectManifestSha256,
    objectCorpusSha256: objects.digest,
    journalFileSha256: journalSha256,
    journalCorpusSha256: journal.digest,
    journalReplayed: true,
    journalEntries: events.length,
    journalHeadSeq: folded.head.seq,
    journalHeadHash: folded.head.hash || null,
    result: "passed",
  }
}

export function validateBackupVerification(value: unknown): BackupVerification {
  if (!plain(value) || !exactKeys(value, new Set(["contract", "backupId", "backupManifestSha256", "checkpointDigest", "postgresDumpSha256", "objectManifestSha256", "objectCorpusSha256", "journalFileSha256", "journalCorpusSha256", "journalReplayed", "journalEntries", "journalHeadSeq", "journalHeadHash", "result"]))
    || value.contract !== "pilot.backup-verification.v1" || typeof value.backupId !== "string" || !UUID.test(value.backupId)
    || !digest(value.backupManifestSha256) || !digest(value.checkpointDigest) || !digest(value.postgresDumpSha256)
    || !digest(value.objectManifestSha256) || !digest(value.objectCorpusSha256) || !digest(value.journalFileSha256) || !digest(value.journalCorpusSha256)
    || value.journalReplayed !== true || !nonnegative(value.journalEntries) || !nonnegative(value.journalHeadSeq)
    || value.journalEntries !== value.journalHeadSeq || !validHead(value.journalHeadHash, value.journalHeadSeq) || value.result !== "passed") {
    throw new Error("Backup verification receipt is invalid.")
  }
  return structuredClone(value) as BackupVerification
}

function validateCheckpoint(value: unknown): BackupCheckpoint {
  if (!plain(value) || !exactKeys(value, new Set(["contract", "schemaVersion", "walLsn", "activeJobs", "activeAlertDeliveries", "alertRuleRevisionCount", "alertOccurrenceCount", "alertDeliveryCount", "alertDeliveryEventCount", "alertStateDigest", "alertReferenceDigest", "activeWorkflows", "workflowDefinitionCount", "workflowRunCount", "workflowStepCount", "workflowOccurrenceCount", "workflowWatermark", "activeAcquisitionRuns", "acquisitionRevisionCount", "acquisitionRunCount", "acquisitionPageCount", "acquisitionCheckpointCount", "acquisitionWatermark", "unpublishedOutbox", "inFlightOutbox", "attemptEventCount", "attemptEventWatermark", "jobCount", "outboxCount", "succeededJobs", "jobWatermark", "outboxWatermark"]))) throw new Error("Backup checkpoint has an invalid shape.")
  if (value.contract !== "pilot.backup-checkpoint.v5" || value.schemaVersion !== SCALE_SCHEMA_VERSION || typeof value.walLsn !== "string" || !WAL_LSN.test(value.walLsn)
    || value.activeWorkflows !== 0 || !nonnegative(value.workflowDefinitionCount) || !nonnegative(value.workflowRunCount) || !nonnegative(value.workflowStepCount) || !nonnegative(value.workflowOccurrenceCount) || !optionalTimestamp(value.workflowWatermark)
    || value.activeAcquisitionRuns !== 0 || !nonnegative(value.acquisitionRevisionCount) || !nonnegative(value.acquisitionRunCount) || !nonnegative(value.acquisitionPageCount) || !nonnegative(value.acquisitionCheckpointCount) || !optionalTimestamp(value.acquisitionWatermark)
    || value.activeAlertDeliveries !== 0 || !nonnegative(value.alertRuleRevisionCount) || !nonnegative(value.alertOccurrenceCount) || !nonnegative(value.alertDeliveryCount) || !nonnegative(value.alertDeliveryEventCount) || typeof value.alertStateDigest !== "string" || !DIGEST.test(value.alertStateDigest)
    || !digest(value.alertReferenceDigest) || value.alertRuleRevisionCount + value.alertOccurrenceCount > 100_000
    || value.activeJobs !== 0 || value.unpublishedOutbox !== 0 || value.inFlightOutbox !== 0
    || !nonnegative(value.attemptEventCount) || !optionalTimestamp(value.attemptEventWatermark)
    || !nonnegative(value.jobCount) || !nonnegative(value.outboxCount) || !nonnegative(value.succeededJobs)
    || value.succeededJobs > value.jobCount || !optionalTimestamp(value.jobWatermark) || !optionalTimestamp(value.outboxWatermark)) throw new Error("Backup checkpoint is not drained and bounded.")
  return structuredClone(value) as BackupCheckpoint
}

function validateJournalReport(value: unknown): JournalSnapshotReport {
  if (!plain(value) || value.contract !== "pilot.journal-snapshot.v1" || !(value.operation === "export" || value.operation === "verify")
    || !nonnegative(value.entries) || !nonnegative(value.headSeq) || value.entries !== value.headSeq || !validHead(value.headHash, value.headSeq)
    || !nonnegative(value.blobs) || !nonnegative(value.blobBytes) || value.result !== "passed") throw new Error("Journal snapshot report is invalid.")
  return structuredClone(value) as JournalSnapshotReport
}

function sameJournal(left: JournalSnapshotReport, right: JournalSnapshotReport): boolean {
  return left.entries === right.entries && left.headSeq === right.headSeq && left.headHash === right.headHash
    && left.blobs === right.blobs && left.blobBytes === right.blobBytes
}

async function inventory(root: string): Promise<FileInventory> {
  const relativeFiles: string[] = []
  const visit = (directory: string, prefix: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) throw new Error("Backup components may contain only regular files and directories.")
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(path.join(directory, entry.name), relative)
      else relativeFiles.push(relative)
      if (relativeFiles.length > MAX_FILES) throw new Error("Backup component exceeds its file-count boundary.")
    }
  }
  visit(root, "")
  let bytes = 0
  const files = []
  for (const relative of relativeFiles) {
    const file = path.join(root, ...relative.split("/"))
    const size = fs.statSync(file).size
    bytes += size
    if (!Number.isSafeInteger(bytes) || bytes > MAX_COMPONENT_BYTES) throw new Error("Backup component exceeds its byte boundary.")
    files.push({ path: relative, bytes: size, sha256: await digestFile(file) })
  }
  return { files: files.length, bytes, digest: hashCanonical(files) }
}

async function digestFile(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

function requireFile(file: string, label: string): void {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error(`${label} must be a regular file.`)
}

function requireDirectory(directory: string, label: string): string {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} must be a directory.`)
  return directory
}

function inventoryDeclaration(value: unknown, directory: string): value is Record<string, unknown> {
  return plain(value) && value.directory === directory && nonnegative(value.files) && nonnegative(value.bytes) && digest(value.digest)
}

function digest(value: unknown): value is string { return typeof value === "string" && DIGEST.test(value) }
function nonnegative(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) >= 0 }
function positive(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) > 0 }
function plain(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype }
function exactKeys(value: Record<string, unknown>, keys: ReadonlySet<string>): boolean { const actual = Object.keys(value); return actual.length === keys.size && actual.every((key) => keys.has(key)) }
function canonicalTimestamp(value: string): boolean { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value }
function optionalTimestamp(value: unknown): boolean { return value === null || typeof value === "string" && canonicalTimestamp(value) }
function validHead(value: unknown, seq: number): boolean { return seq === 0 ? value === null : digest(value) }

async function main(): Promise<void> {
  const [operation, root, ...args] = process.argv.slice(2)
  if (operation === "create" && root && args.length === 8) {
    const [backupId, createdAt, checkpointStart, checkpointDump, checkpointEnd, journalBefore, journalAfter, output] = args
    const manifest = await buildBackupManifest({
      root,
      backupId: backupId!,
      createdAt: createdAt!,
      checkpoints: [readJson(checkpointStart!), readJson(checkpointDump!), readJson(checkpointEnd!)],
      journalBefore: readJson(journalBefore!),
      journalAfter: readJson(journalAfter!),
    })
    fs.writeFileSync(path.resolve(output!), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
    console.log(JSON.stringify({ contract: manifest.contract, backupId: manifest.backupId, result: "passed" }))
    return
  }
  if (operation === "verify" && root && args.length === 0) {
    console.log(JSON.stringify(await verifyBackup(root)))
    return
  }
  throw new Error("Usage: pilot-backup-manifest.ts create ROOT BACKUP_ID CREATED_AT START_CHECKPOINT POST_DUMP_CHECKPOINT END_CHECKPOINT JOURNAL_BEFORE JOURNAL_AFTER OUTPUT | verify ROOT")
}

function readJson(file: string): unknown { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as unknown }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
