import assert from "node:assert/strict"
import test from "node:test"

import { COPPER_CANDIDATE } from "../src/decision/example"
import { observe } from "../src/decision/observation"
import { captureOperationalSettlement, type OperationalSettlement } from "../src/decision/settlement"
import { openCase } from "../src/decision/workflow"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { retrieveSystemSubgraph, type SystemGraph } from "../src/scientific/system-graph"
import { createGovernedTwinOverlay, validateGovernedTwinOverlay } from "../src/twin/governed-overlay"

const tenantId = "tenant-huron"
const digest = (character: string) => `sha256:${character.repeat(64)}`

function graph(): SystemGraph {
  return {
    contract: "governed-system-graph.v1",
    tenantId,
    nodes: [
      { id: "obs-rate", tenantId, kind: "observation", contentDigest: digest("1"), sourceObservationIds: ["source-operational"], partial: true, attributes: { amount: 240, capacity: null } },
      { id: "model-margin", tenantId, kind: "model", contentDigest: digest("2"), sourceObservationIds: ["source-operational"], partial: true, attributes: { contract: "margin.v1" } },
    ],
    edges: [
      { id: "edge-input", tenantId, kind: "input-to", from: "obs-rate", to: "model-margin", sourceObservationIds: ["source-operational"], attributes: {} },
    ],
  }
}

function settlementCapture() {
  const source = observe({
    id: "source-operational",
    subject: "shipment-17",
    predicate: "operational-source",
    value: "retained",
    presence: "present",
    unit: null,
    acquisitionId: "acquisition-operational",
    distributors: ["operations"],
    digest: hashCanonical({ source: "operational" }),
    observationTime: "2026-09-03T00:00:00.000Z",
    observationScale: "UTC",
    receiptTime: "2026-09-03T00:00:00.000Z",
    frame: null,
    uncertainty: "retained operational record",
  })
  const observed = <T>(value: T) => ({ presence: "observed" as const, value, sourceIds: [source.id], uncertainty: "retained operational record" })
  const absent = { presence: "absent" as const, reason: "pending" as const, detail: "The invoice has not closed.", sourceIds: [source.id] }
  const settlement: OperationalSettlement = {
    settlementId: "settlement-17",
    knownAt: "2026-09-03T00:00:00.000Z",
    timeScale: "UTC",
    pickupAt: observed("2026-09-01T14:00:00.000Z"),
    deliveredAt: observed("2026-09-02T18:00:00.000Z"),
    originArrivedAt: observed("2026-09-01T13:45:00.000Z"),
    originDepartedAt: observed("2026-09-01T14:15:00.000Z"),
    destinationArrivedAt: observed("2026-09-02T17:45:00.000Z"),
    destinationDepartedAt: observed("2026-09-02T18:30:00.000Z"),
    carrierInvoice: observed({ amount: 1500, currency: "CAD" }),
    accessorialCost: observed({ amount: 100, currency: "CAD" }),
    shipperRevenue: observed({ amount: 2200, currency: "CAD" }),
    damageCost: absent,
    rejected: observed(0),
  }
  return captureOperationalSettlement(tenantId, openCase("case-settlement", COPPER_CANDIDATE, [source]), settlement)
}

test("governed twin overlay binds graph and partial settlement evidence without promotion", () => {
  const retrieval = retrieveSystemSubgraph(graph(), { seedNodeIds: ["model-margin"], direction: "both", maxDepth: 2, maxNodes: 10 })
  const overlay = createGovernedTwinOverlay({ tenantId, graphRetrievals: [retrieval], settlements: [settlementCapture()] })
  assert.equal(validateGovernedTwinOverlay(overlay, tenantId).overlayDigest, overlay.overlayDigest)
  assert.equal(overlay.standing, "UNADMITTED")
  assert.equal(overlay.authoritative, false)
  assert.deepEqual(overlay.sourceObservationIds, ["source-operational"])
  const missingMargin = overlay.settlements[0]!.observations.find((observation) => observation.predicate.endsWith("realized-margin"))!
  assert.equal(missingMargin.presence, "missing")
  assert.equal(missingMargin.value, null)
  assert.deepEqual(overlay.settlements[0]!.absentMetrics, ["realized-margin"])
  assert.equal(overlay.settlements[0]!.tenantId, tenantId)
})

test("governed twin overlay refuses cross-tenant, tampered, promoted, and nonfinite evidence", () => {
  const retrieval = retrieveSystemSubgraph(graph(), { seedNodeIds: ["model-margin"], direction: "both", maxDepth: 2, maxNodes: 10 })
  const overlay = createGovernedTwinOverlay({ tenantId, graphRetrievals: [retrieval] })
  assert.throws(
    () => createGovernedTwinOverlay({ tenantId, graphRetrievals: [{ ...retrieval, nodes: retrieval.nodes.map((node, index) => index === 0 ? { ...node, tenantId: "other-tenant" } : node) }] }),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-tenant",
  )
  assert.throws(
    () => createGovernedTwinOverlay({ tenantId: "other-tenant", settlements: [settlementCapture()] }),
    (error: unknown) => isFoundationError(error) && error.code === "twin-overlay-settlement",
  )
  assert.throws(
    () => validateGovernedTwinOverlay({ ...overlay, authoritative: true }, tenantId),
    (error: unknown) => isFoundationError(error) && error.code === "twin-overlay",
  )
  assert.throws(
    () => validateGovernedTwinOverlay({ ...overlay, graphRetrievals: [{ ...overlay.graphRetrievals[0]!, truncated: !overlay.graphRetrievals[0]!.truncated }] }, tenantId),
    (error: unknown) => isFoundationError(error) && error.code === "twin-overlay-integrity",
  )
  const nonfinite = { ...retrieval, nodes: retrieval.nodes.map((node, index) => index === 0 ? { ...node, attributes: { value: Number.POSITIVE_INFINITY } } : node) }
  assert.throws(
    () => createGovernedTwinOverlay({ tenantId, graphRetrievals: [nonfinite] }),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-json",
  )
})

test("governed twin overlay has an independent response-size bound", () => {
  const nodes = Array.from({ length: 600 }, (_, index) => ({
    id: `evidence-${index}`,
    tenantId,
    kind: "observation" as const,
    contentDigest: digest((index % 10).toString()),
    sourceObservationIds: ["source-operational"],
    partial: true,
    attributes: { payload: "x".repeat(3_900) },
  }))
  const source: SystemGraph = { contract: "governed-system-graph.v1", tenantId, nodes, edges: [] }
  const retrieval = retrieveSystemSubgraph(source, { seedNodeIds: nodes.map((node) => node.id), direction: "both", maxDepth: 0, maxNodes: nodes.length })
  assert.throws(
    () => createGovernedTwinOverlay({ tenantId, graphRetrievals: [retrieval] }),
    (error: unknown) => isFoundationError(error) && error.code === "twin-overlay-size",
  )
})
