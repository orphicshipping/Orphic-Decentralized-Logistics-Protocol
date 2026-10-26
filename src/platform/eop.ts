import fs from "node:fs"
import path from "node:path"

import { FoundationError, sha256 } from "../foundation/canonical"
import { loadSpatialPins } from "./spatial-artifacts"
import type { TimeStamp } from "./time-scale"

/**
 * Field layout from the pinned readme.finals2000A.
 * A blank column is unavailable. It is not zero.
 * This parser does not build a celestial rotation and does not load SPICE or SOFA.
 */

export type EopPresence = "observed" | "predicted" | "unavailable"

export type EopQuantity = {
  presence: EopPresence
  value: number | null
  error: number | null
  flag: "I" | "P" | null
}

export type EopDay = {
  date: string
  mjd: number
  polarMotionX: EopQuantity
  polarMotionY: EopQuantity
  ut1MinusUtc: EopQuantity
  lod: EopQuantity
  dx: EopQuantity
  dy: EopQuantity
  bulletinB: {
    polarMotionX: EopQuantity
    polarMotionY: EopQuantity
    ut1MinusUtc: EopQuantity
    dx: EopQuantity
    dy: EopQuantity
  }
}

export function readFinalsLine(line: string): EopDay | null {
  if (line.length < 78) return null
  const mjdText = cols(line, 8, 15).trim()
  if (!mjdText) return null
  const mjd = Number(mjdText)
  const yy = Number(cols(line, 1, 2))
  const month = Number(cols(line, 3, 4))
  const day = Number(cols(line, 5, 6))
  if (!Number.isFinite(mjd) || !Number.isFinite(yy) || !Number.isFinite(month) || !Number.isFinite(day)) return null
  const year = yy + (mjd <= 51543 ? 1900 : 2000)
  return {
    date: `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`,
    mjd,
    polarMotionX: quantity(cols(line, 17, 17), cols(line, 19, 27), cols(line, 28, 36)),
    polarMotionY: quantity(cols(line, 17, 17), cols(line, 38, 46), cols(line, 47, 55)),
    ut1MinusUtc: quantity(cols(line, 58, 58), cols(line, 59, 68), cols(line, 69, 78)),
    lod: unflagged(cols(line, 80, 86), cols(line, 87, 93)),
    dx: quantity(cols(line, 96, 96), cols(line, 98, 106), cols(line, 107, 115)),
    dy: quantity(cols(line, 96, 96), cols(line, 117, 125), cols(line, 126, 134)),
    bulletinB: line.length >= 185
      ? {
          polarMotionX: unflagged(cols(line, 135, 144), ""),
          polarMotionY: unflagged(cols(line, 145, 154), ""),
          ut1MinusUtc: unflagged(cols(line, 155, 165), ""),
          dx: unflagged(cols(line, 166, 175), ""),
          dy: unflagged(cols(line, 176, 185), ""),
        }
      : blankBulletinB(),
  }
}

export function readFinals(text: string): EopDay[] {
  const days: EopDay[] = []
  for (const line of text.split(/\r?\n/)) {
    const day = readFinalsLine(line)
    if (day) days.push(day)
  }
  return days
}

export function finalsCoverage(days: readonly EopDay[]) {
  let observedUt1Through: string | null = null
  let predictedUt1Through: string | null = null
  for (const day of days) {
    if (day.ut1MinusUtc.presence === "observed") observedUt1Through = day.date
    if (day.ut1MinusUtc.presence === "predicted") predictedUt1Through = day.date
  }
  return { observedUt1Through, predictedUt1Through }
}

export function applyUt1(utc: TimeStamp, day: EopDay): {
  scale: "UT1"
  date: string
  ut1MinusUtc: number
  presence: "observed" | "predicted"
  blankFilled: false
  navigational: false
} {
  if (utc.scale !== "UTC" || utc.coverage !== "in-coverage") {
    throw new FoundationError("eop", "UT1 is applied only to a UTC instant inside the leap-second coverage.")
  }
  if (!utc.encoding.startsWith(day.date)) {
    throw new FoundationError("eop", "The Earth-orientation row is for a different UTC day.")
  }
  if (day.ut1MinusUtc.presence === "unavailable" || day.ut1MinusUtc.value == null) {
    throw new FoundationError("eop", "UT1−UTC is blank on this row. The blank is not zero.")
  }
  return {
    scale: "UT1",
    date: day.date,
    ut1MinusUtc: day.ut1MinusUtc.value,
    presence: day.ut1MinusUtc.presence,
    blankFilled: false,
    navigational: false,
  }
}

export function loadVerifiedFinals(repoRoot: string): EopDay[] {
  const pin = loadSpatialPins(path.join(repoRoot, "tools/fetch_spatial_dependencies.py")).find((item) => item.file === "finals2000A.all")
  const file = [
    path.join(repoRoot, "wls-scientific-assets-08/eop/finals2000A.all"),
    path.join(repoRoot, "artifacts/spatial-dependencies/finals2000A.all"),
  ].find((candidate) => fs.existsSync(candidate))
  if (!pin || !file) {
    throw new FoundationError("eop", "The retained finals2000A.all snapshot is not in this checkout.")
  }
  const bytes = fs.readFileSync(file)
  if (bytes.byteLength !== pin.bytes || sha256(bytes) !== pin.sha256) {
    throw new FoundationError("eop", "The finals2000A.all bytes do not match the pin. They were not parsed.")
  }
  return readFinals(bytes.toString("utf8"))
}

export function selectEopDay(days: readonly EopDay[], input: {
  date: string
  observedOnly: boolean
  requireUt1: boolean
  requirePolarMotion: boolean
}): {
  day: EopDay
  units: { ut1MinusUtc: "second"; polarMotion: "arcsecond"; lod: "millisecond"; nutation: "milliarcsecond" }
  bulletin: "A"
  bulletinBUsed: false
  rotationExecuted: false
} {
  const day = days.find((item) => item.date === input.date)
  if (!day) throw new FoundationError("eop", "The requested UTC day is outside this Earth-orientation snapshot.")
  const predicted = [day.polarMotionX, day.polarMotionY, day.ut1MinusUtc, day.dx, day.dy].some(
    (field) => field.flag === "P" && field.value != null,
  )
  if (input.observedOnly && predicted) {
    throw new FoundationError("eop", "A populated Bulletin A field flagged P was refused. Missing optional fields are not rejected.")
  }
  if (input.requireUt1 && (day.ut1MinusUtc.presence === "unavailable" || day.ut1MinusUtc.value == null)) {
    throw new FoundationError("eop", "UT1−UTC is blank. The blank is not zero.")
  }
  if (input.requirePolarMotion && (day.polarMotionX.presence === "unavailable" || day.polarMotionY.presence === "unavailable")) {
    throw new FoundationError("eop", "Polar motion is blank. The blank is not zero.")
  }
  return {
    day,
    units: { ut1MinusUtc: "second", polarMotion: "arcsecond", lod: "millisecond", nutation: "milliarcsecond" },
    bulletin: "A",
    bulletinBUsed: false,
    rotationExecuted: false,
  }
}

function cols(line: string, start: number, end: number): string {
  return line.slice(start - 1, end)
}

function blankBulletinB(): EopDay["bulletinB"] {
  const blank = { presence: "unavailable" as const, value: null, error: null, flag: null }
  return { polarMotionX: blank, polarMotionY: blank, ut1MinusUtc: blank, dx: blank, dy: blank }
}

function quantity(flagRaw: string, valueRaw: string, errorRaw: string): EopQuantity {
  const flag = flagRaw === "I" || flagRaw === "P" ? flagRaw : null
  const value = numberOrNull(valueRaw)
  const error = numberOrNull(errorRaw)
  if (!flag || value == null) return { presence: "unavailable", value: null, error, flag }
  return { presence: flag === "I" ? "observed" : "predicted", value, error, flag }
}

function unflagged(valueRaw: string, errorRaw: string): EopQuantity {
  const value = numberOrNull(valueRaw)
  const error = numberOrNull(errorRaw)
  if (value == null) return { presence: "unavailable", value: null, error, flag: null }
  return { presence: "observed", value, error, flag: null }
}

function numberOrNull(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}
