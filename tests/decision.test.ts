import assert from "node:assert/strict"
import test from "node:test"

import { COPPER_CANDIDATE, COPPER_READY, copperFlow, copperObservations } from "../src/decision/example"
import { deriveEstimate, independentCount, observe } from "../src/decision/observation"
import { assessOpportunity } from "../src/decision/opportunity"
import { placeContext } from "../src/decision/place"
import { relate, useAs } from "../src/decision/relate"
import { bookCase, filterCase, monitorCase, openCase, quoteCase, reconcileCase } from "../src/decision/workflow"
import { isFoundationError } from "../src/foundation/canonical"

test("a visible spread stays a candidate until capacity, timing, terms, and costs are present", () => {
  const candidate = assessOpportunity(COPPER_CANDIDATE)
  assert.equal(candidate.spread, 300)
  assert.equal(candidate.margin, null)
  assert.equal(candidate.executable, false)
  assert.equal(candidate.stage, "candidate")
  assert.equal(candidate.independentSources, 1)
  assert.equal(candidate.mirroredAcquisitions.includes("illustrated-spread"), true)
  assert.equal(candidate.production, "NO-GO")
  const ready = assessOpportunity(COPPER_READY)
  assert.equal(ready.executable, true)
  assert.equal(ready.margin, 300 - 180 - 40)
  assert.equal(ready.admission, "UNADMITTED")
  const mismatched = assessOpportunity({ ...COPPER_READY, sell: { amount: 9000, unit: "USD/lb", presence: "present" } })
  assert.equal(mismatched.spread, null)
  assert.equal(mismatched.reasons.includes("unit-mismatch"), true)
})

test("the decision moves through quote, booking, monitoring, and reconciliation without overwriting evidence", () => {
  const source = copperObservations()[0]
  const estimate = deriveEstimate(source, { id: "est-freight", value: 180, assumptions: ["quote held until invoice"], uncertainty: "illustration" })
  assert.equal(source.value, 180)
  assert.equal(estimate.derivedFrom, source.id)
  assert.notEqual(estimate.id, source.id)
  const opened = openCase("copper-worked", COPPER_CANDIDATE, [source, estimate])
  const quoted = quoteCase(opened)
  assert.equal(quoted.stage, "quoted")
  assert.throws(() => bookCase(quoted), (error: unknown) => isFoundationError(error) && error.code === "decision")
  const booked = bookCase(quoteCase(openCase("ready", COPPER_READY, [source, estimate])))
  assert.equal(booked.stage, "booked")
  assert.equal(booked.production, "NO-GO")
  assert.throws(
    () => monitorCase(booked, { status: "arrived", at: null, scale: null }),
    (error: unknown) => isFoundationError(error) && error.code === "decision",
  )
  const watched = monitorCase(booked, { status: "at load port", at: "2026-10-24T22:00:00.000Z", scale: "UTC" })
  assert.equal(watched.events[0]?.stamp.role, "receipt")
  const closed = reconcileCase(watched, { estimated: 180, observed: 200, unit: "USD/t" })
  assert.equal(closed.reconciliation?.variance, 20)
  assert.equal(closed.observations[0]?.value, 180)
  assert.equal(filterCase(closed, (item) => item.kind === "estimate").authoritative, false)
  assert.throws(
    () => reconcileCase(watched, { estimated: 1, observed: 200, unit: "USD/t" }),
    (error: unknown) => isFoundationError(error) && error.code === "decision",
  )
})

test("relationship kinds and unframed coordinates stay distinct", () => {
  const flow = copperFlow()
  assert.equal(useAs(flow, "physical-flow").kind, "physical-flow")
  assert.throws(() => useAs(flow, "permission"), (error: unknown) => isFoundationError(error) && error.code === "relationship")
  const permission = relate({ id: "may-read", kind: "permission", from: "principal", to: "source", sourceIds: ["policy"] })
  assert.throws(() => useAs(permission, "causal"), (error: unknown) => isFoundationError(error) && error.code === "relationship")
  assert.throws(
    () => placeContext({ name: "port", lon: 1, lat: 2, frame: null, uncertainty: null, freshness: null }),
    (error: unknown) => isFoundationError(error) && error.code === "frame",
  )
  const placed = placeContext({ name: "port", lon: null, lat: null, frame: "OGC:CRS84", uncertainty: "unknown", freshness: null })
  assert.equal(placed.geodeticCertificate, false)
  const seen = observe({
    id: "blank",
    subject: "mass",
    predicate: "kg",
    value: null,
    presence: "missing",
    unit: "kg",
    acquisitionId: "mass",
    distributors: ["desk"],
    digest: null,
    observationTime: null,
    observationScale: null,
    receiptTime: null,
    frame: null,
    uncertainty: null,
  })
  assert.equal(seen.value, null)
  assert.equal(independentCount([{ acquisitionId: "same", distributors: ["a", "b"] }]).count, 1)
})
