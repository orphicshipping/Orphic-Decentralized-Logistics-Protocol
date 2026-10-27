import assert from "node:assert/strict"
import test from "node:test"

import { applyEvidence, decisionAt, LATER_REOPENING, openingChain } from "../src/flow/chain"
import { comparable } from "../src/flow/hypothesis"
import { assignFacility, entity, linkByName, relate } from "../src/flow/spine"
import { isFoundationError } from "../src/foundation/canonical"

test("upstream signals become an inferred flow and a versioned opportunity", () => {
  const chain = openingChain()
  const first = chain.versions[0]
  assert.equal(first.flow.status, "inferred")
  assert.equal(first.flow.shipmentRequirement, false)
  assert.equal(first.flow.quantityLow, null)
  assert.equal(first.opportunity.demandStatus, "inferred")
  assert.equal(first.opportunity.contribution, null)
  assert.equal(first.opportunity.missingCosts.includes("terminal-handling"), true)
  assert.equal(first.opportunity.booking, "dry-run")
  assert.equal(first.opportunity.production, "NO-GO")
  assert.equal(first.routes[0]?.excluded, true)
  assert.equal(first.observations[0]?.eventTime, "2026-10-20")
  assert.notEqual(first.observations[0]?.eventTime, first.observations[0]?.knowledgeTime)
  assert.equal(assignFacility(first.flow.origin, "place-plant").assigned, false)
  assert.equal(comparable(first.lane, { ...first.lane, offerUnit: "USD/container" }).comparable, false)
  assert.equal(first.entities.every((item) => item.canonicalId === null), true)
  const sameName = linkByName(
    entity({ id: "place-a", kind: "place", label: "Coastal Terminal", grain: "facility" }),
    entity({ id: "place-b", kind: "place", label: "coastal terminal", grain: "facility" }),
  )
  assert.equal(sameName.merged, false)
  assert.throws(
    () => relate({ id: "bad", type: "supplies", status: "confirmed", from: "a", to: "b", validFrom: null, validTo: null, sourceIds: ["inferred-only"] }),
    (error: unknown) => isFoundationError(error) && error.code === "relationship",
  )
})

test("a later report revises the route and keeps the earlier decision", () => {
  const opened = openingChain()
  const revised = applyEvidence(opened, LATER_REOPENING)
  assert.equal(revised.versions.length, 2)
  assert.equal(revised.duplicate, false)
  assert.equal(decisionAt(revised, 1).routes[0]?.excluded, true)
  assert.equal(decisionAt(revised, 1).knowledgeTime, "2026-10-24T22:00:00.000Z")
  assert.equal(revised.versions[1]?.routes[0]?.excluded, false)
  assert.equal(revised.versions[1]?.flow.shipmentRequirement, false)
  const again = applyEvidence(revised, LATER_REOPENING)
  assert.equal(again.duplicate, true)
  assert.equal(again.versions.length, 2)
  const refused = applyEvidence(opened, { ...LATER_REOPENING, id: "obs-award", state: "refused", value: null, presence: "missing", knowledgeTime: "2026-10-26T00:00:00.000Z" })
  assert.equal(refused.versions[1]?.invalidated.includes("flow-copper-1"), true)
})
