import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { telemetryAnalysisRehearsalCases } from "../src/pilot/telemetry-analysis-rehearsal"
import { executeTelemetryAnalysis, TELEMETRY_ANALYSIS_TRANSFORMATIONS } from "../src/pilot/telemetry-analysis"

type Obj = Record<string, unknown>
type Event = { id: string; sourceObservationId: string; service: string; kind: string; observedAt: string | null; receivedAt: string; partial: boolean; conflictsWith: string[]; value: Obj }
type Request = { contract: string; tenantId: string; operationId: string; inputObservationIds: string[]; data: { window: { startAt: string; endAt: string; asOf: string }; collection: { complete: boolean; truncated: boolean; expectedServices: string[]; sourceObservationIds: string[] }; policy: { minimumSampleCount: number; maxErrorRatio: number | null; maxLogP95DurationMs: number | null; maxQueueDepth: number | null }; records: Event[] } }
type Duration = { knownCount: number; missingCount: number; min: number | null; max: number | null; mean: number | null; p95: number | null; quantileMethod: string }
type Service = { service: string; eligibleRecordCount: number; excludedRecordIds: string[]; sampleRecordRatePerSecond: number; logs: { count: number; successCount: number; failureCount: number; unknownOutcomeCount: number; errorSeverityCount: number; knownOutcomeFailureRatio: number | null; durationMs: Duration }; spans: { count: number; distinctSuppliedTraceCount: number; unresolvedParentRecordIds: string[]; durationMs: Duration }; metrics: Obj[]; alerts: { name: string; state: string; value: number | null }[]; state: string }
type Receipt = { contract: string; tenantId: string; inputDigest: string; contentDigest: string; sourceObservationIds: string[]; standing: string; authoritative: boolean; measurementSupportEstablished: boolean; executionAuthorized: boolean; partial: boolean; result: { collectionCoverageEstablished: boolean; traceCompletenessEstablished: boolean; alertsNotified: boolean; records: { event: Event; eligible: boolean; reasons: string[] }[]; assessment: Service[] | null } }
const assess = "telemetry.window-assess", normalize = "telemetry.normalize-events"
function fixture(id = assess): Request { return structuredClone(telemetryAnalysisRehearsalCases().find((item) => item.transformationId === id)!.payload) as Request }
function run(request: Request): Receipt { return executeTelemetryAnalysis(request.contract.replace(".request.v1", ""), request) as Receipt }
function service(request: Request): Service { return run(request).result.assessment![0] }
function lineage(request: Request): void { request.inputObservationIds = [...new Set([...request.data.collection.sourceObservationIds, ...request.data.records.flatMap((event) => [event.sourceObservationId, ...event.conflictsWith])])].sort() }
function addMetric(request: Request, id: string, at: string, value: number | null, temporality: string, start: string | null): Event {
  const event = { ...structuredClone(request.data.records[2]), id, observedAt: at, receivedAt: "2026-10-27T12:01:00.000Z", value: { name: "processed-count", unit: "count", temporality, value, intervalStartAt: start } }
  request.data.records.push(event); return event
}

test("native telemetry methods are deterministic, immutable and preserve exact unadmitted source custody", () => {
  assert.deepEqual(Object.keys(TELEMETRY_ANALYSIS_TRANSFORMATIONS), [normalize, assess])
  for (const id of [normalize, assess]) {
    const request = fixture(id), original = structuredClone(request), receipt = run(request)
    assert.equal(receipt.contract, `${id}.receipt.v1`); assert.equal(receipt.inputDigest, `sha256:${hashCanonical(request)}`)
    const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(request, original); assert.deepEqual(run(request), receipt)
    assert.deepEqual(receipt.sourceObservationIds, request.inputObservationIds)
    assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
    assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.result.collectionCoverageEstablished, false)
    assert.equal(receipt.result.alertsNotified, false); assert.equal(receipt.result.traceCompletenessEstablished, false)
    assert.equal(receipt.result.assessment === null, id === normalize)
  }
})

test("finite-window rates, nearest-rank latency and error ratios use separate explicit observed samples", () => {
  const result = service(fixture())
  assert.equal(result.eligibleRecordCount, 4); assert.equal(result.sampleRecordRatePerSecond, 4 / 60)
  assert.equal(result.logs.successCount, 1); assert.equal(result.logs.failureCount, 1); assert.equal(result.logs.knownOutcomeFailureRatio, 0.5)
  assert.deepEqual(result.logs.durationMs, { knownCount: 2, missingCount: 0, min: 100, max: 200, mean: 150, p95: 200, quantileMethod: "nearest-rank-on-supplied-non-null-samples" })
  assert.equal(result.spans.durationMs.mean, 75); assert.equal(result.spans.count, 1); assert.equal(result.spans.distinctSuppliedTraceCount, 1)
  assert.deepEqual(result.alerts.map((alert) => alert.state), Array(3).fill("BREACH_IN_OBSERVED_SAMPLE"))
  assert.equal(result.state, "OBSERVED_THRESHOLD_BREACH")
})

test("unknown outcomes never become successes and error severity does not substitute a declared outcome", () => {
  const request = fixture(); request.data.records[1].value.outcome = "UNKNOWN"; request.data.records[0].value.durationMs = null
  const result = service(request)
  assert.equal(result.logs.knownOutcomeFailureRatio, 0); assert.equal(result.logs.unknownOutcomeCount, 1); assert.equal(result.logs.errorSeverityCount, 1)
  assert.equal(result.logs.durationMs.missingCount, 1); assert.equal(result.alerts[0].state, "INSUFFICIENT_OBSERVED_SAMPLES")
  request.data.records[0].value.outcome = "UNKNOWN"
  assert.equal(service(request).logs.knownOutcomeFailureRatio, null)
})

test("half-open event time, as-of receipt time and unresolved clock order retain excluded evidence", () => {
  const request = fixture()
  request.data.records[0].observedAt = request.data.window.endAt
  request.data.records[1].observedAt = null
  request.data.records[2].receivedAt = "2026-10-27T12:01:02.000Z"
  request.data.records[3].receivedAt = "2026-10-27T12:00:00.000Z"
  const receipt = run(request)
  assert.equal(receipt.partial, true); assert.equal(receipt.result.assessment![0].eligibleRecordCount, 0)
  assert.ok(receipt.result.records[0].reasons.includes("OUTSIDE_HALF_OPEN_WINDOW"))
  assert.ok(receipt.result.records[1].reasons.includes("OBSERVED_TIME_UNKNOWN"))
  assert.ok(receipt.result.records[2].reasons.includes("NOT_RECEIVED_BY_AS_OF"))
  assert.ok(receipt.result.records[3].reasons.includes("UNRECONCILED_CLOCK_ORDER"))
  assert.equal(receipt.result.records.length, 4); assert.deepEqual(receipt.sourceObservationIds, request.inputObservationIds)
})

test("empty retained collections and missing services remain no observed coverage, with unknown ratios and latencies", () => {
  const request = fixture(); request.data.records = []; request.data.collection.complete = true
  const receipt = run(request), result = receipt.result.assessment![0]
  assert.equal(receipt.partial, true); assert.equal(result.state, "NO_OBSERVED_COVERAGE"); assert.equal(result.logs.knownOutcomeFailureRatio, null)
  assert.equal(result.logs.durationMs.mean, null); assert.equal(result.logs.durationMs.p95, null)
  assert.deepEqual(result.alerts.map((alert) => alert.state), Array(3).fill("INSUFFICIENT_OBSERVED_SAMPLES"))
  assert.deepEqual(receipt.sourceObservationIds, request.data.collection.sourceObservationIds)
})

test("source partiality stays visible while usable structured records remain usable", () => {
  const request = fixture(); request.data.collection.complete = true; request.data.records[0].partial = true
  const receipt = run(request)
  assert.equal(receipt.partial, true); assert.equal(receipt.result.records[0].eligible, true)
  assert.ok(receipt.result.records[0].reasons.includes("SOURCE_DECLARED_PARTIAL")); assert.equal(receipt.result.assessment![0].logs.count, 2)
  request.data.records[0].partial = false; assert.equal(run(request).partial, false)
  request.data.collection.truncated = true; assert.equal(run(request).partial, true)
})

test("conflicting sources exclude all affected records and preserve the linked conflict in exact lineage", () => {
  const request = fixture(); request.data.records[0].conflictsWith = ["obs-other-telemetry"]
  assert.throws(() => run(request), /lineage/); lineage(request)
  const receipt = run(request)
  assert.equal(receipt.result.assessment![0].eligibleRecordCount, 0)
  assert.ok(receipt.result.records.every((record) => record.reasons.includes("SOURCE_CONFLICT")))
  assert.ok(receipt.sourceObservationIds.includes("obs-other-telemetry"))
})

test("span duplicates are not counted twice, and missing parents are explicit without fabricating end-to-end traces", () => {
  const request = fixture(), span = request.data.records[3]
  span.value.parentSpanId = "3".repeat(16)
  assert.deepEqual(service(request).spans.unresolvedParentRecordIds, [span.id])
  request.data.records.push({ ...structuredClone(span), id: "duplicate-span-observation", sourceObservationId: "obs-duplicate-span" }); lineage(request)
  const receipt = run(request)
  assert.equal(receipt.result.assessment![0].spans.count, 0)
  assert.equal(receipt.result.records.filter((record) => record.reasons.includes("DUPLICATE_TRACE_SPAN_IDENTITY")).length, 2)
  assert.ok(receipt.sourceObservationIds.includes("obs-duplicate-span"))
})

test("future receipt knowledge cannot retroactively add a duplicate or source conflict to the asOf sample", () => {
  const request = fixture(), original = service(request), span = request.data.records[3]
  request.data.records.push({ ...structuredClone(span), id: "future-duplicate", receivedAt: "2026-10-27T12:01:02.000Z", sourceObservationId: "obs-future-span", conflictsWith: [span.sourceObservationId] })
  lineage(request)
  const receipt = run(request), result = receipt.result.assessment![0]
  assert.equal(result.eligibleRecordCount, original.eligibleRecordCount); assert.equal(result.spans.count, 1); assert.equal(result.logs.count, 2)
  assert.equal(receipt.result.records[3].eligible, true)
  assert.deepEqual(receipt.result.records[4].reasons, ["NOT_RECEIVED_BY_AS_OF"])
  assert.ok(receipt.sourceObservationIds.includes("obs-future-span")); assert.equal(receipt.result.records.length, 5)
  request.data.window.asOf = "2026-10-27T12:01:03.000Z"
  assert.equal(service(request).spans.count, 0); assert.equal(service(request).eligibleRecordCount, 0)
})

test("parent resolution crosses declared services within the supplied eligible trace, without admitting future parents", () => {
  const request = fixture(), child = request.data.records[3]
  child.value.parentSpanId = "3".repeat(16); request.data.collection.expectedServices.push("pilot-worker")
  const parent = { ...structuredClone(child), id: "cross-service-parent", service: "pilot-worker", value: { ...child.value, parentSpanId: null, spanId: "3".repeat(16) } }
  request.data.records.push(parent)
  const result = run(request).result.assessment!.find((row) => row.service === "pilot-ingestion")!
  assert.deepEqual(result.spans.unresolvedParentRecordIds, [])
  parent.receivedAt = "2026-10-27T12:01:02.000Z"
  assert.deepEqual(run(request).result.assessment!.find((row) => row.service === "pilot-ingestion")!.spans.unresolvedParentRecordIds, [child.id])
})

test("counter deltas sum only nonoverlapping supplied intervals, without implying a population window total", () => {
  const request = fixture()
  addMetric(request, "delta-a", "2026-10-27T12:00:10.000Z", 7, "DELTA", "2026-10-27T12:00:00.000Z")
  const second = addMetric(request, "delta-b", "2026-10-27T12:00:20.000Z", 5, "DELTA", "2026-10-27T12:00:10.000Z")
  let metric = service(request).metrics.find((metric) => metric.name === "processed-count")!
  assert.equal(metric.observedIntervalSum, 12); assert.equal(metric.populationWindowTotalEstablished, false)
  second.value.intervalStartAt = "2026-10-27T12:00:09.000Z"
  metric = service(request).metrics.find((metric) => metric.name === "processed-count")!
  assert.equal(metric.status, "OVERLAPPING_DELTA_INTERVALS"); assert.equal(metric.observedIntervalSum, null)
  second.value.intervalStartAt = "2026-10-27T11:59:59.000Z"
  assert.ok(run(request).result.records.at(-1)!.reasons.includes("DELTA_INTERVAL_EXTENDS_BEFORE_WINDOW"))
})

test("cumulative counters never silently infer increments or the absence of resets", () => {
  const request = fixture()
  addMetric(request, "cumulative-a", "2026-10-27T12:00:10.000Z", 100, "CUMULATIVE", null)
  addMetric(request, "cumulative-b", "2026-10-27T12:00:20.000Z", 5, "CUMULATIVE", null)
  let metric = service(request).metrics.find((metric) => metric.name === "processed-count")!
  assert.equal(metric.observedIntervalSum, null); assert.equal(metric.status, "CUMULATIVE_SAMPLES_NOT_DIFFERENCED")
  assert.equal(metric.counterResetAbsenceEstablished, false)
  addMetric(request, "delta", "2026-10-27T12:00:30.000Z", 5, "DELTA", "2026-10-27T12:00:20.000Z")
  metric = service(request).metrics.find((metric) => metric.name === "processed-count")!
  assert.equal(metric.status, "MIXED_TEMPORALITY"); assert.equal(metric.observedIntervalSum, null)
})

test("same-time contradictory gauge samples do not overwrite one another or pass a threshold", () => {
  const request = fixture(), original = request.data.records[2]
  request.data.records.push({ ...structuredClone(original), id: "other-queue-reading", value: { ...original.value, value: 0 } })
  const result = service(request), queue = result.metrics.find((metric) => metric.name === "queue-depth")!
  assert.equal(queue.latestValue, null); assert.equal(queue.latestValueAmbiguous, true)
  assert.equal(result.alerts[2].state, "INSUFFICIENT_OBSERVED_SAMPLES"); assert.equal(queue.recordIds instanceof Array, true)
})

test("null policy thresholds remain unconfigured instead of assigning default production limits", () => {
  const request = fixture(); request.data.policy.maxErrorRatio = null; request.data.policy.maxLogP95DurationMs = null; request.data.policy.maxQueueDepth = null
  assert.deepEqual(service(request).alerts.map((alert) => alert.state), Array(3).fill("NOT_CONFIGURED"))
})

test("raw messages, arbitrary attributes, authority grants, bad units and invalid temporal/number conventions are refused", () => {
  const mutations: ((request: Request) => void)[] = [
    (r) => { r.data.records[0].value.message = "must-never-echo" }, (r) => { r.data.records[0].value.authorization = "must-never-echo" },
    (r) => { (r as unknown as Obj).authoritative = true }, (r) => { r.data.records[0].value.durationMs = Number.NaN },
    (r) => { r.data.records[0].value.durationMs = -1 }, (r) => { r.data.records[2].value.unit = "widgets" },
    (r) => { r.data.records[2].value.value = 1.5 }, (r) => { r.data.records[0].observedAt = "2026-02-30T12:00:00.000Z" },
    (r) => { r.data.records[0].observedAt = "2026-10-27T12:00:00+01:00" }, (r) => { r.data.window.startAt = r.data.window.endAt },
    (r) => { r.data.window.asOf = r.data.window.startAt }, (r) => { r.data.records[0].kind = "HTTP" },
    (r) => { r.data.policy.maxErrorRatio = 1.1 }, (r) => { r.data.records[0].value.traceId = "0".repeat(32) },
    (r) => { r.data.records[0].service = "undeclared" }, (r) => { r.data.records[3].value.parentSpanId = r.data.records[3].value.spanId },
    (r) => { r.data.records[1].id = r.data.records[0].id }, (r) => { r.inputObservationIds.push("obs-unbound") },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => run(request)) }
})

test("unsafe non-JSON inputs are rejected without executing getters or mutating sources", () => {
  const sparse = fixture(); sparse.data.records = Array(4); assert.throws(() => run(sparse))
  const custom = fixture(); Object.setPrototypeOf(custom.data.records, {}); assert.throws(() => run(custom))
  const accessor = fixture(); let evaluated = false; Object.defineProperty(accessor.data.records[0].value, "message", { enumerable: true, get() { evaluated = true; return "secret" } })
  assert.throws(() => run(accessor)); assert.equal(evaluated, false)
  const symbol = fixture(); Object.defineProperty(symbol.data, Symbol("hidden"), { value: true }); assert.throws(() => run(symbol))
  const cycle = fixture(); (cycle.data as unknown as Obj).self = cycle.data; assert.throws(() => run(cycle))
  const hidden = fixture(); Object.defineProperty(hidden.data, "hidden", { value: true, enumerable: false }); assert.throws(() => run(hidden))
})
