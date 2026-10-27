import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"

import { verifyChain } from "../src/foundation/journal"
import type { JournalEvent } from "../src/foundation/types"

const JOURNAL_FILE = "journal.jsonl"
const BLOBS_DIRECTORY = "blobs"
const MAX_JOURNAL_BYTES = 256 * 1024 * 1024
const MAX_BLOBS = 100_000
const MAX_BLOB_BYTES = 64 * 1024 * 1024
const MAX_TOTAL_BLOB_BYTES = 16 * 1024 * 1024 * 1024
const DIGEST = /^[a-f0-9]{64}$/

export type JournalSnapshotReport = {
  contract: "pilot.journal-snapshot.v1"
  operation: "export" | "verify"
  entries: number
  headSeq: number
  headHash: string | null
  blobs: number
  blobBytes: number
  result: "passed"
}

export async function verifyJournalSnapshot(root: string, operation: "export" | "verify" = "verify"): Promise<JournalSnapshotReport> {
  root = path.resolve(root)
  const journalFile = path.join(root, JOURNAL_FILE)
  const blobsRoot = path.join(root, BLOBS_DIRECTORY)
  requireDirectory(root, "journal root")
  const rootEntries = fs.readdirSync(root, { withFileTypes: true })
  if (rootEntries.some((entry) => entry.name !== JOURNAL_FILE && entry.name !== BLOBS_DIRECTORY)) throw new Error("Journal snapshot root contains undeclared files.")
  requireRegularFile(journalFile, JOURNAL_FILE)
  requireDirectory(blobsRoot, BLOBS_DIRECTORY)

  const journalBytes = fs.statSync(journalFile).size
  if (journalBytes > MAX_JOURNAL_BYTES) throw new Error(`Journal exceeds the ${MAX_JOURNAL_BYTES}-byte snapshot boundary.`)
  const text = fs.readFileSync(journalFile, "utf8")
  const events = text.trim() ? text.trimEnd().split("\n").map(parseJournalLine) : []
  for (const [index, event] of events.entries()) {
    if (
      !exactKeys(event as unknown as Record<string, unknown>, new Set(["seq", "prev", "at", "type", "body", "hash"]))
      ||
      event.seq !== index + 1 || typeof event.prev !== "string" || typeof event.at !== "string" || !canonicalTimestamp(event.at)
      || typeof event.type !== "string" || !event.type.trim() || !plain(event.body) || typeof event.hash !== "string" || !DIGEST.test(event.hash)
    ) throw new Error(`Journal event ${index + 1} has an invalid contract.`)
  }
  verifyChain(events)

  const blobNames = fs.readdirSync(blobsRoot).sort()
  if (blobNames.length > MAX_BLOBS) throw new Error(`Journal snapshot exceeds the ${MAX_BLOBS}-blob boundary.`)
  let blobBytes = 0
  for (const name of blobNames) {
    if (!DIGEST.test(name)) throw new Error(`Journal blob name is not a SHA-256 digest: ${name}`)
    const file = path.join(blobsRoot, name)
    requireRegularFile(file, `blob ${name}`)
    const size = fs.statSync(file).size
    if (size > MAX_BLOB_BYTES) throw new Error(`Journal blob ${name} exceeds the ${MAX_BLOB_BYTES}-byte boundary.`)
    blobBytes += size
    if (!Number.isSafeInteger(blobBytes) || blobBytes > MAX_TOTAL_BLOB_BYTES) throw new Error(`Journal blobs exceed the ${MAX_TOTAL_BLOB_BYTES}-byte snapshot boundary.`)
    if (await digestFile(file) !== name) throw new Error(`Journal blob ${name} failed content-address verification.`)
  }
  const retained = new Set(blobNames)
  for (const event of events) {
    for (const reference of referencedBlobDigests(event)) {
      if (!retained.has(reference)) throw new Error(`Journal event ${event.seq} references missing blob ${reference}.`)
    }
  }
  const head = events.at(-1)
  return {
    contract: "pilot.journal-snapshot.v1",
    operation,
    entries: events.length,
    headSeq: head?.seq ?? 0,
    headHash: head?.hash ?? null,
    blobs: blobNames.length,
    blobBytes,
    result: "passed",
  }
}

export async function exportJournalSnapshot(sourceRoot: string, destinationRoot: string): Promise<JournalSnapshotReport> {
  sourceRoot = path.resolve(sourceRoot)
  destinationRoot = path.resolve(destinationRoot)
  if (sourceRoot === destinationRoot || destinationRoot.startsWith(`${sourceRoot}${path.sep}`)) throw new Error("Journal snapshot destination must be outside the live journal root.")
  await verifyJournalSnapshot(sourceRoot)
  if (fs.existsSync(destinationRoot)) throw new Error(`Journal snapshot destination already exists: ${destinationRoot}`)
  fs.mkdirSync(path.dirname(destinationRoot), { recursive: true })

  let lastError: unknown
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const temporary = `${destinationRoot}.partial-${process.pid}-${attempt}`
    try {
      const before = await verifyJournalSnapshot(sourceRoot)
      fs.rmSync(temporary, { recursive: true, force: true })
      fs.mkdirSync(path.join(temporary, BLOBS_DIRECTORY), { recursive: true, mode: 0o700 })
      const sourceJournal = path.join(sourceRoot, JOURNAL_FILE)
      fs.copyFileSync(sourceJournal, path.join(temporary, JOURNAL_FILE))
      for (const name of fs.readdirSync(path.join(sourceRoot, BLOBS_DIRECTORY))) {
        fs.copyFileSync(path.join(sourceRoot, BLOBS_DIRECTORY, name), path.join(temporary, BLOBS_DIRECTORY, name))
      }
      const report = await verifyJournalSnapshot(temporary, "export")
      const after = await verifyJournalSnapshot(sourceRoot)
      if (!sameSnapshot(before, after)) throw new Error("The live journal changed while its snapshot was copied.")
      fs.renameSync(temporary, destinationRoot)
      return report
    } catch (error) {
      lastError = error
      fs.rmSync(temporary, { recursive: true, force: true })
    }
  }
  throw lastError
}

function parseJournalLine(line: string, index: number): JournalEvent {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    throw new Error(`Journal line ${index + 1} is not valid JSON.`)
  }
  if (!plain(value)) throw new Error(`Journal line ${index + 1} is not an event object.`)
  return value as unknown as JournalEvent
}

function requireRegularFile(file: string, label: string): void {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(file)
  } catch {
    throw new Error(`Journal snapshot is missing ${label}.`)
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Journal snapshot ${label} must be a regular file.`)
}

function requireDirectory(directory: string, label: string): void {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(directory)
  } catch {
    throw new Error(`Journal snapshot is missing ${label}.`)
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Journal snapshot ${label} must be a directory.`)
}

async function digestFile(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function canonicalTimestamp(value: string): boolean {
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value
}

function referencedBlobDigests(event: JournalEvent): string[] {
  const found: string[] = []
  const add = (value: unknown) => { if (typeof value === "string" && DIGEST.test(value)) found.push(value) }
  const body = event.body as Record<string, unknown>
  if (event.type === "source.captured" || event.type === "source.refused") {
    const document = body.document
    if (plain(document)) add(document.hash)
  }
  if (event.type === "checkpoint.sealed" || event.type === "blob.referenced" || event.type === "blob.published") add(body.hash)
  add(body.blobDigest)
  return [...new Set(found)]
}

function sameSnapshot(left: JournalSnapshotReport, right: JournalSnapshotReport): boolean {
  return left.entries === right.entries && left.headSeq === right.headSeq && left.headHash === right.headHash
    && left.blobs === right.blobs && left.blobBytes === right.blobBytes
}

function exactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}

async function main(): Promise<void> {
  const [operation, source, destination] = process.argv.slice(2)
  if (operation === "export" && source && destination) {
    console.log(JSON.stringify(await exportJournalSnapshot(source, destination)))
    return
  }
  if (operation === "verify" && source && !destination) {
    console.log(JSON.stringify(await verifyJournalSnapshot(source)))
    return
  }
  throw new Error("Usage: pilot-journal-snapshot.ts export SOURCE_ROOT DESTINATION_ROOT | verify SNAPSHOT_ROOT")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
