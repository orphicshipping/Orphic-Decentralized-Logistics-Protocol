import assert from "node:assert/strict"
import test from "node:test"
import { validateBuildImageInputs } from "../src/pilot/build-image-inputs"

test("all eight canonical source-controlled build inputs require no local alias trust", () => {
  let inspected = 0
  const result = validateBuildImageInputs(process.cwd(), {}, () => { inspected++; throw new Error("Unexpected alias") })
  assert.equal(inspected, 0); assert.equal(Object.keys(result.references).length, 8)
  assert.equal(result.productionAuthorized, false)
  for (const value of Object.values(result.references)) assert.ok(value.reference.endsWith(`@${value.contentDigest}`))
})
test("same-content registry mirrors preserve the pin; mutable, option and different-content overrides refuse", () => {
  const defaults = validateBuildImageInputs(process.cwd(), {}, () => { throw new Error("Unexpected alias") })
  for (const [variable, value] of Object.entries(defaults.references)) {
    const mirror = `mirror.example.invalid/reviewed/worker@${value.contentDigest}`
    assert.equal(validateBuildImageInputs(process.cwd(), { [variable]: mirror }, () => { throw new Error("Unexpected alias") }).references[variable].reference, mirror)
    for (const rejected of ["worker:latest", "--privileged", "", "$(arbitrary-command)", `mirror.example.invalid/worker@sha256:${"f".repeat(64)}`]) assert.throws(() => validateBuildImageInputs(process.cwd(), { [variable]: rejected }, () => { throw new Error("Unexpected alias") }), /override changes/)
  }
})
test("local immutable IDs need an independently inspected matching repository digest, not just a familiar tag", () => {
  const local = `sha256:${"b".repeat(64)}`, pin = validateBuildImageInputs(process.cwd(), {}, () => { throw new Error("Unexpected alias") }).references.PILOT_NODE_BASE_IMAGE.contentDigest
  const accepted = validateBuildImageInputs(process.cwd(), { PILOT_NODE_BASE_IMAGE: local }, image => ({ id: image, os: "linux", architecture: "amd64", repoDigests: [`mirror.example.invalid/node@${pin}`] }))
  assert.equal(accepted.references.PILOT_NODE_BASE_IMAGE.reference, local)
  assert.throws(() => validateBuildImageInputs(process.cwd(), { PILOT_NODE_BASE_IMAGE: local }, () => ({ id: local, repoDigests: [`mirror.example.invalid/node@${pin}`], os: "linux", architecture: "arm64" })), /platform/)
  for (const inspected of [{ id: local, repoDigests: [] }, { id: local, repoDigests: [`mirror.example.invalid/node@sha256:${"f".repeat(64)}`] }, { id: `sha256:${"c".repeat(64)}`, repoDigests: [`mirror.example.invalid/node@${pin}`] }]) assert.throws(() => validateBuildImageInputs(process.cwd(), { PILOT_NODE_BASE_IMAGE: local }, () => ({ os: "linux", architecture: "amd64", ...inspected })), /no matching reviewed/)
})
