/** Complete engineering inventory; never grants admission or execution rights. */
import { createHash } from "node:crypto"
import { canonical } from "../foundation/canonical"
import { BUILT_IMAGE_NAMES, immutableReleaseImageIds, RELEASE_IMAGE_NAMES, RELEASE_LOCK_CONTRACT, RELEASE_SERVICES, type ReleaseImageName } from "./release-image-map"

export const RELEASE_PLATFORM = { os: "linux", architecture: "amd64" } as const
export const REDIS_SOURCE = {
  reference: "docker.io/library/redis@sha256:6ba19c50b56777f5c11c58eff8ddb69d0d5f27ba131cffb63f180ccfd43c66af",
  registryDigest: "sha256:6ba19c50b56777f5c11c58eff8ddb69d0d5f27ba131cffb63f180ccfd43c66af",
  platformManifestDigest: "sha256:1cf73a2f04808e55a8bd2f5706c2aa0ebb0f71938f93deb7af79f48311cd5cb9",
  version: "7.4.12",
} as const
export const IMAGE_OS_FAMILIES: Record<ReleaseImageName, "debian" | "alpine"> = {
  app: "debian", node: "debian", python: "debian", rust: "debian", julia: "debian", twin: "alpine", gateway: "debian",
  object: "debian", metrics: "debian", postgres: "alpine", redis: "alpine",
}
export const IMAGE_OS_VERSIONS: Record<ReleaseImageName, string> = {
  app: "13.7", node: "13.7", python: "13.7", rust: "13.7", julia: "13.7", twin: "3.24.2", gateway: "13.7",
  object: "13.7", metrics: "13.7", postgres: "3.24.3", redis: "3.21.9",
}
export const RELEASE_CONFIGURATION_FILES = [
  "platform/industrial-data-platform/deploy/pilot/compose.yml",
  "platform/industrial-data-platform/deploy/pilot/postgres/010-runtime-roles.sh",
  "platform/industrial-data-platform/deploy/pilot/postgres/healthcheck.sh",
  "platform/industrial-data-platform/deploy/pilot/prometheus/prometheus.yml",
  "platform/industrial-data-platform/deploy/pilot/prometheus/alerts.yml",
  "deploy/twin/nginx.conf",
  "platform/industrial-data-platform/scripts/prepare-julia-guardian-context.ts",
  "platform/industrial-data-platform/src/pilot/julia-guardian-build.ts",
  "platform/industrial-data-platform/scripts/julia-guardian-context.mjs",
  "platform/industrial-data-platform/deploy/pilot/services/bounded-image-copy.py",
] as const
export type ReleaseArtifact = {
  id: string; kind: "internal-container-build" | "vendor-container"; osFamily: "debian" | "alpine"; osVersion: string
  os: "linux"; architecture: "amd64"; registryReference?: string; registryDigest?: string; platformManifestDigest?: string
}
export type CompleteReleaseLock = {
  contract: typeof RELEASE_LOCK_CONTRACT; release: string; generatedAt: string
  source: { commit: string; dirty: false }
  images: Record<ReleaseImageName, string>
  artifacts: Record<ReleaseImageName, ReleaseArtifact>
  services: Record<string, ReleaseImageName>
  configuration: { canonicalComposeSha256: string; files: Record<string, string> }
}
const SHA = /^[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Missing ${label}.`)
  return value as Record<string, unknown>
}
function sameKeys(value: Record<string, unknown>, expected: readonly string[], label: string) {
  if (canonical(Object.keys(value).sort()) !== canonical([...expected].sort())) throw new Error(`Unexpected or missing ${label}.`)
}
export function validateCompleteReleaseLock(value: unknown): CompleteReleaseLock {
  const lock = object(value, "release lock")
  sameKeys(lock, ["contract", "release", "generatedAt", "source", "images", "artifacts", "services", "configuration"], "release-lock fields")
  if (lock.contract !== RELEASE_LOCK_CONTRACT || typeof lock.release !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(lock.release) || lock.release.includes("..")) throw new Error("Invalid complete release identity.")
  if (typeof lock.generatedAt !== "string" || !Number.isFinite(Date.parse(lock.generatedAt))) throw new Error("Missing release generation time.")
  const source = object(lock.source, "source")
  sameKeys(source, ["commit", "dirty"], "source fields")
  if (typeof source.commit !== "string" || !COMMIT.test(source.commit) || source.dirty !== false) throw new Error("Release source is not a clean commit.")
  const images = immutableReleaseImageIds(lock.images), artifacts = object(lock.artifacts, "artifact inventory")
  sameKeys(artifacts, RELEASE_IMAGE_NAMES, "artifact roles")
  for (const role of RELEASE_IMAGE_NAMES) {
    const artifact = object(artifacts[role], `artifact ${role}`), vendor = role === "redis"
    sameKeys(artifact, vendor ? ["id", "kind", "osFamily", "osVersion", "os", "architecture", "registryReference", "registryDigest", "platformManifestDigest"] : ["id", "kind", "osFamily", "osVersion", "os", "architecture"], `artifact ${role} fields`)
    if (artifact.id !== images[role] || artifact.kind !== (vendor ? "vendor-container" : "internal-container-build") || artifact.osFamily !== IMAGE_OS_FAMILIES[role] || artifact.osVersion !== IMAGE_OS_VERSIONS[role] || artifact.os !== RELEASE_PLATFORM.os || artifact.architecture !== RELEASE_PLATFORM.architecture) throw new Error(`Artifact identity or platform mismatch: ${role}.`)
    if (vendor && (artifact.registryReference !== REDIS_SOURCE.reference || artifact.registryDigest !== REDIS_SOURCE.registryDigest || artifact.platformManifestDigest !== REDIS_SOURCE.platformManifestDigest)) throw new Error("Unreviewed vendor image selection.")
  }
  const services = object(lock.services, "service inventory")
  sameKeys(services, Object.keys(RELEASE_SERVICES), "service bindings")
  for (const [service, role] of Object.entries(RELEASE_SERVICES)) if (services[service] !== role) throw new Error(`Wrong artifact role for ${service}.`)
  const configuration = object(lock.configuration, "configuration inventory"), files = object(configuration.files, "configuration file hashes")
  sameKeys(configuration, ["canonicalComposeSha256", "files"], "configuration fields")
  if (typeof configuration.canonicalComposeSha256 !== "string" || !SHA.test(configuration.canonicalComposeSha256) || Object.keys(files).length < 1 || Object.keys(files).length > 128) throw new Error("Missing bounded configuration hash inventory.")
  sameKeys(files, RELEASE_CONFIGURATION_FILES, "critical configuration files")
  if (files[RELEASE_CONFIGURATION_FILES[0]] !== configuration.canonicalComposeSha256) throw new Error("Canonical Compose hash differs from its exact file inventory.")
  for (const [file, digest] of Object.entries(files)) {
    if (!file || file.length > 512 || file.startsWith("/") || file.includes("\\") || file.split("/").some(part => !part || part === "." || part === "..") || /[\u0000-\u001f\u007f]/.test(file) || typeof digest !== "string" || !SHA.test(digest)) throw new Error("Unsafe configuration reference or digest.")
  }
  return structuredClone(lock) as CompleteReleaseLock
}

export function createCompleteReleaseLock(input: { release: string; commit: string; images: unknown; configurationFiles: Record<string, string>; generatedAt?: string }): CompleteReleaseLock {
  const images = immutableReleaseImageIds(input.images)
  const artifacts = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, {
    id: images[role], kind: role === "redis" ? "vendor-container" : "internal-container-build", osFamily: IMAGE_OS_FAMILIES[role], osVersion: IMAGE_OS_VERSIONS[role], ...RELEASE_PLATFORM,
    ...(role === "redis" ? { registryReference: REDIS_SOURCE.reference, registryDigest: REDIS_SOURCE.registryDigest, platformManifestDigest: REDIS_SOURCE.platformManifestDigest } : {}),
  }]))
  return validateCompleteReleaseLock({ contract: RELEASE_LOCK_CONTRACT, release: input.release, generatedAt: input.generatedAt ?? new Date().toISOString(), source: { commit: input.commit, dirty: false }, images, artifacts, services: { ...RELEASE_SERVICES }, configuration: { canonicalComposeSha256: input.configurationFiles[RELEASE_CONFIGURATION_FILES[0]], files: { ...input.configurationFiles } } })
}

/** Consume authoritative `docker compose --profile '*' config --format json`.
 * Raw config may contain secrets and must never be included in public evidence.
 */
export function verifyResolvedReleaseConfiguration(value: unknown, rawLock: unknown) {
  const lock = validateCompleteReleaseLock(rawLock), config = object(value, "resolved Compose"), services = object(config.services, "resolved services")
  sameKeys(services, Object.keys(RELEASE_SERVICES), "resolved service inventory")
  for (const [service, role] of Object.entries(RELEASE_SERVICES)) {
    const definition = object(services[service], `resolved ${service}`)
    if (definition.image !== lock.images[role] || definition.build != null) throw new Error(`Unsealed image/build binding: ${service}.`)
  }
  return {
    contract: "pilot.complete-release-configuration.v1" as const,
    serviceCount: Object.keys(RELEASE_SERVICES).length, artifactRoles: RELEASE_IMAGE_NAMES.length,
    internalBuildRoles: BUILT_IMAGE_NAMES.length, physicalImageCount: new Set(Object.values(lock.images)).size,
    resolvedComposeSha256: createHash("sha256").update(canonical(value)).digest("hex"),
    imagesByService: Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, role]) => [service, lock.images[role]])),
    productionAuthorized: false,
  }
}
