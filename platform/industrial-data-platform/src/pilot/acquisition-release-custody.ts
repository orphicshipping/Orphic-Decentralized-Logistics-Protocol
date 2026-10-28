import assert from "node:assert/strict"
import { canonical } from "../foundation/canonical"

type Row = Record<string, unknown>
type Policy = { sourceCommit: string; tenantId: string; image: string; sourceDigest: string; applicationModules: Record<string, string> }
const SHA = /^[a-f0-9]{64}$/
function object(value: unknown): Row { assert.ok(value && typeof value === "object" && !Array.isArray(value)); return value as Row }
function text(value: unknown): string { assert.ok(typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(value)); return value }
function digest(value: unknown) { assert.match(text(value), SHA) }
function equal(a: unknown, b: unknown) { assert.equal(canonical(a), canonical(b)) }
function reference(value: unknown) { const row = object(value); text(row.observationId); assert.match(text(row.observationDigest), /^sha256:[a-f0-9]{64}$/); return row }
function exported(value: unknown) { const row = object(value); for (const field of ["readReceiptHash", "sourceReadReceiptHash", "resultDigest", "downloadedCanonicalDigest"]) digest(row[field]); assert.notEqual(row.readReceiptHash, row.sourceReadReceiptHash); return row }

/** Verify document custody of the fixed local acquisition producer. A source
 * checkpoint and successful extraction do not establish rights or completeness. */
export function validateAcquisitionReleaseCustody(value: unknown, policy: Policy): void {
  const row = object(value)
  assert.equal(row.contract, "orphic.actual-acquisition-stack-rehearsal.v1"); assert.equal(row.sourceCommit, policy.sourceCommit); assert.equal(row.tenantId, policy.tenantId)
  text(row.planId); text(row.runId); assert.equal(row.revision, 2); assert.match(text(row.checkpointDigest), /^sha256:[a-f0-9]{64}$/)
  equal(row.checkpointReference, { planId: row.planId, runId: row.runId, revision: 2, checkpointDigest: row.checkpointDigest })
  assert.equal(row.adapter, "synthetic.usgs-pages.v1"); assert.equal(row.controllerImageBinding, policy.image); assert.equal(row.controllerStartup, "ROOT_OWNED_LOCKED_PROFILE_CALLBACK")
  assert.equal(row.admission, "UNADMITTED")
  for (const flag of ["scientificCompletenessEstablished", "sourceAuthenticityEstablished", "sourceRightsEstablished", "corridorInputsDerived", "productionAuthorized", "physicalActionAuthorized"]) assert.equal(row[flag], false)
  equal(row.applicationModuleSha256, policy.applicationModules)
  digest(row.catalogReadReceipt); digest(row.parentReadReceipt); const parent = exported(row.parentExport); assert.equal(parent.resultDigest, parent.downloadedCanonicalDigest)
  reference(row.declaration); const installation = reference(row.installationEvidence)
  const reads = row.observationReads; assert.ok(Array.isArray(reads) && reads.length === 5)
  const readIds = new Set<string>()
  for (const raw of reads) { const read = reference(raw); digest(read.readReceiptHash); assert.ok(!readIds.has(text(read.observationId))); readIds.add(text(read.observationId)) }
  const children = row.children; assert.ok(Array.isArray(children) && children.length === 2)
  const jobs = new Set<string>()
  for (const [index, raw] of children.entries()) {
    const child = object(raw); assert.equal(child.index, index); text(child.jobId); assert.ok(!jobs.has(text(child.jobId))); jobs.add(text(child.jobId)); assert.equal(child.admission, "UNADMITTED")
    assert.match(text(child.manifestDigest), /^sha256:[a-f0-9]{64}$/); assert.match(text(child.rawUtf8Digest), /^sha256:[a-f0-9]{64}$/)
    for (const field of ["outputDigest", "statusReadReceipt", "resultReadReceipt"]) digest(child[field])
    const source = reference(child.source), request = reference(child.request), method = object(child.method)
    assert.equal(method.id, "acquisition.extract-usgs"); assert.equal(method.version, "acquisition.extract-usgs.v1"); assert.equal(method.sourceDigest, policy.sourceDigest); assert.equal(method.imageDigest, policy.image); digest(method.specDigest)
    const history = object(child.attemptHistory); assert.equal(history.contract, "scale.compute-attempt-history.v1"); assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.latestGenerationsLimit, 50); assert.equal(history.truncated, false)
    const events = history.events; assert.ok(Array.isArray(events) && events.length >= 2 && events.length <= 6)
    const starts = events.map(object).filter(event => event.phase === "started"), ends = events.map(object).filter(event => event.phase === "terminal")
    assert.equal(starts.length + ends.length, events.length); assert.equal(starts.length, ends.length)
    const eventIds = new Set<string>(), generations = new Set<number>()
    for (const raw of events) {
      const event = object(raw), selection = object(event.selection), resources = object(selection.resources)
      assert.ok(Number.isSafeInteger(event.generation) && Number(event.generation) >= 1 && Number(event.generation) <= 3)
      for (const field of ["eventId", "attemptId"]) assert.match(text(event[field]), /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i)
      assert.ok(!eventIds.has(text(event.eventId))); eventIds.add(text(event.eventId)); digest(event.inputDigest); digest(event.parameterDigest); digest(event.leaseTokenHash); assert.ok(Number.isFinite(Date.parse(text(event.recordedAt))))
      assert.equal(event.admission, "UNADMITTED"); assert.equal(event.authoritative, false); assert.equal(event.partialResult, "none-retained")
      equal(selection, { contractId: method.id, contractVersion: method.version, sourceDigest: method.sourceDigest, specDigest: method.specDigest, imageDigest: policy.image, runtime: "node", resources })
      equal(Object.keys(resources).sort(), ["cpuMillis", "gpuCount", "maxConcurrency", "memoryMiB", "timeoutMs"]); assert.equal(resources.gpuCount, 0)
      for (const field of ["cpuMillis", "maxConcurrency", "memoryMiB", "timeoutMs"]) assert.ok(Number.isSafeInteger(resources[field]) && Number(resources[field]) > 0 && Number(resources[field]) <= 1_000_000)
      if (event.phase === "started") { assert.equal(event.outcome, null); assert.equal(event.outputDigest, null) }
      else assert.ok(["succeeded", "failed", "timeout", "lease-expired", "cancelled"].includes(text(event.outcome)))
    }
    for (const start of starts) { assert.ok(!generations.has(Number(start.generation))); generations.add(Number(start.generation)); const matches = ends.filter(end => end.generation === start.generation); assert.equal(matches.length, 1); for (const field of ["attemptId", "leaseTokenHash", "inputDigest", "parameterDigest", "selection"]) equal(matches[0][field], start[field]) }
    assert.equal(Math.max(...generations), starts.length)
    const last = ends.find(end => end.generation === starts.length); assert.ok(last); assert.equal(last.outcome, "succeeded"); assert.equal(last.outputDigest, child.outputDigest); assert.equal(last.resultKey, `compute/${child.jobId}/results/${child.outputDigest}.json`)
    assert.ok(ends.every(end => end === last || end.outcome !== "succeeded"))
    assert.equal(exported(child.export).resultDigest, child.outputDigest)
    const storage = object(child.storage); assert.equal(storage.contract, "orphic.local-stack-storage-proof.v1"); assert.equal(storage.tenantId, policy.tenantId); assert.equal(storage.jobId, child.jobId); assert.equal(storage.state, "succeeded"); assert.equal(storage.attempt, starts.length); assert.equal(storage.outputDigest, child.outputDigest); assert.equal(storage.contractId, method.id); assert.equal(storage.imageDigest, policy.image); assert.equal(storage.admission, "UNADMITTED"); assert.equal(storage.encryptedMagic, "IDPOBJ01"); assert.equal(storage.authenticatedDecryption, true); assert.equal(storage.outboxPublications, 1); assert.equal(storage.journalPublications, 1); text(storage.outboxEventId); assert.equal(storage.outboxEventId, storage.journalEventId)
    assert.equal(new Set([source, request, installation].map(ref => ref.observationId)).size, 3, "Acquired source, extraction request and installation support have distinct retained identities.")
    const observations = storage.encryptedObservations; assert.ok(Array.isArray(observations) && observations.length === 3)
    for (const ref of [source, request, installation]) { const read: unknown[] = reads.filter(raw => object(raw).observationId === ref.observationId); assert.equal(read.length, 1); assert.equal(object(read[0]).observationDigest, ref.observationDigest); const matches: unknown[] = observations.filter(raw => object(raw).observationId === ref.observationId); assert.equal(matches.length, 1); const item = reference(matches[0]); assert.equal(item.observationDigest, ref.observationDigest); assert.equal(item.objectKey, `observations/by-digest/${text(ref.observationDigest).slice(7)}.json`); assert.equal(item.encryptedMagic, "IDPOBJ01"); assert.equal(item.authenticatedDecryption, true); digest(item.plaintextSha256) }
  }
}
