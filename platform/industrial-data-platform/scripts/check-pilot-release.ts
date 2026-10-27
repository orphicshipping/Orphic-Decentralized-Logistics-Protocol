import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { assessReleaseReadiness, parseReleaseOverlay, RELEASE_IMAGE_NAMES } from "../src/pilot/release-readiness"
import { parseStrictJson } from "../src/pilot/strict-json"

const root = process.cwd()
function git(...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim() }
let lock: unknown = null
try {
  const file = path.join(root, "deploy/pilot/image-lock.json")
  if (fs.statSync(file).size > 16_384) throw new Error("Image lock exceeds its bound.")
  lock = parseStrictJson(fs.readFileSync(file, "utf8"))
} catch { /* Missing or ambiguous lock is a blocked result. */ }
const env = { ...process.env }
for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[key]
const availableImages: string[] = []
const images = (lock as { images?: Record<string, unknown> } | null)?.images
for (const name of RELEASE_IMAGE_NAMES) {
  const image = images?.[name]
  if (typeof image !== "string" || !/^sha256:[a-f0-9]{64}$/.test(image)) continue
  try {
    const id = execFileSync("docker", ["--host=unix:///var/run/docker.sock", "image", "inspect", "--format", "{{.Id}}", image], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
    if (id === image) availableImages.push(id)
  } catch { /* Absent or inaccessible image cannot satisfy readiness. */ }
}
// This generated overlay has a deliberately narrow format. Unrecognized syntax
// stays absent rather than granting launch permission through a partial parse.
let overlayImages: Record<string, string> = {}
try {
  overlayImages = parseReleaseOverlay(fs.readFileSync(path.join(root, "deploy/pilot/compose.images.yml"), "utf8"))
} catch { /* No overlay means no launch. */ }
const result = assessReleaseReadiness({ head: git("rev-parse", "HEAD"), dirty: Boolean(git("status", "--porcelain")), lock, availableImages, overlayImages })
console.log(JSON.stringify(result, null, 2))
if (result.status !== "READY_FOR_REHEARSAL") process.exitCode = 1
