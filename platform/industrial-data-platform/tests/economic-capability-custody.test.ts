import assert from "node:assert/strict"
import test from "node:test"
import { capabilityDefinition, capabilityImplementation } from "../src/capabilities/catalog"
import { capabilityAttemptTimeout, type CapabilityJobRequest } from "../src/capabilities/execution"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { hashCanonical } from "../src/foundation/canonical"
import { createRetainedObservationEnvelope, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { economicScenariosRehearsalCases, economicScenarioSemantics } from "../src/pilot/economic-scenarios-rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { createComputeSubmissionCustody, validateComputeSubmissionCustody } from "../src/pilot/instrument-replay"
import { documentedCapabilitySemantics } from "../src/capabilities/documented-profiles"
import { industrialEvidenceRehearsalCases } from "../src/pilot/industrial-evidence-rehearsal"
import { shipmentExceptionRehearsalCases } from "../src/pilot/shipment-exception-rehearsal"
import { actionReconciliationRehearsalCases } from "../src/pilot/action-reconciliation-rehearsal"
import { calibratedWindowRehearsalCases } from "../src/pilot/calibrated-window-rehearsal"

for (const example of [...economicScenariosRehearsalCases(), ...industrialEvidenceRehearsalCases(), ...shipmentExceptionRehearsalCases(), ...actionReconciliationRehearsalCases(), ...calibratedWindowRehearsalCases()]) test(`${example.transformationId}: modern capability retains request custody through admission, lease and idempotent replay`, async () => {
  const tenantId = "pilot-huron-south", registry = new TransformationRegistry()
  const source = scalingTransformationCatalog(process.cwd()).find(s => s.id === example.transformationId)!
  // A protocol stand-in is sufficient for adapter checks, not image qualification.
  const { spec } = registry.register({ ...source, deployment: "immutable-image", imageDigest: `sha256:${"1".repeat(64)}` })
  const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec)
  const payload = example.payload as { inputObservationIds: string[]; tenantId: string }
  const retained = createRetainedObservationEnvelope(tenantId, { id: `request-${spec.id}`, contract: "pilot.capability-request.v1", tenantId, request: payload })
  const sources = payload.inputObservationIds.map(id => createRetainedObservationEnvelope(tenantId, { id, tenantId, synthetic: true }))
  const ref = (r: typeof retained) => ({ observationId: r.observationId, observationDigest: r.observationDigest, objectKey: r.objectKey })
  const metadata = { purpose: "economic-custody-regression" }
  const request: CapabilityJobRequest = { contract: "capability.job.v1", tenantId,
    capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
    implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: spec.runtime, specDigest: spec.specDigest },
    requestEvidence: ref(retained), sourceEvidence: sources.map(ref), semantics: documentedCapabilitySemantics(spec.id, payload) ?? economicScenarioSemantics(spec.id, payload),
    budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 },
    deadline: new Date(Date.now() + 300_000).toISOString(), idempotencyKey: `custody-${spec.id}`, metadata, metadataDigest: hashCanonical(metadata) }
  const objects = new Map([retained, ...sources].map(r => [r.objectKey, r])), load = async (key: string) => objects.get(key)
  const prepare = (raw: unknown = request) => prepareCapabilitySubmission({ tenantId, raw, resolveImplementation: () => spec, load })
  const prepared = await prepare()
  await assert.rejects(prepare({ ...request, semantics: { ...request.semantics, scope: "UNQUALIFIED_PHYSICAL_CONTROL" } }))
  await assert.rejects(prepare({ ...request, semantics: { ...request.semantics, units: "invented-unit-conversion" } }))
  assert.deepEqual(prepared.parameters.requestEvidence, ref(retained))
  assert.equal((await verifyRetainedSourceEvidence(prepared, tenantId, load)).length, sources.length + 1)
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId, maxQueued: 10, maxActive: 1, maxPayloadBytes: 64 * 1024 })
  const queued = queue.enqueue({ tenantId, ...prepared })
  assert.equal(capabilityAttemptTimeout(queued.job, spec), spec.resources.timeoutMs)
  assert.equal(validateComputeSubmissionCustody(createComputeSubmissionCustody(queued.job, prepared), queued.job).inputDigest, prepared.inputDigest)
  assert.equal(queue.enqueue({ tenantId, ...await prepare() }).duplicate, true)
  const stripped = structuredClone(queued.job)
  stripped.parameterDigest = hashCanonical({ tenantBound: true, sourceEvidence: prepared.parameters.sourceEvidence })
  stripped.inputDigest = hashCanonical({ payload: stripped.payload, sourceEvidence: prepared.parameters.sourceEvidence })
  assert.throws(() => capabilityAttemptTimeout(stripped, spec))
  const wrong = structuredClone(request); wrong.requestEvidence = ref(sources[0]!)
  await assert.rejects(prepare(wrong))
  objects.set(retained.objectKey, { ...retained, observation: { ...retained.observation, altered: true } })
  await assert.rejects(verifyRetainedSourceEvidence(prepared, tenantId, load))
})
