import assert from "node:assert/strict"
import { canonical } from "../foundation/canonical"
import { CORRIDOR_STEPS } from "./corridor-workflow"

type Row = Record<string, unknown>
type Policy = { sourceCommit: string; tenantId: string; images: Record<string, string>; catalog: readonly { id: string; version: string; sourceDigest: string; runtime: string }[] }
const SHA = /^[a-f0-9]{64}$/
function object(value: unknown): Row { assert.ok(value && typeof value === "object" && !Array.isArray(value)); return value as Row }
function text(value: unknown): string { assert.ok(typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(value)); return value }
function digest(value: unknown) { assert.match(text(value), SHA) }
function equal(a: unknown, b: unknown) { assert.equal(canonical(a), canonical(b)) }
function reference(value: unknown) { const row = object(value); text(row.observationId); assert.match(text(row.observationDigest), /^sha256:[a-f0-9]{64}$/); return row }
function instant(value: unknown) { assert.ok(Number.isFinite(Date.parse(text(value)))) }

/** Document-custody verification over an actual producer receipt. This does
 * not re-execute workers, establish scientific truth, or grant any authority. */
export function validateCorridorReleaseCustody(value: unknown, policy: Policy): void {
  const row = object(value)
  assert.equal(row.contract, "orphic.actual-corridor-stack-rehearsal.v1"); assert.equal(row.sourceCommit, policy.sourceCommit); assert.equal(row.tenantId, policy.tenantId)
  text(row.planId); text(row.runId); assert.equal(row.state, "succeeded"); assert.equal(row.revision, 2); assert.match(text(row.definitionDigest), /^sha256:[a-f0-9]{64}$/); instant(row.deadline)
  for (const field of ["sourceRights", "independentValidation", "domainQualification"]) assert.equal(row[field], "UNRESOLVED")
  assert.equal(row.admission, "UNADMITTED")
  for (const field of ["measurementSupportEstablished", "executionAuthorized", "productionAuthorized", "physicalActionAuthorized"]) assert.equal(row[field], false)
  assert.equal(row.operatorClaimDenied, true)
  assert.equal(row.scope, "ACTUAL_COMPOSED_BROWSER_CONTROLLER_WORKERS_PROTECTED_DOCUMENT_CUSTODY_NO_NEW_SCIENTIFIC_AUTHORITY")
  const sources = row.sourceEvidence; assert.ok(Array.isArray(sources) && sources.length >= 2 && sources.length <= 16)
  const sourceIds = new Set<string>()
  for (const raw of sources) { const ref = reference(raw), id = text(ref.observationId); assert.ok(!sourceIds.has(id)); sourceIds.add(id) }
  for (const selected of [row.scenario, row.mapping]) { const ref = reference(selected); assert.ok(sources.some(raw => canonical(raw) === canonical(ref))) }
  reference(row.finalResult)
  const children = row.children; assert.ok(Array.isArray(children) && children.length === 4)
  const jobs = new Set<string>()
  for (const [index, stage] of CORRIDOR_STEPS.entries()) {
    const child = object(children[index]); assert.equal(child.index, index); assert.ok(Number.isSafeInteger(child.generation) && Number(child.generation) >= 0)
    const id = text(child.jobId); assert.ok(!jobs.has(id)); jobs.add(id)
    assert.equal(child.methodId, stage.id); assert.equal(child.methodVersion, stage.version); assert.equal(child.runtime, stage.runtime); assert.equal(child.imageDigest, policy.images[stage.runtime]); assert.equal(child.maxAttempts, 3)
    const expected = policy.catalog.find(item => item.id === stage.id && item.version === stage.version)
    assert.ok(expected, "Corridor method is absent from the selected frozen requirements."); assert.equal(child.sourceDigest, expected.sourceDigest); assert.equal(expected.runtime, stage.runtime)
    for (const field of ["specDigest", "sourceDigest", "inputDigest", "outputDigest", "statusReadReceiptHash", "resultReadReceiptHash"]) digest(child[field])
    const resources = object(child.resources); equal(Object.keys(resources).sort(), ["cpuMillis", "gpuCount", "maxConcurrency", "memoryMiB", "timeoutMs"]); assert.equal(resources.gpuCount, 0)
    for (const field of ["cpuMillis", "memoryMiB", "maxConcurrency", "timeoutMs"]) assert.ok(Number.isSafeInteger(resources[field]) && Number(resources[field]) > 0 && Number(resources[field]) <= 1_000_000)
    reference(child.request); reference(child.derivedResult); assert.ok(Array.isArray(child.sourceEvidence) && child.sourceEvidence.length <= 16); child.sourceEvidence.forEach(reference)
    equal(child.statusRead, { kind: "compute", jobId: id, include: "status" })
    const history = object(child.attemptHistory); assert.equal(history.contract, "scale.compute-attempt-history.v1"); assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.latestGenerationsLimit, 50); assert.equal(history.truncated, false)
    const events = history.events; assert.ok(Array.isArray(events) && events.length >= 2 && events.length <= 6)
    const starts = events.map(object).filter(event => event.phase === "started"), terminals = events.map(object).filter(event => event.phase === "terminal")
    assert.equal(starts.length + terminals.length, events.length); assert.equal(starts.length, terminals.length)
    const eventIds = new Set<string>(), generations = new Set<number>()
    for (const raw of events) {
      const event = object(raw); assert.ok(Number.isSafeInteger(event.generation) && Number(event.generation) >= 1 && Number(event.generation) <= 3)
      for (const field of ["eventId", "attemptId"]) assert.match(text(event[field]), /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i)
      assert.ok(!eventIds.has(text(event.eventId))); eventIds.add(text(event.eventId)); digest(event.leaseTokenHash); digest(event.parameterDigest); instant(event.recordedAt)
      assert.equal(event.inputDigest, child.inputDigest); assert.equal(event.admission, "UNADMITTED"); assert.equal(event.authoritative, false); assert.equal(event.partialResult, "none-retained")
      equal(event.selection, { contractId: stage.id, contractVersion: stage.version, specDigest: child.specDigest, runtime: stage.runtime, sourceDigest: child.sourceDigest, imageDigest: child.imageDigest, resources })
      if (event.phase === "started") { assert.equal(event.outcome, null); assert.equal(event.outputDigest, null) }
      else assert.ok(["succeeded", "failed", "timeout", "lease-expired", "cancelled"].includes(text(event.outcome)))
    }
    for (const start of starts) { assert.ok(!generations.has(Number(start.generation))); generations.add(Number(start.generation)); const matching = terminals.filter(event => event.generation === start.generation); assert.equal(matching.length, 1); assert.equal(matching[0].attemptId, start.attemptId); assert.equal(matching[0].leaseTokenHash, start.leaseTokenHash); assert.equal(matching[0].parameterDigest, start.parameterDigest) }
    assert.equal(Math.max(...generations), starts.length, "Untruncated history must retain each observed generation.")
    const last = terminals.find(event => event.generation === starts.length); assert.ok(last); assert.equal(last.outcome, "succeeded"); assert.equal(last.outputDigest, child.outputDigest); assert.equal(last.resultKey, `compute/${id}/results/${child.outputDigest}.json`)
    assert.ok(terminals.every(event => event === last || event.outcome !== "succeeded"))
  }
  const ui = object(row.parentUi), exported = object(row.parentExport)
  for (const field of ["readReceiptHash", "resultDigest"]) digest(ui[field])
  for (const field of ["readReceiptHash", "sourceReadReceiptHash", "resultDigest"]) digest(exported[field])
  assert.equal(exported.downloadMatches, true); assert.equal(exported.resultDigest, ui.resultDigest); assert.notEqual(exported.readReceiptHash, exported.sourceReadReceiptHash); assert.notEqual(exported.sourceReadReceiptHash, ui.readReceiptHash)
  equal(exported.source, { kind: "workflow", mode: "run", planId: row.planId, runId: row.runId })
  const held = object(row.held); text(held.runId); assert.notEqual(held.runId, row.runId); assert.equal(held.revision, 4); assert.equal(held.state, "held"); assert.equal(held.childJobs, 0); assert.equal(held.priorRunHistoryPreserved, true); assert.match(text(held.definitionDigest), /^sha256:[a-f0-9]{64}$/); instant(held.deadline); reference(held.finalResult); digest(held.readReceiptHash)
}
