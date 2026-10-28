import assert from "node:assert/strict"
import test from "node:test"
import { RELEASE_IMAGE_NAMES, RELEASE_LOCK_CONTRACT, RELEASE_SERVICES, renderReleaseOverlay, parseReleaseOverlay, assessReleaseReadiness } from "../src/pilot/release-readiness"
import { IMAGE_OS_FAMILIES, IMAGE_OS_VERSIONS, REDIS_SOURCE, RELEASE_CONFIGURATION_FILES, validateCompleteReleaseLock, verifyResolvedReleaseConfiguration } from "../src/pilot/release-inventory"
import { BUILT_IMAGE_TARGETS } from "../src/pilot/release-image-map"
import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { repoRoot } from "./support"

type Mutation = { path: string[]; value?: unknown; remove?: boolean }
function mutate(value: unknown, change: Mutation) {
  let target = value as Record<string, unknown>
  for (const part of change.path.slice(0, -1)) target = target[part] as Record<string, unknown>
  const key = change.path.at(-1)!
  if (change.remove) delete target[key]; else target[key] = change.value
}
const digest = "a".repeat(64)
function fixture() {
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((name, index) => [name, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const artifacts = Object.fromEntries(RELEASE_IMAGE_NAMES.map(name => [name, {
    id: images[name], kind: name === "redis" ? "vendor-container" : "internal-container-build", osFamily: IMAGE_OS_FAMILIES[name], osVersion: IMAGE_OS_VERSIONS[name], os: "linux", architecture: "amd64",
    ...(name === "redis" ? { registryReference: REDIS_SOURCE.reference, registryDigest: REDIS_SOURCE.registryDigest, platformManifestDigest: REDIS_SOURCE.platformManifestDigest } : {}),
  }]))
  const lock = { contract: RELEASE_LOCK_CONTRACT, release: "local-complete", generatedAt: "2026-10-28T00:00:00.000Z", source: { commit: "a".repeat(40), dirty: false }, images, artifacts, services: { ...RELEASE_SERVICES }, configuration: { canonicalComposeSha256: digest, files: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(name => [name, digest])) } }
  const config = { services: Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, role]) => [service, { image: images[role], build: null }])) }
  return { lock, config }
}

test("complete inventory accounts for all28 services/11 artifact roles, including inactive profiles and vendor bindings", () => {
  const { lock, config } = fixture()
  assert.equal(RELEASE_IMAGE_NAMES.length, 11)
  assert.equal(Object.keys(RELEASE_SERVICES).length, 28)
  assert.equal(RELEASE_SERVICES["acquisition-controller"], "node")
  assert.equal(RELEASE_SERVICES["postgres-role-reconcile"], "postgres")
  assert.equal(RELEASE_SERVICES["twin-auth-session"], "redis")
  assert.equal(RELEASE_SERVICES.minio, "object"); assert.equal(RELEASE_SERVICES.prometheus, "metrics")
  const result = verifyResolvedReleaseConfiguration(config, lock)
  assert.equal(result.serviceCount, 28); assert.equal(result.artifactRoles, 11); assert.equal(result.internalBuildRoles, 10)
  assert.equal(result.physicalImageCount, 11); assert.equal(result.productionAuthorized, false)
  assert.match(result.resolvedComposeSha256, /^[a-f0-9]{64}$/)
  const overlay = parseReleaseOverlay(renderReleaseOverlay(lock.images))
  assert.equal(Object.keys(overlay).length, 28)
  for (const [service, role] of Object.entries(RELEASE_SERVICES)) assert.equal(overlay[service], lock.images[role])
  assert.equal(assessReleaseReadiness({ head: lock.source.commit, dirty: false, lock, availableImages: Object.values(lock.images), overlayImages: overlay }).status, "READY_FOR_REHEARSAL")
  const incomplete = structuredClone(lock); delete (incomplete.artifacts as Record<string, unknown>).metrics
  assert.ok(assessReleaseReadiness({ head: lock.source.commit, dirty: false, lock: incomplete, availableImages: Object.values(lock.images), overlayImages: overlay }).issues.includes("IMAGE_LOCK_INVENTORY_INVALID"))
})

test("missing/extra roles, mutable IDs and forged vendor/platform/source provenance cannot form a complete release", () => {
  const changes: Mutation[] = [
    { path: ["images", "redis"], remove: true }, { path: ["images", "unreviewed"], value: `sha256:${digest}` },
    { path: ["images", "postgres"], value: "postgres:16" }, { path: ["images", "object"], value: `sha256:${"0".repeat(64)}` },
    { path: ["artifacts", "metrics"], remove: true }, { path: ["artifacts", "redis", "registryReference"], value: "redis:latest" },
    { path: ["artifacts", "redis", "platformManifestDigest"], value: REDIS_SOURCE.registryDigest },
    { path: ["artifacts", "postgres", "architecture"], value: "arm64" }, { path: ["artifacts", "postgres", "osFamily"], value: "debian" },
    { path: ["artifacts", "postgres", "osVersion"], value: "99" },
    { path: ["artifacts", "object", "id"], value: `sha256:${digest}` }, { path: ["source", "dirty"], value: true },
    { path: ["contract"], value: "pilot.image-lock.v2" }, { path: ["pass"], value: true },
  ]
  for (const change of changes) { const { lock } = fixture(); mutate(lock, change); assert.throws(() => validateCompleteReleaseLock(lock)) }
})

test("every exact service/configuration binding is required; unsupported directives and missing inactive aliases refuse", () => {
  for (const service of Object.keys(RELEASE_SERVICES)) {
    const { lock, config } = fixture(); delete config.services[service]; assert.throws(() => verifyResolvedReleaseConfiguration(config, lock), /resolved service inventory/)
  }
  const lockChanges: Mutation[] = [
    { path: ["services", "extra"], value: "node" }, { path: ["services", "postgres-role-reconcile"], value: "app" },
    { path: ["configuration", "files", RELEASE_CONFIGURATION_FILES[1]], remove: true },
    { path: ["configuration", "files", "../secrets"], value: digest },
    { path: ["configuration", "canonicalComposeSha256"], value: "b".repeat(64) },
  ]
  for (const change of lockChanges) { const { lock } = fixture(); mutate(lock, change); assert.throws(() => validateCompleteReleaseLock(lock)) }
  const configChanges: Mutation[] = [
    { path: ["services", "extra"], value: { image: "redis:latest" } },
    { path: ["services", "acquisition-controller", "image"], value: "node:22" },
    { path: ["services", "object-restore", "build"], value: { context: "." } },
  ]
  for (const change of configChanges) { const { lock, config } = fixture(); mutate(config, change); assert.throws(() => verifyResolvedReleaseConfiguration(config, lock)) }
})

test("resolved configuration evidence hashes secret-bearing input without returning raw environment or credentials", () => {
  const { lock, config } = fixture(), syntheticSecret = "do-not-publish-synthetic-private-value"
  const privateConfig = { ...config, services: { ...config.services, app: { ...config.services.app, environment: { PRIVATE_TOKEN: syntheticSecret } } } }
  const a = verifyResolvedReleaseConfiguration(config, lock), b = verifyResolvedReleaseConfiguration(privateConfig, lock)
  assert.notEqual(a.resolvedComposeSha256, b.resolvedComposeSha256)
  assert.equal(JSON.stringify(b).includes(syntheticSecret), false)
  assert.equal(JSON.stringify(b).includes("PRIVATE_TOKEN"), false)
})

test("sealed physical supervisor images remain distinct from selected native execution images", () => {
  const { lock, config } = fixture()
  const evidence = verifyResolvedReleaseConfiguration(config, lock)
  const overlay = parseReleaseOverlay(renderReleaseOverlay(lock.images))
  const catalog = pilotTransformationCatalog(repoRoot, { node: lock.images.node, python: lock.images.python, rust: lock.images.rust, julia: lock.images.julia })
  for (const runtime of ["python", "rust", "julia"] as const) {
    const worker = `worker-${runtime}`, kernel = `kernel-${runtime}`
    assert.equal(BUILT_IMAGE_TARGETS[runtime].service, kernel)
    assert.equal(RELEASE_SERVICES[worker], "node"); assert.equal(RELEASE_SERVICES[kernel], runtime)
    assert.equal(evidence.imagesByService[worker], lock.images.node)
    assert.equal(evidence.imagesByService[kernel], lock.images[runtime])
    assert.equal(overlay[worker], lock.images.node); assert.equal(overlay[kernel], lock.images[runtime])
    const selected = catalog.filter(spec => spec.runtime === runtime)
    assert.ok(selected.length > 0)
    for (const spec of selected) assert.equal(spec.imageDigest, lock.images[runtime])
    const stale = fixture(); stale.lock.services[worker] = runtime
    assert.throws(() => validateCompleteReleaseLock(stale.lock), /Wrong artifact role/)
    for (const [service, image] of [[worker, lock.images[runtime]], [kernel, lock.images.node]]) {
      const wrong = fixture(); wrong.config.services[service].image = image
      assert.throws(() => verifyResolvedReleaseConfiguration(wrong.config, wrong.lock), /image/)
    }
  }
})
