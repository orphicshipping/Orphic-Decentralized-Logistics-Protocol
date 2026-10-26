import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

/**
 * Pins are read from tools/fetch_spatial_dependencies.py.
 * Verification reads bytes. It does not install, extract, or qualify a transform.
 */

export type SpatialPin = {
  file: string
  url: string
  final_url: string
  bytes: number
  sha256: string
}

export function loadSpatialPins(scriptPath: string): SpatialPin[] {
  const text = fs.readFileSync(scriptPath, "utf8")
  const marker = "r'''"
  const start = text.indexOf(marker)
  const end = text.indexOf("'''", start + marker.length)
  if (start < 0 || end < 0) throw new Error("The spatial downloader has no artifact manifest.")
  const pins = JSON.parse(text.slice(start + marker.length, end)) as SpatialPin[]
  if (pins.length !== 15) throw new Error(`The spatial handoff has ${pins.length} artifacts, not 15.`)
  return pins
}

export const LEAP_ANNOUNCEMENT = "NO leap second will be introduced at the end of December 2026."

export type ArtifactCheck = {
  file: string
  present: boolean
  matches: boolean
  bytes: number | null
  sha256: string | null
  installed: false
}

export function verifyArtifactDirectory(directory: string, pins: readonly SpatialPin[]): ArtifactCheck[] {
  return pins.map((pin) => {
    const target = path.join(directory, pin.file)
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return { file: pin.file, present: false, matches: false, bytes: null, sha256: null, installed: false }
    }
    const digest = fileSha256(target)
    const bytes = fs.statSync(target).size
    return {
      file: pin.file,
      present: true,
      matches: bytes === pin.bytes && digest === pin.sha256,
      bytes,
      sha256: digest,
      installed: false,
    }
  })
}

function fileSha256(file: string): string {
  const hash = createHash("sha256")
  const handle = fs.openSync(file, "r")
  const buffer = Buffer.alloc(1024 * 1024)
  try {
    while (true) {
      const read = fs.readSync(handle, buffer, 0, buffer.length, null)
      if (read === 0) break
      hash.update(buffer.subarray(0, read))
    }
  } finally {
    fs.closeSync(handle)
  }
  return hash.digest("hex")
}

export function announcementAuthorizesCoverage(html: string): boolean {
  const flat = html.replace(/\s+/g, " ")
  return flat.includes(LEAP_ANNOUNCEMENT) && flat.includes("The last leap second was positive")
}
