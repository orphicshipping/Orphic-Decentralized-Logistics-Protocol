import assert from "node:assert/strict"
import test from "node:test"
import { assessReleaseReadiness, parseReleaseOverlay, renderReleaseOverlay, RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "../src/pilot/release-readiness"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"

function fixture() {
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((name, index) => [name, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const lock = createCompleteReleaseLock({ release: "readiness-fixture", commit: "a".repeat(40), images, configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "d".repeat(64)])) })
  return { head: "a".repeat(40), dirty: false, lock: lock as Omit<typeof lock, "contract" | "source"> & { contract: string; source: { commit: string; dirty: boolean } },
    availableImages: Object.values(images), overlayImages: Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, name]) => [service, images[name]])) }
}
test("all eleven current-source image roles and every service binding are required", () => {
  const request = fixture(), before = structuredClone(request), result = assessReleaseReadiness(request)
  assert.equal(RELEASE_IMAGE_NAMES.length, 11); assert.equal(Object.keys(RELEASE_SERVICES).length, 28)
  assert.equal(result.status, "READY_FOR_REHEARSAL"); assert.equal(result.productionAuthorized, false)
  assert.deepEqual(result.issues, []); assert.deepEqual(request, before)
})
test("missing historical Node image blocks worker, publisher and installer launch", () => {
  const input = fixture(); input.availableImages = input.availableImages.filter((image) => image !== input.lock.images.node)
  assert.ok(assessReleaseReadiness(input).issues.includes("IMAGE_NOT_AVAILABLE:node"))
})
test("every required service must exactly match its release lock, including all secret-free executors", () => {
  for (const service of Object.keys(RELEASE_SERVICES)) {
    const input = fixture(); delete input.overlayImages[service]
    assert.equal(assessReleaseReadiness(input).status, "BLOCKED", service)
  }
})
test("missing dirty stale malformed and zero-image locks cannot authorize launch", () => {
  for (const mutation of [
    (x: ReturnType<typeof fixture>) => { x.dirty = true },
    (x: ReturnType<typeof fixture>) => { x.lock.source.dirty = true },
    (x: ReturnType<typeof fixture>) => { x.lock.source.commit = "b".repeat(40) },
    (x: ReturnType<typeof fixture>) => { x.lock.images.node = `sha256:${"0".repeat(64)}` },
    (x: ReturnType<typeof fixture>) => { x.lock.images.node = "$(arbitrary-command)" },
    (x: ReturnType<typeof fixture>) => { x.lock.contract = "pilot.image-lock.v1" },
  ]) { const input = fixture(); mutation(input); assert.equal(assessReleaseReadiness(input).status, "BLOCKED") }
  assert.equal(assessReleaseReadiness({ ...fixture(), lock: null }).status, "BLOCKED")
})

test("overlay parsing refuses duplicate services and additional execution directives", () => {
  const input = fixture()
  const lines = Object.entries(input.overlayImages).map(([service, image]) => `  ${service}: { image: "${image}", build: !reset null }`)
  const source = `services:\n${lines.join("\n")}\n`
  assert.equal(renderReleaseOverlay(input.lock.images), source)
  assert.deepEqual(parseReleaseOverlay(source), input.overlayImages)
  for (const invalid of [source + lines[0], source + lines[0] + "\n" + lines[0], source + "  app: {}", source + "volumes: {}", source.replace("services:", "other:"), "x".repeat(16_385),
    source.replace("build: !reset null", "build: null"), source.replace(", build: !reset null", ""),
    source.replace("!reset null", "!override null"), source.replace("!reset null", "!reset {}"),
    source.replace("!reset null", "!reset null, command: [unreviewed]"),
  ]) {
    assert.throws(() => parseReleaseOverlay(invalid))
  }
})
