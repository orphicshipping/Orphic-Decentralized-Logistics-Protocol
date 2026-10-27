import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { FoundationError } from "../foundation/canonical"

export type SpatialBuildReceipt = {
  verifiedBeforeBuild: true
  transformationsQualified: false
  nationalDatumExecuted: false
  systemInstall: false
  proj: { version: "9.9.0"; banner: string; prefix: string; source: string; built: true }
  sofa: { version: "20231011"; tool: string; library: string; model: "iauDtdb"; built: true }
  sgp4Reference: { built: false; reason: string }
  spice: { built: false; reason: string }
}

export function readSpatialBuild(repoRoot: string): SpatialBuildReceipt | null {
  const file = path.join(repoRoot, "artifacts/spatial-build/receipt.json")
  if (!fs.existsSync(file)) return null
  const receipt = JSON.parse(fs.readFileSync(file, "utf8")) as SpatialBuildReceipt
  if (receipt.proj?.version !== "9.9.0" || receipt.sofa?.model !== "iauDtdb" || receipt.transformationsQualified !== false) {
    throw new FoundationError("spatial-build", "The local build receipt is not the pinned PROJ 9.9.0 and SOFA iauDtdb build.")
  }
  if (!fs.existsSync(receipt.sofa.tool) || !fs.existsSync(path.join(receipt.proj.prefix, "bin", "projinfo"))) {
    return null
  }
  return receipt
}

export function invokeIauDtdb(
  repoRoot: string,
  input: {
    timeScale: "TT"
    ttJd1: number
    ttJd2: number
    utFraction: number
    profile: "geocentric" | "topocentric"
    observer: { elongRad: number; uKm: number; vKm: number } | null
  },
): {
  seconds: number
  model: "iauDtdb"
  sofa: "20231011"
  scope: "geocentric" | "topocentric"
  applicability: string
  qualified: false
  leapPolicy: "separate"
  inputs: { ttJd1: number; ttJd2: number; utFraction: number }
} {
  if (input.timeScale !== "TT") {
    throw new FoundationError("time-scale", "iauDtdb takes terrestrial time. It is not a UTC-to-TDB converter.")
  }
  const numbers = [input.ttJd1, input.ttJd2, input.utFraction]
  if (numbers.some((value) => !Number.isFinite(value))) {
    throw new FoundationError("time-scale", "A nonfinite Julian date or UT1 fraction is refused.")
  }
  let elong = 0
  let u = 0
  let v = 0
  if (input.profile === "geocentric") {
    if (input.observer != null) {
      throw new FoundationError("time-scale", "A geocentric iauDtdb call does not take an observer position.")
    }
  } else {
    if (input.observer == null) {
      throw new FoundationError("time-scale", "A topocentric iauDtdb call needs the observer position. Missing metadata is not treated as geocentric.")
    }
    elong = input.observer.elongRad
    u = input.observer.uKm
    v = input.observer.vKm
    if (![elong, u, v].every((value) => Number.isFinite(value)) || (u === 0 && v === 0)) {
      throw new FoundationError("time-scale", "A topocentric observer needs a finite position away from the geocentre.")
    }
  }
  const result = tdbMinusTt(repoRoot, { ttJd1: input.ttJd1, ttJd2: input.ttJd2, utFraction: input.utFraction, elongRad: elong, uKm: u, vKm: v })
  return {
    seconds: result.seconds,
    model: "iauDtdb",
    sofa: "20231011",
    scope: input.profile,
    applicability: "Modelled TDB−TT in seconds from the built SOFA routine. Not a physical timing accuracy.",
    qualified: false,
    leapPolicy: "separate",
    inputs: { ttJd1: input.ttJd1, ttJd2: input.ttJd2, utFraction: input.utFraction },
  }
}

export function tdbMinusTt(
  repoRoot: string,
  input: { ttJd1: number; ttJd2: number; utFraction: number; elongRad: number; uKm: number; vKm: number },
): { seconds: number; model: "iauDtdb"; sofa: "20231011"; geocentric: boolean; qualified: false } {
  const receipt = readSpatialBuild(repoRoot)
  if (!receipt) {
    throw new FoundationError("time-scale", "The pinned SOFA source is not built, so iauDtdb is not executed.")
  }
  const child = spawnSync(
    receipt.sofa.tool,
    [input.ttJd1, input.ttJd2, input.utFraction, input.elongRad, input.uKm, input.vKm].map(String),
    { encoding: "utf8" },
  )
  if (child.status !== 0) {
    throw new FoundationError("time-scale", "iauDtdb failed. No substitute series was used.")
  }
  const [first, ...rest] = child.stdout.trim().split("\n")
  const seconds = Number(first)
  const fields = new Map(rest.map((line) => line.split("=") as [string, string]))
  if (!Number.isFinite(seconds) || fields.get("model") !== "iauDtdb" || fields.get("qualified") !== "false") {
    throw new FoundationError("time-scale", "The SOFA tool did not return an unqualified iauDtdb result.")
  }
  return {
    seconds,
    model: "iauDtdb",
    sofa: "20231011",
    geocentric: fields.get("geocentric") === "true",
    qualified: false,
  }
}

const ARCSEC_TO_RAD = Math.PI / (180 * 3600)

export function basicC2t06a(
  repoRoot: string,
  input: {
    profile: "basic" | "corrected"
    frame: string
    ttJd1: number
    ttJd2: number
    ut1Jd1: number
    ut1Jd2: number
    xpArcsec: number
    ypArcsec: number
    dxMas: number | null
    dyMas: number | null
  },
): {
  matrix: [[number, number, number], [number, number, number], [number, number, number]]
  routine: "iauC2t06a"
  profile: "basic"
  qualified: false
  navigational: false
  teme: false
} {
  if (input.frame === "TEME") {
    throw new FoundationError("orbital-product", "TEME is not GCRS. iauC2t06a is not applied to a TEME state.")
  }
  if (input.profile === "corrected" || input.dxMas != null || input.dyMas != null) {
    throw new FoundationError("eop", "iauC2t06a does not accept observed dX/dY. The corrected profile is not executed.")
  }
  const numbers = [input.ttJd1, input.ttJd2, input.ut1Jd1, input.ut1Jd2, input.xpArcsec, input.ypArcsec]
  if (numbers.some((value) => !Number.isFinite(value))) {
    throw new FoundationError("eop", "A nonfinite time or polar-motion value is refused.")
  }
  const receipt = readSpatialBuild(repoRoot)
  const tool = receipt ? receipt.sofa.tool.replace(/sofa-dtdb$/, "sofa-c2t") : ""
  if (!receipt || !fs.existsSync(tool)) {
    throw new FoundationError("time-scale", "The basic iauC2t06a profile needs the locally built SOFA tool.")
  }
  const child = spawnSync(
    tool,
    [input.ttJd1, input.ttJd2, input.ut1Jd1, input.ut1Jd2, input.xpArcsec * ARCSEC_TO_RAD, input.ypArcsec * ARCSEC_TO_RAD].map(String),
    { encoding: "utf8" },
  )
  if (child.status !== 0 || !child.stdout.includes("routine=iauC2t06a") || !child.stdout.includes("qualified=false")) {
    throw new FoundationError("eop", "iauC2t06a did not return an unqualified basic matrix.")
  }
  const rows = child.stdout.trim().split("\n").slice(0, 3).map((line) => line.split(" ").map(Number))
  if (rows.length !== 3 || rows.some((row) => row.length !== 3 || row.some((value) => !Number.isFinite(value)))) {
    throw new FoundationError("eop", "iauC2t06a did not return a 3×3 matrix.")
  }
  return {
    matrix: rows as [[number, number, number], [number, number, number], [number, number, number]],
    routine: "iauC2t06a",
    profile: "basic",
    qualified: false,
    navigational: false,
    teme: false,
  }
}

export function projInfoVersion(repoRoot: string): { version: "9.9.0"; qualified: false } {
  const receipt = readSpatialBuild(repoRoot)
  if (!receipt) throw new FoundationError("proj-not-installed", "Pinned PROJ 9.9.0 is not built.")
  const child = spawnSync(path.join(receipt.proj.prefix, "bin", "proj"), [], { encoding: "utf8" })
  const banner = `${child.stdout}\n${child.stderr}`
  if (!banner.includes("Rel. 9.9.0")) {
    throw new FoundationError("proj-not-installed", "The built proj binary is not PROJ 9.9.0.")
  }
  return { version: "9.9.0", qualified: false }
}
