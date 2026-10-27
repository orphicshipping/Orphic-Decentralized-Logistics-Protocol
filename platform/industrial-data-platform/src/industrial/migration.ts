import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { sha256 } from "../foundation/canonical"

/**
 * Versioned journal mirror. The append-only journal stays the writer.
 * A rehearsal database is not a cutover and not a second authority.
 */

export const MIGRATION_VERSION = "0001"
export const MIGRATION_SCHEMA = "closure_rehearsal"

export const MIGRATION_SQL = `
CREATE SCHEMA IF NOT EXISTS ${MIGRATION_SCHEMA};
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.journal_event (
  seq bigint PRIMARY KEY,
  prev_hash text NOT NULL,
  event_hash text NOT NULL UNIQUE,
  recorded_at text NOT NULL,
  event_type text NOT NULL,
  line_sha256 text NOT NULL,
  source_line text NOT NULL,
  body jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.blob_object (
  digest text PRIMARY KEY,
  byte_length bigint NOT NULL,
  verified boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.blob_reference (
  event_hash text NOT NULL REFERENCES ${MIGRATION_SCHEMA}.journal_event(event_hash),
  digest text NOT NULL,
  PRIMARY KEY (event_hash, digest)
);
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.publication (
  event_hash text PRIMARY KEY REFERENCES ${MIGRATION_SCHEMA}.journal_event(event_hash),
  published boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.migration_checkpoint (
  id integer PRIMARY KEY CHECK (id = 1),
  source_head_hash text NOT NULL,
  source_seq bigint NOT NULL,
  status text NOT NULL
);
CREATE TABLE IF NOT EXISTS ${MIGRATION_SCHEMA}.quarantine (
  line_no integer PRIMARY KEY,
  reason text NOT NULL,
  line_sha256 text NOT NULL
);
`

export type PlannedEvent = {
  seq: number
  prev: string
  hash: string
  at: string
  type: string
  lineSha256: string
  sourceLine: string
  body: Record<string, unknown>
  blobDigests: string[]
}

export type ImportPlan = {
  version: typeof MIGRATION_VERSION
  rows: PlannedEvent[]
  quarantined: { lineNo: number; reason: string; lineSha256: string }[]
  conflicts: { seq: number; hashes: string[] }[]
  checkpoint: { headHash: string; seq: number } | null
  identity: "journal-event-hash-and-source-line"
  recomputedCanonicalIdentity: false
}

export function planJournalImport(lines: string[]): ImportPlan {
  const rows: PlannedEvent[] = []
  const quarantined: ImportPlan["quarantined"] = []
  const bySeq = new Map<number, string[]>()
  lines.forEach((sourceLine, index) => {
    const lineNo = index + 1
    const lineSha256 = sha256(Buffer.from(sourceLine, "utf8"))
    let parsed: unknown
    try {
      parsed = JSON.parse(sourceLine)
    } catch {
      quarantined.push({ lineNo, reason: "corrupt-json", lineSha256 })
      return
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      quarantined.push({ lineNo, reason: "unmappable-record", lineSha256 })
      return
    }
    const event = parsed as Record<string, unknown>
    if (
      typeof event.seq !== "number" ||
      typeof event.prev !== "string" ||
      typeof event.hash !== "string" ||
      typeof event.at !== "string" ||
      typeof event.type !== "string" ||
      !event.body ||
      typeof event.body !== "object"
    ) {
      quarantined.push({ lineNo, reason: "unmappable-record", lineSha256 })
      return
    }
    const hashes = bySeq.get(event.seq) ?? []
    hashes.push(event.hash)
    bySeq.set(event.seq, hashes)
    rows.push({
      seq: event.seq,
      prev: event.prev,
      hash: event.hash,
      at: event.at,
      type: event.type,
      lineSha256,
      sourceLine,
      body: event.body as Record<string, unknown>,
      blobDigests: blobDigests(event.type, event.body as Record<string, unknown>),
    })
  })
  const conflicts = [...bySeq.entries()]
    .filter(([, hashes]) => new Set(hashes).size > 1)
    .map(([seq, hashes]) => ({ seq, hashes }))
  const last = rows.length ? rows[rows.length - 1] : null
  return {
    version: MIGRATION_VERSION,
    rows: conflicts.length ? [] : rows,
    quarantined,
    conflicts,
    checkpoint: last && conflicts.length === 0 ? { headHash: last.hash, seq: last.seq } : null,
    identity: "journal-event-hash-and-source-line",
    recomputedCanonicalIdentity: false,
  }
}

function blobDigests(type: string, body: Record<string, unknown>): string[] {
  const found: string[] = []
  const add = (value: unknown) => {
    if (typeof value === "string" && /^[0-9a-f]{64}$/.test(value)) found.push(value)
  }
  if (type === "source.captured" || type === "source.refused") {
    const document = body.document
    if (document && typeof document === "object") add((document as { hash?: unknown }).hash)
  }
  if (type === "checkpoint.sealed") add(body.hash)
  add(body.blobDigest)
  return [...new Set(found)]
}

export type MigrationRehearsal = {
  executed: boolean
  outcome: "demonstrated" | "not-executed" | "failed"
  environment: "local" | "unconfigured"
  version: typeof MIGRATION_VERSION
  authoritative: "append-only-journal"
  cutover: "not-authorized"
  secondAuthoritativeJournal: false
  reason?: string
  idempotentReimport?: boolean
  interruptionRolledBack?: boolean
  publicationBlockedWithoutBlob?: boolean
  revisionConflictPreservedPrior?: boolean
  reconciliation?: {
    byEventHash: boolean
    bySourceLine: boolean
    rowCountAloneSufficient: false
    quarantined: number
    imported: number
  }
  rollback?: "DROP SCHEMA closure_rehearsal CASCADE"
  rollbackConfirmed?: boolean
}

export function rehearseJournalMigration(input: {
  lines: string[]
  blobs: { digest: string; bytes: Buffer }[]
}): MigrationRehearsal {
  const plan = planJournalImport(input.lines)
  if (plan.conflicts.length) {
    return {
      executed: false,
      outcome: "failed",
      environment: "local",
      version: MIGRATION_VERSION,
      authoritative: "append-only-journal",
      cutover: "not-authorized",
      secondAuthoritativeJournal: false,
      reason: "revision-conflict",
    }
  }
  const url = process.env.CLOSURE_PG_URL
  if (url && binary("psql")) return runAgainst(url, plan, input.blobs, "local")
  if (url) return migrationNotExecuted()
  const server = startIsolatedServer()
  if (!server) return migrationNotExecuted()
  try {
    return runAgainst(server.url, plan, input.blobs, "local")
  } finally {
    server.stop()
  }
}

function migrationNotExecuted(): MigrationRehearsal {
  return {
    executed: false,
    outcome: "not-executed",
    environment: "unconfigured",
    version: MIGRATION_VERSION,
    authoritative: "append-only-journal",
    cutover: "not-authorized",
    secondAuthoritativeJournal: false,
    reason: "postgresql-client-absent",
  }
}

function runAgainst(
  url: string,
  plan: ImportPlan,
  blobs: { digest: string; bytes: Buffer }[],
  environment: "local",
): MigrationRehearsal {
  const base = {
    version: MIGRATION_VERSION as typeof MIGRATION_VERSION,
    authoritative: "append-only-journal" as const,
    cutover: "not-authorized" as const,
    secondAuthoritativeJournal: false as const,
    environment,
    rollback: "DROP SCHEMA closure_rehearsal CASCADE" as const,
  }
  try {
    psql(url, `DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE;\n${MIGRATION_SQL}`)
    psql(url, insertSql(plan, blobs))
    const first = countEvents(url)
    psql(url, insertSql(plan, blobs))
    const second = countEvents(url)
    const rolled = interruption(url)
    const blocked = publication(url, plan)
    const conflict = revisionConflict(url, plan)
    const reconciliation = reconcile(url, plan)
    psql(url, `DROP SCHEMA IF EXISTS ${MIGRATION_SCHEMA} CASCADE;`)
    const gone = psql(url, `SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = '${MIGRATION_SCHEMA}';`) === "0"
    const ok = first === plan.rows.length && second === first && rolled && blocked && conflict && reconciliation.byEventHash && reconciliation.bySourceLine && gone
    return {
      ...base,
      executed: true,
      outcome: ok ? "demonstrated" : "failed",
      idempotentReimport: first === second && first === plan.rows.length,
      interruptionRolledBack: rolled,
      publicationBlockedWithoutBlob: blocked,
      revisionConflictPreservedPrior: conflict,
      reconciliation,
      rollbackConfirmed: gone,
      reason: ok ? undefined : "rehearsal-check-failed",
    }
  } catch (error) {
    return {
      ...base,
      executed: true,
      outcome: "failed",
      reason: error instanceof Error ? error.message.split("\n")[0] : "postgresql-error",
    }
  }
}

function insertSql(plan: ImportPlan, blobs: { digest: string; bytes: Buffer }[]): string {
  const statements: string[] = ["BEGIN;"]
  for (const blob of blobs) {
    const verified = sha256(blob.bytes) === blob.digest
    statements.push(
      `INSERT INTO ${MIGRATION_SCHEMA}.blob_object (digest, byte_length, verified) VALUES (${q(blob.digest)}, ${blob.bytes.byteLength}, ${verified ? "true" : "false"}) ON CONFLICT (digest) DO NOTHING;`,
    )
  }
  for (const row of plan.rows) {
    statements.push(
      `INSERT INTO ${MIGRATION_SCHEMA}.journal_event (seq, prev_hash, event_hash, recorded_at, event_type, line_sha256, source_line, body) VALUES (${row.seq}, ${q(row.prev)}, ${q(row.hash)}, ${q(row.at)}, ${q(row.type)}, ${q(row.lineSha256)}, ${q(row.sourceLine)}, ${q(JSON.stringify(row.body))}::jsonb) ON CONFLICT (event_hash) DO NOTHING;`,
    )
    for (const digest of row.blobDigests) {
      statements.push(
        `INSERT INTO ${MIGRATION_SCHEMA}.blob_reference (event_hash, digest) SELECT ${q(row.hash)}, ${q(digest)} WHERE EXISTS (SELECT 1 FROM ${MIGRATION_SCHEMA}.journal_event WHERE event_hash = ${q(row.hash)}) ON CONFLICT DO NOTHING;`,
      )
    }
  }
  for (const item of plan.quarantined) {
    statements.push(
      `INSERT INTO ${MIGRATION_SCHEMA}.quarantine (line_no, reason, line_sha256) VALUES (${item.lineNo}, ${q(item.reason)}, ${q(item.lineSha256)}) ON CONFLICT (line_no) DO NOTHING;`,
    )
  }
  if (plan.checkpoint) {
    statements.push(
      `INSERT INTO ${MIGRATION_SCHEMA}.migration_checkpoint (id, source_head_hash, source_seq, status) VALUES (1, ${q(plan.checkpoint.headHash)}, ${plan.checkpoint.seq}, 'imported') ON CONFLICT (id) DO UPDATE SET source_head_hash = EXCLUDED.source_head_hash, source_seq = EXCLUDED.source_seq, status = EXCLUDED.status WHERE ${MIGRATION_SCHEMA}.migration_checkpoint.source_head_hash = EXCLUDED.source_head_hash;`,
    )
  }
  statements.push("COMMIT;")
  return statements.join("\n")
}

function interruption(url: string): boolean {
  const before = countEvents(url)
  psql(
    url,
    `BEGIN; INSERT INTO ${MIGRATION_SCHEMA}.journal_event (seq, prev_hash, event_hash, recorded_at, event_type, line_sha256, source_line, body) VALUES (900001, '', 'interrupted', 't', 'interrupted', 'interrupted', 'interrupted', '{}'::jsonb); ROLLBACK;`,
  )
  const ghost = psql(url, `SELECT COUNT(*) FROM ${MIGRATION_SCHEMA}.journal_event WHERE event_hash = 'interrupted';`)
  return countEvents(url) === before && ghost === "0"
}

function publication(url: string, plan: ImportPlan): boolean {
  const statements = ["BEGIN;"]
  for (const row of plan.rows) {
    const digestList = row.blobDigests.map((digest) => q(digest)).join(", ")
    const ready = row.blobDigests.length
      ? `NOT EXISTS (SELECT 1 FROM unnest(ARRAY[${digestList}]::text[]) AS required(digest) WHERE NOT EXISTS (SELECT 1 FROM ${MIGRATION_SCHEMA}.blob_object blob WHERE blob.digest = required.digest AND blob.verified))`
      : "true"
    statements.push(
      `INSERT INTO ${MIGRATION_SCHEMA}.publication (event_hash, published) SELECT ${q(row.hash)}, true WHERE ${ready} ON CONFLICT DO NOTHING;`,
    )
  }
  statements.push("COMMIT;")
  psql(url, statements.join("\n"))
  for (const row of plan.rows) {
    const published = psql(url, `SELECT COUNT(*) FROM ${MIGRATION_SCHEMA}.publication WHERE event_hash = ${q(row.hash)};`) === "1"
    const missing = row.blobDigests.some((digest) => psql(url, `SELECT COUNT(*) FROM ${MIGRATION_SCHEMA}.blob_object WHERE digest = ${q(digest)} AND verified;`) !== "1")
    if (missing && published) return false
    if (!missing && !published) return false
  }
  return true
}

function revisionConflict(url: string, plan: ImportPlan): boolean {
  const row = plan.rows[0]
  if (!row) return true
  const before = countEvents(url)
  const changed = row.sourceLine.replace(row.hash, "f".repeat(64))
  const result = psql(
    url,
    `BEGIN; INSERT INTO ${MIGRATION_SCHEMA}.journal_event (seq, prev_hash, event_hash, recorded_at, event_type, line_sha256, source_line, body) VALUES (${row.seq}, ${q(row.prev)}, ${q("f".repeat(64))}, ${q(row.at)}, ${q(row.type)}, ${q(sha256(Buffer.from(changed)))}, ${q(changed)}, '{}'::jsonb); COMMIT;`,
    true,
  )
  return result === null && countEvents(url) === before
}

function reconcile(url: string, plan: ImportPlan): NonNullable<MigrationRehearsal["reconciliation"]> {
  let byEventHash = true
  let bySourceLine = true
  for (const row of plan.rows) {
    const storedHash = psql(url, `SELECT event_hash FROM ${MIGRATION_SCHEMA}.journal_event WHERE seq = ${row.seq};`)
    const storedLine = psql(url, `SELECT source_line FROM ${MIGRATION_SCHEMA}.journal_event WHERE seq = ${row.seq};`)
    if (storedHash !== row.hash) byEventHash = false
    if (storedLine !== row.sourceLine || sha256(Buffer.from(storedLine ?? "", "utf8")) !== row.lineSha256) bySourceLine = false
  }
  const imported = countEvents(url)
  const quarantined = Number(psql(url, `SELECT COUNT(*) FROM ${MIGRATION_SCHEMA}.quarantine;`))
  return {
    byEventHash: byEventHash && imported === plan.rows.length,
    bySourceLine,
    rowCountAloneSufficient: false,
    quarantined,
    imported,
  }
}

function countEvents(url: string): number {
  return Number(psql(url, `SELECT COUNT(*) FROM ${MIGRATION_SCHEMA}.journal_event;`))
}

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function psql(url: string, sql: string, allowFailure = false): string | null {
  const child = spawnSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"], {
    input: sql,
    encoding: "utf8",
  })
  if (child.status !== 0) {
    if (allowFailure) return null
    throw new Error((child.stderr || child.stdout || "psql failed").trim())
  }
  return child.stdout.trim()
}

function startIsolatedServer(): { url: string; stop: () => void } | null {
  const initdb = binary("initdb")
  const pgctl = binary("pg_ctl")
  const psqlBin = binary("psql")
  if (!initdb || !pgctl || !psqlBin) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "closure-pg-"))
  const init = spawnSync(initdb, ["-D", dir, "--username=closure", "--auth=trust", "--no-locale"], { encoding: "utf8" })
  if (init.status !== 0) {
    fs.rmSync(dir, { recursive: true, force: true })
    return null
  }
  const port = "55432"
  const start = spawnSync(pgctl, ["-D", dir, "-l", path.join(dir, "server.log"), "-w", "-o", `-p ${port} -k ${dir} -c listen_addresses=`, "start"], { encoding: "utf8" })
  if (start.status !== 0) {
    fs.rmSync(dir, { recursive: true, force: true })
    return null
  }
  const url = `postgresql://closure@/postgres?host=${dir}&port=${port}`
  return {
    url,
    stop() {
      spawnSync(pgctl, ["-D", dir, "-m", "immediate", "stop"], { encoding: "utf8" })
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

function binary(name: string): string | null {
  const candidates = [`/usr/lib/postgresql/16/bin/${name}`, `/usr/bin/${name}`]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}
