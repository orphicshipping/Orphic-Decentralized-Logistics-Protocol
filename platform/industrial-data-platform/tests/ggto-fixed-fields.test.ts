import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { parseGagpHeader, QUOTED_GAGP_HEADER } from "../src/platform/ggto"

function field(header: string, start: number, end: number, value: string): string {
  assert.ok(value.length <= end - start)
  return header.slice(0, start) + value.padStart(end - start, " ") + header.slice(end)
}

function rejected(header: string, dtSeconds = 0): void {
  assert.throws(
    () => parseGagpHeader(header, dtSeconds),
    (error: unknown) => isFoundationError(error) && error.code === "ggto",
  )
}

test("the retained historical GAGP header keeps its original coefficients and non-operational status", () => {
  const result = parseGagpHeader(QUOTED_GAGP_HEADER, 3600)
  assert.equal(result.referenceTow, 0)
  assert.equal(result.referenceWeek, 2307)
  assert.equal(result.a0Text, "4.8312358558E-09")
  assert.equal(result.a1Text, "-2.664535259E-15")
  assert.ok(Math.abs(result.correctionSeconds - 4.8216435288676e-9) < 1e-18)
  assert.equal(result.direction, "GAL-minus-GPS")
  assert.equal(result.operational, false)
  assert.equal(result.validityInterval, null)
  assert.equal(result.uncertaintySeconds, null)
  assert.equal(parseGagpHeader(QUOTED_GAGP_HEADER.replaceAll("E-", "D-"), 0).a0Seconds, result.a0Seconds)
})

test("absent fixed-width reference TOW and week are rejected instead of becoming zero", () => {
  rejected(field(QUOTED_GAGP_HEADER, 38, 45, ""))
  rejected(field(QUOTED_GAGP_HEADER, 45, 50, ""))
  rejected(field(field(QUOTED_GAGP_HEADER, 38, 45, ""), 45, 50, ""))
})

test("reference fields accept integer syntax only", () => {
  for (const value of ["1.5", "1e2", "0x10", "NaN", "1 2", "1_000"]) {
    rejected(field(QUOTED_GAGP_HEADER, 38, 45, value))
    rejected(field(QUOTED_GAGP_HEADER, 45, 50, value))
  }
})

test("reference TOW stays inside its week and continuous reference week is nonnegative", () => {
  for (const value of ["-1", "604800", "9999999"]) rejected(field(QUOTED_GAGP_HEADER, 38, 45, value))
  for (const value of ["-1", "-9999"]) rejected(field(QUOTED_GAGP_HEADER, 45, 50, value))
  assert.equal(parseGagpHeader(field(QUOTED_GAGP_HEADER, 38, 45, "604799"), 0).referenceTow, 604799)
  assert.equal(parseGagpHeader(field(QUOTED_GAGP_HEADER, 45, 50, "0"), 0).referenceWeek, 0)
  assert.equal(parseGagpHeader(field(QUOTED_GAGP_HEADER, 45, 50, "65535"), 0).referenceWeek, 65535)
  assert.equal(parseGagpHeader(field(QUOTED_GAGP_HEADER, 45, 50, "+2307"), 0).referenceWeek, 2307)
})

test("finite coefficients and time offsets cannot produce a nonfinite correction", () => {
  rejected(field(QUOTED_GAGP_HEADER, 22, 38, "1E+300"), 1e20)
  rejected(field(QUOTED_GAGP_HEADER, 22, 38, "-1E+300"), 1e20)
  rejected(field(field(QUOTED_GAGP_HEADER, 5, 22, "1E+308"), 22, 38, "1E+308"), 1)
})

test("missing coefficients and nonfinite offsets remain rejected", () => {
  rejected(field(QUOTED_GAGP_HEADER, 5, 22, ""))
  rejected(field(QUOTED_GAGP_HEADER, 22, 38, ""))
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) rejected(QUOTED_GAGP_HEADER, value)
})
