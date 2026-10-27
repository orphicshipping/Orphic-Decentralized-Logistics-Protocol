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
test("native operational contracts have real handlers, preserve lineage and are bounded unadmitted artifacts", () => {
  const cases = nativeModulesRehearsalCases()
  const expected = ["routing.vehicle-routing", "logistics.terminal-events", "logistics.satellite-activity", "logistics.terminal-readiness", "logistics.terminal-allocation", "inference.clock-heading", "inference.trajectory-prefix", "industrial.recorded-machine", "industrial.thermal-support", "industrial.segmented-ewma", "twin.spatial-neighborhood", "physical-ai.clip-custody"]
  assert.deepEqual(cases.map(item => item.transformationId).sort(), [...expected].sort())
  for (const item of cases) {
    const id = item.transformationId as OperationsTransformationId, raw = item.payload as { inputObservationIds: string[] }
    const original = structuredClone(item.payload), output = executeOperationsTransformation(id, item.payload, tenant) as Record<string, unknown>
    assert.equal(output.contract, OPERATIONS_TRANSFORMATIONS[id].outputSchema); assert.equal(output.authoritative, false); assert.equal(output.measurementSupportEstablished, false); assert.equal(output.executionAuthorized, false)
    assert.deepEqual(output.sourceObservationIds, [...raw.inputObservationIds].sort()); assert.deepEqual(item.payload, original)
    assert.throws(() => executeOperationsTransformation(id, item.payload, "foreign-tenant"), /tenant/)
  }
})

for (const id of ["routing.vehicle-routing", "logistics.terminal-events"]) {
  test(`${id} retains the entire exact source union and a separate immutable request claim`, async () => {
    const valid = submission(id, false)
    const verified = await verifyRetainedSourceEvidence(valid.prepared, tenant, valid.load)
    assert.deepEqual(verified.map(item => item.observationId).sort(), [...valid.prepared.inputObservationIds, valid.prepared.parameters.requestEvidence!.observationId].sort())
    const missing = structuredClone(valid.prepared)
    missing.parameters.sourceEvidence = missing.parameters.sourceEvidence.slice(1)
    await assert.rejects(verifyRetainedSourceEvidence(missing, tenant, valid.load), /Every source observation/)
    const malformed = nativeModulesRehearsalCases().find(item => item.transformationId === id)!.payload as { inputObservationIds: string[] }
    malformed.inputObservationIds = malformed.inputObservationIds.slice(1)
    assert.throws(() => executeOperationsTransformation(id as OperationsTransformationId, malformed, tenant), /exact-source-union|exactly equal/)
  })
}
