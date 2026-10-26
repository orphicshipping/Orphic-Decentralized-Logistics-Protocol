import assert from "node:assert/strict"
import test from "node:test"

import { notationIdentity } from "../src/architecture/admission"
import { ADMISSION_PART, PARTS, partsFor } from "../src/architecture/map"
import { walkPath } from "../src/architecture/path"
import { evaluateUse } from "../src/architecture/rights"
import { ACTIVITIES, CYCLE, RULES } from "../src/architecture/vocabulary"
import { INVENTORY } from "../src/platform/inventory"

test("the skeleton keeps the whole map", () => {
  assert.equal(PARTS.length, 63)
  assert.equal(new Set(PARTS.map((part) => part.id)).size, 63)
  assert.equal(ADMISSION_PART.standing, "BOUNDED")
  assert.equal(CYCLE.length, 9)
  assert.equal(CYCLE.at(-2), "act")
  assert.equal(CYCLE.at(-1), "observe")
  assert.equal(RULES.length, 7)
  for (const activity of ACTIVITIES) {
    assert.ok(partsFor(activity.id).length > 0, activity.id)
  }
  for (const id of ["gat", "mcp", "notation-kernel", "feed-api", "samsara-gps", "boreas"]) {
    assert.equal(PARTS.find((part) => part.id === id)?.standing, "ABSENT")
  }
  assert.equal(PARTS.some((part) => part.standing === "PRESENT" && /postgres|cesium|rust/i.test(part.title + part.mustNot)), false)
})

test("rights and admission stop promotion", () => {
  assert.equal(evaluateUse("yahoo-hg", "INGEST", "INTERNAL").decision, "DENIED")
  assert.equal(evaluateUse("fmcsa-company-census", "INGEST", "INTERNAL").decision, "ALLOWED")
  assert.equal(evaluateUse("fmcsa-company-census", "REDISTRIBUTE", "INTERNAL").decision, "DENIED")
  assert.equal(evaluateUse("eia-weekly-diesel", "INGEST", "CUSTOMER").decision, "DENIED")
  assert.equal(evaluateUse("fmcsa-company-census", "ADMIT", "INTERNAL").decision, "DENIED")
  assert.equal(evaluateUse("fmcsa-company-census", "ADMIT", "INTERNAL").decision, "DENIED")
  assert.throws(() => notationIdentity({ admitted: false, recordId: "cand-example" }))
})

test("the path stops at admission and does not consume a fixture admit", () => {
  const report = walkPath({ portfolioCandidates: 72, portfolioAdmitted: 0, localFixtureAdmitted: 14 })
  assert.equal(report.stoppedAt, "admission")
  assert.equal(report.production, "NO-GO")
  assert.equal(report.stages.find((stage) => stage.id === "admission")?.state, "REFUSED")
  assert.equal(report.stages.find((stage) => stage.id === "release")?.state, "NOT_REACHED")
  assert.equal(report.localFixtureAdmitted, 14)
  const broken = walkPath({ portfolioCandidates: 1, portfolioAdmitted: 1, localFixtureAdmitted: 0 })
  assert.equal(broken.stages.find((stage) => stage.id === "candidate-build")?.state, "DESIGN_FAILURE")
  assert.equal(INVENTORY.length, 23)
})
