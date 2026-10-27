import assert from "node:assert/strict"
import test from "node:test"
import { createOperationsRequestObservation, createRetainedObservationEnvelope, prepareGovernedComputeSubmission, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { bindNativeRehearsalSources, nativeModulesRehearsalCases } from "../src/pilot/native-modules-rehearsal"
import { OPERATIONS_COMPUTE_CONTRACTS, OPERATIONS_TRANSFORMATIONS, executeOperationsTransformation, type OperationsTransformationId } from "../src/pilot/operations-compute"

const tenant = "pilot-huron-south"
function submission(id: string, corrupt: boolean) {
  const item = nativeModulesRehearsalCases().find((entry) => entry.transformationId === id)!
  const payload = item.payload as Record<string, unknown>, objects = new Map<string, unknown>()
  const references = (payload.inputObservationIds as string[]).map((sourceId) => {
    const envelope = createRetainedObservationEnvelope(tenant, { id: sourceId, tenantId: tenant, value: "retained synthetic source" })
    objects.set(envelope.objectKey, envelope)
    return { observationId: envelope.observationId, observationDigest: envelope.observationDigest }
  })
  bindNativeRehearsalSources(payload, references)
  if (corrupt) bindNativeRehearsalSources(payload, references.map((entry) => ({ ...entry, observationDigest: `sha256:${"e".repeat(64)}` })))
  const request = createRetainedObservationEnvelope(tenant, createOperationsRequestObservation("obs-native-request", tenant, payload))
  objects.set(request.objectKey, request)
  const prepared = prepareGovernedComputeSubmission({ tenantId: tenant, contractId: id, contractVersion: OPERATIONS_COMPUTE_CONTRACTS[id as OperationsTransformationId], idempotencyKey: "native-qualification", payload, sourceEvidence: references, requestEvidence: { observationId: request.observationId, observationDigest: request.observationDigest } })
  return { prepared, load: async (key: string) => objects.get(key) }
}
for (const id of ["twin.spatial-neighborhood", "physical-ai.clip-custody"]) {
  test(`${id} binds every nested digest to actual retained evidence even when forged request custody is self-consistent`, async () => {
    const valid = submission(id, false)
    assert.equal((await verifyRetainedSourceEvidence(valid.prepared, tenant, valid.load)).length, 2)
    const corrupt = submission(id, true)
    await assert.rejects(verifyRetainedSourceEvidence(corrupt.prepared, tenant, corrupt.load), /source digest differs/)
  })
}
test("all ten native contracts have real handlers, preserve lineage and are bounded unadmitted artifacts", () => {
  const cases = nativeModulesRehearsalCases(); assert.equal(cases.length, 10)
  for (const item of cases) {
    const id = item.transformationId as OperationsTransformationId, raw = item.payload as { inputObservationIds: string[] }
    const original = structuredClone(item.payload), output = executeOperationsTransformation(id, item.payload, tenant) as Record<string, unknown>
    assert.equal(output.contract, OPERATIONS_TRANSFORMATIONS[id].outputSchema); assert.equal(output.authoritative, false); assert.equal(output.measurementSupportEstablished, false); assert.equal(output.executionAuthorized, false)
    assert.deepEqual(output.sourceObservationIds, [...raw.inputObservationIds].sort()); assert.deepEqual(item.payload, original)
    assert.throws(() => executeOperationsTransformation(id, item.payload, "foreign-tenant"), /tenant/)
  }
})
