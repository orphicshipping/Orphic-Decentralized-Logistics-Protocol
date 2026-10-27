import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const TELEMETRY_ANALYSIS_TRANSFORMATIONS = {
  "telemetry.normalize-events": { version: "telemetry.normalize-events.v1", entrypoint: "src/pilot/telemetry-analysis.ts", inputSchema: "telemetry.normalize-events.request.v1", outputSchema: "telemetry.normalize-events.receipt.v1" },
  "telemetry.window-assess": { version: "telemetry.window-assess.v1", entrypoint: "src/pilot/telemetry-analysis.ts", inputSchema: "telemetry.window-assess.request.v1", outputSchema: "telemetry.window-assess.receipt.v1" },
} as const

type Obj = Record<string, unknown>
type Base = { id: string; sourceObservationId: string; service: string; observedAt: string | null; receivedAt: string; partial: boolean; conflictsWith: string[] }
type Log = Base & { kind: "LOG"; value: { severity: string; outcome: string; durationMs: number | null; traceId: string | null } }
type Metric = Base & { kind: "METRIC"; value: { name: string; unit: string; temporality: string; value: number | null; intervalStartAt: string | null } }
type Span = Base & { kind: "SPAN"; value: { traceId: string; spanId: string; parentSpanId: string | null; operation: string; status: string; durationMs: number | null } }
type Event = Log | Metric | Span
type Normalized = { event: Event; eligible: boolean; reasons: string[] }
type Policy = { minimumSampleCount: number; maxErrorRatio: number | null; maxLogP95DurationMs: number | null; maxQueueDepth: number | null }
const METRICS: Record<string, { unit: string; counter: boolean; max: number }> = {
  "queue-depth": { unit: "count", counter: false, max: 1e12 }, "active-workers": { unit: "count", counter: false, max: 1e12 },
  "cpu-percent": { unit: "percent", counter: false, max: 100 }, "memory-bytes": { unit: "byte", counter: false, max: 1e12 },
  "processed-count": { unit: "count", counter: true, max: 1e12 }, "failed-count": { unit: "count", counter: true, max: 1e12 },
}

/** A retained-data calculation, never an ingestion server, secret redactor, alarm notifier or health authority. */
export function executeTelemetryAnalysis(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(TELEMETRY_ANALYSIS_TRANSFORMATIONS, id)) fail("Unknown telemetry operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected telemetry contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant identity.")
  const input = ids(request.inputObservationIds, 1, 256), data = object(request.data)
  exact(data, ["window", "collection", "policy", "records"])
  const window = object(data.window); exact(window, ["startAt", "endAt", "asOf"])
  const startAt = timestamp(window.startAt), endAt = timestamp(window.endAt), asOf = timestamp(window.asOf)
  const start = Date.parse(startAt), end = Date.parse(endAt), now = Date.parse(asOf)
  if (!(start < end && end <= now && end - start <= 31 * 86400_000)) fail("Telemetry requires a positive finite window of at most31days ending by asOf.")
  const collection = object(data.collection); exact(collection, ["complete", "truncated", "expectedServices", "sourceObservationIds"])
  const declaredComplete = bool(collection.complete), truncated = bool(collection.truncated), services = ids(collection.expectedServices, 1, 16)
  const collectionSources = ids(collection.sourceObservationIds, 1, 128)
  const policy = readPolicy(data.policy), events = list(data.records, 0, 128).map(readEvent)
  unique(events.map((event) => event.id), "event")
  if (events.some((event) => !services.includes(event.service))) fail("Every event service must be declared in the bounded scope.")
  const sources = [...new Set([...collectionSources, ...events.flatMap((event) => [event.sourceObservationId, ...event.conflictsWith])])].sort()
  if (canonical(input) !== canonical(sources)) fail("Input lineage must exactly include all supplied events and conflicts, even excluded events.")
  // Future receipts remain in retained lineage, but cannot change what was
  // knowable at the requested asOf boundary.
  const knownEvents = events.filter((event) => Date.parse(event.receivedAt) <= now)
  const conflicted = new Set(knownEvents.flatMap((event) => event.conflictsWith.length ? [event.sourceObservationId, ...event.conflictsWith] : []))
  const spanKeys = new Map<string, number>()
  for (const event of knownEvents) if (event.kind === "SPAN") { const key = spanKey(event); spanKeys.set(key, (spanKeys.get(key) ?? 0) + 1) }
  const records: Normalized[] = events.map((event) => {
    const reasons: string[] = []
    if (event.observedAt === null) reasons.push("OBSERVED_TIME_UNKNOWN")
    else {
      const at = Date.parse(event.observedAt)
      if (at < start || at >= end) reasons.push("OUTSIDE_HALF_OPEN_WINDOW")
      if (at > Date.parse(event.receivedAt)) reasons.push("UNRECONCILED_CLOCK_ORDER")
    }
    if (Date.parse(event.receivedAt) > now) reasons.push("NOT_RECEIVED_BY_AS_OF")
    if (conflicted.has(event.sourceObservationId)) reasons.push("SOURCE_CONFLICT")
    if (event.kind === "SPAN" && spanKeys.get(spanKey(event))! > 1) reasons.push("DUPLICATE_TRACE_SPAN_IDENTITY")
    if (event.kind === "METRIC" && event.value.temporality === "DELTA" && Date.parse(event.value.intervalStartAt!) < start) reasons.push("DELTA_INTERVAL_EXTENDS_BEFORE_WINDOW")
    const eligible = reasons.length === 0
    if (event.partial) reasons.push("SOURCE_DECLARED_PARTIAL")
    if (event.kind === "LOG") {
      if (event.value.outcome === "UNKNOWN") reasons.push("LOG_OUTCOME_UNKNOWN")
      if (event.value.severity === "UNKNOWN") reasons.push("LOG_SEVERITY_UNKNOWN")
    }
    if ((event.kind === "LOG" || event.kind === "SPAN") && event.value.durationMs === null) reasons.push("DURATION_UNKNOWN")
    if (event.kind === "SPAN" && event.value.status === "UNSET") reasons.push("SPAN_STATUS_UNSET")
    if (event.kind === "METRIC" && event.value.value === null) reasons.push("METRIC_VALUE_UNKNOWN")
    return { event, eligible, reasons }
  })
  const durationSeconds = (end - start) / 1000
  const eligibleSpanKeys = new Set(records.filter((record) => record.eligible && record.event.kind === "SPAN").map((record) => spanKey(record.event as Span)))
  const assessment = id === "telemetry.window-assess" ? services.map((service) => assessService(service, records, durationSeconds, policy, eligibleSpanKeys)) : null
  const partial = !declaredComplete || truncated || records.some((record) => record.reasons.length > 0)
    || services.some((service) => !records.some((record) => record.eligible && record.event.service === service))
    || assessment !== null && assessment.some((service) => (service.metrics as Obj[]).some((metric) => metric.status !== "COMPUTED_FOR_SUPPLIED_SAMPLE"))
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: sources,
    status: partial ? "PARTIAL" : "COMPUTED", partial, standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    result: { window: { startAt, endAt, asOf, convention: "[start,end)" }, declaredCollectionComplete: declaredComplete, truncated,
      collectionCoverageEstablished: false, collectionSourceObservationIds: collectionSources, expectedServices: services, records, assessment,
      unknownFieldsAccepted: false, arbitraryMessagesAccepted: false, traceCompletenessEstablished: false,
      alertsNotified: false, retainedSourceRewritten: false },
    limitations: [
      "Only an allowlisted structured telemetry profile is accepted. Raw messages, bodies, attributes, credentials and arbitrary payloads must not be submitted; this is not a generic redaction service or an OTLP decoder.",
      "Times are caller-declared UTC timestamps, not clock reconciliation. Receipt time is not substituted for unknown event time. Source completeness and identities are not verified.",
      "Rates, errors, latencies and threshold assessments describe the supplied event sample only. They do not establish request throughput, SLO compliance, end-to-end trace coverage or production health.",
      "No SQL/PromQL engine, external observability service, exporter, retention daemon, notification, canonical evidence admission or equipment action is executed.",
    ],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function assessService(service: string, records: Normalized[], durationSeconds: number, policy: Policy, eligibleSpanKeys: Set<string>): Obj {
  const eligible = records.filter((record) => record.eligible && record.event.service === service).map((record) => record.event)
  const logs = eligible.filter((event): event is Log => event.kind === "LOG"), spans = eligible.filter((event): event is Span => event.kind === "SPAN")
  const metrics = eligible.filter((event): event is Metric => event.kind === "METRIC")
  const success = logs.filter((event) => event.value.outcome === "SUCCESS").length, failure = logs.filter((event) => event.value.outcome === "FAILURE").length
  const known = success + failure, ratio = known ? failure / known : null
  const logDuration = summarize(logs.map((event) => event.value.durationMs)), spanDuration = summarize(spans.map((event) => event.value.durationMs))
  const metricAssessments = [...new Set(metrics.map((event) => event.value.name))].sort().map((name) => assessMetric(name, metrics.filter((event) => event.value.name === name)))
  const queue = metricAssessments.find((metric) => metric.name === "queue-depth")
  const alerts = [
    threshold("observed-known-log-error-ratio", ratio, policy.maxErrorRatio, known, policy.minimumSampleCount),
    threshold("observed-log-p95-ms", logDuration.p95, policy.maxLogP95DurationMs, logDuration.knownCount, policy.minimumSampleCount),
    threshold("latest-observed-queue-depth", queue?.latestValue as number | null | undefined ?? null, policy.maxQueueDepth, queue?.latestValue == null ? 0 : 1, 1),
  ]
  const orphanParents = spans.filter((event) => event.value.parentSpanId !== null && !eligibleSpanKeys.has(`${event.value.traceId}:${event.value.parentSpanId}`)).map((event) => event.id).sort()
  return {
    service, eligibleRecordCount: eligible.length, excludedRecordIds: records.filter((record) => !record.eligible && record.event.service === service).map((record) => record.event.id).sort(),
    sampleRecordRatePerSecond: eligible.length / durationSeconds,
    logs: { count: logs.length, successCount: success, failureCount: failure, unknownOutcomeCount: logs.length - known,
      errorSeverityCount: logs.filter((event) => event.value.severity === "ERROR" || event.value.severity === "FATAL").length,
      knownOutcomeFailureRatio: ratio, ratioDenominator: "explicit-success-or-failure-log-records", durationMs: logDuration },
    spans: { count: spans.length, errorStatusCount: spans.filter((event) => event.value.status === "ERROR").length,
      unsetStatusCount: spans.filter((event) => event.value.status === "UNSET").length, distinctSuppliedTraceCount: new Set(spans.map((event) => event.value.traceId)).size,
      unresolvedParentRecordIds: orphanParents, durationMs: spanDuration, physicalRequestCountEstablished: false },
    metrics: metricAssessments, alerts, state: eligible.length === 0 ? "NO_OBSERVED_COVERAGE" : alerts.some((alert) => alert.state === "BREACH_IN_OBSERVED_SAMPLE") ? "OBSERVED_THRESHOLD_BREACH" : "OBSERVED_SAMPLE_ONLY",
  }
}

function assessMetric(name: string, events: Metric[]): Obj {
  const groups = [...new Set(events.map((event) => event.value.temporality))]
  if (groups.length !== 1) return { name, unit: events[0].value.unit, status: "MIXED_TEMPORALITY", latestValue: null, observedIntervalSum: null, recordIds: events.map((event) => event.id).sort() }
  const temporality = groups[0], ordered = [...events].sort((a, b) => a.observedAt!.localeCompare(b.observedAt!) || a.id.localeCompare(b.id))
  const latestAt = ordered.at(-1)!.observedAt!, latest = ordered.filter((event) => event.observedAt === latestAt)
  const values = [...new Set(latest.map((event) => event.value.value))]
  let overlap = false
  if (temporality === "DELTA") for (let i = 1; i < ordered.length; i++) if (Date.parse(ordered[i].value.intervalStartAt!) < Date.parse(ordered[i - 1].observedAt!)) overlap = true
  const allNumeric = events.every((event) => event.value.value !== null)
  return { name, unit: events[0].value.unit, temporality, recordIds: ordered.map((event) => event.id), latestAt,
    latestValue: values.length === 1 ? values[0] : null, latestValueAmbiguous: values.length > 1,
    observedIntervalSum: temporality === "DELTA" && !overlap && allNumeric ? events.reduce((sum, event) => sum + event.value.value!, 0) : null,
    status: values.length > 1 ? "AMBIGUOUS_LATEST_SAMPLE" : overlap ? "OVERLAPPING_DELTA_INTERVALS" : !allNumeric ? "MISSING_NUMERIC_SAMPLE" : temporality === "CUMULATIVE" ? "CUMULATIVE_SAMPLES_NOT_DIFFERENCED" : "COMPUTED_FOR_SUPPLIED_SAMPLE",
    counterResetAbsenceEstablished: false, populationWindowTotalEstablished: false,
  }
}

function summarize(values: (number | null)[]): { knownCount: number; missingCount: number; min: number | null; max: number | null; mean: number | null; p95: number | null; quantileMethod: string } {
  const known = values.filter((value): value is number => value !== null).sort((a, b) => a - b)
  return { knownCount: known.length, missingCount: values.length - known.length, min: known[0] ?? null, max: known.at(-1) ?? null,
    mean: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
    p95: known.length ? known[Math.ceil(0.95 * known.length) - 1] : null, quantileMethod: "nearest-rank-on-supplied-non-null-samples" }
}
function threshold(name: string, value: number | null, limit: number | null, samples: number, minimum: number): { name: string; value: number | null; limit: number | null; samples: number; state: string } {
  return { name, value, limit, samples, state: limit === null ? "NOT_CONFIGURED" : value === null || samples < minimum ? "INSUFFICIENT_OBSERVED_SAMPLES" : value > limit ? "BREACH_IN_OBSERVED_SAMPLE" : "WITHIN_OBSERVED_THRESHOLD" }
}
function spanKey(event: Span): string { return `${event.value.traceId}:${event.value.spanId}` }

function readEvent(value: unknown): Event {
  const event = object(value); exact(event, ["id", "sourceObservationId", "service", "kind", "observedAt", "receivedAt", "partial", "conflictsWith", "value"])
  const base: Base = { id: identity(event.id), sourceObservationId: identity(event.sourceObservationId), service: identity(event.service), observedAt: event.observedAt === null ? null : timestamp(event.observedAt), receivedAt: timestamp(event.receivedAt), partial: bool(event.partial), conflictsWith: ids(event.conflictsWith, 0, 32) }
  if (base.conflictsWith.includes(base.sourceObservationId)) fail("An event source cannot conflict with itself.")
  const data = object(event.value)
  if (event.kind === "LOG") {
    exact(data, ["severity", "outcome", "durationMs", "traceId"])
    const severity = choice(data.severity, ["DEBUG", "INFO", "WARN", "ERROR", "FATAL", "UNKNOWN"]), outcome = choice(data.outcome, ["SUCCESS", "FAILURE", "UNKNOWN"])
    return { ...base, kind: "LOG", value: { severity, outcome, durationMs: nullableNumber(data.durationMs, 1e9), traceId: data.traceId === null ? null : hex(data.traceId, 32) } }
  }
  if (event.kind === "SPAN") {
    exact(data, ["traceId", "spanId", "parentSpanId", "operation", "status", "durationMs"])
    const traceId = hex(data.traceId, 32), spanId = hex(data.spanId, 16), parentSpanId = data.parentSpanId === null ? null : hex(data.parentSpanId, 16)
    if (parentSpanId === spanId) fail("A span cannot be its own parent.")
    return { ...base, kind: "SPAN", value: { traceId, spanId, parentSpanId, operation: identity(data.operation), status: choice(data.status, ["OK", "ERROR", "UNSET"]), durationMs: nullableNumber(data.durationMs, 1e9) } }
  }
  if (event.kind !== "METRIC") fail("Unknown structured telemetry kind.")
  exact(data, ["name", "unit", "temporality", "value", "intervalStartAt"])
  const name = identity(data.name), spec = METRICS[name]
  if (!spec || data.unit !== spec.unit) fail("Metric name and unit must match the fixed telemetry profile.")
  const temporality = choice(data.temporality, spec.counter ? ["DELTA", "CUMULATIVE"] : ["GAUGE"]), number = nullableNumber(data.value, spec.max)
  if (spec.unit !== "percent" && number !== null && !Number.isSafeInteger(number)) fail("Count and byte metrics require exact bounded integers.")
  const intervalStartAt = data.intervalStartAt === null ? null : timestamp(data.intervalStartAt)
  if (temporality === "GAUGE" && intervalStartAt !== null || temporality === "DELTA" && (intervalStartAt === null || base.observedAt === null)) fail("Metric temporal support does not match its declared temporality.")
  if (intervalStartAt !== null && (base.observedAt === null || Date.parse(intervalStartAt) >= Date.parse(base.observedAt))) fail("Metric interval must have positive declared duration.")
  return { ...base, kind: "METRIC", value: { name, unit: spec.unit, temporality, value: number, intervalStartAt } }
}
function readPolicy(value: unknown): Policy {
  const policy = object(value); exact(policy, ["minimumSampleCount", "maxErrorRatio", "maxLogP95DurationMs", "maxQueueDepth"])
  const minimumSampleCount = number(policy.minimumSampleCount, 128)
  if (!Number.isInteger(minimumSampleCount) || minimumSampleCount < 1) fail("Thresholds require an explicit positive sample minimum.")
  return { minimumSampleCount, maxErrorRatio: nullableNumber(policy.maxErrorRatio, 1), maxLogP95DurationMs: nullableNumber(policy.maxLogP95DurationMs, 1e9), maxQueueDepth: nullableNumber(policy.maxQueueDepth, 1e12) }
}
function timestamp(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Explicit valid UTC ISO timestamp with milliseconds required."); return value }
function object(value: unknown): Obj { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain telemetry object required."); return value as Obj }
function exact(value: Obj, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unknown or missing telemetry field; arbitrary payloads are prohibited.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Telemetry array exceeds its declared bounds."); return value }
function unique(values: string[], label: string): void { if (new Set(values).size !== values.length) fail(`Duplicate ${label} identity.`) }
function ids(value: unknown, min: number, max: number): string[] { const values = list(value, min, max).map(identity); unique(values, "reference"); return values.sort() }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Bounded structured telemetry identity required."); return value }
function hex(value: unknown, length: number): string { if (typeof value !== "string" || value.length !== length || !/^[0-9a-f]+$/.test(value) || /^0+$/.test(value)) fail("Nonzero lowercase telemetry trace/span hex identity required."); return value }
function number(value: unknown, max: number): number { if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) fail("Finite nonnegative bounded telemetry quantity required."); return value }
function nullableNumber(value: unknown, max: number): number | null { return value === null ? null : number(value, max) }
function bool(value: unknown): boolean { if (typeof value !== "boolean") fail("Explicit telemetry boolean required."); return value }
function choice(value: unknown, choices: string[]): string { if (typeof value !== "string" || !choices.includes(value)) fail("Unsupported telemetry convention."); return value }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("telemetry-analysis-invalid", message) }
function inspect(value: unknown): void {
  let count = 0; const active = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++count > 16384 || depth > 24) fail("Telemetry JSON exceeds node/depth bounds.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite telemetry JSON."); return }
    if (typeof item === "string") { if (item.length > 1024) fail("Oversized telemetry text."); return }
    if (!item || typeof item !== "object" || active.has(item)) fail("Only finite acyclic telemetry JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("Telemetry accessors and symbols are prohibited.")
    if (Array.isArray(item)) { if (Object.getPrototypeOf(item) !== Array.prototype || Object.keys(item).length !== item.length || Object.getOwnPropertyNames(item).length !== item.length + 1) fail("Dense plain telemetry arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.keys(item).length !== Object.getOwnPropertyNames(item).length) fail("Plain enumerable telemetry objects required.")
    for (const key of Object.keys(descriptors)) if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe telemetry JSON key.")
    active.add(item); for (const child of Object.values(item)) visit(child, depth + 1); active.delete(item)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Telemetry JSON exceeds58KiB.")
}
