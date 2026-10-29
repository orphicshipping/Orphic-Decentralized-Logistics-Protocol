import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { loadVerifiedFinals, selectEopDay, type EopDay } from "../src/platform/eop"
import { historicalGagp, loadArchivedGagp, QUOTED_GAGP_HEADER } from "../src/platform/ggto"
import { invokeIauDtdb, tdbMinusTt } from "../src/platform/spatial-build"
import { convertDefined, resolveGpsWeek, retainUtc } from "../src/platform/time-scale"
import { nativeSpatialTestRoot } from "./native-spatial-support"
import { repoRoot } from "./support"

test("iauDtdb refuses invalid declared TT inputs before native execution", () => {
  assert.throws(
    () => invokeIauDtdb(repoRoot, {
      timeScale: "TT",
      ttJd1: Number.NaN,
      ttJd2: 0,
      utFraction: 0.5,
      profile: "geocentric",
      observer: null,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "time-scale",
  )
  assert.throws(
    () => invokeIauDtdb(repoRoot, {
      timeScale: "TT",
      ttJd1: 2451545,
      ttJd2: 0,
      utFraction: 0.5,
      profile: "topocentric",
      observer: null,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "time-scale",
  )
})

test("native iauDtdb executes the geocentric model and independent SOFA reference", (context) => {
  const nativeRoot = nativeSpatialTestRoot(context, repoRoot)
  if (!nativeRoot) return
  const result = invokeIauDtdb(nativeRoot, {
    timeScale: "TT",
    ttJd1: 2451545,
    ttJd2: 0,
    utFraction: 0.5,
    profile: "geocentric",
    observer: null,
  })
  assert.equal(result.model, "iauDtdb")
  assert.equal(result.scope, "geocentric")
  assert.equal(result.qualified, false)
  assert.equal(result.leapPolicy, "separate")
  assert.ok(Math.abs(result.seconds) > 0 && Math.abs(result.seconds) < 0.003)
  const reference = tdbMinusTt(nativeRoot, { ttJd1: 2448939.5, ttJd2: 0.123, utFraction: 0.76543, elongRad: 5.0123, uKm: 5525.242, vKm: 3190 })
  assert.ok(Math.abs(reference.seconds - -0.1280368005936998991e-2) < 1e-15)
})

test("Earth-orientation selection keeps blanks, predictions and Bulletin B apart", () => {
  const observed = day("2026-10-20", "I", -0.04, "I", 0.1)
  const predicted = day("2026-10-23", "P", -0.05, "P", 0.2)
  const blank = day("2026-10-24", "I", null, "I", 0.1)
  const selected = selectEopDay([observed, predicted, blank], {
    date: "2026-10-20",
    observedOnly: true,
    requireUt1: true,
    requirePolarMotion: true,
  })
  assert.equal(selected.rotationExecuted, false)
  assert.equal(selected.bulletinBUsed, false)
  assert.equal(selected.units.ut1MinusUtc, "second")
  assert.equal(selected.day.dx.presence, "unavailable")
  assert.throws(
    () => selectEopDay([predicted], { date: "2026-10-23", observedOnly: true, requireUt1: true, requirePolarMotion: true }),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
  assert.throws(
    () => selectEopDay([blank], { date: "2026-10-24", observedOnly: false, requireUt1: true, requirePolarMotion: false }),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
  assert.throws(
    () => selectEopDay([observed], { date: "1990-01-01", observedOnly: false, requireUt1: false, requirePolarMotion: false }),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
  const retained = selectEopDay(loadVerifiedFinals(repoRoot), {
    date: "2026-10-20",
    observedOnly: false,
    requireUt1: true,
    requirePolarMotion: true,
  })
  assert.equal(retained.rotationExecuted, false)
  assert.equal(retained.day.ut1MinusUtc.value, -0.0401848)
  assert.equal(retained.day.dx.flag, "P")
  assert.equal(retained.bulletinBUsed, false)
  assert.equal(retained.day.bulletinB.ut1MinusUtc.value, null)
  assert.throws(
    () => selectEopDay(loadVerifiedFinals(repoRoot), {
      date: "2026-10-20",
      observedOnly: true,
      requireUt1: true,
      requirePolarMotion: true,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
})

test("the quoted Galileo header is historical and is not a current GPS conversion", () => {
  const atEpoch = historicalGagp({ mode: "historical-fixture", header: QUOTED_GAGP_HEADER, dtSeconds: 0 })
  const later = historicalGagp({ mode: "historical-fixture", header: QUOTED_GAGP_HEADER, dtSeconds: 3600 })
  assert.equal(atEpoch.direction, "GAL-minus-GPS")
  assert.equal(atEpoch.referenceWeek, 2307)
  assert.equal(atEpoch.operational, false)
  assert.equal(atEpoch.validityInterval, null)
  assert.ok(Math.abs(atEpoch.correctionSeconds - 4.8312358558e-9) < 1e-18)
  assert.ok(Math.abs(later.correctionSeconds - (4.8312358558e-9 + -2.664535259e-15 * 3600)) < 1e-18)
  assert.throws(
    () => historicalGagp({ mode: "current", header: QUOTED_GAGP_HEADER, dtSeconds: 0 }),
    (error: unknown) => isFoundationError(error) && error.code === "ggto",
  )
  const archived = loadArchivedGagp(repoRoot, { mode: "historical-fixture", dtSeconds: 3600 })
  assert.equal(archived.a0Text, "4.8312358558E-09")
  assert.equal(archived.referenceWeek, 2307)
  assert.equal(archived.satelliteId, null)
  assert.ok(Math.abs(archived.correctionSeconds - 4.8216435288676e-9) < 1e-18)
  assert.throws(
    () => loadArchivedGagp(repoRoot, { mode: "current", dtSeconds: 0 }),
    (error: unknown) => isFoundationError(error) && error.code === "ggto",
  )
  const gps = resolveGpsWeek(1, "10.25", 1)
  assert.throws(() => convertDefined(gps, "GST"), (error: unknown) => isFoundationError(error) && error.code === "time-scale")
  assert.equal(retainUtc("2017-01-01T00:00:00Z").coverage, "in-coverage")
})

function day(date: string, utFlag: "I" | "P", ut1: number | null, pmFlag: "I" | "P", pm: number): EopDay {
  const quantity = (flag: "I" | "P", value: number | null) => ({
    presence: value == null ? "unavailable" as const : flag === "I" ? "observed" as const : "predicted" as const,
    value,
    error: value == null ? null : 0.001,
    flag: value == null ? flag : flag,
  })
  return {
    date,
    mjd: 0,
    polarMotionX: quantity(pmFlag, pm),
    polarMotionY: quantity(pmFlag, pm),
    ut1MinusUtc: quantity(utFlag, ut1),
    lod: { presence: "unavailable", value: null, error: null, flag: null },
    dx: { presence: "unavailable", value: null, error: null, flag: null },
    dy: { presence: "unavailable", value: null, error: null, flag: null },
    bulletinB: {
      polarMotionX: { presence: "unavailable", value: null, error: null, flag: null },
      polarMotionY: { presence: "unavailable", value: null, error: null, flag: null },
      ut1MinusUtc: { presence: "unavailable", value: null, error: null, flag: null },
      dx: { presence: "unavailable", value: null, error: null, flag: null },
      dy: { presence: "unavailable", value: null, error: null, flag: null },
    },
  }
}
