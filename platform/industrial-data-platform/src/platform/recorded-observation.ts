import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"

import { FoundationError, sha256 } from "../foundation/canonical"

export const ACHT_RECORD = {
  relativePath: "evidence/recorded/ACHT00CAN_R_20262932300_15M_01S_MO.crx.gz",
  url: "https://cacs.nrcan.gc.ca/gps/data/hrdata/26293/26d/23/ACHT00CAN_R_20262932300_15M_01S_MO.crx.gz",
  bytes: 691076,
  sha256: "b5bd416e9d728c844391c3a19072f753f95337f53f519a4ef57aea4b0a361b99",
} as const

export const ACOR_RECORD = {
  relativePath: "evidence/recorded/ACOR00ESP_R_20250010000_01D_30S_MO.crx.gz",
  url: "https://igs.bkg.bund.de/root_ftp/EUREF/obs/2025/001/ACOR00ESP_R_20250010000_01D_30S_MO.crx.gz",
  bytes: 2698757,
  sha256: "8b84438dcff94c0b2d27752d5000ce6dd9829c43bdea5927fbcb795fde435a77",
} as const

export const EPN_SSC_RECORD = {
  relativePath: "evidence/recorded/EUR0OPSSNX_1996001_00U_SOL_ETRF2020.SSC",
  url: "https://epncb.oma.be/pub/product/referenceframe/latest/EUR0OPSSNX_1996001_00U_SOL_ETRF2020.SSC",
  bytes: 368994,
  sha256: "cb293e5bfd48ba3a1d659907777dd2ec2e6c04031028e1285599f928b58b2758",
  frame: "ETRF2020",
  epoch: "2020.0",
  fullSinexDownloaded: false,
} as const

export type ObservationHeader = {
  marker: string | null
  markerNumber: string | null
  receiver: string | null
  timeScale: string | null
  firstObservation: string | null
  approximatePositionMeters: [number, number, number] | null
  approximatePositionIsControl: false
  hatanakaExpanded: false
  observationsDecoded: false
}

export function loadGzippedHeader(file: string, expected?: { bytes: number; sha256: string }): ObservationHeader {
  const bytes = fs.readFileSync(file)
  if (expected && (bytes.byteLength !== expected.bytes || sha256(bytes) !== expected.sha256)) {
    throw new FoundationError("observation", "The recorded observation bytes do not match the retained pin.")
  }
  const text = gunzipSync(bytes).toString("latin1")
  return parseCrinexHeader(text)
}

export function parseCrinexHeader(text: string): ObservationHeader {
  const header: ObservationHeader = {
    marker: null,
    markerNumber: null,
    receiver: null,
    timeScale: null,
    firstObservation: null,
    approximatePositionMeters: null,
    approximatePositionIsControl: false,
    hatanakaExpanded: false,
    observationsDecoded: false,
  }
  for (const line of text.split(/\r?\n/)) {
    const label = line.slice(60).trim()
    const value = line.slice(0, 60)
    if (label === "MARKER NAME") header.marker = value.trim() || null
    if (label === "MARKER NUMBER") header.markerNumber = value.trim() || null
    if (label === "REC # / TYPE / VERS") header.receiver = value.trim() || null
    if (label === "APPROX POSITION XYZ") {
      const parts = value.trim().split(/\s+/).map(Number)
      if (parts.length >= 3 && parts.slice(0, 3).every((item) => Number.isFinite(item))) {
        header.approximatePositionMeters = [parts[0], parts[1], parts[2]]
      }
    }
    if (label === "TIME OF FIRST OBS") {
      const scale = value.trim().split(/\s+/).at(-1) ?? null
      header.timeScale = scale
      header.firstObservation = value.trim()
    }
    if (label === "END OF HEADER") break
  }
  if (header.timeScale && header.timeScale !== "GPS") {
    throw new FoundationError("observation", "The header time scale is kept as written. It is not relabeled.")
  }
  return header
}

export function hatanakaAvailable(): boolean {
  const child = spawnSync("bash", ["-lc", "command -v crx2rnx"], { encoding: "utf8" })
  return child.status === 0 && child.stdout.trim().length > 0
}

export type SscSolution = {
  domes: string
  station: string
  x: number
  y: number
  z: number
  sigmaX: number
  sigmaY: number
  sigmaZ: number
  solution: number
  dataStart: string
  dataEnd: string
  fullCovariance: false
}

export function parseEpnSsc(text: string): { frame: string | null; epoch: string | null; release: string | null; solutions: SscSolution[] } {
  let frame: string | null = null
  let epoch: string | null = null
  let release: string | null = null
  const solutions: SscSolution[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.includes("REFERENCE FRAME:")) {
      const match = line.match(/REFERENCE FRAME:\s+(\S+)\s+AT EPOCH OF\s+(\S+)/)
      frame = match?.[1] ?? null
      epoch = match?.[2] ?? null
    }
    if (line.includes("RELEASE NAME:")) release = line.split("RELEASE NAME:")[1]?.trim() ?? null
    const parts = line.trim().split(/\s+/)
    if (parts.length < 14 || !/^\d{5}M\d{3}$/.test(parts[0])) continue
    const numbers = parts.slice(4, 11).map(Number)
    if (numbers.some((value) => !Number.isFinite(value))) continue
    solutions.push({
      domes: parts[0],
      station: parts[1],
      x: numbers[0],
      y: numbers[1],
      z: numbers[2],
      sigmaX: numbers[3],
      sigmaY: numbers[4],
      sigmaZ: numbers[5],
      solution: numbers[6],
      dataStart: parts[11],
      dataEnd: parts[12],
      fullCovariance: false,
    })
  }
  return { frame, epoch, release, solutions }
}

export function solutionsCovering(solutions: SscSolution[], station: string, isoDate: string): SscSolution[] {
  const target = dayOfYear(isoDate)
  return solutions.filter((item) => item.station === station && includesDay(target, item.dataStart, item.dataEnd))
}

export function loadPinnedRecords(repoRoot: string) {
  const acht = loadGzippedHeader(path.join(repoRoot, ACHT_RECORD.relativePath), ACHT_RECORD)
  const acor = loadGzippedHeader(path.join(repoRoot, ACOR_RECORD.relativePath), ACOR_RECORD)
  const sscBytes = fs.readFileSync(path.join(repoRoot, EPN_SSC_RECORD.relativePath))
  if (sscBytes.byteLength !== EPN_SSC_RECORD.bytes || sha256(sscBytes) !== EPN_SSC_RECORD.sha256) {
    throw new FoundationError("observation", "The EPN SSC bytes do not match the retained pin.")
  }
  const ssc = parseEpnSsc(sscBytes.toString("latin1"))
  const acorOnDay = solutionsCovering(ssc.solutions, "ACOR", "2025-01-01")
  return {
    acht,
    acor,
    ssc: { frame: ssc.frame, epoch: ssc.epoch, release: ssc.release, solutionCount: ssc.solutions.length },
    acorReference: {
      domes: "13434M001",
      covering: acorOnDay,
      comparableToApproximateHeader: false as const,
      reason: "APPROX POSITION XYZ is not the EPN control solution, and no qualified frame transformation was applied.",
    },
    hatanakaExpanded: false as const,
    attachedReceiver: false as const,
    localSurvey: false as const,
  }
}

function dayOfYear(isoDate: string): { year: number; doy: number } {
  const [year, month, day] = isoDate.split("-").map(Number)
  const start = Date.UTC(year, 0, 1)
  const current = Date.UTC(year, month - 1, day)
  return { year, doy: Math.floor((current - start) / 86400000) + 1 }
}

function stamp(value: string): { year: number; doy: number } {
  const [yy, doy] = value.split(":")
  const short = Number(yy)
  return { year: short >= 80 ? 1900 + short : 2000 + short, doy: Number(doy) }
}

function includesDay(target: { year: number; doy: number }, start: string, end: string): boolean {
  const key = (value: { year: number; doy: number }) => value.year * 1000 + value.doy
  return key(target) >= key(stamp(start)) && key(target) <= key(stamp(end))
}
