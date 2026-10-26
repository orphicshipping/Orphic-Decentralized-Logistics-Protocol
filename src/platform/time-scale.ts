import { FoundationError, hashCanonical } from "../foundation/canonical"

/**
 * Leap seconds from the verified USNO tai-utc.dat, which ends at 2017-01-01 with TAI−UTC = 37.
 * The USNO announcement of record says no leap second is introduced at the end of December 2026,
 * so that offset holds through 2027-01-01T00:00:00Z inclusive. Later instants are out of coverage.
 * UT1 and TDB still have no series. GPS time = TAI − 19 s. That relation is not Galileo System Time.
 */

export const LEAP_AUTHORITY = {
  tableFile: "evidence/spatial-pins/tai-utc.dat",
  tableSha256: "3524e1ae34d67e858873a89e59983bbc5bd100221da898e796c1b36036a310c3",
  announcementFile: "evidence/spatial-pins/usno-leap-second-announcement.html",
  announcementSha256: "3cd1c85b58a7d5dcf4c86ec68775ced36c29e8df27d15bfec61c4ef884beac9a",
  statement: "NO leap second will be introduced at the end of December 2026.",
} as const

export const LEAP_TABLE = {
  id: "leap-seconds.pinned.v1",
  coverageThrough: "2027-01-01T00:00:00Z",
  steps: [
    ["1972-01-01", 10],
    ["1972-07-01", 11],
    ["1973-01-01", 12],
    ["1974-01-01", 13],
    ["1975-01-01", 14],
    ["1976-01-01", 15],
    ["1977-01-01", 16],
    ["1978-01-01", 17],
    ["1979-01-01", 18],
    ["1980-01-01", 19],
    ["1981-07-01", 20],
    ["1982-07-01", 21],
    ["1983-07-01", 22],
    ["1985-07-01", 23],
    ["1988-01-01", 24],
    ["1990-01-01", 25],
    ["1991-01-01", 26],
    ["1992-07-01", 27],
    ["1993-07-01", 28],
    ["1994-07-01", 29],
    ["1996-01-01", 30],
    ["1997-07-01", 31],
    ["1999-01-01", 32],
    ["2006-01-01", 33],
    ["2009-01-01", 34],
    ["2012-07-01", 35],
    ["2015-07-01", 36],
    ["2017-01-01", 37],
  ] as const,
} as const

export const LEAP_TABLE_DIGEST = hashCanonical(LEAP_TABLE)

export type TimeScale = "UTC" | "TAI" | "TT" | "UT1" | "TDB" | "GPS" | "GST" | "UNKNOWN"

export type TimeStamp = {
  contract: "time.stamp.v1"
  scale: TimeScale
  encoding: string
  fraction: string | null
  taiMinusUtc: number | null
  gpsMinusUtc: number | null
  coverage: "in-coverage" | "out-of-coverage" | "unresolved" | "refused"
  reason: string | null
  lineage: readonly string[]
}

const COVERAGE_END = Date.parse(LEAP_TABLE.coverageThrough)

export function retainUtc(encoding: string, fraction: string | null = null): TimeStamp {
  if (fraction != null && !/^\d+$/.test(fraction)) {
    throw new FoundationError("time-fraction", "A fractional second is retained as digits, not a binary date.")
  }
  const leap = encoding.endsWith("T23:59:60Z")
  const comparable = leap ? encoding.replace("T23:59:60Z", "T23:59:59Z") : encoding
  const millis = Date.parse(comparable)
  if (Number.isNaN(millis)) {
    return unresolved(encoding, fraction, "The UTC encoding was retained and not resolved.")
  }
  if (millis > COVERAGE_END) {
    return {
      ...unresolved(encoding, fraction, "The pinned leap-second announcement does not cover this instant."),
      coverage: "out-of-coverage",
    }
  }
  const day = encoding.slice(0, 10)
  let offset = 0
  let covered = false
  for (const [effective, value] of LEAP_TABLE.steps) {
    if (effective <= day) {
      offset = value
      covered = true
    }
  }
  if (!covered || day < "1972-01-01") {
    return { ...unresolved(encoding, fraction, "Before the pinned table."), coverage: "out-of-coverage" }
  }
  return {
    contract: "time.stamp.v1",
    scale: "UTC",
    encoding,
    fraction,
    taiMinusUtc: offset,
    gpsMinusUtc: offset - 19,
    coverage: "in-coverage",
    reason: null,
    lineage: [LEAP_TABLE.id, LEAP_AUTHORITY.announcementFile],
  }
}

export function convertDefined(from: TimeStamp, to: TimeScale): TimeStamp {
  if (from.scale === "GPS" && to === "GST") {
    throw new FoundationError(
      "time-scale",
      "GPS nominal time and Galileo System Time are not interchangeable labels. No GST−GPS bulletin is pinned.",
    )
  }
  if (to === "UT1" || from.scale === "UT1") {
    throw new FoundationError("time-scale", "UT1 needs a pinned UT1−UTC series. Missing Earth orientation is not zero.")
  }
  if (to === "TDB" || from.scale === "TDB") {
    throw new FoundationError(
      "time-scale",
      "The pinned SOFA source is not built, so iauDtdb is not executed. A hand-rolled series is not substituted.",
    )
  }
  if (from.coverage !== "in-coverage" || from.taiMinusUtc == null) {
    throw new FoundationError("time-scale", "The source instant is outside the pinned time coverage.")
  }
  if ((from.scale === "TAI" && to === "TT") || (from.scale === "TT" && to === "TAI")) {
    return {
      ...from,
      scale: to,
      encoding: `${to} from ${from.encoding}`,
      lineage: [...from.lineage, "tt-tai.32.184s"],
      reason: "TT = TAI + 32.184 s exactly. This does not create UT1.",
    }
  }
  throw new FoundationError("time-scale", `No pinned conversion from ${from.scale} to ${to}.`)
}

export function resolveGpsWeek(week: number, tow: string, era: number | null): TimeStamp {
  if (!/^\d+(\.\d+)?$/.test(tow)) {
    throw new FoundationError("time-fraction", "GPS time of week keeps its decimal encoding.")
  }
  if (era == null || week < 0 || week > 1023) {
    return {
      contract: "time.stamp.v1",
      scale: "GPS",
      encoding: `week:${week} tow:${tow}`,
      fraction: tow.includes(".") ? tow.split(".")[1] ?? null : null,
      taiMinusUtc: null,
      gpsMinusUtc: null,
      coverage: "unresolved",
      reason: "A 10-bit GPS week needs an era. Rollover is not guessed.",
      lineage: [],
    }
  }
  return {
    contract: "time.stamp.v1",
    scale: "GPS",
    encoding: `era:${era} week:${week} tow:${tow}`,
    fraction: tow.includes(".") ? tow.split(".")[1] ?? null : null,
    taiMinusUtc: null,
    gpsMinusUtc: null,
    coverage: "in-coverage",
    reason: "Week era was supplied. This does not convert GPS time into Galileo System Time.",
    lineage: ["gps-week-era.v1"],
  }
}

function unresolved(encoding: string, fraction: string | null, reason: string): TimeStamp {
  return {
    contract: "time.stamp.v1",
    scale: "UTC",
    encoding,
    fraction,
    taiMinusUtc: null,
    gpsMinusUtc: null,
    coverage: "unresolved",
    reason,
    lineage: [LEAP_TABLE.id],
  }
}
