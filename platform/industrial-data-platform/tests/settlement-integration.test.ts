import assert from "node:assert/strict"
import test from "node:test"

import { COPPER_CANDIDATE } from "../src/decision/example"
import { observe } from "../src/decision/observation"
import { captureOperationalSettlement, type OperationalSettlement } from "../src/decision/settlement"
import { openCase } from "../src/decision/workflow"
import { isFoundationError } from "../src/foundation/canonical"

const ids = ["pickup", "delivery", "origin-arrival", "origin-departure", "destination-arrival", "destination-departure", "carrier", "accessorial", "revenue", "damage", "rejected"]
const tenantId = "tenant-a"

function decision() {
  return openCase("case-settlement", COPPER_CANDIDATE, ids.map((id, index) => observe({
    id: `source-${id}`,
    subject: "shipment-17",
    predicate: id,
    value: String(index),
    presence: "present",
    unit: null,
    acquisitionId: `acquisition-${id}`,
    distributors: ["operations"],
    digest: String(index + 1).padStart(64, "0"),
    observationTime: "2026-09-03T00:00:00.000Z",
    observationScale: "UTC",
    receiptTime: "2026-09-03T00:00:00.000Z",
    frame: null,
    uncertainty: "fixture",
    sourceIds: [],
  })))
}

const observed = <T>(value: T, source: string) => ({ presence: "observed" as const, value, sourceIds: [`source-${source}`], uncertainty: "operational system record" })
const absent = (source: string) => ({ presence: "absent" as const, reason: "pending" as const, detail: "The source has not closed.", sourceIds: [`source-${source}`] })

function settlement(): OperationalSettlement {
  return {
    settlementId: "settlement-17",
    knownAt: "2026-09-03T00:00:00.000Z",
    timeScale: "UTC",
    pickupAt: observed("2026-09-01T14:00:00.000Z", "pickup"),
    deliveredAt: observed("2026-09-02T18:00:00.000Z", "delivery"),
    originArrivedAt: observed("2026-09-01T13:45:00.000Z", "origin-arrival"),
    originDepartedAt: observed("2026-09-01T14:15:00.000Z", "origin-departure"),
    destinationArrivedAt: observed("2026-09-02T17:45:00.000Z", "destination-arrival"),
    destinationDepartedAt: observed("2026-09-02T18:30:00.000Z", "destination-departure"),
    carrierInvoice: observed({ amount: 1500, currency: "CAD" }, "carrier"),
    accessorialCost: observed({ amount: 100, currency: "CAD" }, "accessorial"),
    shipperRevenue: observed({ amount: 2200, currency: "CAD" }, "revenue"),
    damageCost: observed({ amount: 0, currency: "CAD" }, "damage"),
    rejected: observed(0, "rejected"),
  }
}

test("settlement feedback produces traceable transit, dwell, margin, and rejection observations", () => {
  const captured = captureOperationalSettlement(tenantId, decision(), settlement())
  assert.equal(captured.tenantId, tenantId)
  const byPredicate = new Map(captured.decision.observations.map((row) => [row.predicate, row]))
  assert.equal(byPredicate.get("decision.operational.actual-transit-hours")?.value, 28)
  assert.equal(byPredicate.get("decision.operational.actual-dwell-minutes")?.value, 75)
  assert.equal(byPredicate.get("decision.operational.realized-margin")?.value, 600)
  assert.equal(byPredicate.get("decision.operational.realized-margin")?.unit, "CAD")
  assert.equal(byPredicate.get("decision.operational.rejection-indicator")?.value, 0)
  assert.equal(captured.recordedObservationIds.length, 4)
  assert.deepEqual(captured.absentMetrics, [])
  assert.equal(captured.authoritative, false)
  assert.equal(captured.decision.confidence.basisObservationIds.length, 4)
})

test("settlement feedback retains missing outcomes and refuses implicit currency conversion", () => {
  const partial = settlement()
  partial.destinationDepartedAt = absent("destination-departure")
  partial.damageCost = absent("damage")
  const captured = captureOperationalSettlement(tenantId, decision(), partial)
  const byPredicate = new Map(captured.decision.observations.map((row) => [row.predicate, row]))
  assert.equal(byPredicate.get("decision.operational.actual-dwell-minutes")?.presence, "missing")
  assert.equal(byPredicate.get("decision.operational.realized-margin")?.presence, "missing")
  assert.deepEqual(captured.absentMetrics, ["actual-dwell-minutes", "realized-margin"])
  const conflicted = settlement()
  conflicted.carrierInvoice = observed({ amount: 1200, currency: "USD" }, "carrier")
  assert.throws(
    () => captureOperationalSettlement(tenantId, decision(), conflicted),
    (error: unknown) => isFoundationError(error) && error.code === "settlement-currency",
  )
})

test("operational observation identity covers unit, coverage, and presence", () => {
  const first = captureOperationalSettlement(tenantId, decision(), settlement()).decision.observations.find((row) => row.predicate.endsWith("realized-margin"))!
  const changed = settlement()
  changed.shipperRevenue = observed({ amount: 2200, currency: "USD" }, "revenue")
  changed.carrierInvoice = observed({ amount: 1500, currency: "USD" }, "carrier")
  changed.accessorialCost = observed({ amount: 100, currency: "USD" }, "accessorial")
  changed.damageCost = observed({ amount: 0, currency: "USD" }, "damage")
  const second = captureOperationalSettlement(tenantId, decision(), changed).decision.observations.find((row) => row.predicate.endsWith("realized-margin"))!
  assert.notEqual(first.digest, second.digest)
})

test("settlement capture fails closed on malformed, non-canonical, and unretained input", () => {
  assert.throws(
    () => captureOperationalSettlement(tenantId, decision(), null as never),
    (error: unknown) => isFoundationError(error) && error.code === "settlement",
  )
  assert.throws(
    () => captureOperationalSettlement(tenantId, decision(), { ...settlement(), unexpected: true } as never),
    (error: unknown) => isFoundationError(error) && error.code === "settlement",
  )
  assert.throws(
    () => captureOperationalSettlement(tenantId, decision(), { ...settlement(), knownAt: "2026-09-03T00:00:00Z" }),
    (error: unknown) => isFoundationError(error) && error.code === "settlement-time",
  )
  const unknownSource = settlement()
  unknownSource.rejected = { ...unknownSource.rejected, sourceIds: ["source-not-retained"] }
  assert.throws(
    () => captureOperationalSettlement(tenantId, decision(), unknownSource),
    (error: unknown) => isFoundationError(error) && error.code === "settlement-lineage",
  )
  assert.throws(
    () => captureOperationalSettlement("tenant/escape", decision(), settlement()),
    (error: unknown) => isFoundationError(error) && error.code === "settlement-tenant",
  )
})
