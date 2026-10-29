import assert from "node:assert/strict"
import fs from "node:fs"
import test from "node:test"
import { capabilityDefinition, capabilityImplementation } from "../src/capabilities/catalog"
import { capabilityAttemptTimeout, capabilityJobView, type CapabilityJobRequest } from "../src/capabilities/execution"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { assertLegacyProfileCompatible, LEGACY_METHOD_PROFILES, legacyCapabilitySemantics, legacyMethodProfile } from "../src/capabilities/legacy-profiles"
import { canonical, hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { computeResultObjectKey, createRetainedObservationEnvelope, loadRetainedComputeResult, retainedComputeResultDigest, retainedEnvelopeDigest, verifyRetainedSourceEvidence, type RetainedComputeResult, type RetainedDecisionEnvelope } from "../src/pilot/governed-compute"
import { createComputeSubmissionCustody, validateComputeSubmissionCustody } from "../src/pilot/instrument-replay"
import { bindNativeRehearsalSources } from "../src/pilot/native-modules-rehearsal"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { pilotRehearsalCases } from "../src/pilot/rehearsal"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const tenantId = "pilot-huron-south"
const catalog = scalingTransformationCatalog(repoRoot)
const fixtures = pilotRehearsalCases("node")
const wrapped = new Set(["cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal"])

function fixture(id: string) {
  const candidate = catalog.find(s => s.id === id)!, registry = new TransformationRegistry()
  // The image identity is a protocol fixture. Actual isolated source execution below
  // verifies the adapter, not container-image qualification or physical validity.
  const spec = registry.register({ ...candidate, deployment: "immutable-image", imageDigest: `sha256:${"1".repeat(64)}` }).spec
  const raw = structuredClone(fixtures.find(f => f.transformationId === id)!.payload) as Record<string, unknown>
  const sourceIds = Array.isArray(raw.inputObservationIds) ? [...raw.inputObservationIds] as string[] : declaredSources(raw)
  const payload: Record<string, unknown> = wrapped.has(id) ? { contract: "pilot.catalog-input.v1", tenantId, inputObservationIds: sourceIds, input: raw } : { ...raw, tenantId }
  const objects = new Map<string, unknown>()
  const retainedSources = sourceIds.map(sourceId => createRetainedObservationEnvelope(tenantId, { id: sourceId, tenantId, synthetic: true }))
  const ref = (r: ReturnType<typeof createRetainedObservationEnvelope>) => ({ observationId: r.observationId, observationDigest: r.observationDigest, objectKey: r.objectKey })
  retainedSources.forEach(r => objects.set(r.objectKey, r))
  bindNativeRehearsalSources(payload, retainedSources.map(ref))
  if (id === "decision.settlement-capture") {
    const envelope = (payload as Record<string, unknown>).decisionEnvelope as RetainedDecisionEnvelope
    ;(payload as Record<string, unknown>).retainedInputDigest = retainedEnvelopeDigest(envelope)
    objects.set(envelope.objectKey, envelope)
  }
  const retain = (value: unknown) => {
    const r = createRetainedObservationEnvelope(tenantId, { id: `request-${id}`, contract: "pilot.capability-request.v1", tenantId, request: value })
    objects.set(r.objectKey, r)
    return ref(r)
  }
  const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec)
  const metadata = { purpose: "legacy-semantic-custody-regression", evidence: "SYNTHETIC" }
  const request: CapabilityJobRequest = { contract: "capability.job.v1", tenantId,
    capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
    implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: spec.runtime, specDigest: spec.specDigest },
    requestEvidence: retain(payload), sourceEvidence: id === "decision.settlement-capture" ? [] : retainedSources.map(ref),
    semantics: legacyCapabilitySemantics(id, payload)!,
    budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 },
    deadline: new Date(Date.now() + 600_000).toISOString(), idempotencyKey: `semantics-${id}`, metadata, metadataDigest: hashCanonical(metadata) }
  const load = async (key: string) => structuredClone(objects.get(key))
  const prepare = (raw: unknown = request) => prepareCapabilitySubmission({ tenantId, raw, resolveImplementation: () => spec, load })
  return { id, spec, registry, payload, request, objects, load, prepare, retain }
}

function declaredSources(value: unknown): string[] {
  const ids = new Set<string>()
  function visit(v: unknown): void {
    if (!v || typeof v !== "object") return
    for (const [key, item] of Object.entries(v)) {
      if (key === "sourceObservationId" && typeof item === "string") ids.add(item)
      else if (["sourceObservationIds", "sourceIds"].includes(key) && Array.isArray(item)) item.forEach(id => { if (typeof id === "string") ids.add(id) })
      else visit(item)
    }
  }
  visit(value)
  return [...ids].sort()
}

function mutatedPointer(payload: Record<string, unknown>, pointer: string): Record<string, unknown> | null {
  const copy = structuredClone(payload), parts = pointer.slice(1).split("/").map(s => s.replace(/~1/g, "/").replace(/~0/g, "~"))
  function alter(value: unknown, index: number): boolean {
    if (!value || typeof value !== "object") return false
    const key = parts[index]!, row = value as Record<string, unknown>
    if (key === "*") return Object.values(value).some(v => alter(v, index + 1))
    if (index < parts.length - 1) return alter(row[key], index + 1)
    const current = row[key]
    row[key] = typeof current === "string" ? `${current}-changed` : typeof current === "number" ? current + 1 : typeof current === "boolean" ? !current
      : Array.isArray(current) ? [...current, null] : current && typeof current === "object" ? { ...current, semanticMutation: true } : "changed-from-absent-or-null"
    return true
  }
  return alter(copy, 0) ? copy : null
}

const semanticFailure = (error: unknown) => isFoundationError(error) && error.code === "capability-semantics"
test("legacy semantic registry is explicit, schema/implementation-bound, immutable and source-referenced", () => {
  assert.equal(LEGACY_METHOD_PROFILES.length, 98)
  assert.equal(new Set(LEGACY_METHOD_PROFILES.map(p => p.id)).size, 98)
  for (const p of LEGACY_METHOD_PROFILES) {
    const spec = catalog.find(s => s.id === p.id)!
    assert.ok(spec, p.id); assert.ok(fixtures.some(f => f.transformationId === p.id), p.id)
    assertLegacyProfileCompatible(spec)
    assert.ok(p.units && p.coordinates && p.time && p.uncertainty && p.limits.length)
    assert.ok(p.conventionPaths.length > 0 && p.conventionPaths.length <= 24)
    assert.equal(new Set(p.conventionPaths).size, p.conventionPaths.length)
    assert.ok(Object.isFrozen(p)); assert.ok(Object.isFrozen(p.conventionPaths))
    for (const source of [p.entrypoint, ...p.referenceTests]) assert.ok(fs.existsSync(`${repoRoot}/${source}`), `${p.id}: ${source}`)
    for (const key of ["version", "inputSchema", "outputSchema", "entrypoint"] as const) assert.throws(() => assertLegacyProfileCompatible({ ...spec, [key]: `${spec[key]}-changed` }), semanticFailure)
    assert.equal(capabilityDefinition(spec).capabilitySubmission, "PINNED_METHOD_CONVENTIONS_ONLY")
  }
  assert.equal(legacyMethodProfile("not.a.registered.method"), null)
  assert.equal(legacyCapabilitySemantics("not.a.registered.method", {}), null)
})

for (const p of LEGACY_METHOD_PROFILES) test(`${p.id}: modern admission rejects every altered declared convention and retained custody tampering`, async () => {
  const f = fixture(p.id), prepared = await f.prepare()
  assert.equal(prepared.contractId, p.id)
  assert.deepEqual(prepared.payload._capability, { contract: "capability.job-binding.v1", request: f.request, requestDigest: hashCanonical(f.request) })
  for (const key of ["profileDigest", "conventionsDigest"] as const) await assert.rejects(f.prepare({ ...f.request, semantics: { ...f.request.semantics, [key]: "f".repeat(64) } }), semanticFailure)
  for (const extra of [{ units: "invented" }, { frame: "invented" }, { time: "invented" }, { effects: "EXECUTE_PHYSICAL_ACTION" }]) {
    await assert.rejects(f.prepare({ ...f.request, semantics: { ...f.request.semantics, ...extra } }), semanticFailure)
  }
  let changed = 0
  for (const pointer of p.conventionPaths) {
    const mutation = mutatedPointer(f.payload, pointer)
    if (!mutation) continue // Optional/null support is covered by the source-specific boundary fixtures.
    assert.notEqual(legacyCapabilitySemantics(p.id, mutation)!.conventionsDigest, (f.request.semantics as { conventionsDigest: string }).conventionsDigest, `${p.id}: ${pointer}`)
    await assert.rejects(f.prepare({ ...f.request, requestEvidence: f.retain(mutation) }), semanticFailure, `${p.id}: ${pointer}`)
    changed++
  }
  assert.ok(changed > 0, `${p.id} must bind actual convention fields, not just an empty profile`)
  const foreign = { ...f.request, tenantId: "other-tenant" }
  await assert.rejects(f.prepare(foreign))
  const stored = f.objects.get(f.request.requestEvidence.objectKey) as Record<string, unknown>
  f.objects.set(f.request.requestEvidence.objectKey, { ...stored, observation: { ...(stored.observation as object), tampered: true } })
  await assert.rejects(f.prepare())
})

for (const p of LEGACY_METHOD_PROFILES) test(`${p.id}: retained modern request → governed lease → isolated kernel → validation → retained output/outbox`, async () => {
  const f = fixture(p.id), prepared = await f.prepare()
  const verified = await verifyRetainedSourceEvidence(prepared, tenantId, f.load)
  assert.equal(verified.length, f.request.sourceEvidence.length + (prepared.parameters.requestEvidence ? 1 : 0))
  const queue = new ReferenceComputeQueue({ registry: f.registry })
  queue.setQuota({ tenantId, maxQueued: 2, maxActive: 1, maxPayloadBytes: 65_536 })
  const queued = queue.enqueue({ tenantId, ...prepared })
  assert.equal(capabilityAttemptTimeout(queued.job, f.spec), f.spec.resources.timeoutMs)
  assert.equal(validateComputeSubmissionCustody(createComputeSubmissionCustody(queued.job, prepared), queued.job).inputDigest, prepared.inputDigest)
  assert.equal(queue.enqueue({ tenantId, ...await f.prepare() }).duplicate, true)
  const changed = structuredClone(queued.job)
  ;(((changed.payload as Record<string, unknown>)._capability as { request: CapabilityJobRequest }).request.semantics as { conventionsDigest: string }).conventionsDigest = "e".repeat(64)
  assert.throws(() => capabilityAttemptTimeout(changed, f.spec))
  const worker = new ComputeWorker(queue, f.registry, `semantic-${p.id}`)
  worker.register(f.spec.id, f.spec.version, async ({ job, spec, signal }) => {
    assert.equal(job.leaseToken, null)
    capabilityAttemptTimeout(job, spec)
    const emitted = await executeNodeTransformationIsolated(job, spec, signal)
    const output = validateTransformationResult(job, spec, emitted)
    const result = output.value as Record<string, unknown>
    assert.equal(result.authoritative, false)
    assert.equal(result.standing ?? result.admission, "UNADMITTED")
    const forged = structuredClone(emitted)
    ;(forged.value as Record<string, unknown>).authoritative = true
    assert.throws(() => validateTransformationResult(job, spec, forged))
    const envelope: RetainedComputeResult = { jobId: job.id, contractId: spec.id, contractVersion: spec.version,
      imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
    const digest = retainedComputeResultDigest(envelope)
    f.objects.set(computeResultObjectKey(job.id, digest), envelope)
    return { digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
  })
  const completed = await worker.runOnce()
  assert.equal(completed.status, "succeeded", completed.status === "idle" ? "idle" : completed.job.errorDetail ?? canonical(completed))
  if (completed.status !== "succeeded") throw new Error("Legacy capability did not complete its real isolated worker.")
  assert.equal(retainedComputeResultDigest(await loadRetainedComputeResult(completed.job, f.load)), completed.job.outputDigest)
  assert.equal(capabilityJobView(completed.job)!.independentValidation, "NOT_ESTABLISHED")
  assert.equal(capabilityJobView(completed.job)!.physicalActionAuthorized, false)
  assert.equal(queue.pendingOutbox().length, 1)
  assert.equal(queue.pendingOutbox()[0]!.topic, "compute.completed")
  assert.deepEqual(await worker.runOnce(), { status: "idle" })
})

test("convention commitment distinguishes absence/null, rejects executable values and protects registered profiles", () => {
  const id = "acquisition.instrument-batch", absent = legacyCapabilitySemantics(id, {})!, explicit = legacyCapabilitySemantics(id, { frame: null })!
  assert.notEqual(absent.conventionsDigest, explicit.conventionsDigest)
  let invoked = false
  const getter = Object.defineProperty({}, "frame", { enumerable: true, get() { invoked = true; return "bad" } })
  assert.throws(() => legacyCapabilitySemantics(id, getter), semanticFailure)
  assert.equal(invoked, false)
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic
  const disguisedSparseArray = Object.assign(Array(2), { first: "not-an-index", second: "not-an-index" })
  for (const payload of [cyclic, { value: NaN }, { value: () => "bad" }, { frame: new Date() }, { frame: Array(2) }, { frame: disguisedSparseArray }, JSON.parse('{"__proto__":{"poisoned":true}}')]) assert.throws(() => legacyCapabilitySemantics(id, payload), semanticFailure)
  assert.throws(() => (legacyMethodProfile(id)!.conventionPaths as string[]).push("/arbitrary"))
})

test("settlement modern admission requires existing retained decision custody and forbids caller source replacement", async () => {
  const f = fixture("decision.settlement-capture")
  const decision = f.payload.decisionEnvelope as RetainedDecisionEnvelope
  f.objects.delete(decision.objectKey)
  await assert.rejects(f.prepare())
  f.objects.set(decision.objectKey, { ...decision, decisionDigest: `sha256:${"d".repeat(64)}` })
  await assert.rejects(f.prepare())
  f.objects.set(decision.objectKey, { ...decision, tenantId: "other-tenant" })
  await assert.rejects(f.prepare())
  f.objects.set(decision.objectKey, decision)
  await assert.rejects(f.prepare({ ...f.request, sourceEvidence: [f.request.requestEvidence] }))
  const mutation = { ...f.payload, retainedInputDigest: "0".repeat(64) }
  await assert.rejects(f.prepare({ ...f.request, requestEvidence: f.retain(mutation) }))
  const prepared = await f.prepare(), queue = new ReferenceComputeQueue({ registry: f.registry })
  queue.setQuota({ tenantId, maxQueued: 1, maxActive: 1, maxPayloadBytes: 65_536 })
  const queued = queue.enqueue({ tenantId, ...prepared }).job
  assert.throws(() => capabilityAttemptTimeout({ ...queued, inputObservationIds: ["foreign-source"] }, f.spec))
})
