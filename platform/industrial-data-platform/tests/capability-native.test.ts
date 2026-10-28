import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { capabilityCatalog, capabilityDefinition, capabilityImplementation } from "../src/capabilities/catalog"
import { capabilityAttemptTimeout, capabilityJobBinding, type CapabilityJobRequest } from "../src/capabilities/execution"
import { NATIVE_TRANSFORMATION_IDS, nativeCapabilityCore, type CapabilitySemantics, type NativeTransformationId } from "../src/capabilities/profiles"
import { configuredCapabilityRuntimeCatalog, resolveConfiguredCapabilityImplementation } from "../src/capabilities/runtime-catalog"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { createRetainedObservationEnvelope, governedComputeJobView, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { createComputeSubmissionCustody, validateComputeSubmissionCustody } from "../src/pilot/instrument-replay"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import { TransformationRegistry, type TransformationSpec } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const image = `sha256:${"a".repeat(64)}`
const pins = { PILOT_NODE_IMAGE_DIGEST: image, PILOT_PYTHON_IMAGE_DIGEST: image, PILOT_RUST_IMAGE_DIGEST: image, PILOT_JULIA_IMAGE_DIGEST: image }
const nativeExecution = process.env.ORPHIC_CAPABILITY_NATIVE_TEST === "true"
const tenantId = "tenant-native-capabilities"

function inputFixture(id: NativeTransformationId): { input: Record<string, unknown>; semantics: CapabilitySemantics; sources: string[] } {
  const unknown = { datum: "UNKNOWN", height: "UNKNOWN", epoch: "UNKNOWN" } as const
  if (id === "adapter.stac.pydantic") return {
    input: { acquisitionId: "metadata-capture-a", receivedAt: "2026-10-28T09:00:00.000Z", sourceDigest: "c".repeat(64), sourceUrl: "https://metadata.example.invalid/stac/claim-only",
      feature: { type: "Feature", stac_version: "1.1.0", id: "metadata-only-a", bbox: [0, 0, 2, 2], geometry: null, properties: {}, assets: {}, links: [] }, conflictsWith: [] },
    semantics: { scope: "STAC_METADATA_RETENTION", units: "NO_MEASUREMENT_UNIT", coordinates: "SOURCE_METADATA_ONLY", axes: "UNKNOWN", ...unknown, time: "RETAIN_DECLARED_UTC_METADATA" },
    sources: ["source-stac-document"],
  }
  if (id === "spatial.rtree") return {
    input: { frame: "ABSTRACT-2D:EXAMPLE", items: [
      { id: "box-a", frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 0, minY: 0, maxX: 2, maxY: 2 }, sourceIds: ["source-box-a"] },
      { id: "box-b", frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 4, minY: 4, maxX: 6, maxY: 6 }, sourceIds: ["source-box-b"] },
    ], query: { frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 1, minY: 1, maxX: 3, maxY: 3 } } },
    semantics: { scope: "ABSTRACT_2D_AABB", axisUnits: ["abstract-coordinate", "abstract-coordinate"], axes: ["x", "y"], frame: "ABSTRACT-2D:EXAMPLE", ...unknown,
      time: "NOT_APPLICABLE_STATIC_BOUNDS", universeCoverage: "UNKNOWN" },
    sources: ["source-box-a", "source-box-b"],
  }
  return {
    input: { id: "sampled-corridor-a", corridor: "declared-sample-set", frame: "LINEAR-REFERENCE:ABSTRACT:EXAMPLE", sourceIds: ["source-left", "source-gap", "source-right"],
      observations: [{ sourceId: "source-left", position: 0, utilization: .5, uncertainty: 0 }, { sourceId: "source-gap", position: 5, utilization: null, uncertainty: null }, { sourceId: "source-right", position: 10, utilization: 1, uncertainty: 0 }],
      targets: [0, 5, 10, 12], parameters: { threshold: .5, feedback: 2, exponent: 2, baseDelayHours: 1, ensembleSize: 16, randomSeed: 7 } },
    semantics: { scope: "SAMPLED_CORRIDOR_1D", positionUnit: "abstract-corridor-coordinate", utilizationUnit: "1", uncertaintyUnit: "1", delayUnit: "h", frame: "LINEAR-REFERENCE:ABSTRACT:EXAMPLE", ...unknown,
      axes: "ONE_DECLARED_LINEAR_REFERENCE", time: "STATIC_SCENARIO_NO_EPOCH", support: "INTERPOLATE_ONLY_WITHIN_OBSERVED_SUPPORT" },
    sources: ["source-gap", "source-left", "source-right"],
  }
}

function fixture(id: NativeTransformationId, mutateInput?: (input: Record<string, unknown>) => void) {
  const { input, semantics, sources } = inputFixture(id)
  mutateInput?.(input)
  const specs = configuredCapabilityRuntimeCatalog(repoRoot, pins), catalog = capabilityCatalog(specs)
  const definition = catalog.definitions.find(d => d.id === nativeCapabilityCore(id)!.id)!, implementation = catalog.implementations.find(i => i.capabilityId === definition.id)!
  const spec = resolveConfiguredCapabilityImplementation(repoRoot, definition.id, definition.version, pins, { id: implementation.id, version: implementation.version })
  const registry = new TransformationRegistry(); registry.register(specs.find(item => item.id === id)!)
  const payload = { contract: "pilot.catalog-input.v1", tenantId, inputObservationIds: [...sources].sort(), input }
  const retainedRequest = createRetainedObservationEnvelope(tenantId, { id: `request-${id}`, contract: "pilot.capability-request.v1", tenantId, request: payload })
  const retainedSources = sources.map(sourceId => createRetainedObservationEnvelope(tenantId, id === "adapter.stac.pydantic"
    ? { id: sourceId, contract: "pilot.stac-document-claim.v1", tenantId, sourceDigest: input.sourceDigest, sourceUrl: input.sourceUrl, feature: input.feature, partial: true }
    : { id: sourceId, tenantId, partial: true, value: null }))
  const reference = ({ observationId, observationDigest, objectKey }: typeof retainedRequest) => ({ observationId, observationDigest, objectKey })
  const metadata = { purpose: "engineering-rehearsal", externalAuthority: "NONE" }
  const request: CapabilityJobRequest = {
    contract: "capability.job.v1", tenantId,
    capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
    implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: implementation.runtime, specDigest: implementation.specDigest },
    requestEvidence: reference(retainedRequest), sourceEvidence: retainedSources.map(reference), semantics,
    budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 },
    deadline: new Date(Date.now() + 300_000).toISOString(), idempotencyKey: `native-${id}`, metadata, metadataDigest: hashCanonical(metadata),
  }
  const objects = new Map([retainedRequest, ...retainedSources].map(observation => [observation.objectKey, observation]))
  const load = async (key: string) => objects.get(key)
  const prepare = (raw: unknown = request) => prepareCapabilitySubmission({ tenantId, raw,
    resolveImplementation: (capabilityId, version, implementationId, implementationVersion) => resolveConfiguredCapabilityImplementation(repoRoot, capabilityId, version, pins, { id: implementationId, version: implementationVersion }), load })
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId, maxQueued: 10, maxActive: 1, maxPayloadBytes: 64 * 1024 })
  return { input, semantics, payload, request, spec, retainedRequest, retainedSources, objects, load, prepare, queue, registry }
}
function errorCode(expected: string) { return (error: unknown) => isFoundationError(error) && error.code === expected }

for (const id of NATIVE_TRANSFORMATION_IDS) {
  test(`${id}: capability identity/core stays language independent while unapproved implementation variants cannot execute`, async () => {
    const f = fixture(id), { specDigest, productionReady, ...base } = f.spec
    void specDigest; void productionReady
    const definition = capabilityDefinition(base), originalBinding = capabilityImplementation(base)
    assert.equal(definition.id, nativeCapabilityCore(id)!.id)
    assert.equal(definition.version, "1.0.0")
    assert.notEqual(definition.id, id)
    assert.equal("runtimeRequirements" in definition, false)
    const variants: TransformationSpec[] = [
      { ...base, runtime: "node", entrypoint: "unapproved/alternate-node.ts", sourceDigest: "b".repeat(64), libraries: { node: "22.23.4" } },
      { ...base, imageDigest: `sha256:${"b".repeat(64)}` },
      { ...base, sourceDigest: "c".repeat(64), resources: { ...base.resources, cpuMillis: base.resources.cpuMillis + 100, memoryMiB: base.resources.memoryMiB * 2 } },
      { ...base, version: "unapproved-implementation.v2" },
    ]
    for (const variant of variants) {
      const implementation = capabilityImplementation(variant)
      assert.deepEqual(capabilityDefinition(variant), definition)
      assert.notEqual(implementation.bindingDigest, originalBinding.bindingDigest)
      assert.equal(implementation.capabilityDefinitionDigest, definition.definitionDigest)
      await assert.rejects(f.prepare({ ...f.request, implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: implementation.runtime, specDigest: implementation.specDigest } }),
        (error: unknown) => isFoundationError(error) && ["capability-implementation", "capability-binding"].includes(error.code))
    }
    const futureUnapprovedCatalog = capabilityCatalog([base, variants[3]!])
    assert.equal(futureUnapprovedCatalog.definitions.length, 1)
    assert.equal(futureUnapprovedCatalog.implementations.length, 2)
    assert.equal(futureUnapprovedCatalog.definitions[0]!.definitionDigest, definition.definitionDigest)
    assert.deepEqual(capabilityDefinition({ ...base, inputSchema: "unapproved-schema.v2" }), definition)
    assert.throws(() => capabilityImplementation({ ...base, inputSchema: "unapproved-schema.v2" }), errorCode("capability-core-incompatible"))
  })

  test(`${id}: exact advertised native selection prepares retained custody and stable leased/retry binding`, async () => {
    const f = fixture(id), submission = await f.prepare()
    const verified = await verifyRetainedSourceEvidence(submission, tenantId, f.load)
    assert.equal(verified.length, f.retainedSources.length + 1)
    assert.equal(submission.parameters.requestEvidence?.observationDigest, f.request.requestEvidence.observationDigest)
    const queued = f.queue.enqueue({ tenantId, ...submission })
    assert.equal(capabilityAttemptTimeout(queued.job, f.spec), f.spec.resources.timeoutMs)
    assert.equal(validateComputeSubmissionCustody(createComputeSubmissionCustody(queued.job, submission), queued.job).inputDigest, submission.inputDigest)
    const leased = f.queue.lease("native-worker")!
    f.queue.fail(leased.id, "native-worker", leased.leaseToken!, { code: "worker-timeout", detail: "retry retains native binding" })
    const retried = f.queue.enqueue({ tenantId, ...await f.prepare() })
    assert.equal(retried.duplicate, true)
    assert.deepEqual(capabilityJobBinding(retried.job)?.request, f.request)
    const view = governedComputeJobView(retried.job)
    assert.equal(view.capability?.semantics.scope, f.semantics.scope)
    assert.equal(view.capability?.domainQualification, "UNRESOLVED")
    assert.equal(view.capability?.independentValidation, "NOT_ESTABLISHED")
    assert.equal(view.admission, "UNADMITTED")
  })

  test(`${id}: wrong tenant, runtime image, request/source custody, deadline and GPU selection reject`, async () => {
    const f = fixture(id)
    await assert.rejects(f.prepare({ ...f.request, tenantId: "wrong-tenant" }), errorCode("capability-tenant"))
    await assert.rejects(f.prepare({ ...f.request, implementation: { ...f.request.implementation, bindingDigest: "f".repeat(64) } }), errorCode("capability-binding"))
    await assert.rejects(f.prepare({ ...f.request, budget: { ...f.request.budget, gpuCount: 1 } }), errorCode("capability-budget"))
    await assert.rejects(f.prepare({ ...f.request, deadline: new Date(Date.now() - 1).toISOString() }), errorCode("capability-deadline"))
    f.objects.set(f.retainedRequest.objectKey, { ...f.retainedRequest, tenantId: "wrong-tenant" })
    await assert.rejects(f.prepare(), errorCode("compute-source-evidence"))
    const g = fixture(id), submission = await g.prepare(), source = g.retainedSources[0]!
    g.objects.set(source.objectKey, { ...source, tenantId: "wrong-tenant" })
    await assert.rejects(verifyRetainedSourceEvidence(submission, tenantId, g.load), errorCode("compute-source-evidence"))
    const valid = fixture(id), validSubmission = await valid.prepare()
    validSubmission.parameters.requestEvidence = { ...validSubmission.parameters.requestEvidence!, observationDigest: `sha256:${"f".repeat(64)}` }
    await assert.rejects(verifyRetainedSourceEvidence(validSubmission, tenantId, valid.load), errorCode("compute-source-evidence"))
  })

  test(`${id}: no implicit units, clock, datum, height, epoch or physical-geography qualification`, async () => {
    const f = fixture(id)
    const semantics = f.request.semantics as unknown as Record<string, unknown>
    for (const replacement of [{ time: "UTC" }, { time: null }, { datum: "EPSG:4326" }, { height: "m" }, { epoch: "2026-10-28" }, { units: "m" }]) {
      await assert.rejects(f.prepare({ ...f.request, semantics: { ...semantics, ...replacement } }), errorCode("capability-semantics"))
    }
    await assert.rejects(f.prepare({ ...f.request, semantics: { scope: "PHYSICAL_GEOGRAPHY" } }), errorCode("capability-semantics"))
  })

  test(`${id}: actual guarded native process preserves declared support, partiality and nonauthority`, { skip: !nativeExecution, timeout: 90_000 }, async () => {
    const f = fixture(id), submission = await f.prepare()
    await verifyRetainedSourceEvidence(submission, tenantId, f.load)
    const queued = f.queue.enqueue({ tenantId, ...submission })
    const worker = new ComputeWorker(f.queue, f.registry, "native-worker")
    let emitted: Record<string, unknown> = {}
    worker.register(f.spec.id, f.spec.version, async ({ job, spec, signal }) => {
      const output = await executeTransformation(job, spec, signal)
      emitted = output.value as Record<string, unknown>
      return { digest: hashCanonical(output.value), observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    const result = await worker.runOnce()
    assert.equal(result.status, "succeeded", result.status === "retry" || result.status === "dead-letter" ? `${result.job.errorCode}: ${result.job.errorDetail}` : result.status)
    assert.equal(governedComputeJobView(f.queue.jobs()[0]!).admission, "UNADMITTED")
    assert.deepEqual(capabilityJobBinding(queued.job)?.request, f.request)
    if (id === "adapter.stac.pydantic") {
      const observation = emitted.observation as { presence: string; frame: string; observationTime: unknown; coverage: { missing: string[] }; review: string }
      assert.equal(observation.presence, "partial"); assert.equal(observation.review, "unreviewed")
      assert.equal(observation.observationTime, null)
      assert.ok(observation.coverage.missing.includes("observation-time"))
      assert.ok(observation.coverage.missing.includes("geometry"))
      assert.ok(observation.coverage.missing.includes("assets"))
      assert.equal(observation.frame, "OGC:CRS84") // Existing descriptive source contract; capability geography remains UNKNOWN.
    } else if (id === "spatial.rtree") {
      assert.deepEqual((emitted.items as { id: string }[]).map(item => item.id), ["box-a"])
      assert.deepEqual(emitted.sourceIds, ["source-box-a"])
      assert.equal(emitted.frame, "ABSTRACT-2D:EXAMPLE"); assert.equal(emitted.authoritative, false)
      assert.equal((f.semantics as { universeCoverage: string }).universeCoverage, "UNKNOWN")
    } else {
      assert.deepEqual((emitted.results as { delayMeanHours: unknown }[]).map(row => row.delayMeanHours), [1, 1.5, 3, null])
      assert.deepEqual(emitted.missingSourceIds, ["source-gap"])
      assert.equal((emitted.coverage as { status: string }).status, "partial")
      assert.deepEqual((emitted.coverage as { missingTargets: number[] }).missingTargets, [12])
      assert.equal(emitted.authoritative, false); assert.equal(emitted.admission, "UNADMITTED")
    }
  })
}

test("STAC source metadata must exactly match the retained document; malformed time and extra-dimensional bbox reject", async () => {
  for (const mutate of [
    (input: Record<string, unknown>) => { (input.feature as Record<string, unknown>).bbox = [0, 0, 0, 1, 1, 1] },
    (input: Record<string, unknown>) => { (input.feature as Record<string, unknown>).properties = { datetime: "2026-02-30T12:00:00.000Z" } },
    (input: Record<string, unknown>) => { (input.feature as Record<string, unknown>).properties = { datetime: "2026-10-28T12:00:00+02:00" } },
  ]) await assert.rejects(fixture("adapter.stac.pydantic", mutate).prepare(), errorCode("capability-semantics"))
  const f = fixture("adapter.stac.pydantic"), submission = await f.prepare()
  const source = f.retainedSources[0]!
  const substituted = createRetainedObservationEnvelope(tenantId, { ...source.observation, sourceDigest: "d".repeat(64) })
  f.objects.set(substituted.objectKey, substituted)
  submission.parameters.sourceEvidence = [{ observationId: substituted.observationId, observationDigest: substituted.observationDigest, objectKey: substituted.objectKey }]
  await assert.rejects(verifyRetainedSourceEvidence(submission, tenantId, f.load), errorCode("compute-source-evidence"))
})

test("STAC noncanonical point, interval and receipt timestamps reject before queueing", async () => {
  for (const value of ["2026-10-28T10:00:00Z", "2026-10-28T10:00:00.1Z", "2026-10-28T10:00:00.12Z", "2026-10-28T10:00:00.1234Z", "2026-10-28T10:00:00+00:00"]) {
    for (const field of ["receivedAt", "datetime", "start_datetime", "end_datetime"]) {
      const f = fixture("adapter.stac.pydantic", input => {
        if (field === "receivedAt") input.receivedAt = value
        else (input.feature as Record<string, unknown>).properties = {
          start_datetime: "2026-10-28T09:00:00.000Z", end_datetime: "2026-10-28T11:00:00.000Z", [field]: value,
        }
      })
      await assert.rejects(f.prepare(), errorCode("capability-semantics"), `${field}=${value}`)
      assert.equal(f.queue.jobs().length, 0)
    }
  }
})

test("STAC canonical present point/interval/receipt timestamps retain exact custody through guarded Python", { skip: !nativeExecution, timeout: 30_000 }, async () => {
  for (const properties of [
    { datetime: "2026-10-28T10:00:00.123Z" },
    { start_datetime: "2026-10-28T09:00:00.001Z", end_datetime: "2026-10-28T11:00:00.999Z" },
  ]) {
    const f = fixture("adapter.stac.pydantic", input => {
      input.receivedAt = "2026-10-28T12:00:00.789Z"
      Object.assign(input.feature as Record<string, unknown>, { properties, geometry: { type: "Point", coordinates: [1, 1] }, assets: { metadataOnly: { href: "https://metadata.example.invalid/not-fetched" } } })
    })
    const submission = await f.prepare()
    await verifyRetainedSourceEvidence(submission, tenantId, f.load)
    const job = f.queue.enqueue({ tenantId, ...submission }).job
    const output = await executeTransformation(job, f.spec, new AbortController().signal)
    const observation = (output.value as { observation: Record<string, unknown> }).observation
    assert.equal(observation.presence, "present")
    assert.equal(observation.receiptTime, "2026-10-28T12:00:00.789Z")
    if (properties.datetime) {
      assert.equal(observation.observationTime, properties.datetime)
      assert.equal(observation.observationScale, "UTC")
      assert.equal(observation.observationInterval, null)
    } else {
      assert.equal(observation.observationTime, null)
      assert.equal(observation.observationScale, null)
      assert.deepEqual(observation.observationInterval, { start: properties.start_datetime, end: properties.end_datetime, scale: "UTC" })
    }
    assert.deepEqual(capabilityJobBinding(job)?.request.requestEvidence, f.request.requestEvidence)
    assert.equal(governedComputeJobView(job).capability?.domainQualification, "UNRESOLVED")
  }
})

test("abstract AABB refuses physical frames, missing bounds, third axes and malformed declared support", async () => {
  for (const mutate of [
    (input: Record<string, unknown>) => { input.frame = "EPSG:4326" },
    (input: Record<string, unknown>) => { ((input.items as { bounds: Record<string, unknown> }[])[0]!).bounds.minX = null },
    (input: Record<string, unknown>) => { ((input.items as { bounds: Record<string, unknown> }[])[0]!).bounds.maxZ = 3 },
    (input: Record<string, unknown>) => { (input.query as Record<string, unknown>).frame = "ABSTRACT-2D:OTHER" },
  ]) await assert.rejects(fixture("spatial.rtree", mutate).prepare(), errorCode("capability-semantics"))
  const f = fixture("spatial.rtree")
  await assert.rejects(f.prepare({ ...f.request, semantics: { ...f.request.semantics, axisUnits: ["m", "m"] } }), errorCode("capability-semantics"))
})

test("sampled corridor refuses missing uncertainty, insufficient support, all-outside targets and unqualified time/units", async () => {
  for (const mutate of [
    (input: Record<string, unknown>) => { (input.observations as Record<string, unknown>[])[0]!.uncertainty = null },
    (input: Record<string, unknown>) => { (input.observations as Record<string, unknown>[])[0]!.utilization = null },
    (input: Record<string, unknown>) => { input.targets = [12, 20] },
    (input: Record<string, unknown>) => { (input.observations as Record<string, unknown>[])[2]!.position = 0 },
    (input: Record<string, unknown>) => { (input.parameters as Record<string, unknown>).ensembleSize = 4097 },
    (input: Record<string, unknown>) => { (input.parameters as Record<string, unknown>).baseDelaySeconds = 3600 },
    (input: Record<string, unknown>) => { input.frame = "LINEAR-REFERENCE:PHYSICAL-ROUTE" },
  ]) await assert.rejects(fixture("projection.corridor-delay.julia", mutate).prepare(), errorCode("capability-semantics"))
  const f = fixture("projection.corridor-delay.julia")
  for (const replacement of [{ delayUnit: "s" }, { positionUnit: "km" }, { uncertaintyUnit: "unknown" }, { support: "EXTRAPOLATE" }]) await assert.rejects(f.prepare({ ...f.request, semantics: { ...f.request.semantics, ...replacement } }), errorCode("capability-semantics"))
})
