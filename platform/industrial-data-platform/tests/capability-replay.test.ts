import assert from "node:assert/strict"
import test from "node:test"
import { capabilityDefinition, capabilityImplementation } from "../src/capabilities/catalog"
import { capabilityAttemptTimeout, type CapabilityJobRequest } from "../src/capabilities/execution"
import { legacyCapabilitySemantics } from "../src/capabilities/legacy-profiles"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { canonical, hashCanonical } from "../src/foundation/canonical"
import { createOperationsRequestObservation, createRetainedObservationEnvelope, prepareGovernedComputeSubmission, retainedComputeResultDigest, type GovernedComputeSubmission, type RetainedComputeResult } from "../src/pilot/governed-compute"
import { createComputeSubmissionCustody, createReplayOriginalSummary, replayResultObservation, type InstrumentReplayRequest } from "../src/pilot/instrument-replay"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { pilotRehearsalCases } from "../src/pilot/rehearsal"
import { loadReplayOriginalInput } from "../src/pilot/replay-original-input"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

for (const modern of [false, true]) test(`${modern ? "capability" : "legacy"}: completed retained operation replays exact kernel input while preserving historical custody`, async t => {
  const id = "spatial.crs-project", tenantId = "pilot-huron-south", registry = new TransformationRegistry(), catalog = scalingTransformationCatalog(repoRoot)
  const spec = registry.register({ ...catalog.find(s => s.id === id)!, deployment: "immutable-image", imageDigest: `sha256:${"1".repeat(64)}` }).spec
  const replaySpec = registry.register(catalog.find(s => s.id === "instrumentation.replay-check")!).spec
  const payload = structuredClone(pilotRehearsalCases("node").find(f => f.transformationId === id)!.payload) as Record<string, unknown>
  const objects = new Map<string, unknown>()
  const ref = (r: ReturnType<typeof createRetainedObservationEnvelope>) => ({ observationId: r.observationId, observationDigest: r.observationDigest, objectKey: r.objectKey })
  const legacyRef = ({ observationId, observationDigest }: ReturnType<typeof ref>) => ({ observationId, observationDigest })
  const retain = (observation: Record<string, unknown>) => { const r = createRetainedObservationEnvelope(tenantId, observation); objects.set(r.objectKey, r); return ref(r) }
  const load = async (key: string) => structuredClone(objects.get(key))
  const sources = (payload.inputObservationIds as string[]).map(sourceId => retain({ id: sourceId, tenantId, synthetic: true }))
  const requestEvidence = retain({ id: "request-replay-origin", contract: modern ? "pilot.capability-request.v1" : "pilot.operational-request.v1", tenantId, request: payload })
  let submission: GovernedComputeSubmission
  if (modern) {
    const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec), metadata = { synthetic: true }
    const request: CapabilityJobRequest = { contract: "capability.job.v1", tenantId,
      capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
      implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: spec.runtime, specDigest: spec.specDigest },
      requestEvidence, sourceEvidence: sources, semantics: legacyCapabilitySemantics(id, payload)!,
      budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 },
      deadline: new Date(Date.now() + 60_000).toISOString(), idempotencyKey: "modern-original", metadata, metadataDigest: hashCanonical(metadata) }
    submission = await prepareCapabilitySubmission({ tenantId, raw: request, resolveImplementation: () => spec, load })
  } else submission = prepareGovernedComputeSubmission({ tenantId, contractId: id, contractVersion: spec.version,
    idempotencyKey: "legacy-original", payload, requestEvidence: legacyRef(requestEvidence), sourceEvidence: sources.map(legacyRef) })
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId, maxQueued: 4, maxActive: 1, maxPayloadBytes: 65_536 })
  const original = queue.enqueue({ tenantId, ...submission }).job
  const custody = createComputeSubmissionCustody(original, submission), custodyBefore = canonical(custody)
  const results = new Map<string, RetainedComputeResult>(), worker = new ComputeWorker(queue, registry, "worker-explicit-replay")
  for (const selected of [spec, replaySpec]) worker.register(selected.id, selected.version, async ({ job, spec, signal }) => {
    const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
    const retained: RetainedComputeResult = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
    results.set(job.id, retained)
    return { digest: retainedComputeResultDigest(retained), observationIds: output.observationIds, artifactIds: output.artifactIds }
  })
  const originalDone = await worker.runOnce()
  assert.equal(originalDone.status, "succeeded")
  if (originalDone.status !== "succeeded") throw new Error("Original operation failed.")
  const retainedResult = results.get(original.id)!, originalResultBefore = canonical(retainedResult), jobBefore = canonical(originalDone.job)
  if (modern) assert.throws(() => createReplayOriginalSummary(retainedResult, submission.payload), /retained original input/)
  // Historic custody must remain inspectable after the original execution budget
  // expires. This does not extend its deadline or authorize another old attempt.
  if (modern) t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 120_000 })
  let reconstructed: Awaited<ReturnType<typeof loadReplayOriginalInput>>
  try {
    if (modern) assert.throws(() => capabilityAttemptTimeout(originalDone.job, spec), /expired/)
    reconstructed = await loadReplayOriginalInput(originalDone.job, custody, load)
  } finally { if (modern) t.mock.timers.reset() }
  assert.deepEqual(reconstructed.originalPayload, payload)
  assert.equal(Object.hasOwn(reconstructed.originalPayload, "_capability"), false)
  const summary = createReplayOriginalSummary(retainedResult, reconstructed.originalPayload)
  const resultId = "obs-original-replay-result", resultSource = retain(replayResultObservation(resultId, tenantId, original.id, originalDone.job.outputDigest!, summary))
  const replayPayload: InstrumentReplayRequest = { contract: "instrumentation.replay-check.request.v1", tenantId, invocationId: "explicit-new-invocation",
    inputObservationIds: [...original.inputObservationIds, requestEvidence.observationId, resultId].sort(),
    original: { jobId: original.id, resultDigest: originalDone.job.outputDigest!, requestObservationId: requestEvidence.observationId, resultObservationId: resultId,
      payload: reconstructed.originalPayload, summary },
    currentSoftwareBinding: { contractId: id, contractVersion: spec.version, sourceDigest: spec.sourceDigest, imageDigest: null, libraries: spec.libraries } }
  const replayRequest = retain(createOperationsRequestObservation("request-explicit-replay", tenantId, replayPayload))
  const replaySubmission = prepareGovernedComputeSubmission({ tenantId, contractId: replaySpec.id, contractVersion: replaySpec.version, idempotencyKey: "explicit-replay",
    payload: replayPayload, requestEvidence: legacyRef(replayRequest), sourceEvidence: [...sources, requestEvidence, resultSource].map(legacyRef) })
  const replay = queue.enqueue({ tenantId, ...replaySubmission })
  assert.notEqual(replay.job.id, original.id)
  const replayDone = await worker.runOnce()
  assert.equal(replayDone.status, "succeeded", replayDone.status === "idle" ? "idle" : replayDone.job.errorDetail ?? replayDone.status)
  const compared = results.get(replay.job.id)!.value as { numericalComparison: { match: boolean }; resultContentComparison: { match: boolean }; independentVerificationEstablished: false }
  assert.equal(compared.numericalComparison.match, true); assert.equal(compared.resultContentComparison.match, true)
  assert.equal(compared.independentVerificationEstablished, false)
  assert.equal(canonical(custody), custodyBefore); assert.equal(canonical(originalDone.job), jobBefore)
  assert.equal(canonical(retainedResult), originalResultBefore)
  assert.equal(queue.pendingOutbox().length, 2)
  const invalidCustody = { ...custody, inputDigest: "f".repeat(64) }
  await assert.rejects(loadReplayOriginalInput(originalDone.job, invalidCustody, load))
  const retainedRequest = objects.get(requestEvidence.objectKey) as Record<string, unknown>
  objects.set(requestEvidence.objectKey, { ...retainedRequest, tenantId: "other-tenant" })
  await assert.rejects(loadReplayOriginalInput(originalDone.job, custody, load))
  objects.delete(requestEvidence.objectKey)
  await assert.rejects(loadReplayOriginalInput(originalDone.job, custody, load))
})
