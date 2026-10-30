import assert from "node:assert/strict"
import test from "node:test"
import { assessShipmentException } from "../src/logistics/shipment-exception"
import { shipmentExceptionFixture } from "../src/pilot/shipment-exception-rehearsal"

test("retained late, timely and boundary-straddling intervals remain distinct advisory findings", () => {
  const r = shipmentExceptionFixture(), before = structuredClone(r)
  const late = assessShipmentException(r)
  assert.equal(late.result.category, "OBSERVED_EXCEPTION")
  assert.equal(late.result.recommendation, "REVIEW_OBSERVED_EXCEPTION")
  assert.equal(late.executionAuthorized, false)
  assert.equal(late.externalActionPerformed, false)
  assert.deepEqual(r, before)
  r.data.events[0]!.eventTime = { earliestAt: "2026-10-29T10:00:00.000Z", latestAt: "2026-10-29T10:05:00.000Z" }
  r.data.events[0]!.clockUncertaintyMs = 0
  assert.equal(assessShipmentException(r).result.category, "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE")
  r.data.events[0]!.clockUncertaintyMs = 1
  const possible = assessShipmentException(r)
  assert.equal(possible.result.category, "POSSIBLE_EXCEPTION")
  assert.equal(possible.result.interval!.latestAt, "2026-10-29T10:05:00.001Z")
})

test("unknown event, time, clock and rule support never become timely or zero", () => {
  for (const edit of [
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events = [] },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events[0]!.eventTime = null },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events[0]!.clockUncertaintyMs = null },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events[0]!.clockBasis = null },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events[0]!.receivedAt = null },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.rule.expectedByAt = null },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.rule.receivedAt = null },
  ]) { const r = shipmentExceptionFixture(); edit(r); if (!r.data.events.length) r.inputObservationIds = [...r.data.rule.sourceObservationIds]; assert.equal(assessShipmentException(r).result.category, "INSUFFICIENT_EVIDENCE") }
})

test("freshness and policy validity retain exact inclusive and exclusive endpoints", () => {
  const r = shipmentExceptionFixture()
  r.data.events[0]!.clockUncertaintyMs = 0
  r.data.rule.maxEvidenceAgeMs = 7_200_000
  r.data.events[0]!.eventTime = { earliestAt: "2026-10-29T10:00:00.000Z", latestAt: "2026-10-29T10:01:00.000Z" }
  assert.equal(assessShipmentException(r).result.category, "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE")
  r.data.rule.maxEvidenceAgeMs--
  assert.ok(assessShipmentException(r).result.events[0]!.reasons.includes("EVIDENCE_STALE"))
  r.data.rule.maxEvidenceAgeMs++
  r.data.rule.validUntil = r.asOf
  assert.ok(assessShipmentException(r).result.reasons.includes("RULE_EXPIRED"))
  r.data.rule.validUntil = "2026-10-29T12:00:00.001Z"
  r.data.rule.validFrom = r.asOf
  assert.equal(assessShipmentException(r).result.category, "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE")
})

test("future receipts cannot introduce earlier conflict; current one-sided conflicts hold both sources", () => {
  const r = shipmentExceptionFixture(), added = structuredClone(r.data.events[0]!)
  added.id = "late-known-report"; added.sourceObservationIds = ["obs-late-report"]; added.conflictsWith = ["obs-pilot-shipment-event"]
  added.receivedAt = "2026-10-29T13:00:00.000Z"
  r.data.events.push(added); r.inputObservationIds.push("obs-late-report")
  const prior = assessShipmentException(r)
  assert.equal(prior.result.category, "OBSERVED_EXCEPTION")
  assert.deepEqual(prior.result.excludedEventIds, ["late-known-report"])
  added.receivedAt = "2026-10-29T11:00:00.000Z"
  const current = assessShipmentException(r)
  assert.equal(current.result.category, "INSUFFICIENT_EVIDENCE")
  assert.ok(current.result.events.every(e => e.reasons.includes("CONFLICTING_SOURCE")))
  assert.equal(prior.result.category, "OBSERVED_EXCEPTION")
})

test("partial support and unlinked contradictory reports cannot yield a clear assessment", () => {
  const r = shipmentExceptionFixture()
  r.data.events[0]!.partial = true
  assert.equal(assessShipmentException(r).result.category, "INSUFFICIENT_EVIDENCE")
  r.data.events[0]!.partial = false
  const early = structuredClone(r.data.events[0]!); early.id = "early"; early.eventTime = { earliestAt: "2026-10-29T09:00:00.000Z", latestAt: "2026-10-29T09:01:00.000Z" }
  r.data.events.push(early)
  assert.ok(assessShipmentException(r).result.reasons.includes("CONTRADICTORY_EVENT_INTERVALS"))
})

test("exact tenant shipment asset rule and source bindings reject substitution and duplicate reports", () => {
  for (const edit of [
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events[0]!.shipmentId = "other-shipment" },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.rule.assetId = "other-asset" },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.inputObservationIds.push("unreferenced-source") },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.inputObservationIds.pop() },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.data.events.push(structuredClone(r.data.events[0]!)) },
    (r: ReturnType<typeof shipmentExceptionFixture>) => { r.tenantId = "bad tenant" },
  ]) { const r = shipmentExceptionFixture(); edit(r); assert.throws(() => assessShipmentException(r)) }
})

test("reordering reports preserves semantic assessment identity while raw request custody remains distinct", () => {
  const r = shipmentExceptionFixture(), second = structuredClone(r.data.events[0]!)
  second.id = "corroborating-report"; second.sourceObservationIds = ["obs-second"]
  r.data.events.push(second); r.inputObservationIds.push("obs-second")
  const first = assessShipmentException(r)
  r.data.events.reverse(); r.inputObservationIds.reverse()
  const reordered = assessShipmentException(r)
  assert.equal(first.assessmentDigest, reordered.assessmentDigest)
  assert.notEqual(first.inputDigest, reordered.inputDigest)
  r.data.rule.version = "2"
  assert.notEqual(first.ruleDigest, assessShipmentException(r).ruleDigest)
})

test("closed schemas refuse hidden actions, non-UTC clocks, accessors and resource excess", () => {
  const r = shipmentExceptionFixture()
  assert.throws(() => assessShipmentException({ ...r, executionAuthorized: true }))
  assert.throws(() => assessShipmentException({ ...r, data: { ...r.data, command: "dispatch" } }))
  assert.throws(() => assessShipmentException({ ...r, data: { ...r.data, events: Array(65).fill(r.data.events[0]) } }))
  let read = false
  Object.defineProperty(r.data.rule, "maxLatenessMs", { enumerable: true, get() { read = true; return 0 } })
  assert.throws(() => assessShipmentException(r)); assert.equal(read, false)
})
