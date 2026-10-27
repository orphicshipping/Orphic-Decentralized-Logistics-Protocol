import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { Foundation } from "../foundation/foundation"
import { isFoundationError } from "../foundation/canonical"
import { Journal } from "../foundation/journal"
import { bootstrapHuron, LOCAL, profileClock } from "../foundation/qualification"

/**
 * Local restore rehearsal. Remote custody stays open until a destination is approved.
 */

export const REMOTE_CUSTODY_REQUEST = {
  action: "Approve one backup destination, its operator, retention, encryption, and the data scope that may leave this workspace.",
  resource: "A named object store or database backup target already permitted for this ledger. No improvised host.",
  data: "Journal checkpoint, referenced blobs, and the policy facade. Secrets stay in their approved store.",
  cost: "No new spend is requested by this rehearsal. Destination fees, if any, need a separate approval.",
  approval: "policy-owner",
} as const

export function localRestoreRehearsal(repoRoot: string) {
  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "closure-source-"))
  const restoredRoot = fs.mkdtempSync(path.join(os.tmpdir(), "closure-restore-"))
  const sealedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "closure-sealed-"))
  const partialRoot = fs.mkdtempSync(path.join(os.tmpdir(), "closure-partial-"))
  try {
    const source = new Foundation({
      root: sourceRoot,
      facadePath: path.join(repoRoot, "governance/policy-owner.json"),
      repoRoot,
      clock: profileClock,
    })
    bootstrapHuron(source)
    const captured = source.intake({
      token: LOCAL.tokens.ada,
      title: "closure local rehearsal",
      bytes: Buffer.from("closure-local-rehearsal"),
      mediaType: "text/plain",
      acquisitionId: "acq-closure-local",
      permitId: LOCAL.permits.spec,
    })
    const sourceHashes = source.journal.read().map((event) => event.hash)
    const started = process.hrtime.bigint()
    const restored = source.restoreTo(LOCAL.tokens.ada, restoredRoot)
    const recoveryNanoseconds = Number(process.hrtime.bigint() - started)
    const restoredHashes = restored.journal.read().map((event) => event.hash)
    const missing = sourceHashes.filter((hash) => !restoredHashes.includes(hash))
    restored.identify(LOCAL.tokens.ada)
    let expiredRightRefused = false
    try {
      restored.query({ token: LOCAL.tokens.expired, text: "closure" })
    } catch (error) {
      expiredRightRefused = isFoundationError(error) && error.code === "forbidden"
    }
    const sealed = source.restoreTo(LOCAL.tokens.ada, sealedRoot, "")
    const seal = sealed.sealStatus()
    let sealedReadRefused = false
    try {
      sealed.query({ token: LOCAL.tokens.ada, text: "closure" })
    } catch (error) {
      sealedReadRefused = isFoundationError(error) && error.code === "policy-owner-unavailable"
    }
    fs.mkdirSync(partialRoot, { recursive: true })
    fs.copyFileSync(path.join(sourceRoot, "journal.jsonl"), path.join(partialRoot, "journal.jsonl"))
    let partialBlobMissing = false
    try {
      new Journal(partialRoot).getBlob(captured.hash)
    } catch (error) {
      partialBlobMissing = isFoundationError(error) && error.code === "blob-missing"
    }
    const corruptRoot = fs.mkdtempSync(path.join(os.tmpdir(), "closure-corrupt-"))
    fs.copyFileSync(path.join(sourceRoot, "journal.jsonl"), path.join(corruptRoot, "journal.jsonl"))
    const original = fs.readFileSync(path.join(corruptRoot, "journal.jsonl"), "utf8")
    const hashAt = original.indexOf('"hash":"')
    const digit = hashAt + 8
    const flipped = `${original.slice(0, digit)}${original[digit] === "a" ? "b" : "a"}${original.slice(digit + 1)}`
    fs.writeFileSync(path.join(corruptRoot, "journal.jsonl"), flipped)
    let corruptRefused = false
    try {
      new Journal(corruptRoot).read()
    } catch (error) {
      corruptRefused = isFoundationError(error) && (error.code === "journal-hash" || error.code === "journal-torn")
    }
    fs.rmSync(corruptRoot, { recursive: true, force: true })
    return {
      environment: "local" as const,
      remoteCustody: "blocked" as const,
      remoteRequest: REMOTE_CUSTODY_REQUEST,
      sourceEvents: sourceHashes.length,
      recoveredEvents: sourceHashes.length - missing.length,
      lostEvents: missing.length,
      recoveryNanoseconds,
      recoveryMilliseconds: recoveryNanoseconds / 1e6,
      expiredRightRefused,
      missingFacadeSealed: seal.sealed === true && seal.reason === "policy-owner-unavailable",
      sealedReadRefused,
      partialCopyDoesNotInventBlob: partialBlobMissing,
      corruptJournalRefused: corruptRefused,
      fallbackToSourceArtifacts: false as const,
      threshold: null,
      rpoOutcome: "not-evaluable" as const,
      rtoOutcome: "not-evaluable" as const,
      label: missing.length === 0 && expiredRightRefused && seal.sealed && sealedReadRefused && partialBlobMissing && corruptRefused
        ? "implemented and demonstrated"
        : "failed",
    }
  } finally {
    fs.rmSync(sourceRoot, { recursive: true, force: true })
    fs.rmSync(restoredRoot, { recursive: true, force: true })
    fs.rmSync(sealedRoot, { recursive: true, force: true })
    fs.rmSync(partialRoot, { recursive: true, force: true })
  }
}
