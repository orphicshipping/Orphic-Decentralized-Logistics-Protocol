import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { FoundationError, sha256 } from "../src/foundation/canonical"
import type { Assertion } from "../src/foundation/types"
import { LOCAL, bootstrapHuron } from "../src/foundation/qualification"
import { foundation } from "./support"

test("listing continues past the page and exact scan refuses above 1 MiB", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-index-"))
  const fx = foundation(root, { listingBound: 3, exactScanMaxBytes: 1_048_576 })
  bootstrapHuron(fx)
  const bytes = Buffer.from("title: Scale fixture\ngrade: SCALE\npolymer: polyethylene\n", "utf8")
  const intake = fx.intake({
    token: LOCAL.tokens.ada,
    documentId: "src-scale",
    title: "Scale fixture",
    bytes,
    mediaType: "text/plain",
    acquisitionId: "acq-scale",
    permitId: LOCAL.permits.spec,
  })
  assert.equal(intake.hash, sha256(bytes))
  const count = 420
  const filler = "x".repeat(2400)
  for (let index = 0; index < count; index += 1) {
    const id = `asrt_scale_${index}`
    const assertion: Assertion = {
      id,
      workspaceId: LOCAL.workspace,
      documentId: intake.documentId,
      documentHash: intake.hash,
      subject: "grade:SCALE",
      predicate: "note",
      object: index === 7 ? `needle-grade ${filler}` : filler,
      uncertainty: "asserted",
      scope: "scale",
      nativeId: id,
      provenance: "scale",
      validAt: fx.now(),
      methodId: "method.polyethylene.field-extract.v1",
      runtimeId: "runtime.ncp.local.v1",
      resultId: "result-scale",
    }
    fx.recordParsed(LOCAL.tokens.ncp, assertion)
    fx.admit(LOCAL.tokens.ada, id)
  }
  assert.throws(
    () => fx.list({ token: LOCAL.tokens.ada, limit: 4 }),
    (error: unknown) => error instanceof FoundationError && error.code === "bounded-profile",
  )
  const seen: number[] = []
  let afterSeq = 0
  let guard = 0
  for (;;) {
    const page = fx.list({ token: LOCAL.tokens.ada, afterSeq, limit: 3 })
    assert.ok(page.records.length <= 3)
    for (const record of page.records) seen.push(record.seq)
    if (page.complete) break
    assert.ok(page.remaining > 0)
    afterSeq = page.resumeAfter
    guard += 1
    if (guard > 5000) assert.fail("listing did not continue to the end")
  }
  assert.ok(seen.length > 3)
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b))
  const cleo = fx.list({ token: LOCAL.tokens.cleo, limit: 3 })
  assert.equal(JSON.stringify(cleo).includes("needle-grade"), false)
  assert.throws(
    () => fx.exactScan(LOCAL.tokens.ada),
    (error: unknown) => error instanceof FoundationError && error.code === "exact-scan-cap",
  )
  const scanFile = path.join(root, "projection/exact-scan.json")
  assert.equal(fs.existsSync(scanFile), false)
  const status = JSON.parse(
    fs.readFileSync(path.join(root, "projection/exact-scan-status.json"), "utf8"),
  ) as { status: string }
  assert.equal(status.status, "cap-exceeded")
  fx.publishUntilCurrent(LOCAL.tokens.ada)
  const hit = fx.query({ token: LOCAL.tokens.ada, text: "needle-grade" })
  assert.equal(hit.hits.length, 1)
  assert.equal(hit.stale, false)
  const admitted = [...fx.fold().assertions.values()].filter((item) => item.status === "admitted")
  const projected = new Set(fx.committedRecords().map((record) => record.assertionId))
  for (const assertion of admitted) {
    if (assertion.workspaceId === LOCAL.workspace) assert.equal(projected.has(assertion.id), true)
  }
  fx.recordParsed(LOCAL.tokens.ncp, {
    ...admitted[0],
    id: "asrt_scale_late",
    nativeId: "asrt_scale_late",
    object: "late",
    predicate: "late",
  })
  fx.admit(LOCAL.tokens.ada, "asrt_scale_late")
  assert.throws(
    () => fx.query({ token: LOCAL.tokens.ada, text: "late" }),
    (error: unknown) => error instanceof FoundationError && error.code === "stale-index",
  )
  const rebuilt = fx.rebuildProjection(LOCAL.tokens.ada)
  assert.equal(rebuilt.journalSeq, fx.head().seq)
  assert.equal(rebuilt.generation > 1, true)
  assert.equal(fx.query({ token: LOCAL.tokens.ada, text: "needle-grade" }).hits.length, 1)
})
