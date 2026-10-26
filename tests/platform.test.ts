import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { FoundationError } from "../src/foundation/canonical"
import { parseCensus, parseCftc, parseEiaDiesel, parsePinkSheet } from "../src/platform/adapters"
import { INVENTORY, PROGRAM_OF_21, eligibleSources } from "../src/platform/inventory"
import { PORTFOLIO, provisionPortfolio, qualifyPortfolio, qualifySource } from "../src/platform/pipeline"
import type { Fetched } from "../src/platform/transport"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { censusJson, fixtureBodies } from "./source-fixtures"
import { foundation, repoRoot } from "./support"

test("the tracked denominator is the whole inventory", () => {
  assert.equal(PROGRAM_OF_21.length, 21)
  assert.equal(INVENTORY.length, 23)
  assert.deepEqual(
    eligibleSources().map((source) => source.id),
    ["fmcsa-company-census", "eia-weekly-diesel", "wb-pink-sheet", "cftc-cot"],
  )
  assert.equal(INVENTORY.filter((source) => source.status === "blocked").length, 19)
  assert.equal(sourceBlocked("fmcsa-qcmobile").includes("different source"), true)
  assert.equal(sourceBlocked("sec-edgar").includes("contact"), true)
  assert.equal(sourceBlocked("yahoo-hg").includes("Permission"), true)
  assert.equal(sourceBlocked("samsara-vehicle-gps").includes("token"), true)
})

test("eligible sources qualify without admitting, and blocked sources are not fetched", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-portfolio-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  const calls: string[] = []
  const bodies = fixtureBodies()
  const transport = async (sourceId: string): Promise<Fetched> => {
    calls.push(sourceId)
    const body = bodies.get(sourceId)
    if (!body) throw new Error(`blocked or unknown source was fetched: ${sourceId}`)
    return { body, contentType: "application/octet-stream", lastModified: null, status: 200 }
  }
  const report = await qualifyPortfolio(fx, transport)
  assert.equal(report.denominator, 23)
  assert.equal(report.programOf21, 21)
  assert.equal(report.production, "NO-GO")
  assert.deepEqual(calls.filter((id, index) => calls.indexOf(id) === index).sort(), [
    "cftc-cot",
    "eia-weekly-diesel",
    "fmcsa-company-census",
    "wb-pink-sheet",
  ])
  for (const id of ["yahoo-hg", "sec-edgar", "samsara-vehicle-gps", "fmcsa-qcmobile"]) {
    assert.equal(calls.includes(id), false)
    assert.equal(report.runs.find((run) => run.id === id)?.acquisition, "blocked")
  }
  const census = report.runs.find((run) => run.id === "fmcsa-company-census")
  assert.equal(census?.acquisition, "qualified")
  assert.equal(census?.repeat, "existing")
  assert.equal(census?.admission, "UNADMITTED")
  assert.equal(census?.retrieval, "indexed")
  assert.equal(census?.candidateCount, 1)
  assert.equal(
    [...fx.fold().assertions.values()].some((item) => item.workspaceId === PORTFOLIO.workspace),
    false,
  )
  const outsider = fx.searchCandidates(LOCAL.tokens.cleo, "80806")
  assert.equal(outsider.hits.length, 0)
  const inside = fx.searchCandidates(PORTFOLIO.token, "80806")
  assert.equal(inside.standing, "UNADMITTED")
  assert.equal(inside.hits.length, 1)
  assert.equal(inside.hits[0]?.sourceTruthClaimed, false)
  const changed = await qualifySource(fx, "fmcsa-company-census", async () => ({
    body: Buffer.from(censusJson("OTHER NAME"), "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  assert.equal(changed.acquisition, "qualified")
  assert.equal(
    [...fx.fold().acquisitions.values()].filter((item) => item.sourceId === "fmcsa-company-census").length,
    2,
  )
  assert.equal(
    [...fx.fold().acquisitions.values()].some((item) => item.relation === "CHANGED_OBSERVATION"),
    true,
  )
  assert.equal(fx.searchCandidates(PORTFOLIO.token, "80806").hits.length, 2)
  fx.publishUntilCurrent(LOCAL.tokens.ada)
  assert.equal(fx.assess(LOCAL.tokens.ada, "current").decision, "unresolved")
})

test("malformed census input is quarantined and empty input is not a carrier denial", async () => {
  assert.throws(
    () => parseCensus(Buffer.from(JSON.stringify([{ ...JSON.parse(censusJson("A NAME"))[0], extra: "no" }]), "utf8")),
    (error: unknown) => error instanceof FoundationError && error.code === "quarantine",
  )
  const empty = parseCensus(Buffer.from("[]", "utf8"))
  assert.equal(empty.outcome, "NOT_RETURNED")
  assert.equal(empty.records.length, 0)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-quarantine-"))
  const fx = foundation(root)
  provisionPortfolio(fx)
  const quarantined = await qualifySource(fx, "fmcsa-company-census", async () => ({
    body: Buffer.from("not-json", "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  assert.equal(quarantined.parsing, "quarantined")
  assert.equal(quarantined.retention, "retained")
  assert.equal(fx.fold().candidates.size, 0)
  assert.equal(fx.fold().quarantines.size, 1)
})

test("workbook parsers keep the declared window and units", () => {
  const eia = parseEiaDiesel(fixtureBodies().get("eia-weekly-diesel")!)
  assert.deepEqual(
    eia.records.map((record) => record.clocks.validTime),
    ["2026-08-17", "2026-08-24", "2026-08-31"],
  )
  assert.equal(eia.records[0]?.native.price.unit, "USD per gallon")
  const pink = parsePinkSheet(fixtureBodies().get("wb-pink-sheet")!)
  assert.equal(pink.records.length, 64)
  assert.equal(pink.records.at(-1)?.clocks.validTime, "2026-08")
  assert.equal(pink.records.some((record) => record.clocks.validTime === "2026-09"), false)
  const missing = pink.records.find((record) => record.recordKey === "wb:copper:2024-01")
  assert.equal(missing?.native.price.presence, "MISSING_MARKER")
  const cftc = parseCftc(fixtureBodies().get("cftc-cot")!)
  assert.equal(cftc.records.length, 2)
  assert.equal(cftc.records[0]?.native.openInterest.unit, "contracts")
})

function sourceBlocked(id: string): string {
  return INVENTORY.find((source) => source.id === id)?.blocker ?? ""
}
