import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { publishGeneratedReleaseBundle } from "../src/pilot/release-bundle"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-image-map"
import { parseReleaseOverlay, verifyReleaseImageEnvironment } from "../src/pilot/release-readiness"

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-bundle-test-")), deployment = path.join(root, "deploy/pilot")
  fs.mkdirSync(deployment, { recursive: true })
  execFileSync("git", ["init", "--initial-branch=main", root], { stdio: "ignore" })
  fs.writeFileSync(path.join(root, ".gitignore"), "/deploy/pilot/.image-digests.env\n/deploy/pilot/compose.images.yml\n/deploy/pilot/image-lock.json\n/deploy/pilot/reports/\n")
  const lock = createCompleteReleaseLock({ release: "fixture", commit: "a".repeat(40), images: Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`])), configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "d".repeat(64)])) })
  return { root, deployment, lock, close: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test("one producer publishes a private complete environment/overlay with lock last and rechecks source", () => {
  const f = fixture()
  try {
    let checks = 0
    publishGeneratedReleaseBundle(f.root, f.lock, () => {
      checks++
      if (checks === 2) assert.equal(fs.existsSync(path.join(f.deployment, "image-lock.json")), false)
      if (checks === 3) {
        verifyReleaseImageEnvironment(fs.readFileSync(path.join(f.deployment, ".image-digests.env"), "utf8"), f.lock.images)
        assert.equal(parseReleaseOverlay(fs.readFileSync(path.join(f.deployment, "compose.images.yml"), "utf8")).postgres, f.lock.images.postgres)
      }
    })
    assert.equal(checks, 3)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.deployment, "image-lock.json"), "utf8")), f.lock)
    for (const name of ["image-lock.json", ".image-digests.env", "compose.images.yml"]) assert.equal(fs.statSync(path.join(f.deployment, name)).mode & 0o777, 0o600)
    assert.deepEqual(fs.readdirSync(path.join(f.deployment, "reports")), [])
  } finally { f.close() }
})

test("source change during staging publishes no artifacts and cleans its own staging directory", () => {
  const f = fixture()
  try {
    let checks = 0
    assert.throws(() => publishGeneratedReleaseBundle(f.root, f.lock, () => { if (++checks === 2) throw new Error("Changed source") }), /Changed source/)
    for (const name of ["image-lock.json", ".image-digests.env", "compose.images.yml"]) assert.equal(fs.existsSync(path.join(f.deployment, name)), false)
    assert.deepEqual(fs.readdirSync(path.join(f.deployment, "reports")), [])
  } finally { f.close() }
})

test("asynchronous validation and writable staging cannot publish a release lock", () => {
  const f = fixture()
  try {
    assert.throws(() => publishGeneratedReleaseBundle(f.root, f.lock, async () => { throw new Error("Deferred source failure") }), /synchronously/)
    assert.equal(fs.existsSync(path.join(f.deployment, "image-lock.json")), false)
    fs.mkdirSync(path.join(f.deployment, "reports"), { mode: 0o700 }); fs.chmodSync(path.join(f.deployment, "reports"), 0o777)
    assert.throws(() => publishGeneratedReleaseBundle(f.root, f.lock, () => {}), /untrusted writes/)
    assert.equal(fs.existsSync(path.join(f.deployment, "image-lock.json")), false)
  } finally { f.close() }
})

test("linked, multiply-linked or nonignored destinations cannot be replaced by publication", () => {
  for (const mode of ["symlink", "hardlink", "not-ignored"] as const) {
    const f = fixture()
    try {
      const protectedFile = path.join(f.root, "protected"), destination = path.join(f.deployment, "image-lock.json")
      fs.writeFileSync(protectedFile, "original")
      if (mode === "symlink") fs.symlinkSync(protectedFile, destination)
      if (mode === "hardlink") fs.linkSync(protectedFile, destination)
      if (mode === "not-ignored") fs.writeFileSync(path.join(f.root, ".gitignore"), "")
      assert.throws(() => publishGeneratedReleaseBundle(f.root, f.lock, () => {}))
      assert.equal(fs.readFileSync(protectedFile, "utf8"), "original")
    } finally { f.close() }
  }
})
