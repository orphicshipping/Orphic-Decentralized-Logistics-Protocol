import assert from "node:assert/strict"
import test from "node:test"

import { CAPABILITIES, FIXTURE, REPOSITORY_MAP } from "../src/architecture/construction"
import { INVENTORY } from "../src/platform/inventory"

test("the construction map covers the platform and keeps the fixture in its place", () => {
  assert.equal(FIXTURE.role, "synthetic-regression-fixture")
  assert.equal(FIXTURE.not, "platform-milestone")
  assert.equal(new Set(CAPABILITIES.map((item) => item.id)).size, CAPABILITIES.length)
  for (const capability of CAPABILITIES) {
    assert.ok(capability.owner)
    assert.ok(capability.where)
    assert.ok(capability.missing)
    assert.ok(capability.acceptance)
    assert.ok(capability.dependencies.every((id) => CAPABILITIES.some((item) => item.id === id)))
  }
  assert.equal(CAPABILITIES.find((item) => item.id === "remote-custody-and-production-identity")?.implementation, "blocked")
  assert.equal(CAPABILITIES.find((item) => item.id === "shared-contracts")?.implementation, "present")
  assert.equal(CAPABILITIES.find((item) => item.id === "scheduling-and-replay")?.implementation, "bounded")
  assert.equal(CAPABILITIES.find((item) => item.id === "identity-resolution")?.implementation, "bounded")
  assert.equal(CAPABILITIES.find((item) => item.id === "transformation-laws")?.implementation, "present")
  assert.equal(REPOSITORY_MAP.filter((repo) => repo.disposition === "not-integrated").length, 4)
  assert.equal(INVENTORY.length, 23)
  assert.equal(INVENTORY.some((source) => source.status === "eligible" && source.id === "fmcsa-qcmobile"), false)
})
