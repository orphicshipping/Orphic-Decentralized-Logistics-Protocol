import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { CAPABILITY_BUNDLES, capabilityCatalog, capabilityDefinition, capabilityImplementation, COVARIANCE_CAPABILITY } from "../src/capabilities/catalog"
import { capabilityAttemptTimeout, capabilityJobBinding, parseCapabilityJobRequest, type CapabilityJobRequest } from "../src/capabilities/execution"
import { capabilityGateDecisions, denyCapabilityPhysicalAction, newCapabilityAssessment, transitionCapabilityAssessment, type ExecutionOutcome } from "../src/capabilities/gates"
import { configuredCapabilityRuntimeCatalog, resolveConfiguredCapabilityImplementation } from "../src/capabilities/runtime-catalog"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { capabilityProfile } from "../src/capabilities/profiles"
import { validateCapabilityArrayArtifact, type CapabilityArrayArtifact } from "../src/capabilities/artifacts"
import { createRetainedObservationEnvelope, governedComputeJobView, retainedComputeResultDigest, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { createComputeSubmissionCustody, validateComputeSubmissionCustody } from "../src/pilot/instrument-replay"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const hex = "a".repeat(64)
const image = `sha256:${hex}`
const registry = new TransformationRegistry()
const spec = registry.register({ ...scalingTransformationCatalog(repoRoot).find(s => s.id === COVARIANCE_CAPABILITY)!, imageDigest: image, deployment: "immutable-image" }).spec

function fixture() {
  const payload = {
    contract: spec.inputSchema, tenantId: "tenant-a", operationId: "covariance-run", operationVersion: "covariance-run.v1",
    input: { contract: "governed-covariance-artifact.v1", id: "cov-input", quantityIds: ["x", "y"], units: ["m", "m"], frame: "abstract-input", basis: "xy",
      referenceValues: [0, 0], matrix: [[4, 1], [1, 9]], sourceObservationIds: ["source-a"], coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null }, assumptions: ["Supplied numerical covariance; physical model unqualified."] },
    jacobian: [[1, 2]], output: { id: "cov-output", quantityIds: ["z"], units: ["m"], frame: "abstract-output", basis: "z", referenceValues: [0] },
    linearizationPoint: [0, 0], modelNodeId: "model-a", modelContentDigest: image,
  }
  const retained = createRetainedObservationEnvelope("tenant-a", { id: "request-a", contract: "pilot.capability-request.v1", tenantId: "tenant-a", request: payload })
  const source = createRetainedObservationEnvelope("tenant-a", { id: "source-a", tenantId: "tenant-a", value: "retained-source-claim" })
  const ref = ({ observationId, observationDigest, objectKey }: typeof retained) => ({ observationId, observationDigest, objectKey })
  const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec)
  const request: CapabilityJobRequest = {
    contract: "capability.job.v1", tenantId: "tenant-a",
    capability: { id: spec.id, version: spec.version, definitionDigest: definition.definitionDigest },
    implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: implementation.runtime, specDigest: implementation.specDigest },
    requestEvidence: ref(retained), sourceEvidence: [ref(source)],
    semantics: { scope: "ABSTRACT_LINEAR_ALGEBRA", inputUnits: ["m", "m"], outputUnits: ["m"], inputFrame: "abstract-input", inputBasis: "xy", outputFrame: "abstract-output", outputBasis: "z", time: "NOT_APPLICABLE_STATIC_JACOBIAN" },
    budget: { cpuMillis: 1000, memoryMiB: 256, timeoutMs: 10_000, gpuCount: 0 }, deadline: new Date(Date.now() + 120_000).toISOString(),
    idempotencyKey: "capability-covariance-1", metadata: { purpose: "engineering-rehearsal" }, metadataDigest: hashCanonical({ purpose: "engineering-rehearsal" }),
  }
  const objects = new Map([retained, source].map(value => [value.objectKey, value]))
  const load = async (key: string) => objects.get(key)
  const prepare = (raw: unknown = request) => prepareCapabilitySubmission({ tenantId: "tenant-a", raw, resolveImplementation: (id, version) => registry.resolve(id, version), load })
  return { payload, retained, source, request, objects, load, prepare }
}
function code(expected: string) { return (error: unknown) => isFoundationError(error) && error.code === expected }
function queue() {
  const value = new ReferenceComputeQueue({ registry, retryBaseMs: 1 })
  value.setQuota({ tenantId: "tenant-a", maxQueued: 10, maxActive: 1, maxPayloadBytes: 64 * 1024 })
  return value
}

test("capability catalog covers all 99 existing methods and seven source-backed bundles without domain or independent qualifications", () => {
  const existing = scalingTransformationCatalog(repoRoot), catalog = capabilityCatalog(existing)
  assert.equal(existing.length, 99)
  assert.equal(catalog.definitions.length, existing.length)
  assert.equal(catalog.implementations.length, existing.length)
  assert.deepEqual(catalog.implementations.map(i => i.transformationId), existing.map(d => d.id))
  assert.equal(catalog.bundles.length, 7)
  assert.equal(catalog.bundles.flatMap(b => b.contracts).length, 99)
  assert.equal(catalog.definitions.filter(d => d.capabilitySubmission === "REJECT_UNRESOLVED_PROFILE").length, 95)
  for (const bundle of CAPABILITY_BUNDLES) for (const file of [...bundle.adapters, ...bundle.referenceFixtures, ...bundle.runtimeBuild]) assert.ok(fs.existsSync(path.join(repoRoot, file)), file)
  for (const definition of catalog.definitions) {
    assert.equal(definition.qualification.domain, "UNRESOLVED")
    assert.equal(definition.qualification.field, "UNRESOLVED")
    assert.equal(definition.validators.independence, "NOT_ESTABLISHED")
    if (!capabilityProfile(definition.id)) assert.equal(definition.capabilitySubmission, "REJECT_UNRESOLVED_PROFILE")
  }
  assert.equal(capabilityImplementation(spec).specDigest, spec.specDigest)
})

test("advertised capability definitions match all implementation bindings and roundtrip into governed submission", async () => {
  for (const env of [{}, { PILOT_NODE_IMAGE_DIGEST: image }]) {
    const specs = configuredCapabilityRuntimeCatalog(repoRoot, env), catalog = capabilityCatalog(specs)
    for (const definition of catalog.definitions) {
      const implementation = catalog.implementations.find(i => i.capabilityId === definition.id && i.capabilityVersion === definition.version)!
      const registered = new TransformationRegistry().register(specs.find(s => s.id === implementation.transformationId && s.version === implementation.transformationVersion)!).spec
      assert.equal(definition.definitionDigest, implementation.capabilityDefinitionDigest, definition.id)
      assert.equal(definition.definitionDigest, capabilityDefinition(registered).definitionDigest, definition.id)
    }
  }
  const f = fixture(), catalog = capabilityCatalog(configuredCapabilityRuntimeCatalog(repoRoot, { PILOT_NODE_IMAGE_DIGEST: image }))
  const definition = catalog.definitions.find(d => d.id === COVARIANCE_CAPABILITY)!
  const implementation = catalog.implementations.find(i => i.capabilityId === definition.id)!
  const publicRequest = { ...f.request,
    capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
    implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: implementation.runtime, specDigest: implementation.specDigest },
  }
  const submission = await f.prepare(publicRequest)
  const job = queue().enqueue({ tenantId: "tenant-a", ...submission }).job
  assert.equal(capabilityAttemptTimeout(job, spec), spec.resources.timeoutMs)
  assert.equal(capabilityJobBinding(job)?.request.capability.definitionDigest, definition.definitionDigest)
})

test("immutable capability request executes through existing queue/worker/runtime and retains legacy replay custody", async () => {
  const f = fixture(), submission = await f.prepare(), q = queue()
  await verifyRetainedSourceEvidence(submission, "tenant-a", f.load)
  const queued = q.enqueue({ tenantId: "tenant-a", ...submission })
  const custody = createComputeSubmissionCustody(queued.job, submission)
  assert.equal(validateComputeSubmissionCustody(custody, queued.job).inputDigest, submission.inputDigest)
  assert.equal(capabilityAttemptTimeout(queued.job, spec), spec.resources.timeoutMs)
  const worker = new ComputeWorker(q, registry, "test-worker")
  let value: unknown
  worker.register(spec.id, spec.version, async ({ job, spec, signal }) => {
    const output = await executeTransformation(job, spec, signal)
    value = output.value
    return { digest: retainedComputeResultDigest({ jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value }), observationIds: output.observationIds, artifactIds: output.artifactIds }
  })
  const result = await worker.runOnce()
  assert.equal(result.status, "succeeded")
  assert.deepEqual((value as { output: { matrix: number[][] } }).output.matrix, [[44]]) // 4 + 2*1*2 + 4*9
  const view = governedComputeJobView(q.jobs()[0]!)
  assert.equal(view.capability?.sourceRights, "UNRESOLVED")
  assert.equal(view.capability?.independentValidation, "NOT_ESTABLISHED")
  assert.equal(view.admission, "UNADMITTED")
  assert.equal(view.capability?.physicalActionAuthorized, false)
  assert.equal(Object.hasOwn(view.capability!, "attemptOutcomeHistory"), false, "Attempt history availability belongs to the protected compute response, not a capability projection.")
  assert.deepEqual(capabilityJobBinding(queued.job)?.request, f.request)
})

test("tenant mismatch and wrong-tenant immutable request/source evidence are refused", async () => {
  const f = fixture()
  await assert.rejects(f.prepare({ ...f.request, tenantId: "tenant-b" }), code("capability-tenant"))
  f.objects.set(f.retained.objectKey, { ...f.retained, tenantId: "tenant-b" })
  await assert.rejects(f.prepare(), code("compute-source-evidence"))
  const g = fixture(), submission = await g.prepare()
  g.objects.set(g.source.objectKey, { ...g.source, tenantId: "tenant-b" })
  await assert.rejects(verifyRetainedSourceEvidence(submission, "tenant-a", g.load), code("compute-source-evidence"))
})

test("capability bindings cross the existing guarded Node process with unchanged numerical schemas", async () => {
  const f = fixture(), submission = await f.prepare(), q = queue()
  const job = q.enqueue({ tenantId: "tenant-a", ...submission }).job
  const output = await executeNodeTransformationIsolated(job, spec, new AbortController().signal)
  assert.deepEqual((output.value as { output: { matrix: number[][] } }).output.matrix, [[44]])
  assert.equal((output.value as { standing: string }).standing, "UNADMITTED")
  assert.deepEqual(capabilityJobBinding(job)?.request, f.request)
})

test("unknown or stale capability, implementation, runtime and source bindings fail closed", async () => {
  for (const mutate of [
    (r: CapabilityJobRequest) => { r.capability.id = "unknown.method" },
    (r: CapabilityJobRequest) => { r.capability.definitionDigest = "b".repeat(64) },
    (r: CapabilityJobRequest) => { r.implementation.id = "caller-plugin" },
    (r: CapabilityJobRequest) => { r.implementation.bindingDigest = "b".repeat(64) },
    (r: CapabilityJobRequest) => { r.implementation.specDigest = "b".repeat(64) },
    (r: CapabilityJobRequest) => { r.implementation.runtime = "python" },
  ]) {
    const f = fixture(); mutate(f.request)
    await assert.rejects(f.prepare(), (error: unknown) => isFoundationError(error) && ["capability-binding", "transformation-missing"].includes(error.code))
  }
  const f = fixture(), submission = await f.prepare(), job = queue().enqueue({ tenantId: "tenant-a", ...submission }).job
  ;(job.payload as typeof f.payload).input.matrix[0]![0] = 5
  assert.throws(() => capabilityAttemptTimeout(job, spec), code("capability-binding"))
  assert.throws(() => capabilityAttemptTimeout({ ...job, payload: submission.payload }, { ...spec, specDigest: "f".repeat(64) }), code("capability-binding"))
})

test("unknown units, coordinates, time and mismatched declarations cannot be supplied through labels", async () => {
  for (const [field, value] of [["inputUnits", ["m", "unknown"]], ["outputUnits", []], ["inputFrame", null], ["outputBasis", "unset"], ["time", null], ["time", "UTC"], ["inputUnits", ["km", "km"]], ["inputFrame", "EPSG:4326"]] as const) {
    const f = fixture()
    const raw = structuredClone(f.request) as unknown as { semantics: Record<string, unknown> }
    raw.semantics[field] = value
    await assert.rejects(f.prepare(raw), code("capability-semantics"))
  }
})

test("deadline, runtime resource ceiling, metadata and no-GPU budgets are checked before queueing", async () => {
  for (const budget of [{ ...fixture().request.budget, cpuMillis: 999 }, { ...fixture().request.budget, memoryMiB: 128 }, { ...fixture().request.budget, timeoutMs: 9999 }, { ...fixture().request.budget, gpuCount: 1 }]) {
    const f = fixture()
    await assert.rejects(f.prepare({ ...f.request, budget }), code("capability-budget"))
  }
  const f = fixture()
  for (const deadline of [new Date(Date.now() - 1).toISOString(), new Date(Date.now() + 1000).toISOString(), new Date(Date.now() + 90_000_000).toISOString()]) await assert.rejects(f.prepare({ ...f.request, deadline }), code("capability-deadline"))
  await assert.rejects(f.prepare({ ...f.request, metadata: { purpose: "changed" } }), code("capability-metadata"))
  await assert.rejects(f.prepare({ ...f.request, metadata: { inlineArray: Array(5000).fill(1) } }), code("capability-bounds"))
})

test("caller commands, paths, URLs, images and arbitrary inline payload cannot select executable code", () => {
  const f = fixture()
  for (const injection of [{ command: "node evil.js" }, { file: "/etc/passwd" }, { url: "https://example.invalid/evil" }, { image: "attacker:latest" }, { payload: { input: [1, 2, 3] } }]) assert.throws(() => parseCapabilityJobRequest({ ...f.request, ...injection }, "tenant-a"), code("capability-shape"))
  assert.throws(() => parseCapabilityJobRequest({ ...f.request, requestEvidence: { ...f.request.requestEvidence, objectKey: "https://example.invalid/input" } }, "tenant-a"), code("capability-references"))
})

test("retry reuses immutable binding; a changed binding with the same idempotency key cannot create another job", async () => {
  const f = fixture(), submission = await f.prepare(), q = queue()
  const original = q.enqueue({ tenantId: "tenant-a", ...submission }).job
  const leased = q.lease("worker")!
  q.fail(leased.id, "worker", leased.leaseToken!, { code: "worker-timeout", detail: "test timeout" })
  const duplicate = q.enqueue({ tenantId: "tenant-a", ...await f.prepare() })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.job.id, original.id)
  assert.deepEqual(capabilityJobBinding(duplicate.job), capabilityJobBinding(original))
  const changed = structuredClone(f.request)
  changed.metadata = { purpose: "new-purpose" }; changed.metadataDigest = hashCanonical(changed.metadata)
  assert.throws(() => q.enqueue({ tenantId: "tenant-a", ...submission, payload: { changed }, inputDigest: hashCanonical(changed) }), code("idempotency"))
  assert.throws(() => capabilityAttemptTimeout(duplicate.job, spec, new Date(Date.parse(f.request.deadline) + 1)), code("capability-deadline"))
})

test("workers reject stale capability jobs before invoking handlers", async () => {
  const f = fixture(), submission = await f.prepare(), q = queue()
  q.enqueue({ tenantId: "tenant-a", ...submission, payload: { ...submission.payload, _capability: { ...capabilityJobBinding({ payload: submission.payload })!, requestDigest: "f".repeat(64) } } })
  let calls = 0
  const worker = new ComputeWorker(q, registry, "worker")
  worker.register(spec.id, spec.version, async () => { calls++; throw new Error("must not run") })
  const result = await worker.runOnce()
  assert.equal(result.status, "retry"); assert.equal(calls, 0)
  if (result.status === "retry") assert.equal(result.job.errorCode, "capability-binding")
})

test("runtime images require existing explicit deployment pins and never grant API database catalog access", () => {
  assert.equal(configuredCapabilityRuntimeCatalog(repoRoot, {}).every(s => s.imageDigest === null), true)
  assert.throws(() => resolveConfiguredCapabilityImplementation(repoRoot, spec.id, spec.version, {}), code("capability-runtime-unconfigured"))
  assert.equal(resolveConfiguredCapabilityImplementation(repoRoot, spec.id, spec.version, { PILOT_NODE_IMAGE_DIGEST: image }).specDigest, spec.specDigest)
  assert.throws(() => resolveConfiguredCapabilityImplementation(repoRoot, spec.id, spec.version, { PILOT_NODE_IMAGE_DIGEST: "latest" }), code("capability-runtime-unconfigured"))
})

test("execution, source rights, domain, independent validation, retention and physical authority remain separate gates", () => {
  let assessment = newCapabilityAssessment(hex)
  assert.throws(() => transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome: "RUNNING" }), code("capability-transition"))
  assessment = transitionCapabilityAssessment(assessment, { type: "SUPPORT", status: "PASS", evidenceDigest: hex })
  assessment = transitionCapabilityAssessment(assessment, { type: "RUNTIME_BUDGET", status: "PASS", evidenceDigest: hex })
  assessment = transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome: "RUNNING" })
  assessment = transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome: "SUCCEEDED", evidenceDigest: hex })
  assert.equal(assessment.sourceRights, "UNRESOLVED"); assert.equal(assessment.independentValidation, "UNRESOLVED"); assert.equal(assessment.retention, "UNRESOLVED")
  assert.equal(capabilityGateDecisions(assessment).operationalUseEligible, false)
  assert.throws(() => transitionCapabilityAssessment(assessment, { type: "INDEPENDENT_VALIDATION", status: "PASS", evidenceDigest: hex, validatorId: "same", implementationId: "same", bindingDigest: hex }), code("capability-independence"))
  assert.throws(() => transitionCapabilityAssessment(assessment, { type: "INDEPENDENT_VALIDATION", status: "PASS", evidenceDigest: hex, validatorId: "independent", implementationId: "runtime", bindingDigest: "f".repeat(64) }), code("capability-independence"))
  for (const type of ["SOURCE_RIGHTS", "DOMAIN_QUALIFICATION", "RETENTION"] as const) assessment = transitionCapabilityAssessment(assessment, { type, status: "PASS", evidenceDigest: hex })
  assert.equal(capabilityGateDecisions(assessment).operationalUseEligible, false)
  assessment = transitionCapabilityAssessment(assessment, { type: "INDEPENDENT_VALIDATION", status: "PASS", evidenceDigest: hex, validatorId: "independent", implementationId: "runtime", bindingDigest: hex })
  assert.equal(capabilityGateDecisions(assessment).operationalUseEligible, true)
  assert.equal(assessment.admission, "UNADMITTED"); assert.equal(capabilityGateDecisions(assessment).physicalActionAuthorized, false)
  assert.throws(denyCapabilityPhysicalAction, code("capability-physical-authority"))
})

test("partial, failed and timed-out outcomes remain terminal and cannot authorize operational use", () => {
  for (const outcome of ["PARTIAL", "FAILED", "TIMED_OUT"] as const satisfies readonly ExecutionOutcome[]) {
    let assessment = newCapabilityAssessment(hex)
    for (const type of ["SUPPORT", "RUNTIME_BUDGET"] as const) assessment = transitionCapabilityAssessment(assessment, { type, status: "PASS", evidenceDigest: hex })
    assessment = transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome: "RUNNING" })
    assessment = transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome, evidenceDigest: hex })
    assert.equal(capabilityGateDecisions(assessment).operationalUseEligible, false)
    assert.throws(() => transitionCapabilityAssessment(assessment, { type: "EXECUTION", outcome: "SUCCEEDED", evidenceDigest: hex }), code("capability-transition"))
  }
})

test("array artifact descriptors require bounded tenant/content identity and explicit dtype, endian and shape", () => {
  const artifact: CapabilityArrayArtifact = { contract: "capability.array-artifact.v1", tenantId: "tenant-a", objectKey: `artifacts/by-digest/${hex}`, contentDigest: image, byteLength: 32,
    mediaType: "application/vnd.orphic.typed-array", layout: { dtype: "float64", endian: "little", shape: [2, 2], order: "C", byteOffset: 0 } }
  assert.deepEqual(validateCapabilityArrayArtifact(artifact, "tenant-a"), artifact)
  assert.throws(() => validateCapabilityArrayArtifact(artifact, "tenant-b"), code("capability-array-layout"))
  for (const layout of [{ ...artifact.layout, endian: undefined }, { ...artifact.layout, dtype: "float128" }, { ...artifact.layout, shape: [2, 3] }, { ...artifact.layout, shape: [Number.MAX_SAFE_INTEGER, 2] }, { ...artifact.layout, byteOffset: 1 }]) assert.throws(() => validateCapabilityArrayArtifact({ ...artifact, layout } as CapabilityArrayArtifact, "tenant-a"), code("capability-array-layout"))
  assert.doesNotThrow(() => validateCapabilityArrayArtifact({ ...artifact, mediaType: "application/vnd.apache.arrow.file", byteLength: 1024 }, "tenant-a"))
})
