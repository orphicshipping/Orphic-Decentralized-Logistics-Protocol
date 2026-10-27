import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { FoundationError } from "../src/foundation/canonical"
import { ENABLED_PROFILE } from "../src/foundation/owners"
import { LOCAL, preparePolyethylene, runEngineeringQualification } from "../src/foundation/qualification"
import { foundation, repoRoot } from "./support"

test("polyethylene path, two-client review, and owner holds", () => {
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "huron-qual-"))
  const trace = runEngineeringQualification({ repoRoot, workRoot })
  const failed = trace.stages.filter((stage) => !stage.ok)
  assert.deepEqual(
    failed,
    [],
    failed.map((stage) => `${stage.id}: ${JSON.stringify(stage.detail)}`).join("\n"),
  )
  assert.deepEqual(
    trace.stages.map((stage) => stage.id),
    [
      "permitted-source-bytes",
      "unpermitted-source-refused",
      "parsed-assertions",
      "ledger-admission",
      "indexed-query",
      "evidence-drilldown",
      "adapter-boundaries",
      "governing-decision",
      "index-parity-and-rebuild",
      "interrupted-publication",
      "revocation",
      "retained-release",
      "restore",
      "two-client-review",
      "owner-holds",
    ],
  )
  assert.equal(trace.production, "NO-GO")
})

test("reopen keeps the attempt and rerun does not admit or refresh pins", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-rerun-"))
  const fx = foundation(root)
  preparePolyethylene(fx)
  const result = [...fx.fold().results.values()][0]
  const before = fs.readFileSync(path.join(repoRoot, ENABLED_PROFILE.methodFile))
  const reopened = fx.reopen(LOCAL.tokens.ncp, result.resultId)
  assert.equal(reopened.reopened, true)
  assert.equal(reopened.attemptId, result.attemptId)
  const rerun = fx.rerun(LOCAL.tokens.ncp, result.resultId)
  assert.notEqual(rerun.attemptId, result.attemptId)
  assert.notEqual(rerun.resultId, result.resultId)
  assert.equal(rerun.reopened, false)
  for (const assertionId of rerun.assertionIds) {
    assert.equal(fx.fold().assertions.get(assertionId)?.status, "parsed")
  }
  const blocked = fs.readFileSync(path.join(repoRoot, "owners/retrieval/semantic-dependency.json"))
  assert.throws(
    () =>
      fx.execute({
        token: LOCAL.tokens.ncp,
        profileId: "profile.semantic-retrieval",
        documentId: result.documentId,
      }),
    (error: unknown) => error instanceof FoundationError && error.code === "hold",
  )
  assert.equal(
    fs.readFileSync(path.join(repoRoot, "owners/retrieval/semantic-dependency.json")).equals(blocked),
    true,
  )
  assert.equal(fs.readFileSync(path.join(repoRoot, ENABLED_PROFILE.methodFile)).equals(before), true)
})

test("a tampered journal fails closed", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-tamper-"))
  const fx = foundation(root)
  preparePolyethylene(fx)
  const file = path.join(root, "journal.jsonl")
  const text = fs.readFileSync(file, "utf8")
  fs.writeFileSync(file, text.replace("policy", "policY"))
  assert.throws(() => foundation(root).head(), (error: unknown) => {
    return error instanceof FoundationError && (error.code === "journal-hash" || error.code === "journal-torn")
  })
})
