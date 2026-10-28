import fs from "node:fs"
import path from "node:path"
import { assessReleaseReadiness, parseReleaseOverlay, RELEASE_IMAGE_NAMES } from "../src/pilot/release-readiness"
import { parseStrictJson } from "../src/pilot/strict-json"
import { captureCleanReleaseSource } from "../src/pilot/release-source"
import { runLocalDocker } from "../src/pilot/local-docker"

const root = process.cwd()
let head = "", dirty = true
try { head = captureCleanReleaseSource(root).commit; dirty = false } catch { /* Unverified source cannot pass this engineering preflight. */ }
let lock: unknown = null
try {
  const file = path.join(root, "deploy/pilot/image-lock.json")
  if (fs.statSync(file).size > 16_384) throw new Error("Image lock exceeds its bound.")
  lock = parseStrictJson(fs.readFileSync(file, "utf8"))
} catch { /* Missing or ambiguous lock is a blocked result. */ }
const availableImages: string[] = []
const images = (lock as { images?: Record<string, unknown> } | null)?.images
for (const name of RELEASE_IMAGE_NAMES) {
  const image = images?.[name]
  if (typeof image !== "string" || !/^sha256:[a-f0-9]{64}$/.test(image)) continue
  try {
    const id = runLocalDocker(["image", "inspect", "--format", "{{.Id}}", image], { stdio: ["ignore", "pipe", "pipe"] }).trim()
    if (id === image) availableImages.push(id)
  } catch { /* Absent or inaccessible image cannot satisfy readiness. */ }
}
// This generated overlay has a deliberately narrow format. Unrecognized syntax
// stays absent rather than granting launch permission through a partial parse.
let overlayImages: Record<string, string> = {}
try {
  overlayImages = parseReleaseOverlay(fs.readFileSync(path.join(root, "deploy/pilot/compose.images.yml"), "utf8"))
} catch { /* No overlay means no launch. */ }
const result = assessReleaseReadiness({ head, dirty, lock, availableImages, overlayImages })
console.log(JSON.stringify(result, null, 2))
if (result.status !== "READY_FOR_REHEARSAL") process.exitCode = 1
