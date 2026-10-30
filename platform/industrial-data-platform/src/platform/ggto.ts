import { gunzipSync } from "node:zlib"
import fs from "node:fs"
import path from "node:path"

import { FoundationError, sha256 } from "../foundation/canonical"

/**
 * Archived IGS GAGP header. Slices are the package README's zero-based fields.
 * The record is historical. It is not a current correction or a validity interval.
 */

export const GAGP_GZIP = "wls-scientific-assets-08/ggto/BRDC00IGS_R_20240840000_01D_MN.rnx.gz"
export const GAGP_GZIP_SHA256 = "87fa896ac43d48504318b603d5d6b926c4e4790b11b1605a2a3c864de18617df"
export const GAGP_RNX_SHA256 = "4f31d446efc363ef7f1b3cea7c48cf0d26ddda2416c8ac092cb9fdddcc7f0c0a"
export const QUOTED_GAGP_HEADER = "GAGP  4.8312358558E-09-2.664535259E-15      0 2307          TIME SYSTEM CORR"

export type GagpRecord = {
  direction: "GAL-minus-GPS"
  a0Seconds: number
  a1SecondsPerSecond: number
  a0Text: string
  a1Text: string
  referenceTow: number
  referenceWeek: number
  correctionSeconds: number
  operational: false
  validityInterval: null
  sourceDay: "2024-03-24"
  satelliteId: null
  uncertaintySeconds: null
}

export function parseGagpHeader(header: string, dtSeconds: number): GagpRecord {
  if (!Number.isFinite(dtSeconds)) {
    throw new FoundationError("ggto", "The time offset from the reference epoch must be finite.")
  }
  if (header.slice(0, 4) !== "GAGP" || !header.slice(60, 80).startsWith("TIME SYSTEM CORR")) {
    throw new FoundationError("ggto", "The fixed-width header is not a GAGP time-system correction.")
  }
  const a0Text = header.slice(5, 22).trim()
  const a1Text = header.slice(22, 38).trim()
  const tow = referenceInteger(header.slice(38, 45), "reference time of week", 604799)
  // This five-column RINEX field is a continuous week, not a 10-bit broadcast week.
  const week = referenceInteger(header.slice(45, 50), "reference week", 99999)
  const a0 = scientific(a0Text)
  const a1 = scientific(a1Text)
  const correctionSeconds = a0 + a1 * dtSeconds
  if (!Number.isFinite(correctionSeconds)) {
    throw new FoundationError("ggto", "The historical correction is not finite for the supplied time offset.")
  }
  return {
    direction: "GAL-minus-GPS",
    a0Seconds: a0,
    a1SecondsPerSecond: a1,
    a0Text,
    a1Text,
    referenceTow: tow,
    referenceWeek: week,
    correctionSeconds,
    operational: false,
    validityInterval: null,
    sourceDay: "2024-03-24",
    satelliteId: null,
    uncertaintySeconds: null,
  }
}

export function historicalGagp(input: { mode: "historical-fixture" | "current"; header: string; dtSeconds: number }): GagpRecord {
  if (input.mode === "current") {
    throw new FoundationError("ggto", "The 24 March 2024 archived header is not a current Galileo–GPS correction.")
  }
  return parseGagpHeader(input.header, input.dtSeconds)
}

export function loadArchivedGagp(repoRoot: string, input: { mode: "historical-fixture" | "current"; dtSeconds: number }): GagpRecord {
  if (input.mode === "current") {
    throw new FoundationError("ggto", "The archived navigation file is not a current Galileo–GPS correction.")
  }
  const file = path.join(repoRoot, GAGP_GZIP)
  if (!fs.existsSync(file)) {
    throw new FoundationError("ggto", "The archived GAGP gzip is not in this checkout. It is not replaced with zero.")
  }
  const gzipBytes = fs.readFileSync(file)
  if (sha256(gzipBytes) !== GAGP_GZIP_SHA256) {
    throw new FoundationError("ggto", "The GAGP gzip does not match the package provenance hash.")
  }
  const rinex = gunzipSync(gzipBytes)
  if (sha256(rinex) !== GAGP_RNX_SHA256) {
    throw new FoundationError("ggto", "The decompressed RINEX does not match the package provenance hash.")
  }
  const lines = rinex.toString("utf8").split(/\r?\n/)
  const header = lines[82] ?? ""
  if (header !== QUOTED_GAGP_HEADER) {
    throw new FoundationError("ggto", "Line 83 is not the retained GAGP header.")
  }
  const record = parseGagpHeader(header, input.dtSeconds)
  if (record.a0Text !== "4.8312358558E-09" || record.a1Text !== "-2.664535259E-15" || record.referenceTow !== 0 || record.referenceWeek !== 2307) {
    throw new FoundationError("ggto", "The parsed coefficients do not match the retained header.")
  }
  return record
}

export function refuseInverseByNegation(): never {
  throw new FoundationError("ggto", "Negating the coefficients at another time is not the inverse of the GAL−GPS polynomial.")
}

export function resolveRawBroadcastWeek(week: number, era: number | null): never {
  if (!Number.isInteger(week) || week < 0 || week > 1023 || era == null) {
    throw new FoundationError("ggto", "A truncated broadcast week needs an era. It is not guessed from the archived RINEX week.")
  }
  throw new FoundationError("ggto", "This archived header is already a continuous GPS week. A raw broadcast week is not supplied.")
}

export const E27_GZIP = "e27-ggto-source/BRD400DLR_S_20262970000_01D_MN.rnx.gz"
export const E27_GZIP_SHA256 = "27171d0498494b87e0f4f081177f705881f8d9ab771f82dc4649d2c338bbeb36"
export const E27_RNX_SHA256 = "ea66f3141420e8ecf0c3f58c5ef3ab93e3d47a177140f98e310884c809902af5"

export type E27Record = {
  satellite: "E27"
  family: "IFNV"
  direction: "GAL-minus-GPS"
  referenceEpoch: "2026-10-25T00:00:00"
  referenceScale: "Galileo"
  tTmSeconds: number
  a0Seconds: number
  a1SecondsPerSecond: number
  a2SecondsPerSecondSquared: number
  uncertaintySeconds: null
  validityInterval: null
  eligibleForConversion: false
  serviceMetricIsRecordUncertainty: false
  fileDay: "2026-10-24"
}

export function loadE27Archive(repoRoot: string): E27Record {
  const file = path.join(repoRoot, E27_GZIP)
  if (!fs.existsSync(file)) throw new FoundationError("ggto", "The 24 October 2026 E27 archive is not in this checkout.")
  const gzipBytes = fs.readFileSync(file)
  if (gzipBytes.byteLength !== 1817615 || sha256(gzipBytes) !== E27_GZIP_SHA256) {
    throw new FoundationError("ggto", "The E27 gzip does not match the restored archive.")
  }
  const rinex = gunzipSync(gzipBytes)
  if (rinex.byteLength !== 12176985 || sha256(rinex) !== E27_RNX_SHA256) {
    throw new FoundationError("ggto", "The decompressed E27 RINEX does not match the restored archive.")
  }
  const lines = rinex.toString("ascii").split(/\r?\n/)
  if (lines[297] !== "> STO E27 IFNV") throw new FoundationError("ggto", "Line 298 is not the E27 STO record.")
  const epoch = lines[298] ?? ""
  const coeffs = lines[299] ?? ""
  if (!epoch.includes("2026 10 25 00 00 00 GAGP")) {
    throw new FoundationError("ggto", "The E27 reference epoch is not the retained Galileo time.")
  }
  const fields = [0, 1, 2, 3].map((index) => coeffs.slice(4 + index * 19, 4 + (index + 1) * 19).trim())
  const [tTm, a0, a1, a2] = fields.map(scientific)
  if (a2 !== 0) throw new FoundationError("ggto", "A zero A2 coefficient was expected. It is not an uncertainty.")
  return {
    satellite: "E27",
    family: "IFNV",
    direction: "GAL-minus-GPS",
    referenceEpoch: "2026-10-25T00:00:00",
    referenceScale: "Galileo",
    tTmSeconds: tTm,
    a0Seconds: a0,
    a1SecondsPerSecond: a1,
    a2SecondsPerSecondSquared: a2,
    uncertaintySeconds: null,
    validityInterval: null,
    eligibleForConversion: false,
    serviceMetricIsRecordUncertainty: false,
    fileDay: "2026-10-24",
  }
}

function referenceInteger(field: string, label: string, maximum: number): number {
  const text = field.trim()
  if (!/^[+-]?\d+$/.test(text)) {
    throw new FoundationError("ggto", `The ${label} must be a present fixed-width integer field.`)
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new FoundationError("ggto", `The ${label} is outside its supported nonnegative range.`)
  }
  return value
}

function scientific(text: string): number {
  if (!/^[+-]?\d+(\.\d+)?[ED][+-]?\d+$/i.test(text)) {
    throw new FoundationError("ggto", "A coefficient is not a fixed-width scientific field.")
  }
  const value = Number(text.replace(/[Dd]/g, "E"))
  if (!Number.isFinite(value)) throw new FoundationError("ggto", "A coefficient did not parse as a finite number.")
  return value
}
