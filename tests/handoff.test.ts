import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { LIMITS } from "../src/foundation/canonical"
import { evaluateGates, inspectHandoff } from "../src/foundation/handoff"
import { repoRoot } from "./support"

test("seams, governance, and the 12-input evidence set agree", () => {
  const inspection = inspectHandoff(repoRoot)
  assert.deepEqual(inspection.problems, [], inspection.problems.join("\n"))
  assert.equal(inspection.ok, true)
  const protectedDir = fs.readdirSync(path.join(repoRoot, "fixtures/protected"))
  assert.equal(protectedDir.length, 12)
  assert.equal(fs.existsSync(path.join(repoRoot, "fixtures/unprotected/draft-note.txt")), true)
  assert.equal(LIMITS.listingBound, 10_000)
  assert.equal(LIMITS.exactScanMaxBytes, 1_048_576)
  const gates = evaluateGates(repoRoot)
  assert.equal(gates.production, "NO-GO")
  assert.equal(gates.gates.some((gate) => gate.audience === "production" && gate.met), false)
  assert.equal(
    gates.gates.find((gate) => gate.id === "handoff.evidence-count")?.met,
    true,
  )
})
