/** Engineering preflight only; this result never grants production authority. */
import { RELEASE_IMAGE_ENV, RELEASE_IMAGE_NAMES, RELEASE_LOCK_CONTRACT, RELEASE_SERVICES, immutableReleaseImageIds } from "./release-image-map"
import { validateCompleteReleaseLock } from "./release-inventory"
export * from "./release-image-map"

/** One producer for every default and inactive-profile image binding.
 * Compose resets remove inherited build definitions; plain null is invalid for
 * vendor-only services and cannot substitute for an explicit reset tag. */
export function renderReleaseOverlay(value: unknown): string {
  const images = immutableReleaseImageIds(value)
  return `services:\n${Object.entries(RELEASE_SERVICES).map(([service, role]) => `  ${service}: { image: "${images[role]}", build: !reset null }`).join("\n")}\n`
}

export function renderReleaseImageEnvironment(value: unknown): string {
  const images = immutableReleaseImageIds(value)
  return `${RELEASE_IMAGE_NAMES.map(role => `${RELEASE_IMAGE_ENV[role]}=${images[role]}`).join("\n")}\n`
}
export function verifyReleaseImageEnvironment(source: string, value: unknown): void {
  const images = immutableReleaseImageIds(value), found: Record<string, string> = Object.create(null)
  if (Buffer.byteLength(source) > 16_384) throw new Error("Image environment exceeds its bound.")
  for (const line of source.replaceAll("\r\n", "\n").trimEnd().split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(sha256:[a-f0-9]{64})$/.exec(line)
    if (!match || !Object.values(RELEASE_IMAGE_ENV).includes(match[1]) || Object.hasOwn(found, match[1])) throw new Error("Invalid or duplicate image environment binding.")
    found[match[1]] = match[2]
  }
  for (const role of RELEASE_IMAGE_NAMES) if (found[RELEASE_IMAGE_ENV[role]] !== images[role]) throw new Error(`Image environment mismatch: ${role}.`)
}

/** Parse only the overlay emitted by build-pilot-images.sh. Ambiguous YAML,
 * extra directives and duplicate keys must never grant launch permission. */
export function parseReleaseOverlay(source: string): Record<string, string> {
  if (Buffer.byteLength(source, "utf8") > 16_384) throw new Error("Release overlay exceeds its bound.")
  const lines = source.replaceAll("\r\n", "\n").trimEnd().split("\n")
  if (lines.shift() !== "services:") throw new Error("Release overlay requires its services header.")
  const images: Record<string, string> = {}
  for (const line of lines) {
    const match = /^  ([a-z][a-z0-9-]+): \{ image: "(sha256:[a-f0-9]{64})", build: !reset null \}$/.exec(line)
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
  if (lock && lock.contract !== RELEASE_LOCK_CONTRACT) issues.push("IMAGE_LOCK_CONTRACT_INVALID")
  if (!/^[a-f0-9]{40}$/.test(input.head)) issues.push("SOURCE_HEAD_INVALID")
  if (input.dirty) issues.push("SOURCE_WORKTREE_DIRTY")
  const source = lock && object(lock.source) ? lock.source : null
  if (!source || source.commit !== input.head || source.dirty !== false) issues.push("IMAGE_LOCK_NOT_CLEAN_CURRENT_SOURCE")
  if (lock) { try { validateCompleteReleaseLock(lock) } catch { issues.push("IMAGE_LOCK_INVENTORY_INVALID") } }
  const images = lock && object(lock.images) ? lock.images : null
  const available = new Set(input.availableImages)
  for (const name of RELEASE_IMAGE_NAMES) {
    const image = images?.[name]
    if (typeof image !== "string" || !/^sha256:[a-f0-9]{64}$/.test(image) || image === `sha256:${"0".repeat(64)}`) issues.push(`IMAGE_ID_INVALID:${name}`)
    else if (!available.has(image)) issues.push(`IMAGE_NOT_AVAILABLE:${name}`)
  }
  for (const [service, name] of Object.entries(RELEASE_SERVICES)) {
    if (typeof images?.[name] !== "string" || input.overlayImages[service] !== images[name]) issues.push(`OVERLAY_IMAGE_MISMATCH:${service}`)
  }
  return { contract: "pilot.release-preflight.v1", sourceCommit: input.head,
    status: issues.length ? "BLOCKED" : "READY_FOR_REHEARSAL", issues,
    productionAuthorized: false, limitations: ["Image availability and source/overlay bindings are engineering checks. Scans, signatures, runtime rehearsal, identity, source rights, recovery and named acceptance remain separate release requirements."] } as const
}
