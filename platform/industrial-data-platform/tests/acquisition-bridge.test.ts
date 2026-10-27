import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { acquisitionBridgeRehearsalCases } from "../src/pilot/acquisition-bridge-rehearsal"
import { executeOperationsTransformation } from "../src/pilot/operations-compute"
import { executeAcquisitionBridge, type AcquisitionInstrumentBatchRequest, type AcquisitionIntentMatchRequest } from "../src/scientific/acquisition-bridge"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Adversarial source declarations and foreign schema fixtures deliberately expose arbitrary fields.
type Loose = Record<string, any>
const intentRequest = () => structuredClone(acquisitionBridgeRehearsalCases()[0]!.payload) as AcquisitionIntentMatchRequest
const batchRequest = () => structuredClone(acquisitionBridgeRehearsalCases()[1]!.payload) as AcquisitionInstrumentBatchRequest
const match = (r = intentRequest()) => executeAcquisitionBridge("acquisition.intent-match", r) as Loose
const batch = (r = batchRequest()) => executeAcquisitionBridge("acquisition.instrument-batch", r) as Loose

test("intent matching retains scientific context and produces only a declared potential request", () => {
  const input = intentRequest(), original = structuredClone(input), receipt = match(input), result = receipt.result
  assert.equal(result.status, "POTENTIAL_MATCHES")
  assert.equal(result.sources[0].status, "POTENTIAL_CAPABILITY_MATCH")
  assert.deepEqual(result.sources[0].proposedRequest.parameters, { station: "synthetic-yard", datum: "MLLW", units: "m" })
  assert.deepEqual(result.sources[0].correspondences.map((c: Loose) => [c.contextKey, c.parameter, c.originalValue]), [["datum", "datum", "MLLW"], ["unit", "units", "m"]])
  assert.equal(result.automaticSelectionPerformed, false); assert.equal(result.rankingPerformed, false)
  assert.equal(result.sources[0].sourceRightsEstablished, false); assert.equal(result.sources[0].providerExecutionApproved, false)
  assert.deepEqual(input, original); assert.deepEqual(match(input), receipt)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
})

test("missing or conflicting conditions cannot disappear into an apparently responsive plan", () => {
  for (const [mutate, reason] of [
    [(r: AcquisitionIntentMatchRequest) => { delete r.sources[0]!.contextParameterMap.datum }, "context-unmapped:datum"],
    [(r: AcquisitionIntentMatchRequest) => { r.sources[0]!.contextKeys = ["unit"] }, "context-not-declared:datum"],
    [(r: AcquisitionIntentMatchRequest) => { r.sources[0]!.fixedParameters.datum = "STND" }, "context-parameter-conflict:datum"],
    [(r: AcquisitionIntentMatchRequest) => { r.sources[0]!.properties = [] }, "property-not-declared"],
    [(r: AcquisitionIntentMatchRequest) => { r.sources[0]!.roles = ["PREDICTED"] }, "role-not-declared"],
    [(r: AcquisitionIntentMatchRequest) => { r.intent.targetContext.datum = null }, "context-value-unavailable:datum"],
    [(r: AcquisitionIntentMatchRequest) => { r.intent.targetContext.datum = "   " }, "context-value-unavailable:datum"],
    [(r: AcquisitionIntentMatchRequest) => { r.sources[0]!.partial = true }, "source-capability-declared-partial"],
  ] as const) {
    const input = intentRequest(); mutate(input); const candidate = match(input).result.sources[0]
    assert.equal(candidate.status, "HELD"); assert.equal(candidate.proposedRequest, null); assert.ok(candidate.reasons.includes(reason))
  }
})

test("public dispatch refuses parameter destinations that manufacture authority or protocol identities", () => {
  for (const destination of [
    "executionAuthorized", "measurementSupportEstablished", "authoritative", "standing", "admission", "tenantId", "tenant_id",
    "storageRetentionVerified", "globalCheckpointHeadVerified", "checkpointInstalled", "sourceRegistryVerified", "sourceLinkage",
    "id", "contract", "contractId", "contractVersion", "planId", "sourceId", "adapterId", "adapterVersion", "assessmentId", "operationId", "invocationId", "jobId",
    "inputObservationIds", "sourceObservationIds", "contentDigest", "inputDigest", "requestDigest", "resultDigest", "bindingDigest", "canonicalId", "token", "constructor", "prototype", "__proto__",
  ]) {
    const input = intentRequest(), source = input.sources[0]!
    input.intent.targetContext = { condition: "untrusted-string" }
    source.contextKeys = ["condition"]; source.allowedParameters = [destination]; source.requiredParameters = [destination]
    source.fixedParameters = {}; source.contextParameterMap = { condition: destination }
    assert.throws(() => executeOperationsTransformation("acquisition.intent-match", input, input.tenantId), /Reserved|bounded local identity/)
  }
})

test("condition mappings are closed, injective and source-parameter bound", () => {
  const alias = intentRequest(); alias.sources[0]!.contextParameterMap.unit = "datum"; assert.throws(() => match(alias), /Distinct conditioning/)
  const extra = intentRequest(); extra.sources[0]!.contextParameterMap.temperature = "temperature"; assert.throws(() => match(extra), /absent intent/)
  const unknown = intentRequest(); unknown.sources[0]!.fixedParameters.unlistedCondition = "unavailable"; assert.throws(() => match(unknown), /not declared/)
  const invalidRole = intentRequest(); invalidRole.sources[0]!.roles = ["UNKNOWN" as "OBSERVED"]; assert.throws(() => match(invalidRole))
  const unavailable = intentRequest(); unavailable.sources = []; unavailable.inputObservationIds = unavailable.intent.sourceObservationIds
  assert.equal(match(unavailable).result.emptyReason, "NO_SOURCE_DECLARATIONS")
})

test("batch export emits the actual foreign observation schema with separate numeric inspection", () => {
  const input = batchRequest(), original = structuredClone(input), receipt = batch(input), result = receipt.result
  assert.equal(result.status, "HELD"); assert.ok(result.reasons.includes("source-declared-partial"))
  const artifact = JSON.parse(result.artifactJson)
  assert.equal(artifact.schema, "notation.instrument.observation-batch.v1")
  assert.equal(artifact.batch_id, input.batchId); assert.equal(artifact.admission_status, "reference_only")
  assert.equal(artifact.covariance.numerical_status, "unchecked")
  assert.deepEqual(artifact.covariance.matrix, [[1, 0.5, 0], [0.5, 4, 0.25], [0, 0.25, 9]])
  assert.deepEqual(artifact.telemetry.sample_times, [0, 1, 2]); assert.deepEqual(artifact.telemetry.received_times, [0.5, 1.5, 2.5])
  assert.equal(artifact.telemetry.crosscov_policy, "declared")
  assert.equal(result.numericalValidation.inspection.covariance.effectiveRank, 3)
  assert.equal(result.originalAdmissionReferenceStatus, "CALLER_DECLARED_UNATTESTED")
  assert.equal(result.physicalCalibrationEstablished, false); assert.equal(result.verifierIndependenceEstablished, false)
  assert.deepEqual(input, original); assert.deepEqual(batch(input), receipt)
  input.partial = false; assert.equal(batch(input).result.status, "EXPORTED_UNADMITTED")
})

test("missing components retain absence and prevent numerical batch fabrication", () => {
  const input = batchRequest(); input.partial = false; input.components[1]!.value = null; input.components[1]!.absenceReason = "not_measured"
  const result = batch(input).result
  assert.equal(result.status, "HELD"); assert.equal(result.artifactJson, null); assert.equal(result.numericalValidation, null)
  assert.equal(result.componentClaims[1].value, null); assert.equal(result.componentClaims[1].absenceReason, "not_measured")
  assert.equal(result.sourcePartial, false); assert.equal(result.partial, true); assert.equal(result.completeNumericComponentVector, false)
  input.components[1]!.absenceReason = null; assert.throws(() => batch(input))
  input.components[1]!.value = 0; input.components[1]!.absenceReason = "not_measured"; assert.throws(() => batch(input), /also declare/)
})

test("unknown covariance and undeclared cross-covariance cannot become independent zeros", () => {
  const input = batchRequest(); input.covariance.status = "unknown"; input.covariance.matrix = null; input.covariance.crosscovPolicy = "unknown"; input.telemetry!.crosscovPolicy = "unknown"
  const result = batch(input).result, artifact = JSON.parse(result.artifactJson)
  assert.equal(artifact.covariance.matrix, null); assert.equal(artifact.covariance.status, "unknown")
  assert.equal(result.numericalValidation.inspection.covariance.effectiveRank, null)
  assert.ok(result.reasons.includes("covariance-unknown"))
  const inconsistent = batchRequest(); inconsistent.covariance.crosscovPolicy = "declared_zero"; inconsistent.telemetry!.crosscovPolicy = "declared_zero"
  assert.throws(() => batch(inconsistent), /off-diagonal/)
  const undeclared = batchRequest(); undeclared.covariance.crosscovPolicy = "unknown"; undeclared.telemetry!.crosscovPolicy = "unknown"
  assert.equal(batch(undeclared).result.artifactJson, null)
})

test("batch time, frame, cross-covariance and calibration metadata are exact bounded declarations", () => {
  for (const mutate of [
    (r: AcquisitionInstrumentBatchRequest) => { r.receivedAt = "2026-10-27T11:59:59Z" },
    (r: AcquisitionInstrumentBatchRequest) => { r.supportInterval.end = r.observedAt },
    (r: AcquisitionInstrumentBatchRequest) => { r.observedAt = "2026-02-30T00:00:00Z" },
    (r: AcquisitionInstrumentBatchRequest) => { r.telemetry!.receivedTimes = [0.5, 0.5, 2.5] },
    (r: AcquisitionInstrumentBatchRequest) => { r.telemetry!.sampleTimes = [0, 2, 1] },
    (r: AcquisitionInstrumentBatchRequest) => { r.telemetry!.crosscovPolicy = "unknown" },
    (r: AcquisitionInstrumentBatchRequest) => { r.frame.semantics = "tangent"; r.frame.evaluationPoint = null },
    (r: AcquisitionInstrumentBatchRequest) => { r.covariance.calibrationRefs = ["calibration:missing"] },
    (r: AcquisitionInstrumentBatchRequest) => { r.covariance.matrix = [[1, 9, 0], [9, 1, 0], [0, 0, 1]] },
  ]) { const input = batchRequest(); mutate(input); assert.throws(() => batch(input)) }
})

test("source union, strict JSON descriptors and request budgets are guarded before hooks run", () => {
  let calls = 0
  const getter = batchRequest(); Object.defineProperty(getter, "batchId", { enumerable: true, get() { calls++; return "x" } })
  const hook = { ...intentRequest(), toJSON() { calls++; return intentRequest() } }
  assert.throws(() => batch(getter)); assert.throws(() => match(hook)); assert.equal(calls, 0)
  const symbol = batchRequest(); Object.defineProperty(symbol, Symbol("hidden"), { value: true }); assert.throws(() => batch(symbol))
  const sparse = batchRequest(); sparse.components = Array(2); assert.throws(() => batch(sparse))
  const nonfinite = batchRequest(); nonfinite.components[0]!.value = NaN; assert.throws(() => batch(nonfinite))
  const extraSource = intentRequest(); extraSource.inputObservationIds.push("obs-unrelated"); assert.throws(() => match(extraSource), /source union/)
  const authority = intentRequest(); authority.intent.targetContext.authoritative = true; assert.throws(() => match(authority), /grant authority/)
  const forgedRetention = intentRequest(); forgedRetention.intent.targetContext.condition = { globalCheckpointHeadVerified: true }; assert.throws(() => match(forgedRetention), /grant authority/)
  const foreignTenant = intentRequest(); foreignTenant.intent.targetContext.tenantId = "other-tenant"; assert.throws(() => match(foreignTenant), /Nested tenant/)
  const decorated = batchRequest(), prototype = Object.create(Array.prototype)
  Object.defineProperty(prototype, "map", { value() { calls++; throw new Error("must not execute") } }); Object.setPrototypeOf(decorated.components, prototype)
  assert.throws(() => batch(decorated), /plain JSON/); assert.equal(calls, 0)
  const big = intentRequest(); big.intent.targetContext.extra = "x".repeat(59 * 1024); assert.throws(() => match(big), /58 KiB/)
  const cases = acquisitionBridgeRehearsalCases(), before = structuredClone(cases[1]!.payload)
  ;(cases[0]!.payload as AcquisitionIntentMatchRequest).inputObservationIds[0] = "obs-mutated"
  assert.deepEqual(cases[1]!.payload, before); assert.deepEqual(acquisitionBridgeRehearsalCases()[1]!.payload, before)
})
