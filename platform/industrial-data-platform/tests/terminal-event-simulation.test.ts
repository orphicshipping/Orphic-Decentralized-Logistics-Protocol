import assert from "node:assert/strict"
import test from "node:test"
import { simulateTerminalEvents, type TerminalEventSimulationRequest } from "../src/logistics/terminal-event-simulation"

function scenario(): TerminalEventSimulationRequest {
  return {
    contract: "logistics.terminal-events.request.v1", tenantId: "tenant-a", simulationId: "yard-queue-1", evidenceMode: "simulated",
    inputObservationIds: ["obs-parameters", "obs-jobs"], timeOrigin: "2026-10-27T12:00:00.000Z", timeUnit: "ms", horizonMs: 30, maxEvents: 100,
    population: "supplied-jobs-only", source: { sourceObservationIds: ["obs-parameters"], partial: false, conflictsWith: [] },
    pool: { id: "gate", capacity: 1, availableAtMs: 0, sourceObservationIds: ["obs-parameters"] },
    jobs: [{ id: "A", arrivalAtMs: 0, serviceDurationMs: 10, sourceObservationIds: ["obs-jobs"] }, { id: "B", arrivalAtMs: 0, serviceDurationMs: 10, sourceObservationIds: ["obs-jobs"] }, { id: "C", arrivalAtMs: 4, serviceDurationMs: 3, sourceObservationIds: ["obs-jobs"] }],
  }
}
test("single gate FIFO conserves every supplied job and independently calculated busy/wait areas", () => {
  const input = scenario(), before = JSON.stringify(input), receipt = simulateTerminalEvents(input)
  assert.equal(JSON.stringify(input), before)
  assert.equal(receipt.termination, "COMPLETE"); assert.equal(receipt.partial, false)
  assert.deepEqual(receipt.jobs.map(job => [job.id, job.startedAtMs, job.completedAtMs, job.queueWaitMs]), [["A", 0, 10, 0], ["B", 10, 20, 10], ["C", 20, 23, 16]])
  assert.equal(receipt.statistics!.busyUnitMs, 23); assert.equal(receipt.statistics!.queueAreaJobMs, 26)
  assert.equal(receipt.statistics!.completedMeanQueueWaitMs, 26 / 3); assert.equal(receipt.statistics!.utilizationFraction, 23 / 30)
  assert.deepEqual(receipt.sourceObservationIds, ["obs-jobs", "obs-parameters"])
  assert.equal(receipt.events.length, 10); assert.equal(receipt.executionAuthorized, false); assert.equal(receipt.physicalPredictionEstablished, false)
})
test("two parallel units process completions before same-time arrivals and preserve FIFO from earlier arrivals", () => {
  const input = scenario(); input.pool.capacity = 2; input.horizonMs = 12
  input.jobs = [["A", 0, 10], ["B", 0, 4], ["C", 1, 3], ["D", 4, 2]].map(([id, arrivalAtMs, serviceDurationMs]) => ({ id: id as string, arrivalAtMs: arrivalAtMs as number, serviceDurationMs: serviceDurationMs as number, sourceObservationIds: ["obs-jobs"] }))
  const receipt = simulateTerminalEvents(input)
  assert.deepEqual(receipt.jobs.map(job => [job.id, job.startedAtMs, job.completedAtMs]), [["A", 0, 10], ["B", 0, 4], ["C", 4, 7], ["D", 7, 9]])
  assert.deepEqual(receipt.events.filter(event => event.atMs === 4).map(event => [event.kind, event.jobId]), [["SERVICE_COMPLETED", "B"], ["ARRIVAL", "D"], ["SERVICE_STARTED", "C"]])
  assert.equal(receipt.statistics!.busyUnitMs, 19); assert.equal(receipt.statistics!.queueAreaJobMs, 6)
  assert.equal(receipt.statistics!.utilizationFraction, 19 / 24)
  const reordered = structuredClone(input); reordered.jobs.reverse()
  assert.deepEqual(simulateTerminalEvents(reordered).events, receipt.events)
})
test("delayed availability and horizon censoring do not invent a service completion or total wait", () => {
  const input = scenario(); input.pool.availableAtMs = 5; input.horizonMs = 6
  const receipt = simulateTerminalEvents(input)
  assert.equal(receipt.termination, "HORIZON_REACHED"); assert.equal(receipt.partial, true)
  assert.equal(receipt.jobs[0].startedAtMs, 5); assert.equal(receipt.jobs[0].scheduledCompletionAtMs, 15); assert.equal(receipt.jobs[0].completedAtMs, null)
  assert.equal(receipt.jobs[1].state, "QUEUED"); assert.equal(receipt.jobs[1].queueWaitMs, null); assert.equal(receipt.jobs[1].observedQueueWaitMs, 6)
  assert.equal(receipt.statistics!.busyUnitMs, 1); assert.equal(receipt.statistics!.availableUnitMs, 1)
  assert.equal(receipt.statistics!.completedMeanQueueWaitMs, null)
})
test("event budget stops at an exact event prefix, while a fully finished exact budget is complete", () => {
  const input = scenario(); input.jobs = input.jobs.slice(0, 1); input.maxEvents = 1
  const one = simulateTerminalEvents(input)
  assert.equal(one.termination, "BUDGET_EXHAUSTED"); assert.equal(one.simulatedThroughMs, 0); assert.equal(one.nextUnprocessedEventAtMs, 0)
  assert.equal(one.boundaryEventsComplete, false); assert.equal(one.jobs[0].state, "UNPROCESSED")
  input.maxEvents = 3; const three = simulateTerminalEvents(input)
  assert.equal(three.termination, "BUDGET_EXHAUSTED"); assert.equal(three.jobs[0].state, "IN_SERVICE"); assert.equal(three.jobs[0].completedAtMs, null)
  assert.equal(three.simulatedThroughMs, 0); assert.equal(three.nextUnprocessedEventAtMs, 10); assert.equal(three.statistics!.busyUnitMs, 0)
  input.maxEvents = 4; assert.equal(simulateTerminalEvents(input).termination, "COMPLETE")
})
test("missing service parameters hold the entire scenario instead of silently releasing capacity", () => {
  const input = scenario(); input.jobs[1].serviceDurationMs = null
  const receipt = simulateTerminalEvents(input)
  assert.equal(receipt.termination, "HELD"); assert.equal(receipt.projectionRunOccurred, false); assert.equal(receipt.statistics, null)
  assert.equal(receipt.events.length, 0); assert.ok(receipt.jobs.every(job => job.state === "HELD" && job.startedAtMs === null))
  assert.ok(receipt.holds.includes("job:B:service-duration-unknown"))
  const conflicted = scenario(); conflicted.source.conflictsWith = ["obs-other"]; conflicted.inputObservationIds.push("obs-other")
  assert.equal(simulateTerminalEvents(conflicted).termination, "HELD")
  const partial = scenario(); partial.source.partial = true
  assert.equal(simulateTerminalEvents(partial).partial, true); assert.equal(simulateTerminalEvents(partial).termination, "COMPLETE")
})
test("known zero capacity, zero service, zero horizon and empty populations retain their distinct meanings", () => {
  const closed = scenario(); closed.pool.capacity = 0
  const receipt = simulateTerminalEvents(closed)
  assert.equal(receipt.termination, "HORIZON_REACHED"); assert.ok(receipt.jobs.every(job => job.state === "QUEUED")); assert.equal(receipt.statistics!.utilizationFraction, null)
  const zero = scenario(); zero.jobs.forEach(job => { job.arrivalAtMs = 0; job.serviceDurationMs = 0 }); zero.horizonMs = 0
  const done = simulateTerminalEvents(zero); assert.equal(done.termination, "COMPLETE"); assert.ok(done.jobs.every(job => job.completedAtMs === 0)); assert.equal(done.statistics!.utilizationFraction, null)
  const empty = scenario(); empty.jobs = []; empty.maxEvents = 0; empty.inputObservationIds = ["obs-parameters"]
  const none = simulateTerminalEvents(empty); assert.equal(none.termination, "COMPLETE"); assert.equal(none.statistics!.completedJobs, 0); assert.equal(none.statistics!.completedMeanQueueWaitMs, null)
  const future = scenario(); future.jobs.forEach(job => { job.arrivalAtMs = 40 })
  assert.ok(simulateTerminalEvents(future).jobs.every(job => job.state === "NOT_ARRIVED"))
})
test("maximum simultaneous zero-duration population terminates at its exact finite event ceiling", () => {
  const input = scenario(); input.horizonMs = 0; input.pool.capacity = 128
  input.jobs = Array.from({ length: 256 }, (_, i) => ({ id: `job-${i}`, arrivalAtMs: 0, serviceDurationMs: 0, sourceObservationIds: ["obs-jobs"] }))
  input.maxEvents = 769
  const complete = simulateTerminalEvents(input)
  assert.equal(complete.termination, "COMPLETE"); assert.equal(complete.processedEvents, 769)
  assert.equal(complete.jobs.length, 256); assert.ok(complete.jobs.every(job => job.completedAtMs === 0))
  input.maxEvents = 768; const prefix = simulateTerminalEvents(input)
  assert.equal(prefix.termination, "BUDGET_EXHAUSTED"); assert.equal(prefix.processedEvents, 768); assert.equal(prefix.nextUnprocessedEventAtMs, 0)
  assert.equal(prefix.statistics!.completedJobs, 255); assert.equal(prefix.statistics!.inServiceJobs, 1)
})
test("untrusted shapes, missing lineage, invalid times and resource ceilings fail before projection", () => {
  for (const edit of [
    (v: TerminalEventSimulationRequest) => { v.pool.capacity = -1 },
    (v: TerminalEventSimulationRequest) => { v.horizonMs = 604_800_001 },
    (v: TerminalEventSimulationRequest) => { v.jobs[0].serviceDurationMs = 0.5 },
    (v: TerminalEventSimulationRequest) => { v.jobs[0].arrivalAtMs = -0 },
    (v: TerminalEventSimulationRequest) => { v.timeOrigin = "2026-02-30T00:00:00.000Z" },
    (v: TerminalEventSimulationRequest) => { v.inputObservationIds = ["missing"] },
    (v: TerminalEventSimulationRequest) => { v.jobs[1].id = "A" },
  ]) { const input = scenario(); edit(input); assert.throws(() => simulateTerminalEvents(input)) }
  assert.throws(() => simulateTerminalEvents({ ...scenario(), evidenceMode: "recorded" }))
  let reads = 0; const input = scenario(); Object.defineProperty(input.jobs, "0", { get() { reads++; return scenario().jobs[0] }, enumerable: true })
  assert.throws(() => simulateTerminalEvents(input)); assert.equal(reads, 0)
  const many = scenario(); many.jobs = Array.from({ length: 257 }, (_, i) => ({ id: `job-${i}`, arrivalAtMs: 0, serviceDurationMs: 0, sourceObservationIds: ["obs-jobs"] }))
  assert.throws(() => simulateTerminalEvents(many))
})
