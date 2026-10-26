import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { applyUt1, finalsCoverage, readFinals, readFinalsLine } from "../src/platform/eop"
import { planNationalGrid } from "../src/platform/grid-compatibility"
import { sourcePolicies } from "../src/platform/source-policy"
import { projInfoVersion, readSpatialBuild, tdbMinusTt } from "../src/platform/spatial-build"
import { retainUtc } from "../src/platform/time-scale"
import { repoRoot } from "./support"

test("a blank Earth-orientation field stays blank and a filled row keeps its flag", () => {
  const observed = finalsLine({
    "1-2": "26",
    "3-4": "10",
    "5-6": "22",
    "8-15": "61075.00",
    "17-17": "I",
    "19-27": "0.149159",
    "58-58": "I",
    "59-68": "-0.0428601",
  })
  const row = readFinalsLine(observed)
  assert.equal(row?.date, "2026-10-22")
  assert.equal(row?.ut1MinusUtc.presence, "observed")
  assert.equal(row?.ut1MinusUtc.value, -0.0428601)
  assert.equal(row?.lod.presence, "unavailable")
  assert.equal(row?.lod.value, null)
  const blank = readFinalsLine(finalsLine({ "1-2": "26", "3-4": "10", "5-6": "23", "8-15": "61076.00" }))
  assert.equal(blank?.ut1MinusUtc.presence, "unavailable")
  assert.equal(blank?.ut1MinusUtc.value, null)
  assert.throws(
    () => applyUt1(retainUtc("2026-10-23T00:00:00Z"), blank!),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
  const applied = applyUt1(retainUtc("2026-10-22T00:00:00Z"), row!)
  assert.equal(applied.ut1MinusUtc, -0.0428601)
  assert.equal(applied.blankFilled, false)
})

test("the verified finals snapshot keeps the announced UT1 coverage", () => {
  const file = path.join(repoRoot, "artifacts/spatial-dependencies/finals2000A.all")
  if (!fs.existsSync(file)) return
  const coverage = finalsCoverage(readFinals(fs.readFileSync(file, "utf8")))
  assert.equal(coverage.observedUt1Through, "2026-10-22")
  assert.equal(coverage.predictedUt1Through, "2027-10-29")
})

test("pinned grids are not executed and incompatible versions are refused", () => {
  const chain = planNationalGrid({
    grids: ["ca_nrc_CGG2013an83.tif", "ca_nrc_NAD83v70VG.tif"],
    targetRealization: "NAD83(CSRS)",
    ballpark: false,
  })
  assert.equal(chain.code, "grid-incompatible")
  assert.equal(chain.executed, false)
  const current = planNationalGrid({ grids: ["ca_nrc_HT2_2010v70.tif"], targetRealization: "NAD83(CSRS)v8", ballpark: false })
  assert.equal(current.code, "realization-not-supplied")
  const ballpark = planNationalGrid({ grids: ["ca_nrc_HT2_2010v70.tif"], targetRealization: "NAD83(CSRS)", ballpark: true })
  assert.equal(ballpark.code, "ballpark-refused")
  const single = planNationalGrid({
    grids: ["ca_nrc_HT2_2010v70.tif"],
    targetRealization: "NAD83(CSRS)",
    ballpark: false,
    repoRoot,
  })
  assert.equal(single.executed, false)
  const built = readSpatialBuild(repoRoot)
  assert.equal(single.code, built ? "operation-not-approved" : "proj-not-installed")
  assert.equal(single.projInstalled, Boolean(built))
})

test("a local SOFA build returns unqualified iauDtdb and PROJ reports 9.9.0", () => {
  if (!readSpatialBuild(repoRoot)) return
  const tdb = tdbMinusTt(repoRoot, { ttJd1: 2451545, ttJd2: 0, utFraction: 0.5, elongRad: 0, uKm: 0, vKm: 0 })
  assert.equal(tdb.model, "iauDtdb")
  assert.equal(tdb.geocentric, true)
  assert.equal(tdb.qualified, false)
  assert.ok(Math.abs(tdb.seconds) > 0 && Math.abs(tdb.seconds) < 0.003)
  assert.deepEqual(projInfoVersion(repoRoot), { version: "9.9.0", qualified: false })
})

test("source policy drafts do not appoint a reviewer or grant permission", () => {
  const policies = sourcePolicies()
  assert.equal(policies.length, 23)
  assert.equal(policies.every((item) => item.reviewer === null && item.grantsPermission === false), true)
  assert.equal(policies.every((item) => item.actions.commercialUse === "refused"), true)
  assert.equal(policies.find((item) => item.sourceId === "wb-pink-sheet")?.actions.redistribution, "unresolved")
  assert.equal(policies.find((item) => item.sourceId === "fmcsa-company-census")?.actions.redistribution, "refused")
})

function finalsLine(fields: Record<string, string>): string {
  const chars = Array.from({ length: 187 }, () => " ")
  for (const [range, value] of Object.entries(fields)) {
    const [start, end] = range.split("-").map(Number) as [number, number]
    const padded = value.padStart(end - start + 1, " ")
    for (let index = 0; index < padded.length; index += 1) chars[start - 1 + index] = padded[index] ?? " "
  }
  return chars.join("")
}
