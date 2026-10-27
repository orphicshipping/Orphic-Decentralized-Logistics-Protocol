/** Explicit native qualification; omitted from the default *.test.ts glob. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { simulateTerminalEvents, type TerminalEventSimulationRequest } from "../src/logistics/terminal-event-simulation"

const archive = process.env.SALABIM_REFERENCE_ARCHIVE
assert.ok(archive && path.isAbsolute(archive), "Set SALABIM_REFERENCE_ARCHIVE to the exact uploaded local ZIP.")
assert.equal(createHash("sha256").update(fs.readFileSync(archive)).digest("hex"), "a482ae72ec96032f5190cb1e2b70f0ca72716fc77f27f7e78777e09ed85420fe", "Reference archive differs from reviewed source.")
const base = (): TerminalEventSimulationRequest => ({
  contract: "logistics.terminal-events.request.v1", tenantId: "tenant-a", simulationId: "native-queue-reference", evidenceMode: "simulated",
  inputObservationIds: ["obs-parameters", "obs-jobs"], timeOrigin: "2026-10-27T12:00:00.000Z", timeUnit: "ms", horizonMs: 30, maxEvents: 100,
  population: "supplied-jobs-only", source: { sourceObservationIds: ["obs-parameters"], partial: false, conflictsWith: [] },
  pool: { id: "gate", capacity: 1, availableAtMs: 0, sourceObservationIds: ["obs-parameters"] },
  jobs: [{ id: "A", arrivalAtMs: 0, serviceDurationMs: 10, sourceObservationIds: ["obs-jobs"] }, { id: "B", arrivalAtMs: 0, serviceDurationMs: 10, sourceObservationIds: ["obs-jobs"] }, { id: "C", arrivalAtMs: 4, serviceDurationMs: 3, sourceObservationIds: ["obs-jobs"] }],
})
const cases: { name: string; request: TerminalEventSimulationRequest }[] = []
function add(name: string, edit: (value: TerminalEventSimulationRequest) => void = () => {}) { const request = base(); edit(request); cases.push({ name, request }) }
add("single gate analytic waits")
add("parallel units", request => { request.pool.capacity = 2; request.horizonMs = 12; request.jobs = [["A", 0, 10], ["B", 0, 4], ["C", 1, 3], ["D", 4, 2]].map(([id, arrivalAtMs, serviceDurationMs]) => ({ id: String(id), arrivalAtMs: Number(arrivalAtMs), serviceDurationMs: Number(serviceDurationMs), sourceObservationIds: ["obs-jobs"] })) })
add("delayed pool opening", request => { request.pool.availableAtMs = 5 })
add("censored service and wait", request => { request.horizonMs = 6; request.pool.availableAtMs = 5 })
add("known zero capacity", request => { request.pool.capacity = 0 })
add("zero service and horizon", request => { request.horizonMs = 0; request.jobs.forEach(job => { job.arrivalAtMs = 0; job.serviceDurationMs = 0 }) })
add("future arrivals", request => { request.jobs.forEach(job => { job.arrivalAtMs = 40 }) })
add("partial population coverage", request => { request.source.partial = true })
add("empty supplied population", request => { request.jobs = []; request.inputObservationIds = ["obs-parameters"]; request.maxEvents = 0 })
add("maximum simultaneous zero-duration population", request => { request.horizonMs = 0; request.pool.capacity = 128; request.maxEvents = 769; request.jobs = Array.from({ length: 256 }, (_, index) => ({ id: `job-${index}`, arrivalAtMs: 0, serviceDurationMs: 0, sourceObservationIds: ["obs-jobs"] })) })
const jobFields = ["id", "state", "queuedAtMs", "startedAtMs", "completedAtMs", "queueWaitMs", "observedQueueWaitMs"] as const
const statisticFields = ["busyUnitMs", "availableUnitMs", "queueAreaJobMs", "completedMeanQueueWaitMs", "utilizationFraction"] as const
const records = cases.map(item => {
  const original = simulateTerminalEvents(item.request)
  const execution = spawnSync("python3", [path.join(process.cwd(), "python/terminal_event_simulation.py")], {
    input: JSON.stringify(item.request), encoding: "utf8", timeout: 15_000, maxBuffer: 1_048_576,
    env: { ...process.env, PYTHONPATH: `${archive}/salabim-master` },
  })
  assert.equal(execution.status, 0, execution.stdout + execution.stderr)
  const native = JSON.parse(execution.stdout)
  for (let index = 0; index < original.jobs.length; index++) for (const field of jobFields) assert.deepEqual(original.jobs[index][field], native.jobs[index][field], `${item.name}: ${field}`)
  for (const field of statisticFields) assert.deepEqual(original.statistics![field], native.statistics[field], `${item.name}: ${field}`)
  assert.equal(native.engine.version, "26.0.6")
  assert.equal(native.authoritative, false)
  assert.equal(native.inputDigest, original.inputDigest)
  assert.equal(native.partial, original.partial)
  return { scenario: item.name, result: "passed", engineSourceSha256: native.engine.sourceSha256, pythonVersion: native.engine.pythonVersion }
})
console.log(JSON.stringify({ contract: "engineering.terminal-events-native-reference.v1", result: "passed", cases: records, scope: "Exact uploaded Salabim Resource/Component generator engine; no animation, global package install, live data or operating authority." }, null, 2))
