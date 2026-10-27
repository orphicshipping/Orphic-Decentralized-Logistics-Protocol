import assert from "node:assert/strict"
import test from "node:test"
import { canonical, hashCanonical } from "../src/foundation/canonical"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { acquisitionCheckpointDigest, acquisitionPlanBindingDigest, acquisitionRunReceiptDigest, acquisitionTransitionDigest, executeAcquisitionPlan, type AcquisitionCheckpointCandidate, type AcquisitionPlanRequest } from "../src/pilot/acquisition-plans"
import { acquisitionPlanRehearsalCases } from "../src/pilot/acquisition-plans-rehearsal"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"

const fixture = (transition = false) => structuredClone(acquisitionPlanRehearsalCases()[transition ? 1 : 0]!.payload) as AcquisitionPlanRequest
const run = (request = fixture()) => executeAcquisitionPlan(request.contract.replace(".request.v1", ""), request)
const rehash = (r: AcquisitionPlanRequest) => { r.run!.contentDigest = acquisitionRunReceiptDigest(r.run!) }
function rebind(r: AcquisitionPlanRequest) {
  const binding = acquisitionPlanBindingDigest(r.plan)
  if (r.priorCheckpoint) {
    r.priorCheckpoint.value.bindingDigest = binding
    r.priorCheckpoint.value.contentDigest = acquisitionCheckpointDigest(r.priorCheckpoint.value)
    r.priorCheckpoint.expectedDigest = r.priorCheckpoint.value.contentDigest
  }
  if (r.run) { r.run.bindingDigest = binding; r.run.baseCheckpointDigest = r.priorCheckpoint?.value.contentDigest ?? null; r.run.previousPosition = r.priorCheckpoint?.value.position ?? null; rehash(r) }
}
function candidate(r: ReturnType<typeof run>) { return r.result.candidate as AcquisitionCheckpointCandidate | null }

test("due assessment uses only explicit now/interval and source-specific revision lookback", () => {
  const input = fixture(), original = structuredClone(input)
  const output = run(input)
  assert.equal(output.result.status, "DUE"); assert.equal(output.result.due, true)
  assert.equal(output.result.nextDueAt, "2026-10-26T13:30:00.000Z")
  const request = output.result.request as { parameters: Record<string, unknown>; requestedAt: string }
  assert.equal(request.parameters.updatedafter, "2026-10-26T11:00:00.000Z")
  assert.equal(request.requestedAt, input.now)
  assert.equal(input.priorCheckpoint!.value.position, "2026-10-26T12:00:00.000Z", "Lookback rewinds the query, never the saved cursor.")
  assert.deepEqual(input, original); assert.deepEqual(run(input), output)
  assert.equal(output.inputDigest, `sha256:${hashCanonical(input)}`)
  assert.equal(output.contentDigest, acquisitionTransitionDigest(output))
  input.now = "2026-10-26T13:29:59.999Z"; assert.equal(run(input).result.due, false)
  input.now = "2026-10-26T13:30:00.000Z"; assert.equal(run(input).result.due, true)
})

test("manual, disabled and never-run plans retain distinct deterministic scheduling outcomes", () => {
  const manual = fixture(); manual.plan.intervalSeconds = null
  assert.equal(run(manual).result.status, "MANUAL_ONLY"); assert.equal(run(manual).result.due, false)
  for (const key of ["enabled", "sourceEnabled"] as const) { const disabled = fixture(); disabled.plan[key] = false; assert.equal(run(disabled).result.status, "HELD"); assert.equal(run(disabled).result.due, false) }
  const first = fixture(); first.priorCheckpoint = null; first.inputObservationIds = [...first.plan.sourceObservationIds]
  const initial = run(first)
  assert.equal(initial.result.due, true)
  assert.equal((initial.result.request as { parameters: Record<string, unknown> }).parameters.updatedafter, undefined)
})

test("complete declared acquired runs produce digest-bound candidates without proving storage, source truth or a head write", () => {
  const input = fixture(true), original = structuredClone(input), output = run(input), next = candidate(output)
  assert.ok(next)
  assert.equal(output.result.status, "CANDIDATE"); assert.equal(output.result.cursorAdvanced, true)
  assert.equal(next.position, "2026-10-27T11:57:00.000Z"); assert.equal(next.sequence, 2)
  assert.equal(next.previousCheckpointDigest, input.priorCheckpoint!.expectedDigest)
  assert.equal(next.runReceiptDigest, input.run!.contentDigest)
  assert.equal(next.contentDigest, acquisitionCheckpointDigest(next))
  assert.equal(next.retentionSupport, "UNVERIFIED_DECLARATION"); assert.equal(next.storageRetentionVerified, false)
  assert.equal(next.globalCheckpointHeadVerified, false)
  assert.equal(output.result.storageRetentionVerified, false); assert.equal(output.result.checkpointInstalled, false)
  assert.equal(output.result.scientificCompletenessEstablished, false); assert.equal(output.authoritative, false)
  assert.equal(output.executionAuthorized, false); assert.equal(output.measurementSupportEstablished, false)
  assert.equal(output.standing, "UNADMITTED"); assert.deepEqual(input, original)
  assert.doesNotThrow(() => createRetainedObservationEnvelope(input.tenantId, createOperationsRequestObservation("request-acquisition-transition", input.tenantId, input)))
})

test("FAILED and PARTIAL runs preserve prior checkpoints with their observed partial items", () => {
  for (const status of ["FAILED", "PARTIAL"] as const) {
    const input = fixture(true); input.run!.status = status; input.run!.complete = false; rehash(input)
    const output = run(input)
    assert.equal(output.result.status, "HELD"); assert.equal(candidate(output), null)
    assert.equal(output.result.cursorAdvanced, false); assert.equal(output.result.itemCount, 1)
    assert.equal(output.result.runStatus, status); assert.deepEqual(output.result.retainedPriorCheckpoint, input.priorCheckpoint!.value)
  }
})

test("truncated listing, incomplete runs, unknown support and per-item retention gaps never advance", () => {
  for (const change of [
    { listingComplete: false }, { complete: false }, { retention: "UNKNOWN" as const }, { retainedReceiptDigest: null },
  ]) {
    const input = fixture(true); Object.assign(input.run!, change); rehash(input)
    assert.equal(candidate(run(input)), null)
  }
  const missingItem = fixture(true); missingItem.run!.items[0]!.retainedDigest = null; rehash(missingItem)
  assert.equal(candidate(run(missingItem)), null)
})

test("complete empty polls record only a poll time and never invent or erase an incremental cursor", () => {
  const input = fixture(true); input.run!.items = []; input.run!.nextPosition = input.run!.previousPosition; input.run!.positionRelation = "UNCHANGED"
  input.inputObservationIds = input.inputObservationIds.filter((id) => id !== "obs-pilot-acquisition-raw"); rehash(input)
  const output = run(input), next = candidate(output)
  assert.ok(next); assert.equal(next.position, input.priorCheckpoint!.value.position)
  assert.equal(next.lastSucceededAt, input.run!.finishedAt)
  assert.equal(output.result.emptyRun, true); assert.equal(output.result.cursorAdvanced, false); assert.equal(output.result.successfulPollRecorded, true)
  input.run!.nextPosition = "2026-10-27T11:57:00.000Z"; input.run!.positionRelation = "ADVANCE"; rehash(input)
  assert.throws(() => run(input), /empty run cannot invent/)
  input.run!.nextPosition = null; input.run!.positionRelation = "UNKNOWN"; rehash(input)
  assert.throws(() => run(input), /empty run cannot invent/)
})

test("snapshot empty success has no cursor and uses exact configured parameters", () => {
  const input = fixture(true)
  input.plan.mode = "snapshot"; input.plan.cursorPolicy = { kind: "none", parameterName: null, lookbackSeconds: 0 }
  input.priorCheckpoint!.value.position = null; input.run!.nextPosition = null; input.run!.positionRelation = "UNCHANGED"; input.run!.items = []
  input.inputObservationIds = input.inputObservationIds.filter((id) => id !== "obs-pilot-acquisition-raw"); rebind(input)
  const output = run(input)
  assert.equal(candidate(output)!.position, null); assert.equal(output.result.cursorAdvanced, false)
  delete input.run; input.contract = "acquisition.plan-assess.request.v1"; input.inputObservationIds = input.inputObservationIds.filter((id) => id !== "obs-pilot-acquisition-run")
  assert.deepEqual((run(input).result.request as { parameters: unknown }).parameters, input.plan.source.parameters)
})

test("opaque tokens preserve adapter-declared progress without lexical or timestamp ordering", () => {
  const input = fixture(true)
  input.plan.cursorPolicy = { kind: "opaque", parameterName: "cursor", lookbackSeconds: 0 }
  input.priorCheckpoint!.value.position = "Z-partition:100"; input.run!.nextPosition = "A-partition:2"; rebind(input)
  const output = run(input)
  assert.equal(candidate(output)!.position, "A-partition:2"); assert.equal(output.result.cursorOrderVerified, false)
  input.run!.positionRelation = "UNKNOWN"; rehash(input)
  assert.equal(candidate(run(input)), null)
  input.plan.cursorPolicy.lookbackSeconds = 1
  assert.throws(() => run(input), /Opaque cursor lookback/)
})

test("source-revision query overlap never permits regressing or future committed positions", () => {
  const input = fixture(true); input.run!.nextPosition = "2026-10-26T11:00:00.000Z"; rehash(input)
  assert.throws(() => run(input), /cannot regress/)
  input.run!.nextPosition = "2026-10-27T12:30:00.000Z"; rehash(input)
  assert.equal(candidate(run(input)), null)
})

test("a self-rehashed prior revision cursor after its successful run cannot create a future query", () => {
  for (const transition of [false, true]) {
    const input = fixture(transition)
    input.priorCheckpoint!.value.position = "2030-01-01T00:00:00.000Z"
    input.priorCheckpoint!.value.contentDigest = acquisitionCheckpointDigest(input.priorCheckpoint!.value)
    input.priorCheckpoint!.expectedDigest = input.priorCheckpoint!.value.contentDigest
    if (input.run) { input.run.baseCheckpointDigest = input.priorCheckpoint!.expectedDigest; input.run.previousPosition = input.priorCheckpoint!.value.position; rehash(input) }
    assert.throws(() => run(input), /prior source-revision cursor cannot follow/)
  }
})

test("duplicate items can support unchanged progress, while contradictory outcome or version receipts are rejected", () => {
  const duplicate = fixture(true); duplicate.run!.status = "DUPLICATE"; duplicate.run!.items[0]!.status = "DUPLICATE"; duplicate.run!.nextPosition = duplicate.run!.previousPosition; duplicate.run!.positionRelation = "UNCHANGED"; rehash(duplicate)
  assert.equal(candidate(run(duplicate))!.position, duplicate.run!.previousPosition)
  duplicate.run!.items[0]!.status = "ACQUIRED"; rehash(duplicate)
  assert.throws(() => run(duplicate), /duplicate run cannot claim/)
  const conflicting = fixture(true); conflicting.run!.items.push({ ...conflicting.run!.items[0]!, rawDigest: `sha256:${"d".repeat(64)}` }); rehash(conflicting)
  assert.throws(() => run(conflicting), /conflicting artifact/)
})

test("stale predecessor, clock, exact source/adapter/configuration/parameter binding and foreign tenant are refused", () => {
  const mutations: ((request: AcquisitionPlanRequest) => void)[] = [
    (r) => { r.priorCheckpoint!.expectedDigest = `sha256:${"0".repeat(64)}` },
    (r) => { r.run!.baseCheckpointDigest = `sha256:${"0".repeat(64)}`; rehash(r) },
    (r) => { r.run!.previousPosition = "different-prior"; rehash(r) },
    (r) => { r.plan.source.sourceId = "other-source" },
    (r) => { r.plan.source.adapterId = "other-adapter" },
    (r) => { r.plan.source.adapterVersion = "other-version" },
    (r) => { r.plan.source.parameters.startTime = "2026-09-01" },
    (r) => { r.plan.source.configurationDigest = `sha256:${"0".repeat(64)}` },
    (r) => { r.priorCheckpoint!.value.tenantId = "foreign-tenant" },
    (r) => { r.plan.source.parameters.nested = { tenantId: "foreign-tenant" } },
    (r) => { r.run!.finishedAt = r.priorCheckpoint!.value.lastSucceededAt; rehash(r) },
    (r) => { r.run!.finishedAt = "2026-10-27T12:30:00.000Z"; rehash(r) },
  ]
  for (const mutate of mutations) { const input = fixture(true); mutate(input); assert.throws(() => run(input)) }
})

test("conflicting support stays linked, and all source reference closure remains exact", () => {
  const input = fixture(true); input.run!.conflictsWith = ["obs-run-conflict"]; input.inputObservationIds.push("obs-run-conflict"); rehash(input)
  const output = run(input)
  assert.equal(candidate(output), null); assert.ok(output.sourceObservationIds.includes("obs-run-conflict"))
  assert.ok((output.result.reasons as string[]).includes("conflicting-run-evidence"))
  input.inputObservationIds.pop(); assert.throws(() => run(input), /exactly equal/)
  const unrelated = fixture(true); unrelated.inputObservationIds.push("obs-unrelated"); assert.throws(() => run(unrelated), /exactly equal/)
})

test("concurrent valid descendants remain separate unadmitted candidates, never an implicit mutable head", () => {
  const a = fixture(true), b = fixture(true)
  b.run!.runId = "concurrent-other-run"; b.run!.nextPosition = "2026-10-27T11:56:00.000Z"; rehash(b)
  const left = candidate(run(a))!, right = candidate(run(b))!
  assert.equal(left.previousCheckpointDigest, right.previousCheckpointDigest)
  assert.notEqual(left.contentDigest, right.contentDigest)
  assert.equal(left.globalCheckpointHeadVerified, false); assert.equal(right.globalCheckpointHeadVerified, false)
})

test("strict retained bounds, exact schemas, calendar dates, cursor collisions and authority escalation fail closed", () => {
  const bad = fixture(); bad.plan.source.parameters.updatedafter = "override"
  assert.throws(() => run(bad), /Base source parameters/)
  for (const name of ["executionAuthorized", "measurementSupportEstablished", "storageRetentionVerified", "sourceRegistryVerified", "contract", "inputDigest", "sourceObservationIds", "sourceId"]) {
    const input = fixture(); input.plan.cursorPolicy.parameterName = name
    assert.throws(() => acquisitionPlanBindingDigest(input.plan), /safe adapter cursor parameter/)
    assert.throws(() => run(input), /safe adapter cursor parameter/)
  }
  for (const date of ["2026-02-29T12:00:00.000Z", "2026-10-27T12:00:00Z", "2026-10-27T12:00:00.000+00:00"]) { const input = fixture(); input.now = date; assert.throws(() => run(input), /UTC|calendar/) }
  const huge = fixture(); huge.plan.source.parameters.large = "x".repeat(60_000); assert.throws(() => run(huge), /bounded retained JSON/)
  const nodes = fixture(); nodes.plan.source.parameters.large = Array.from({ length: 4096 }, () => 0); assert.throws(() => run(nodes), /node or depth/)
  const authority = fixture(); authority.plan.source.parameters.authoritative = true; assert.throws(() => run(authority), /cannot establish authority/)
  let invoked = false
  const getter = fixture(); Object.defineProperty(getter.plan.source.parameters, "untrusted", { enumerable: true, get() { invoked = true; return 1 } })
  assert.throws(() => run(getter), /accessors/); assert.equal(invoked, false)
  const sparse = fixture(true); delete sparse.run!.items[0]; assert.throws(() => run(sparse), /dense/)
  const decoratedSparse = fixture(), sparseWithExtra: number[] & { extra?: number } = [1]
  delete sparseWithExtra[0]; sparseWithExtra.extra = 1; decoratedSparse.plan.source.parameters.array = sparseWithExtra
  assert.throws(() => run(decoratedSparse), /dense/)
  const customArray = fixture(true); Object.setPrototypeOf(customArray.run!.items, null); assert.throws(() => run(customArray), /plain and dense/)
  const hidden = fixture(); Object.defineProperty(hidden, "extra", { value: 1, enumerable: false }); assert.throws(() => run(hidden), /Hidden/)
})

test("known run and checkpoint digests do not themselves verify retention or unchanged source content", () => {
  const input = fixture(true), output = run(input)
  assert.equal(input.run!.contentDigest, acquisitionRunReceiptDigest(input.run!))
  assert.equal(output.result.retentionSupport, "CALLER_DECLARED_NOT_VERIFIED")
  assert.equal(output.result.storageRetentionVerified, false)
  input.run!.items[0]!.rawDigest = `sha256:${"f".repeat(64)}`
  assert.throws(() => run(input), /content/)
})

test("the integrated supervisor refuses a self-rehashed checkpoint position forgery", () => {
  const input = fixture(true)
  const output = executeOperationsTransformation("acquisition.checkpoint-transition", input, input.tenantId) as ReturnType<typeof run>
  const forged = structuredClone(output), next = candidate(forged)!
  next.position = "2026-10-27T11:56:00.000Z"; next.contentDigest = acquisitionCheckpointDigest(next)
  forged.contentDigest = acquisitionTransitionDigest(forged)
  assert.notEqual(canonical(forged), canonical(output))
  assert.throws(() => validateOperationsOutput("acquisition.checkpoint-transition", input, input.tenantId, forged), /differs from its exact/)
})
