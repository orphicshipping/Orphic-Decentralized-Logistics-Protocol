import fs from "node:fs"
import path from "node:path"
import { assessReleaseReadiness, parseReleaseOverlay, RELEASE_IMAGE_NAMES, MAX_RELEASE_LOCK_BYTES, verifyReleaseImageEnvironment } from "../src/pilot/release-readiness"
import { createHash } from "node:crypto"
import { validateCompleteReleaseLock } from "../src/pilot/release-inventory"
import { parseStrictJson } from "../src/pilot/strict-json"
import { captureCleanReleaseSource } from "../src/pilot/release-source"
import { runLocalDocker } from "../src/pilot/local-docker"
import { prepareSealedReleaseInvocation } from "../src/pilot/release-launch"

const root = process.cwd()
let head = "", dirty = true, repositoryRoot = ""
try { const source = captureCleanReleaseSource(root); head = source.commit; repositoryRoot = source.root; dirty = false } catch { /* Unverified source cannot pass this engineering preflight. */ }
let lock: unknown = null
try {
  const file = path.join(root, "deploy/pilot/image-lock.json")
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RELEASE_LOCK_BYTES) throw new Error("Image lock is linked, oversized or not ordinary.")
  lock = validateCompleteReleaseLock(parseStrictJson(fs.readFileSync(file, "utf8")))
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
const assessed = assessReleaseReadiness({ head, dirty, lock, availableImages, overlayImages }), issues = [...assessed.issues]
try {
  const complete = validateCompleteReleaseLock(lock)
  verifyReleaseImageEnvironment(fs.readFileSync(path.join(root, "deploy/pilot/.image-digests.env"), "utf8"), complete.images)
  for (const [file, expected] of Object.entries(complete.configuration.files)) {
    if (!repositoryRoot || createHash("sha256").update(fs.readFileSync(path.join(repositoryRoot, file))).digest("hex") !== expected) throw new Error("Critical configuration hash mismatch.")
  }
} catch { issues.push("GENERATED_ENVIRONMENT_OR_CONFIGURATION_MISMATCH") }
let effectiveConfiguration: ReturnType<typeof prepareSealedReleaseInvocation>["evidence"] | null = null
try {
  const project = process.env.PILOT_COMPOSE_PROJECT
  if (!project) throw new Error("An explicit local deployment project is required.")
  const prepared = prepareSealedReleaseInvocation(root, project, [], ["config"])
  prepared.validate()
  effectiveConfiguration = prepared.evidence
} catch { issues.push("EFFECTIVE_COMPOSE_CONFIGURATION_UNVERIFIED") }
const result = { ...assessed, issues, effectiveConfiguration, status: issues.length ? "BLOCKED" : assessed.status }
console.log(JSON.stringify(result, null, 2))
if (result.status !== "READY_FOR_REHEARSAL") process.exitCode = 1
