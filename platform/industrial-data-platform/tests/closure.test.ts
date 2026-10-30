import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { closureBrief, SIBLING_ROWS } from "../src/industrial/closure"
import { localRestoreRehearsal } from "../src/industrial/custody-rehearsal"
import { planJournalImport, rehearseJournalMigration } from "../src/industrial/migration"
import { acceptanceCriteria, assertOperatingContract, operatingContract } from "../src/industrial/operating-contract"
import { authorizeProfile, realSourceAdmission } from "../src/industrial/production-boundary"
import { criteriaStillUnresolved, measureCriteria } from "../src/industrial/workload"
import { V8_GATE } from "../src/industrial/v8-gate"
import { Journal } from "../src/foundation/journal"
import { isFoundationError } from "../src/foundation/canonical"
import { loadE27Archive } from "../src/platform/ggto"
import { loadPinnedRecords, parseCrinexHeader } from "../src/platform/recorded-observation"
import { basicC2t06a } from "../src/platform/spatial-build"
import { nativeSpatialTestRoot } from "./native-spatial-support"
import { repoRoot } from "./support"

test("the closure map keeps the four siblings outside this tree", () => {
  const brief = closureBrief(repoRoot)
  assert.equal(brief.production, "NO-GO")
  assert.equal(brief.ci.hostedRun, null)
  assert.equal(brief.ci.ncpPullRequest251Used, false)
  assert.equal(brief.ci.workflowDispatch, false)
  assert.equal(SIBLING_ROWS.filter((item) => item.integrated).length, 0)
  assert.equal(SIBLING_ROWS.find((item) => item.name === "Kernel")?.remote, null)
  assert.equal(SIBLING_ROWS.find((item) => item.name === "Ecosystem")?.writesEnabled, false)
  assert.equal(SIBLING_ROWS.find((item) => item.name === "God's Eye View")?.cesiumEngine, false)
  assert.equal(V8_GATE.artifactObtained, false)
  assert.equal(V8_GATE.operationApproved, false)
  assert.equal(V8_GATE.probe.projCdnHasV8, false)
  assert.equal(brief.crosswalk.every((item) => item.competingAuthority === false), true)
})

test("a production profile refuses fixture tokens and a draft does not admit a real source", () => {
  const now = "2026-10-24T22:00:00.000Z"
  const fixture = authorizeProfile({
    profile: "local-development",
    token: "local.ada",
    assurance: "local-development",
    expiresAt: "2027-12-31T00:00:00.000Z",
    now,
    sessionWorkspaceId: "ws-huron-south",
    requestedWorkspaceId: "ws-huron-south",
    clientSuppliedRole: "admission-authority",
  })
  assert.equal(fixture.accepted, true)
  assert.equal(fixture.clientRoleIgnored, true)
  const production = authorizeProfile({
    profile: "production",
    token: "local.ada",
    assurance: "local-development",
    expiresAt: "2027-12-31T00:00:00.000Z",
    now,
    sessionWorkspaceId: "ws-huron-south",
    requestedWorkspaceId: "ws-huron-south",
  })
  assert.equal(production.accepted, false)
  assert.equal(production.code, "fixture-token-refused")
  const missing = authorizeProfile({
    profile: "production",
    token: "someone-else",
    assurance: "production",
    expiresAt: "2027-12-31T00:00:00.000Z",
    now,
    sessionWorkspaceId: "ws-a",
    requestedWorkspaceId: "ws-a",
  })
  assert.equal(missing.code, "idp-absent")
  const otherWorkspace = authorizeProfile({
    profile: "local-development",
    token: "local.ada",
    assurance: "local-development",
    expiresAt: "2027-12-31T00:00:00.000Z",
    now,
    sessionWorkspaceId: "ws-huron-south",
    requestedWorkspaceId: "ws-other",
  })
  assert.equal(otherWorkspace.code, "tenant-mismatch")
  assert.equal(realSourceAdmission({ policyStatus: "draft", reviewer: null, appointedBy: null }).code, "policy-not-reviewed")
  assert.equal(realSourceAdmission({ policyStatus: "reviewed", reviewer: "worker", appointedBy: "worker" }).code, "self-appointed-reviewer")
  assert.equal(realSourceAdmission({ policyStatus: "reviewed", reviewer: "named", appointedBy: "authorized-reviewer" }).decision, "REFUSED")
  assert.equal(fixture.accepted && realSourceAdmission({ policyStatus: "draft", reviewer: null, appointedBy: null }).decision === "REFUSED", true)
})

test("the fifteen criteria keep null thresholds after a local sample", () => {
  const contract = operatingContract()
  assertOperatingContract(contract)
  const measured = measureCriteria({ revision: "test", node: process.version })
  assert.equal(criteriaStillUnresolved(acceptanceCriteria()), true)
  assert.equal(measured.rows.length, 15)
  assert.equal(measured.rows.some((row) => row.outcome === "met" || row.value !== null || row.threshold !== null), false)
  assert.equal(measured.rows.find((row) => row.id === "operating-cost")?.outcome, "not-executed")
  assert.equal(measured.rows.find((row) => row.id === "positional-uncertainty")?.outcome, "not-executed")
  assert.equal(measured.rows.find((row) => row.id === "event-rate")?.outcome, "not-evaluable")
  assert.ok((measured.rows.find((row) => row.id === "event-rate")?.result ?? 0) > 0)
})

test("recorded public observations keep GPS time and do not treat a header position as control", () => {
  const records = loadPinnedRecords(repoRoot)
  assert.equal(records.acht.marker, "ACHT")
  assert.equal(records.acht.timeScale, "GPS")
  assert.equal(records.acht.approximatePositionIsControl, false)
  assert.equal(records.acht.hatanakaExpanded, false)
  assert.equal(records.acor.marker, "ACOR")
  assert.equal(records.acor.markerNumber, "13434M001")
  assert.equal(records.acor.timeScale, "GPS")
  assert.equal(records.ssc.frame, "ETRF2020")
  assert.equal(records.ssc.epoch, "2020.0")
  assert.equal(records.acorReference.covering.length, 1)
  assert.equal(records.acorReference.covering[0]?.solution, 7)
  assert.equal(records.acorReference.covering[0]?.domes, "13434M001")
  assert.equal(records.acorReference.comparableToApproximateHeader, false)
  assert.equal(records.attachedReceiver, false)
  assert.throws(
    () => parseCrinexHeader(`${"2026 10 20 23 0 0.0 UTC".padEnd(60, " ")}TIME OF FIRST OBS`),
    (error: unknown) => isFoundationError(error) && error.code === "observation",
  )
  const e27 = loadE27Archive(repoRoot)
  assert.equal(e27.eligibleForConversion, false)
  assert.equal(e27.uncertaintySeconds, null)
  assert.equal(e27.validityInterval, null)
})

test("the native basic celestial matrix stays unqualified without an independent checkpoint", (context) => {
  const nativeRoot = nativeSpatialTestRoot(context, repoRoot, { c2t: true })
  if (!nativeRoot) return
  const matrix = basicC2t06a(nativeRoot, {
    profile: "basic",
    frame: "GCRS",
    ttJd1: 2451545,
    ttJd2: 0,
    ut1Jd1: 2451545,
    ut1Jd2: 0,
    xpArcsec: 0.151351,
    ypArcsec: 0.318689,
    dxMas: null,
    dyMas: null,
  })
  assert.equal(matrix.qualified, false)
  assert.equal(matrix.teme, false)
  assert.equal(matrix.navigational, false)
  assert.equal(matrix.matrix.length, 3)
  assert.ok(matrix.matrix.every((row) => row.every((value) => Number.isFinite(value))))
})

test("journal migration keeps native lines and does not cut over", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "closure-journal-"))
  try {
    const journal = new Journal(root)
    const digest = journal.putBlob(Buffer.from("blob-bytes"))
    journal.append("note", { index: 1 }, "2026-10-24T22:00:00.000Z")
    journal.append("checkpoint.sealed", { hash: digest, checkpointId: "ckpt-closure" }, "2026-10-24T22:00:00.000Z")
    journal.append("note", { blobDigest: "ab".repeat(32) }, "2026-10-24T22:00:00.000Z")
    const lines = fs.readFileSync(path.join(root, "journal.jsonl"), "utf8").trimEnd().split("\n")
    lines.push("{")
    const conflicted = planJournalImport([lines[0], lines[0].replace(journal.read()[0].hash, "c".repeat(64))])
    assert.equal(conflicted.conflicts.length, 1)
    assert.equal(conflicted.rows.length, 0)
    const plan = planJournalImport(lines)
    assert.equal(plan.recomputedCanonicalIdentity, false)
    assert.equal(plan.quarantined.length, 1)
    assert.equal(plan.rows.length, 3)
    const rehearsal = rehearseJournalMigration({
      lines,
      blobs: [{ digest, bytes: Buffer.from("blob-bytes") }],
    })
    assert.equal(rehearsal.cutover, "not-authorized")
    assert.equal(rehearsal.secondAuthoritativeJournal, false)
    assert.equal(rehearsal.authoritative, "append-only-journal")
    if (rehearsal.outcome === "not-executed") {
      assert.equal(rehearsal.reason, "postgresql-client-absent")
    } else {
      assert.equal(rehearsal.outcome, "demonstrated", JSON.stringify(rehearsal))
      assert.equal(rehearsal.environment, "local")
      assert.equal(rehearsal.idempotentReimport, true)
      assert.equal(rehearsal.interruptionRolledBack, true)
      assert.equal(rehearsal.publicationBlockedWithoutBlob, true)
      assert.equal(rehearsal.revisionConflictPreservedPrior, true)
      assert.equal(rehearsal.reconciliation?.byEventHash, true)
      assert.equal(rehearsal.reconciliation?.bySourceLine, true)
      assert.equal(rehearsal.reconciliation?.rowCountAloneSufficient, false)
      assert.equal(rehearsal.reconciliation?.quarantined, 1)
      assert.equal(rehearsal.rollbackConfirmed, true)
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("a local restore is labeled local and remote custody stays open", () => {
  const rehearsal = localRestoreRehearsal(repoRoot)
  assert.equal(rehearsal.environment, "local")
  assert.equal(rehearsal.remoteCustody, "blocked")
  assert.equal(rehearsal.lostEvents, 0)
  assert.equal(rehearsal.expiredRightRefused, true)
  assert.equal(rehearsal.missingFacadeSealed, true)
  assert.equal(rehearsal.sealedReadRefused, true)
  assert.equal(rehearsal.partialCopyDoesNotInventBlob, true)
  assert.equal(rehearsal.corruptJournalRefused, true)
  assert.equal(rehearsal.fallbackToSourceArtifacts, false)
  assert.equal(rehearsal.threshold, null)
  assert.equal(rehearsal.rpoOutcome, "not-evaluable")
  assert.equal(rehearsal.rtoOutcome, "not-evaluable")
  assert.equal(rehearsal.label, "implemented and demonstrated")
})
