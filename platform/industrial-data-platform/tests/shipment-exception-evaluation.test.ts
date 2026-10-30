import assert from "node:assert/strict"
import test from "node:test"
import { evaluateShipmentExceptions } from "../src/logistics/shipment-exception-evaluation"
import { shipmentExceptionEvaluationFixture } from "../src/pilot/shipment-exception-rehearsal"

test("offline labels yield independent confusion counts with separate abstention denominators", () => {
  const input = shipmentExceptionEvaluationFixture(), result = evaluateShipmentExceptions(input)
  assert.deepEqual(result.result.confusion, { truePositive: 1, falsePositive: 1, trueNegative: 1, falseNegative: 1 })
  assert.equal(result.result.totalCases, 6)
  assert.equal(result.result.knownLabelCases, 5)
  assert.equal(result.result.unknownLabelCases, 1)
  assert.equal(result.result.determinateKnownLabelCases, 4)
  assert.equal(result.result.abstentionsWithKnownException, 1)
  assert.deepEqual(result.result.falseAlertRate, { numerator: 1, denominator: 2, value: 0.5 })
  assert.deepEqual(result.result.missedExceptionRateAmongDeterminate, { numerator: 1, denominator: 2, value: 0.5 })
  assert.equal(result.result.empiricalAcceptanceEstablished, false)
  assert.equal(result.result.labelIndependenceEstablished, false)
  assert.equal(result.executionAuthorized, false)
})

test("missing labels and workload timings never enter denominators as observed zeros", () => {
  const input = shipmentExceptionEvaluationFixture()
  input.data.cases.forEach(c => { c.label = null; c.reviewDurationMs = null; c.resolutionDurationMs = null; c.latencyMs = null })
  const result = evaluateShipmentExceptions(input)
  assert.deepEqual(result.result.falseAlertRate, { numerator: 0, denominator: 0, value: null })
  assert.equal(result.result.knownLabelCases, 0)
  assert.equal(result.result.unknownLabelCases, 6)
  assert.deepEqual(result.result.reviewDurationMs, { observedCount: 0, unknownCount: 6, minimum: null, median: null, p95: null, maximum: null, total: null })
  assert.equal(result.partial, true)
})

test("actual zero workload is retained and nearest-rank latency percentile is explicit", () => {
  const input = shipmentExceptionEvaluationFixture()
  input.data.cases.forEach((c, i) => { c.reviewDurationMs = i === 0 ? 0 : null; c.latencyMs = i * 10 })
  const result = evaluateShipmentExceptions(input)
  assert.equal(result.result.reviewDurationMs.observedCount, 1)
  assert.equal(result.result.reviewDurationMs.unknownCount, 5)
  assert.equal(result.result.reviewDurationMs.total, 0)
  assert.equal(result.result.latencyMs.median, 25)
  assert.equal(result.result.latencyMs.p95, 50)
})

test("future or unknown label receipt stays ungraded at the evaluation cutoff", () => {
  const input = shipmentExceptionEvaluationFixture()
  input.data.cases[0]!.labelReceivedAt = "2026-10-30T00:00:00.000Z"
  input.data.cases[1]!.labelReceivedAt = null
  const result = evaluateShipmentExceptions(input)
  assert.equal(result.result.knownLabelCases, 3)
  assert.equal(result.result.unknownLabelCases, 3)
  assert.equal(result.result.confusion.truePositive, 0)
  assert.equal(result.result.confusion.falsePositive, 0)
  assert.equal(result.result.latencyMs.observedCount, 4)
  assert.equal(result.result.latencyMs.unknownCount, 2)
})

test("labels cannot reuse assessed source identity and nested tenant, cutoff or source substitutions refuse", () => {
  for (const change of [
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[0]!.labelObservationIds = [...r.data.cases[0]!.request.inputObservationIds] },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[0]!.request.tenantId = "other-tenant" },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[0]!.request.asOf = "2026-10-31T00:00:00.000Z" },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.inputObservationIds.pop() },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[1]!.id = r.data.cases[0]!.id },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[0]!.latencyMs = -1 },
    (r: ReturnType<typeof shipmentExceptionEvaluationFixture>) => { r.data.cases[1]!.request = structuredClone(r.data.cases[0]!.request) },
  ]) { const r = shipmentExceptionEvaluationFixture(); change(r); assert.throws(() => evaluateShipmentExceptions(r)) }
})

test("input and independent labels remain immutable and later correction creates a different result", () => {
  const input = shipmentExceptionEvaluationFixture(), original = structuredClone(input)
  const first = evaluateShipmentExceptions(input)
  assert.deepEqual(input, original)
  assert.deepEqual(evaluateShipmentExceptions(input), first)
  input.data.cases[1]!.label = "EXCEPTION"
  const corrected = evaluateShipmentExceptions(input)
  assert.equal(first.result.confusion.falsePositive, 1)
  assert.equal(corrected.result.confusion.falsePositive, 0)
  assert.notEqual(first.contentDigest, corrected.contentDigest)
})
