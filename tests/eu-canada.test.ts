import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { assertScaleKept, corroborate, dataStamp } from "../src/platform/data-stamp"
import { catalogIsOutsideInventory, EU_CANADA_CATALOG } from "../src/platform/eu-canada-catalog"
import { loadE27Archive } from "../src/platform/ggto"
import { INVENTORY } from "../src/platform/inventory"
import { convertDefined, resolveGpsWeek } from "../src/platform/time-scale"
import { repoRoot } from "./support"

test("the October 2026 E27 record keeps satellite attribution and stays ineligible", () => {
  const record = loadE27Archive(repoRoot)
  assert.equal(record.satellite, "E27")
  assert.equal(record.family, "IFNV")
  assert.equal(record.referenceScale, "Galileo")
  assert.equal(record.tTmSeconds, -41300)
  assert.ok(Math.abs(record.a0Seconds - -1.280568540096e-9) < 1e-18)
  assert.ok(Math.abs(record.a1SecondsPerSecond - -8.437694987151e-15) < 1e-24)
  assert.equal(record.a2SecondsPerSecondSquared, 0)
  assert.equal(record.uncertaintySeconds, null)
  assert.equal(record.validityInterval, null)
  assert.equal(record.eligibleForConversion, false)
  assert.equal(record.serviceMetricIsRecordUncertainty, false)
  const gps = resolveGpsWeek(1, "10", 1)
  assert.throws(() => convertDefined(gps, "GST"), (error: unknown) => isFoundationError(error) && error.code === "time-scale")
})

test("data stamps keep GPS time and do not treat a mirror as a second sensor", () => {
  const stamps = dataStamp({
    phenomenon: { value: "2026-10-20T23:00:00", scale: "GPS" },
    publication: { value: "2026-10-25T23:29:06Z", scale: "UTC" },
    receipt: { value: "2026-10-25T23:29:06.974076Z", scale: "UTC" },
  })
  const phenomenon = stamps.find((item) => item.role === "phenomenon")!
  assert.equal(phenomenon.scale, "GPS")
  assert.equal(stamps.find((item) => item.role === "ledger")?.presence, "unknown")
  assert.doesNotThrow(() => assertScaleKept(phenomenon, "GPS"))
  assert.throws(() => assertScaleKept(phenomenon, "UTC"), (error: unknown) => isFoundationError(error) && error.code === "time-scale")
  const mirror = corroborate({ sensorId: "GOES-East", acquisitionId: "2026-10-25T23:10:00Z", distributors: ["ECCC", "NOAA"] })
  assert.equal(mirror.independent, false)
  assert.equal(INVENTORY.length, 23)
  assert.equal(catalogIsOutsideInventory(INVENTORY.map((item) => item.id)), true)
  assert.equal(EU_CANADA_CATALOG.find((item) => item.id === "eccc-geomet-goes")?.independentOf, "goes")
})
