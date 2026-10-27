import assert from "node:assert/strict"
import test from "node:test"

import { COPPER_READY, copperObservations } from "../src/decision/example"
import { projectVolumeCost } from "../src/decision/nonlinear-cost"
import { observe } from "../src/decision/observation"
import { deriveRate, moneyFromRate } from "../src/decision/rate"
import { composeRoute, ROUTING_CONTRACT } from "../src/decision/routing"
import { buildSpatialIndex } from "../src/decision/spatial-index"
import { assessOpportunity } from "../src/decision/opportunity"
import { bookCase, openCase, quoteCase, recordOperationalOutcome } from "../src/decision/workflow"
import { isFoundationError } from "../src/foundation/canonical"

function rateObservation() {
  return observe({
    id: "obs-rate-source",
    subject: "lane:montreal-rotterdam",
    predicate: "carrier-rate",
    value: 180,
    presence: "present",
    unit: "USD/t",
    acquisitionId: "acq-rate-sheet-7",
    distributors: ["carrier-direct"],
    digest: "a".repeat(64),
    observationTime: "2026-10-24T20:00:00.000Z",
    observationScale: "UTC",
    receiptTime: "2026-10-24T20:01:00.000Z",
    frame: null,
    uncertainty: "carrier validity and capacity remain separate",
  })
}

test("a derived rate is versioned, traceable, and leaves its source unchanged", () => {
  const source = rateObservation()
  const derived = deriveRate(source, {
    id: "rate-normalized-1",
    contractId: "rate.normalize.mass.v1",
    contractVersion: "1.0.0",
    factor: 1.25,
    targetUnit: "USD/t",
    assumptions: ["illustrative normalization factor supplied by the operator"],
    applicability: "Only the retained carrier rate and stated factor.",
  })

  assert.equal(source.value, 180)
  assert.equal(derived.amount, 225)
  assert.deepEqual(derived.sourceObservationIds, [source.id])
  assert.equal(derived.transformation.version, "1.0.0")
  assert.equal(derived.admission, "UNADMITTED")

  const assessed = assessOpportunity({
    ...COPPER_READY,
    buy: moneyFromRate(derived),
  })
  assert.deepEqual(assessed.sourceObservationIds, [source.id])
})

test("intervals, partial coverage, and conflicts remain explicit", () => {
  const partial = observe({
    id: "obs-yard-thermal-partial",
    subject: "yard:sarnia",
    predicate: "thermal-activity",
    value: 0.72,
    presence: "partial",
    unit: "relative-index",
    acquisitionId: "thermal-pass-22",
    distributors: ["sensor-direct"],
    digest: "b".repeat(64),
    observationTime: null,
    observationScale: null,
    observationInterval: {
      start: "2026-10-24T02:00:00.000Z",
      end: "2026-10-24T02:15:00.000Z",
      scale: "UTC",
    },
    receiptTime: "2026-10-24T02:20:00.000Z",
    frame: "OGC:CRS84",
    uncertainty: "cloud obscures the western yard",
    coverage: {
      status: "partial",
      observed: ["eastern-yard", "15-minute-window"],
      missing: ["western-yard"],
      note: "Cloud mask retained.",
    },
    conflictsWith: ["obs-yard-gate-low-activity"],
    sourceKind: "thermal-infrared",
  })

  assert.equal(partial.observationInterval?.start, "2026-10-24T02:00:00.000Z")
  assert.equal(partial.coverage.status, "partial")
  assert.deepEqual(partial.coverage.missing, ["western-yard"])
  assert.deepEqual(partial.conflictsWith, ["obs-yard-gate-low-activity"])
  assert.equal(partial.presence, "partial")
})

test("a nonlinear volume-breakpoint contract retains partial source status", () => {
  const projection = projectVolumeCost({
    id: "cost-volume-1",
    volume: 12,
    volumeUnit: "t",
    currency: "USD",
    tiers: [
      { upTo: 10, rate: 100, sourceObservationId: "obs-rate-base", coverage: "complete" },
      { upTo: null, rate: 80, sourceObservationId: "obs-rate-break", coverage: "partial" },
    ],
    assumptions: ["The declared breakpoints apply to this shipment."],
    applicability: "Volumes from zero upward for the named carrier offer.",
  })

  assert.equal(projection.amount, 1_160)
  assert.equal(projection.status, "partial")
  assert.equal(projection.executableCost, false)
  assert.deepEqual(projection.sourceObservationIds, ["obs-rate-base", "obs-rate-break"])
  assert.deepEqual(projection.invalidatedBy, ["partial-source:obs-rate-break"])
  assert.equal(projection.uncertaintyMethod, "coverage-propagation.v1")
})

test("the R-tree returns a bounded non-authoritative view and refuses mixed frames", () => {
  const index = buildSpatialIndex([
    {
      id: "yard-sarnia",
      frame: "OGC:CRS84",
      bounds: { minX: -82.42, minY: 42.95, maxX: -82.38, maxY: 43.01 },
      sourceIds: ["obs-yard-sarnia"],
    },
    {
      id: "port-montreal",
      frame: "OGC:CRS84",
      bounds: { minX: -73.58, minY: 45.48, maxX: -73.52, maxY: 45.54 },
      sourceIds: ["obs-port-montreal"],
    },
  ])

  const view = index.search({ minX: -83, minY: 42, maxX: -82, maxY: 44 }, "OGC:CRS84")
  assert.equal(view.authoritative, false)
  assert.equal(view.contractVersion, "spatial.rtree.v1")
  assert.deepEqual(view.items.map((item) => item.id), ["yard-sarnia"])
  assert.deepEqual(view.sourceIds, ["obs-yard-sarnia"])

  assert.throws(
    () => buildSpatialIndex([
      { id: "wgs", frame: "OGC:CRS84", bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, sourceIds: ["obs-wgs"] },
      { id: "local", frame: "LOCAL:YARD", bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, sourceIds: ["obs-local"] },
    ]),
    (error: unknown) => isFoundationError(error) && error.code === "spatial-index",
  )
})

test("the routing contract preserves leg order and explains why a route is not feasible", () => {
  const route = composeRoute({
    id: "route-ca-eu-1",
    legs: [
      { id: "leg-yard-port", from: "Sarnia yard", to: "Montreal port", mode: "land", capacity: "confirmed", timing: "2026-10-25", sourceIds: ["obs-truck-capacity"] },
      { id: "leg-port-port", from: "Montreal port", to: "Rotterdam port", mode: "sea", capacity: "unknown", timing: null, sourceIds: ["obs-ocean-rate"] },
    ],
    assumptions: ["No transshipment outside the declared leg boundary."],
    applicability: "Planning comparison for the named origin, destination, and evidence set.",
  })

  assert.equal(route.contractVersion, ROUTING_CONTRACT.version)
  assert.deepEqual(route.legs.map((leg) => leg.id), ["leg-yard-port", "leg-port-port"])
  assert.equal(route.feasible, false)
  assert.deepEqual(route.invalidatedBy, ["leg-port-port:capacity-unconfirmed", "leg-port-port:timing-unconfirmed"])
  assert.deepEqual(route.sourceObservationIds, ["obs-truck-capacity", "obs-ocean-rate"])
  assert.equal(route.authoritative, false)
})

test("quote and booking outcomes append observations with lineage", () => {
  const source = copperObservations()[0]
  assert.ok(source)
  const opened = openCase("ready", COPPER_READY, [source])
  const quoted = quoteCase(opened, { at: "2026-10-24T22:05:00.000Z", scale: "UTC" })
  const quoteObservation = quoted.observations.at(-1)

  assert.equal(quoteObservation?.predicate, "decision.quote.outcome")
  assert.equal(quoteObservation?.value, "drafted")
  assert.deepEqual(quoteObservation?.sourceIds, [source.id])
  assert.equal(opened.observations.length, 1)

  const booked = bookCase(quoted, { at: "2026-10-24T22:10:00.000Z", scale: "UTC" })
  const bookingObservation = booked.observations.at(-1)
  assert.equal(bookingObservation?.predicate, "decision.booking.outcome")
  assert.equal(bookingObservation?.value, "approved")
  assert.deepEqual(bookingObservation?.sourceIds, [quoteObservation?.id])
  assert.equal(booked.observations.length, 3)
  assert.equal(booked.observations[0], source)

  const withFeedback = recordOperationalOutcome(booked, {
    id: "outcome-transit-1",
    predicate: "transit.actual",
    value: "arrived-four-hours-late",
    presence: "partial",
    unit: null,
    at: "2026-10-25T09:00:00.000Z",
    scale: "UTC",
    uncertainty: "destination gate-out time is still missing",
    coverage: {
      status: "partial",
      observed: ["arrival"],
      missing: ["gate-out"],
      note: "Carrier arrival message retained as received.",
    },
    sourceIds: [bookingObservation?.id ?? ""],
  })
  assert.equal(booked.observations.length, 3)
  assert.equal(withFeedback.observations.length, 4)
  assert.equal(withFeedback.confidence.basisObservationIds.length, 1)
  assert.equal(withFeedback.confidence.partial, 1)
  assert.equal(withFeedback.confidence.rating, "limited")
})
