import assert from "node:assert/strict"
import test from "node:test"

import { openingChain } from "../src/flow/chain"
import { GEOAI_PIN, GEOAI_SKILLS, assessClaim, reviewChainClaims } from "../src/geoai/claim-gate"

test("the pinned GeoAI skill suite is cited and its behavior gate stays failed", () => {
  assert.equal(GEOAI_PIN.commit, "19937ce14c7d60d764732cc2688c6a3dd92f6d0e")
  assert.equal(GEOAI_PIN.installed, false)
  assert.equal(GEOAI_PIN.benchmarkAdopted, false)
  assert.equal(GEOAI_PIN.behavior.gatePassed, false)
  assert.equal(GEOAI_PIN.behavior.humanVerified, false)
  assert.equal(GEOAI_SKILLS.length, 18)
  const area = assessClaim({ kind: "area", crs: "EPSG:4326", unit: "m2" })
  assert.equal(area.stopped, true)
  assert.equal(area.skill, "geo-data-engineering")
  const change = assessClaim({ kind: "changed-area", sameSensor: true, sameSeason: true, registered: true, uncertainty: "stated" })
  assert.equal(change.stopped, false)
  const chainStops = reviewChainClaims(openingChain())
  assert.equal(chainStops.every((item) => item.stopped && item.invoked === false), true)
})
