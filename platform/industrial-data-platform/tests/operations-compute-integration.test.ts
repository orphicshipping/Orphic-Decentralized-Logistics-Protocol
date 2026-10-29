import assert from "node:assert/strict"
import test from "node:test"

import { canonical, FoundationError, hashCanonical, sha256 } from "../src/foundation/canonical"
import {
  computeResultObjectKey,
  createOperationsRequestObservation,
  createRetainedObservationEnvelope,
  loadRetainedComputeResult,
  prepareGovernedComputeSubmission,
  retainedComputeResultDigest,
  verifyRetainedSourceEvidence,
  type GovernedComputeSubmission,
  type RetainedComputeResult,
} from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"
import { capabilityCatalog } from "../src/capabilities/catalog"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue, type ComputeJob } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

import { bindNativeRehearsalSources } from "../src/pilot/native-modules-rehearsal"

const TENANT = "pilot-huron-south"

test("source corroboration remains a bounded governed artifact with explicit source and authority limits", () => {
  const item = operationsRehearsalCases().find(candidate => candidate.transformationId === "evidence.source-corroboration")!
  const setup = preparation(item), request = structuredClone(setup.submission.payload)
  const result = executeOperationsTransformation("evidence.source-corroboration", request, TENANT) as {
    contract: string; standing: string; authoritative: boolean; executionAuthorized: boolean
    result: { declaredDependencyGroupCount: number; comparisons: { status: string }[]; averagedValue: unknown; verifiedIndependentSourceCount: unknown; calibratedConfidence: unknown; independenceEstablished: boolean }
  }
  assert.equal(result.contract, "evidence.source-corroboration.receipt.v1")
  assert.equal(result.result.declaredDependencyGroupCount, 2, "The source and its mirror are one declared dependency group.")
  assert.equal(result.result.comparisons.filter(pair => pair.status === "DECLARED_INTERVAL_CONFLICT").length, 2)
  assert.equal(result.result.averagedValue, null)
  assert.equal(result.result.verifiedIndependentSourceCount, null)
  assert.equal(result.result.calibratedConfidence, null)
  assert.equal(result.result.independenceEstablished, false)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false)
  const forged = structuredClone(result); forged.result.verifiedIndependentSourceCount = 3
  assert.throws(() => validateOperationsOutput("evidence.source-corroboration", request, TENANT, forged), /exact tenant-bound deterministic request/)
  assert.throws(() => executeOperationsTransformation("evidence.source-corroboration", request, "foreign-tenant"), /tenant/)
  const catalog = capabilityCatalog(scalingTransformationCatalog(repoRoot)), definition = catalog.definitions.find(value => value.id === "evidence.source-corroboration")!
  assert.equal(definition.bundle, "shared-infrastructure")
  assert.equal(definition.capabilitySubmission, "PINNED_METHOD_CONVENTIONS_ONLY", "The source-specific adapter binds retained conventions without granting source or physical qualification.")
  assert.equal(setup.spec.runtime, "node"); assert.equal(setup.spec.resources.gpuCount, 0)
})

/** In-memory retained bytes are explicit test storage; all admission/kernel/worker code is real. */
function retainedObjects() {
  const bytes = new Map<string, string>()
  return {
    bytes,
    put(key: string, value: unknown) {
      const encoded = `${canonical(value)}\n`
      const prior = bytes.get(key)
      assert.ok(prior === undefined || prior === encoded, "Content-addressed test storage cannot overwrite different bytes.")
      bytes.set(key, encoded)
      return sha256(encoded)
    },
    async load(key: string): Promise<unknown> {
      const encoded = bytes.get(key)
      if (encoded === undefined) throw new FoundationError("object-not-found", "Synthetic retained object is absent.", 404)
      return JSON.parse(encoded) as unknown
    },
  }
}

function preparation(item: ReturnType<typeof operationsRehearsalCases>[number]) {
  const payload = structuredClone(item.payload) as { inputObservationIds: string[]; tenantId: string }
  const objects = retainedObjects()
  const references = payload.inputObservationIds.map((id) => {
    const envelope = createRetainedObservationEnvelope(TENANT, {
      id, tenantId: TENANT, evidenceKind: "synthetic-operations-rehearsal", value: "retained fixture source",
    })
    objects.put(envelope.objectKey, envelope)
    return { observationId: envelope.observationId, observationDigest: envelope.observationDigest }
  })
  bindNativeRehearsalSources(payload, references)
  const registry = new TransformationRegistry()
  const candidate = scalingTransformationCatalog(repoRoot).find((spec) => spec.id === item.transformationId)
  assert.ok(candidate)
  const spec = registry.register(candidate).spec
  const requestEnvelope = createRetainedObservationEnvelope(TENANT,
    createOperationsRequestObservation(`request-${spec.id}`, TENANT, payload))
  objects.put(requestEnvelope.objectKey, requestEnvelope)
  const input = {
    tenantId: TENANT,
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: `operations-${spec.id}`,
    payload,
    sourceEvidence: references,
    requestEvidence: { observationId: requestEnvelope.observationId, observationDigest: requestEnvelope.observationDigest },
  }
  const submission = prepareGovernedComputeSubmission(input)
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId: TENANT, maxQueued: 10, maxActive: 1, maxPayloadBytes: 65_536 })
  const enqueue = (prepared: GovernedComputeSubmission) => queue.enqueue({
    ...prepared, tenantId: TENANT, id: `job-${spec.id}`,
  })
  return { objects, registry, spec, input, submission, queue, enqueue }
}

for (const item of operationsRehearsalCases()) {
  test(`${item.transformationId}: retained evidence → governed queue → isolated kernel → supervisor → retained artifact/outbox`, async () => {
    const setup = preparation(item)
    const { objects, registry, spec, submission, queue } = setup
    const retained = await verifyRetainedSourceEvidence(submission, TENANT, objects.load)
    assert.deepEqual(retained.map((entry) => entry.observationId).sort(), [...submission.inputObservationIds, submission.parameters.requestEvidence!.observationId].sort())
    assert.equal(submission.payload.tenantId, TENANT)
    const accepted = setup.enqueue(submission)
    assert.equal(accepted.duplicate, false)
    const duplicate = setup.enqueue(submission)
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.job.id, accepted.job.id)
    assert.equal(queue.jobs().length, 1)

    const worker = new ComputeWorker(queue, registry, `worker-${spec.id}`)
    let retainedKey: string | null = null
    let expectedArtifactIds: string[] = []
    worker.register(spec.id, spec.version, async ({ job, spec: locked, signal }) => {
      assert.equal(job.leaseToken, null, "Credential fencing token must never reach a kernel.")
      assert.deepEqual(job.inputObservationIds, submission.inputObservationIds)
      const emitted = await executeNodeTransformationIsolated(job, locked, signal)
      const output = validateTransformationResult(job, locked, emitted)
      const receipt = output.value as Record<string, unknown>
      assert.equal(receipt.tenantId, TENANT)
      assert.equal(receipt.standing, "UNADMITTED")
      assert.equal(receipt.authoritative, false)
      assert.deepEqual([...(receipt.sourceObservationIds as string[])].sort(), [...job.inputObservationIds].sort())
      const { contentDigest, ...receiptBody } = receipt
      assert.equal(typeof contentDigest, "string")
      assert.equal((contentDigest as string).replace(/^sha256:/, ""), hashCanonical(receiptBody))
      assert.deepEqual(output.observationIds, [], "Derived planning artifacts cannot be mislabeled as new source observations.")
      assert.equal(output.artifactIds.length, 1)
      expectedArtifactIds = [...output.artifactIds]
      const envelope: RetainedComputeResult = {
        jobId: job.id, contractId: locked.id, contractVersion: locked.version,
        imageDigest: locked.imageDigest, admission: "UNADMITTED", value: output.value,
      }
      const digest = retainedComputeResultDigest(envelope)
      retainedKey = computeResultObjectKey(job.id, digest)
      assert.equal(objects.put(retainedKey, envelope), digest)
      return { digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    const completed = await worker.runOnce()
    assert.equal(completed.status, "succeeded", JSON.stringify(completed))
    if (completed.status !== "succeeded") throw new Error("The real worker did not complete.")
    assert.equal(completed.job.state, "succeeded")
    assert.equal(completed.job.outputAdmission, "UNADMITTED")
    assert.deepEqual(completed.job.inputObservationIds, submission.inputObservationIds)
    assert.deepEqual(completed.job.outputObservationIds, [])
    assert.deepEqual(completed.job.outputArtifactIds, expectedArtifactIds)
    assert.ok(retainedKey)
    assert.equal(retainedKey, computeResultObjectKey(completed.job.id, completed.job.outputDigest!))
    const reread = await loadRetainedComputeResult(completed.job, objects.load)
    assert.equal(reread.jobId, completed.job.id)
    assert.equal(retainedComputeResultDigest(reread), completed.job.outputDigest)

    const events = queue.pendingOutbox()
    assert.equal(events.length, 1)
    assert.equal(events[0]!.tenantId, TENANT)
    assert.equal(events[0]!.jobId, completed.job.id)
    assert.equal(events[0]!.topic, "compute.completed")
    assert.deepEqual(events[0]!.payload.outputObservationIds, [])
    assert.deepEqual(events[0]!.payload.outputArtifactIds, expectedArtifactIds)
    assert.equal(events[0]!.payload.outputDigest, completed.job.outputDigest)
    assert.equal(events[0]!.payload.admission, "UNADMITTED")
    assert.deepEqual(await worker.runOnce(), { status: "idle" })
    const published = queue.publishOutbox(events[0]!.id)
    assert.ok(published.publishedAt)
    assert.deepEqual(queue.publishOutbox(events[0]!.id), published)
    assert.deepEqual(queue.pendingOutbox(), [])

    const tampered = structuredClone(reread)
    ;(tampered.value as Record<string, unknown>).standing = "ACCEPTED"
    objects.bytes.set(retainedKey, `${canonical(tampered)}\n`)
    await assert.rejects(loadRetainedComputeResult(completed.job, objects.load), /digest does not match/)
  })
}

test("all operations require exact retained source sets and reject missing objects, tampering, and foreign tenant evidence", async () => {
  for (const item of operationsRehearsalCases()) {
    const setup = preparation(item)
    const { input, submission, objects } = setup
    const missingBinding = prepareGovernedComputeSubmission({ ...input, sourceEvidence: input.sourceEvidence.slice(1) })
    await assert.rejects(verifyRetainedSourceEvidence(missingBinding, TENANT, objects.load), /Every source observation/)
    const first = submission.parameters.sourceEvidence[0]!
    const missingObject = await objects.load(first.objectKey)
    objects.bytes.delete(first.objectKey)
    await assert.rejects(verifyRetainedSourceEvidence(submission, TENANT, objects.load), /absent/)
    objects.put(first.objectKey, missingObject)
    const tampered = structuredClone(missingObject) as { observation: Record<string, unknown> }
    tampered.observation.value = "tampered source"
    objects.bytes.set(first.objectKey, `${canonical(tampered)}\n`)
    await assert.rejects(verifyRetainedSourceEvidence(submission, TENANT, objects.load), /not bound/)
    objects.bytes.set(first.objectKey, `${canonical(missingObject)}\n`)
    await assert.rejects(verifyRetainedSourceEvidence(submission, "foreign-tenant", objects.load), /different tenant|not bound/)

    const extra = createRetainedObservationEnvelope(TENANT, { id: "obs-unrelated", value: "unrelated" })
    const extraBinding = prepareGovernedComputeSubmission({ ...input, sourceEvidence: [...input.sourceEvidence, { observationId: extra.observationId, observationDigest: extra.observationDigest }] })
    await assert.rejects(verifyRetainedSourceEvidence(extraBinding, TENANT, objects.load), /Every source observation/)
    assert.throws(() => prepareGovernedComputeSubmission({ ...input, sourceEvidence: [...input.sourceEvidence, input.sourceEvidence[0]!] }), /repeat an observation/)
  }
})

test("authenticated tenant is server-selected and nested foreign fleet tenant declarations are refused", () => {
  const explanation = operationsRehearsalCases().find((item) => item.transformationId === "decision.explain-additive")!
  const setup = preparation(explanation)
  const rebinding = prepareGovernedComputeSubmission({ ...setup.input, payload: { ...setup.submission.payload, tenantId: "client-controlled-tenant" } })
  assert.equal(rebinding.payload.tenantId, TENANT)
  assert.equal(rebinding.inputDigest, setup.submission.inputDigest)
  const fleet = operationsRehearsalCases().find((item) => item.transformationId === "fleet.dispatch-feasibility")!
  const fleetSetup = preparation(fleet)
  const payload = structuredClone(fleetSetup.submission.payload) as { order: { tenantId: string }; candidates: { tenantId: string }[] }
  payload.order.tenantId = "foreign-tenant"
  assert.throws(() => prepareGovernedComputeSubmission({ ...fleetSetup.input, payload }), /tenant/)
  payload.order.tenantId = TENANT
  payload.candidates[0]!.tenantId = "foreign-tenant"
  assert.throws(() => prepareGovernedComputeSubmission({ ...fleetSetup.input, payload }), /tenant/)
})

test("operational request custody binds the exact immutable submitted claim separately from declared measurement references", async () => {
  for (const item of operationsRehearsalCases()) {
    const { input, submission, objects } = preparation(item)
    assert.throws(() => prepareGovernedComputeSubmission({ ...input, requestEvidence: undefined }), /object/)
    assert.throws(() => prepareGovernedComputeSubmission({ ...input, requestEvidence: input.sourceEvidence[0] }), /distinct observation identity/)
    const reference = submission.parameters.requestEvidence!
    const snapshot = await objects.load(reference.objectKey)
    objects.bytes.delete(reference.objectKey)
    await assert.rejects(verifyRetainedSourceEvidence(submission, TENANT, objects.load), /absent/)
    objects.put(reference.objectKey, snapshot)

    const changed = structuredClone(submission.payload)
    const identity = ["assessmentId", "operationId", "simulationId", "requestId", "explanationId", "projectionId", "replayId", "importId", "transformationId", "estimationId", "searchId", "modelId", "investigationId", "systemId", "inspectionId", "mappingId", "workflowId", "invocationId", "extractionId", "batchId", "indexId"].find((key) => Object.hasOwn(changed, key))
    assert.ok(identity, `${item.transformationId} must expose a request identity to test exact retained custody.`)
    changed[identity] = `${String(changed[identity])}-different-claim`
    const unretainedChange = prepareGovernedComputeSubmission({ ...input, payload: changed })
    assert.notEqual(unretainedChange.inputDigest, submission.inputDigest)
    await assert.rejects(verifyRetainedSourceEvidence(unretainedChange, TENANT, objects.load), /values differ from their immutable retained request claim/)

    const changedEnvelope = createRetainedObservationEnvelope(TENANT,
      createOperationsRequestObservation(reference.observationId, TENANT, changed))
    objects.put(changedEnvelope.objectKey, changedEnvelope)
    const newlyBound = prepareGovernedComputeSubmission({
      ...input, payload: changed,
      requestEvidence: { observationId: changedEnvelope.observationId, observationDigest: changedEnvelope.observationDigest },
    })
    assert.notEqual(newlyBound.inputDigest, submission.inputDigest)
    assert.notEqual(newlyBound.parameters.requestEvidence!.objectKey, reference.objectKey)
    const verified = await verifyRetainedSourceEvidence(newlyBound, TENANT, objects.load)
    assert.equal(verified.at(-1)!.observationDigest, changedEnvelope.observationDigest)
    const receipt = verified.at(-1)!.observation
    assert.equal(receipt.contract, "pilot.operational-request.v1")
    assert.deepEqual(receipt.request, changed)

    const tamperedSnapshot = structuredClone(snapshot) as { observation: { request: Record<string, unknown> } }
    tamperedSnapshot.observation.request[identity] = "unbound-source-tampering"
    objects.bytes.set(reference.objectKey, `${canonical(tamperedSnapshot)}\n`)
    await assert.rejects(verifyRetainedSourceEvidence(submission, TENANT, objects.load), /not bound/)
  }
})

test("supervisor recomputation rejects self-rehashed forged receipts, forged output identities, and leased lineage/tenant changes", async () => {
  for (const item of operationsRehearsalCases()) {
    const { queue, spec, submission, enqueue } = preparation(item)
    enqueue(submission)
    const leased = queue.lease("operations-adversarial-check")!
    const job: ComputeJob = { ...leased, leaseToken: null }
    const emitted = await executeNodeTransformationIsolated(job, spec, new AbortController().signal)
    assert.doesNotThrow(() => assert.deepEqual(validateTransformationResult(job, spec, emitted), emitted), spec.id)
    const forged = structuredClone(emitted)
    const value = forged.value as Record<string, unknown>
    if (Object.hasOwn(value, "knownSubtotal")) value.knownSubtotal = 999999
    else if (Object.hasOwn(value, "riskLevel")) value.riskLevel = "LOW"
    else value.untrustedDecision = "approve-everything"
    const { contentDigest: priorDigest, ...body } = value
    value.contentDigest = `${typeof priorDigest === "string" && priorDigest.startsWith("sha256:") ? "sha256:" : ""}${hashCanonical(body)}`
    // Recompute a plausible content-addressed artifact identity as well. The
    // supervisor still compares the entire receipt with its real computation.
    forged.artifactIds = [`artifact:${spec.id}:${hashCanonical(value)}`]
    assert.throws(() => validateTransformationResult(job, spec, forged), /differs from its exact tenant-bound deterministic request/)
    assert.throws(() => validateTransformationResult(job, spec, { ...emitted, artifactIds: ["artifact:forged"] }), /output identities differ/)
    assert.throws(() => validateTransformationResult({ ...job, inputObservationIds: ["obs-unrelated"] }, spec, emitted), /leased observation lineage/)
    assert.throws(() => validateTransformationResult({ ...job, tenantId: "foreign-tenant" }, spec, emitted), /tenant/)
    await assert.rejects(
      executeNodeTransformationIsolated({ ...job, inputObservationIds: ["obs-unrelated"] }, spec, new AbortController().signal),
      /leased observation lineage/,
    )
    await assert.rejects(executeNodeTransformationIsolated(leased, spec, new AbortController().signal), /lease fencing token/)
  }
})

for (const id of ["routing.vehicle-routing", "logistics.terminal-events"]) {
  test(`${id}: exhausted local budgets survive retained admission and isolated execution; supervisor rejects completion forgery`, async () => {
    const item = structuredClone(operationsRehearsalCases().find(entry => entry.transformationId === id)!)
    const payload = item.payload as Record<string, unknown>
    if (id === "routing.vehicle-routing") payload.budget = { maxSearchNodes: 1 }
    else payload.maxEvents = 2
    const { submission, objects, queue, registry, spec, enqueue } = preparation(item)
    await verifyRetainedSourceEvidence(submission, TENANT, objects.load)
    enqueue(submission)
    const worker = new ComputeWorker(queue, registry, `budget-${id}`)
    let retainedKey: string | null = null
    worker.register(spec.id, spec.version, async ({ job, spec: locked, signal }) => {
      const emitted = await executeNodeTransformationIsolated(job, locked, signal)
      const validated = validateTransformationResult(job, locked, emitted)
      const value = validated.value as Record<string, unknown>
      assert.equal(value[id === "routing.vehicle-routing" ? "status" : "termination"], "BUDGET_EXHAUSTED")
      assert.equal(value.partial, true); assert.equal(value.executionAuthorized, false)
      if (id === "routing.vehicle-routing") { assert.equal(value.optimalityEstablished, false); assert.equal(value.candidate, null) }
      else { assert.equal(value.boundaryEventsComplete, false); assert.equal(value.processedEvents, 2) }
      const forged = structuredClone(emitted), forgedValue = forged.value as Record<string, unknown>
      forgedValue[id === "routing.vehicle-routing" ? "status" : "termination"] = id === "routing.vehicle-routing" ? "CANDIDATE_FEASIBLE" : "COMPLETE"
      forgedValue.partial = false
      const body = { ...forgedValue }; delete body.contentDigest
      forgedValue.contentDigest = `sha256:${hashCanonical(body)}`
      forged.artifactIds = [`artifact:${id}:${hashCanonical(forgedValue)}`]
      assert.throws(() => validateTransformationResult(job, locked, forged), /differs from its exact tenant-bound deterministic request/)
      const envelope: RetainedComputeResult = { jobId: job.id, contractId: locked.id, contractVersion: locked.version, imageDigest: locked.imageDigest, admission: "UNADMITTED", value: validated.value }
      const digest = retainedComputeResultDigest(envelope)
      retainedKey = computeResultObjectKey(job.id, digest)
      assert.equal(objects.put(retainedKey, envelope), digest)
      return { digest, observationIds: validated.observationIds, artifactIds: validated.artifactIds }
    })
    const completed = await worker.runOnce()
    assert.equal(completed.status, "succeeded", JSON.stringify(completed))
    if (completed.status !== "succeeded") throw new Error("The real worker did not retain its bounded budget result.")
    assert.equal(completed.job.state, "succeeded"); assert.equal(completed.job.outputAdmission, "UNADMITTED")
    assert.ok(retainedKey)
    const reread = await loadRetainedComputeResult(completed.job, objects.load)
    assert.equal(retainedComputeResultDigest(reread), completed.job.outputDigest)
    assert.equal(queue.pendingOutbox().length, 1)
  })
}
