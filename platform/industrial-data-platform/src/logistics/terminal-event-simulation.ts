import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const TERMINAL_EVENT_SIMULATION_TRANSFORMATIONS = {
  "logistics.terminal-events": { version: "logistics.terminal-events.v1", entrypoint: "src/logistics/terminal-event-simulation.ts", inputSchema: "logistics.terminal-events.request.v1", outputSchema: "logistics.terminal-events.receipt.v1" },
} as const

type Source = { sourceObservationIds: string[] }
export type TerminalEventSimulationRequest = {
  contract: "logistics.terminal-events.request.v1"; tenantId: string; simulationId: string
  evidenceMode: "simulated"; inputObservationIds: string[]
  timeOrigin: string; timeUnit: "ms"; horizonMs: number; maxEvents: number
  population: "supplied-jobs-only"
  source: Source & { partial: boolean; conflictsWith: string[] }
  pool: Source & { id: string; capacity: number | null; availableAtMs: number | null }
  jobs: (Source & { id: string; arrivalAtMs: number | null; serviceDurationMs: number | null })[]
}
type Kind = "POOL_AVAILABLE" | "ARRIVAL" | "SERVICE_STARTED" | "SERVICE_COMPLETED"
type Event = { kind: Kind; atMs: number; jobId: string | null; serviceUnit: number | null }
type JobState = "HELD" | "UNPROCESSED" | "NOT_ARRIVED" | "QUEUED" | "IN_SERVICE" | "COMPLETED"
type Row = {
  id: string; arrivalAtMs: number | null; serviceDurationMs: number | null
  state: JobState; serviceUnit: number | null; queuedAtMs: number | null
  startedAtMs: number | null; scheduledCompletionAtMs: number | null; completedAtMs: number | null
  queueWaitMs: number | null; observedQueueWaitMs: number | null; reasons: string[]; sourceObservationIds: string[]
}
const PRIORITY: Record<Kind, number> = { POOL_AVAILABLE: 0, SERVICE_COMPLETED: 1, ARRIVAL: 2, SERVICE_STARTED: 3 }
const MAX_TIME_MS = 604_800_000

/** Original bounded FIFO scenario projection. It owns no live queue or execution authority. */
export function simulateTerminalEvents(value: unknown) {
  const input = validate(value)
  const rows: Row[] = [...input.jobs].sort((a, b) => compare(a.id, b.id)).map(job => ({
    id: job.id, arrivalAtMs: job.arrivalAtMs, serviceDurationMs: job.serviceDurationMs,
    state: "UNPROCESSED", serviceUnit: null, queuedAtMs: null, startedAtMs: null,
    scheduledCompletionAtMs: null, completedAtMs: null, queueWaitMs: null, observedQueueWaitMs: null,
    reasons: [], sourceObservationIds: [...job.sourceObservationIds].sort(),
  }))
  const holds: string[] = []
  if (input.pool.capacity === null) holds.push("pool-capacity-unknown")
  if (input.pool.availableAtMs === null) holds.push("pool-availability-unknown")
  if (input.source.conflictsWith.length) holds.push("unresolved-input-conflicts")
  for (const job of rows) {
    if (job.arrivalAtMs === null) holds.push(`job:${job.id}:arrival-unknown`)
    if (job.serviceDurationMs === null) holds.push(`job:${job.id}:service-duration-unknown`)
  }
  if (holds.length) {
    for (const job of rows) { job.state = "HELD"; job.reasons = ["incomplete-scenario-not-simulated"] }
    return receipt(input, { termination: "HELD" as const, simulatedThroughMs: null, nextUnprocessedEventAtMs: null,
      boundaryEventsComplete: false, processedEvents: 0, events: [] as Event[], jobs: rows, partial: true,
      holds, statistics: null, projectionRunOccurred: false })
  }

  const capacity = input.pool.capacity!, availableAt = input.pool.availableAtMs!
  const byId = new Map(rows.map(job => [job.id, job])), queue: Row[] = []
  const units: (string | null)[] = Array(capacity).fill(null)
  // Empty populations need no artificial opening event to establish zero completed jobs.
  const pending: Event[] = rows.length ? [{ kind: "POOL_AVAILABLE", atMs: availableAt, jobId: null, serviceUnit: null }] : []
  for (const job of rows) pending.push({ kind: "ARRIVAL", atMs: job.arrivalAtMs!, jobId: job.id, serviceUnit: null })
  pending.sort(order)
  const events: Event[] = []
  let now = 0, poolAvailable = false, budgetStopped = false, nextUnprocessedEventAtMs: number | null = null
  let boundaryEventsComplete = true
  while (true) {
    const unit = poolAvailable ? units.indexOf(null) : -1
    const start: Event | null = unit >= 0 && queue.length ? { kind: "SERVICE_STARTED", atMs: now, jobId: queue[0].id, serviceUnit: unit } : null
    const scheduled = pending[0]
    const next = start && (!scheduled || order(start, scheduled) < 0) ? start : scheduled
    if (!next || next.atMs > input.horizonMs) { now = input.horizonMs; break }
    if (events.length >= input.maxEvents) {
      budgetStopped = true; nextUnprocessedEventAtMs = next.atMs; boundaryEventsComplete = next.atMs > now; break
    }
    if (next !== start) pending.shift()
    now = next.atMs; events.push({ ...next })
    if (next.kind === "POOL_AVAILABLE") poolAvailable = true
    else {
      const job = byId.get(next.jobId!)!
      if (next.kind === "ARRIVAL") {
        job.state = "QUEUED"; job.queuedAtMs = now; queue.push(job)
        queue.sort((a, b) => a.arrivalAtMs! - b.arrivalAtMs! || compare(a.id, b.id))
      } else if (next.kind === "SERVICE_STARTED") {
        queue.shift(); units[next.serviceUnit!] = job.id; job.state = "IN_SERVICE"
        job.serviceUnit = next.serviceUnit; job.startedAtMs = now; job.queueWaitMs = now - job.arrivalAtMs!
        job.scheduledCompletionAtMs = now + job.serviceDurationMs!
        pending.push({ kind: "SERVICE_COMPLETED", atMs: job.scheduledCompletionAtMs, jobId: job.id, serviceUnit: next.serviceUnit })
        pending.sort(order)
      } else {
        job.state = "COMPLETED"; job.completedAtMs = now; units[next.serviceUnit!] = null
      }
    }
  }
  let busyUnitMs = 0, queueAreaJobMs = 0, completedWait = 0, completedCount = 0
  for (const job of rows) {
    if (job.state === "UNPROCESSED" && job.arrivalAtMs! > now) job.state = "NOT_ARRIVED"
    if (job.queuedAtMs !== null) {
      job.observedQueueWaitMs = (job.startedAtMs ?? now) - job.queuedAtMs
      queueAreaJobMs += job.observedQueueWaitMs
    }
    if (job.startedAtMs !== null) busyUnitMs += Math.min(job.completedAtMs ?? now, now) - job.startedAtMs
    if (job.state === "COMPLETED") { completedCount++; completedWait += job.queueWaitMs! }
  }
  const termination = budgetStopped ? "BUDGET_EXHAUSTED" as const : rows.every(job => job.state === "COMPLETED") ? "COMPLETE" as const : "HORIZON_REACHED" as const
  const availableUnitMs = capacity * Math.max(0, now - availableAt)
  return receipt(input, {
    termination, simulatedThroughMs: now, nextUnprocessedEventAtMs, boundaryEventsComplete,
    processedEvents: events.length, events, jobs: rows, projectionRunOccurred: true, holds: [] as string[],
    partial: input.source.partial || termination !== "COMPLETE",
    statistics: {
      suppliedJobs: rows.length, completedJobs: completedCount,
      queuedJobs: rows.filter(job => job.state === "QUEUED").length,
      inServiceJobs: rows.filter(job => job.state === "IN_SERVICE").length,
      notArrivedJobs: rows.filter(job => job.state === "NOT_ARRIVED").length,
      unprocessedJobs: rows.filter(job => job.state === "UNPROCESSED").length,
      completedMeanQueueWaitMs: completedCount ? completedWait / completedCount : null,
      busyUnitMs, availableUnitMs, utilizationFraction: availableUnitMs ? busyUnitMs / availableUnitMs : null,
      queueAreaJobMs, meanQueueLength: now ? queueAreaJobMs / now : null,
    },
  })
}

function receipt<T extends object>(input: TerminalEventSimulationRequest, result: T) {
  const body = {
    contract: "logistics.terminal-events.receipt.v1", tenantId: input.tenantId, simulationId: input.simulationId,
    evidenceMode: "simulated" as const, population: input.population, timeOrigin: input.timeOrigin, timeUnit: "ms" as const,
    horizonMs: input.horizonMs, eventBudget: input.maxEvents, inputDigest: `sha256:${hashCanonical(input)}`,
    sourceObservationIds: [...input.inputObservationIds].sort(),
    source: { partial: input.source.partial, conflictsWith: [...input.source.conflictsWith].sort() },
    pool: { ...input.pool, sourceObservationIds: [...input.pool.sourceObservationIds].sort() },
    method: "single-pool-fifo-nonpreemptive-discrete-events.v1" as const,
    tiePolicy: "pool-open-completions-arrivals-starts; arrival-time-then-job-id; lowest-free-unit" as const,
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const,
    measurementSupportEstablished: false as const, executionAuthorized: false as const,
    physicalPredictionEstablished: false as const, ...result,
    assumptions: ["Only supplied jobs exist in this hypothetical population; unseen arrivals are not estimated.", "One declared homogeneous service pool, constant per-job service duration, no preemption, outages, routing or reneging.", "All same-time arrivals are visible before starts. Completion frees a unit before same-time arrivals; exact job-ID order breaks arrival ties.", "Queued waits and ongoing service are right-censored at the simulated prefix; scheduled completion is distinct from completed service.", "No random process is sampled. No measured throughput, clearance, confidence, device action or commercial opportunity is established."],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validate(value: unknown): TerminalEventSimulationRequest {
  exact(value, ["contract", "tenantId", "simulationId", "evidenceMode", "inputObservationIds", "timeOrigin", "timeUnit", "horizonMs", "maxEvents", "population", "source", "pool", "jobs"])
  const input = value as unknown as TerminalEventSimulationRequest
  if (input.contract !== "logistics.terminal-events.request.v1" || input.evidenceMode !== "simulated" || input.timeUnit !== "ms" || input.population !== "supplied-jobs-only") fail("contract-or-scenario-mode")
  id(input.tenantId); id(input.simulationId); ids(input.inputObservationIds, 512)
  if (typeof input.timeOrigin !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.timeOrigin) || !Number.isFinite(Date.parse(input.timeOrigin)) || new Date(input.timeOrigin).toISOString() !== input.timeOrigin) fail("time-origin")
  integer(input.horizonMs, MAX_TIME_MS); integer(input.maxEvents, 4096)
  exact(input.source, ["sourceObservationIds", "partial", "conflictsWith"])
  ids(input.source.sourceObservationIds, 16, true); ids(input.source.conflictsWith, 64)
  if (typeof input.source.partial !== "boolean") fail("partial-coverage")
  exact(input.pool, ["id", "capacity", "availableAtMs", "sourceObservationIds"]); id(input.pool.id)
  if (input.pool.capacity !== null) integer(input.pool.capacity, 128)
  if (input.pool.availableAtMs !== null) integer(input.pool.availableAtMs, MAX_TIME_MS)
  ids(input.pool.sourceObservationIds, 8, true); array(input.jobs, 256)
  const sources = new Set([...input.source.sourceObservationIds, ...input.source.conflictsWith, ...input.pool.sourceObservationIds]), jobs = new Set<string>()
  for (const job of input.jobs) {
    exact(job, ["id", "arrivalAtMs", "serviceDurationMs", "sourceObservationIds"]); id(job.id)
    if (jobs.has(job.id)) fail("duplicate-job"); jobs.add(job.id)
    for (const number of [job.arrivalAtMs, job.serviceDurationMs]) if (number !== null) integer(number, MAX_TIME_MS)
    ids(job.sourceObservationIds, 8, true); job.sourceObservationIds.forEach(source => sources.add(source))
  }
  if (sources.size !== input.inputObservationIds.length || input.inputObservationIds.some(source => !sources.has(source))) fail("exact-source-union")
  if (new TextEncoder().encode(canonical(input)).length > 60 * 1024) fail("request-bytes")
  return input
}
function order(a: Event, b: Event): number { return a.atMs - b.atMs || PRIORITY[a.kind] - PRIORITY[b.kind] || compare(a.jobId ?? "", b.jobId ?? "") }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("record")
  const props = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(value).length !== keys.length || keys.some(key => !Object.hasOwn(props, key)) || Object.values(props).some(d => !("value" in d) || !d.enumerable)) fail("exact-fields")
}
function array(value: unknown, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) fail("bounded-dense-array")
  for (let i = 0; i < value.length; i++) { const prop = Object.getOwnPropertyDescriptor(value, String(i)); if (!prop || !("value" in prop) || !prop.enumerable) fail("array-data") }
}
function ids(value: unknown, max: number, required = false): asserts value is string[] { array(value, max); value.forEach(id); if ((required && value.length === 0) || new Set(value).size !== value.length) fail("source-identities") }
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identity") }
function integer(value: unknown, max: number): asserts value is number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max || Object.is(value, -0)) fail("nonnegative-integer") }
function fail(reason: string): never { throw new FoundationError("terminal-events-invalid", `Invalid terminal event scenario: ${reason}.`) }
