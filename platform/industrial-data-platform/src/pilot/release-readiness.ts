/** Engineering preflight only; this result never grants production authority. */
export const RELEASE_IMAGE_NAMES = ["app", "node", "python", "rust", "julia", "twin", "gateway"] as const
export type ReleaseImageName = typeof RELEASE_IMAGE_NAMES[number]
const SHA = /^sha256:[a-f0-9]{64}$/
export function immutableReleaseImageIds(value: unknown): Record<ReleaseImageName, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Missing immutable release image table.")
  const images = value as Record<string, unknown>, result = Object.create(null) as Record<ReleaseImageName, string>
  for (const name of RELEASE_IMAGE_NAMES) {
    const image = images[name]
    if (typeof image !== "string" || !SHA.test(image) || image === `sha256:${"0".repeat(64)}`) throw new Error(`Invalid immutable release image ID: ${name}`)
    result[name] = image
  }
  return result
}
export const RELEASE_SERVICES: Record<string, ReleaseImageName> = {
  app: "app", reviewer: "app", "worker-node": "node", "kernel-node": "node",
  "worker-python": "python", "kernel-python": "python", "worker-rust": "rust", "kernel-rust": "rust",
  "worker-julia": "julia", "kernel-julia": "julia", twin: "twin", "twin-auth": "gateway", outbox: "node", install: "node",
  "workflow-controller": "node", "acquisition-controller": "node", "minio-init": "node", "kernel-socket-init": "node", "journal-init": "node",
  "object-backup": "node", "journal-backup": "node", "object-restore": "node", "r2-verify": "node",
}

/** Parse only the overlay emitted by build-pilot-images.sh. Ambiguous YAML,
 * extra directives and duplicate keys must never grant launch permission. */
export function parseReleaseOverlay(source: string): Record<string, string> {
  if (Buffer.byteLength(source, "utf8") > 16_384) throw new Error("Release overlay exceeds its bound.")
  const lines = source.replaceAll("\r\n", "\n").trimEnd().split("\n")
  if (lines.shift() !== "services:") throw new Error("Release overlay requires its services header.")
  const images: Record<string, string> = {}
  for (const line of lines) {
    const match = /^  ([a-z][a-z0-9-]+): \{ image: "(sha256:[a-f0-9]{64})"(?:, build: null)? \}$/.exec(line)
    if (!match || !Object.hasOwn(RELEASE_SERVICES, match[1]) || Object.hasOwn(images, match[1])) throw new Error("Invalid or duplicate release overlay service.")
    images[match[1]] = match[2]
  }
  return images
}

export function assessReleaseReadiness(input: {
  head: string; dirty: boolean; lock: unknown;
  availableImages: readonly string[]; overlayImages: Readonly<Record<string, string>>
}) {
  const issues: string[] = []
  const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
  const lock = object(input.lock) ? input.lock : null
  if (!lock) issues.push("IMAGE_LOCK_MISSING_OR_INVALID")
  if (lock && lock.contract !== "pilot.image-lock.v2") issues.push("IMAGE_LOCK_CONTRACT_INVALID")
  if (!/^[a-f0-9]{40}$/.test(input.head)) issues.push("SOURCE_HEAD_INVALID")
  if (input.dirty) issues.push("SOURCE_WORKTREE_DIRTY")
  const source = lock && object(lock.source) ? lock.source : null
  if (!source || source.commit !== input.head || source.dirty !== false) issues.push("IMAGE_LOCK_NOT_CLEAN_CURRENT_SOURCE")
  const images = lock && object(lock.images) ? lock.images : null
  const available = new Set(input.availableImages)
  for (const name of RELEASE_IMAGE_NAMES) {
    const image = images?.[name]
    if (typeof image !== "string" || !SHA.test(image) || image === `sha256:${"0".repeat(64)}`) issues.push(`IMAGE_ID_INVALID:${name}`)
    else if (!available.has(image)) issues.push(`IMAGE_NOT_AVAILABLE:${name}`)
  }
  for (const [service, name] of Object.entries(RELEASE_SERVICES)) {
    if (typeof images?.[name] !== "string" || input.overlayImages[service] !== images[name]) issues.push(`OVERLAY_IMAGE_MISMATCH:${service}`)
  }
  return { contract: "pilot.release-preflight.v1", sourceCommit: input.head,
    status: issues.length ? "BLOCKED" : "READY_FOR_REHEARSAL", issues,
    productionAuthorized: false, limitations: ["Image availability and source/overlay bindings are engineering checks. Scans, signatures, runtime rehearsal, identity, source rights, recovery and named acceptance remain separate release requirements."] } as const
}
