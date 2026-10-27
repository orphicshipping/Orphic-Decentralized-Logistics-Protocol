import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { instrumentExchangeRehearsalCases } from "../src/pilot/instrument-exchange-rehearsal"
import { executeInstrumentExchange, type InspectInstrumentArtifactRequest, type MapInstrumentMeasurementRequest } from "../src/scientific/instrument-exchange"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Adversarial fixtures deliberately mutate arbitrary foreign-schema fields.
type Row = Record<string, any>
const inspectRequest = () => structuredClone(instrumentExchangeRehearsalCases()[0]!.payload) as InspectInstrumentArtifactRequest
const mapRequest = () => structuredClone(instrumentExchangeRehearsalCases()[1]!.payload) as MapInstrumentMeasurementRequest
const artifact = () => JSON.parse(inspectRequest().artifactJson) as Row
const inspect = (request = inspectRequest()) => executeInstrumentExchange("exchange.inspect-artifact", request) as Row
const map = (request = mapRequest()) => executeInstrumentExchange("exchange.map-measurement", request) as Row
function changed(change: (value: Row) => void): InspectInstrumentArtifactRequest { const r = inspectRequest(), a = artifact(); change(a); r.artifactJson = JSON.stringify(a); return r }

test("exchange rehearsal payloads do not share mutable source arrays", () => {
  const cases = instrumentExchangeRehearsalCases(), before = structuredClone(cases[1]!.payload)
  ;(cases[0]!.payload as InspectInstrumentArtifactRequest).inputObservationIds[0] = "obs-mutated"
  ;(cases[0]!.payload as InspectInstrumentArtifactRequest).sourceObservationIds.push("obs-extra")
  assert.deepEqual(cases[1]!.payload, before)
  assert.deepEqual(instrumentExchangeRehearsalCases()[1]!.payload, before)
})

test("result inspection retains exact bytes and distinct unattested scientific identities", () => {
  const request = inspectRequest(), original = structuredClone(request), result = inspect(request)
  assert.equal(result.status, "CONFORMANT_WITHIN_LOCAL_PROFILE")
  assert.equal(result.artifact.exactJson, request.artifactJson)
  assert.equal(result.artifact.exactUtf8Digest, `sha256:${createHash("sha256").update(request.artifactJson).digest("hex")}`)
  assert.equal(result.inspection.identities.operationReference, "declared.calibration.v1")
  assert.equal(result.inspection.identities.executionReference, "execution:synthetic-1")
  assert.equal(result.inspection.identities.resultReference, "result:synthetic-exchange-1")
  assert.deepEqual(result.inspection.identities.verificationReferences, [])
  assert.equal(result.inspection.producerContentIdentityEstablished, false)
  assert.equal(result.inspection.sourceRevisionStatus, "CALLER_SUPPLIED_UNATTESTED")
  assert.deepEqual(result.inspection.covariance.matrix, [[0.04, 0.01], [0.01, 0.09]])
  assert.equal(result.inspection.covariance.effectiveRank, 2)
  assert.equal(result.inspection.independentVerificationEstablished, false)
  assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false); assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(request, original); assert.deepEqual(inspect(request), result)
})

test("explicit ordered mapping creates a separately identified local covariance without changing source values", () => {
  const request = mapRequest(), result = map(request)
  assert.equal(result.status, "HELD"); assert.equal(result.mapping.sourcePartial, true)
  const covariance = result.mapping.covarianceArtifact
  assert.equal(covariance.contract, "governed-covariance-artifact.v1")
  assert.equal(covariance.id, "pilot-exchange-mapping.covariance")
  assert.notEqual(covariance.id, result.inspection.identities.resultReference)
  assert.deepEqual(covariance.quantityIds, ["position.east", "position.north"])
  assert.deepEqual(covariance.matrix, [[0.04, 0.01], [0.01, 0.09]])
  assert.deepEqual(covariance.referenceValues, [1.2, -0.4])
  assert.deepEqual(covariance.sourceObservationIds, request.sourceObservationIds)
  assert.equal(result.mapping.foreignIdentityBecomesLocalIdentity, false)
  assert.equal(result.mapping.measurement.observationTimeOrigin, "CALLER_DECLARED_NOT_RESULT_CREATION_TIME")
  assert.equal(result.mapping.calibrationApplicabilityEstablished, false)
  request.mapping.partial = false
  assert.equal(map(request).status, "CONFORMANT_WITHIN_LOCAL_PROFILE")
})

test("unknown and not-applicable covariance stay absent and hold mapping rather than become zeros", () => {
  for (const status of ["unknown", "not_applicable"]) {
    const request = mapRequest(), a = artifact(); a.covariance.status = status; a.covariance.matrix = null; request.artifactJson = JSON.stringify(a)
    const result = map(request)
    assert.equal(result.inspection.covariance.effectiveRank, null)
    assert.equal(result.mapping.covarianceArtifact, null); assert.equal(result.mapping.covarianceArtifactDigest, null)
    assert.equal(result.status, "HELD"); assert.ok(result.mapping.reasons.includes("covariance-not-available"))
  }
  const request = mapRequest(), a = artifact(); delete a.covariance.frame.basis; request.artifactJson = JSON.stringify(a); request.mapping.basis = "UNAVAILABLE"
  assert.equal(map(request).mapping.covarianceArtifact, null)
  assert.ok(map(request).mapping.reasons.includes("source-basis-unavailable"))
})

test("zero and singular full covariance retain rank zero and one without diagonalization", () => {
  assert.equal(inspect(changed((a) => { a.covariance.matrix = [[0, 0], [0, 0]] })).inspection.covariance.effectiveRank, 0)
  const result = inspect(changed((a) => { a.covariance.matrix = [[4, -6], [-6, 9]] }))
  assert.equal(result.inspection.covariance.effectiveRank, 1)
  assert.deepEqual(result.inspection.covariance.matrix, [[4, -6], [-6, 9]])
  const mixed = inspect(changed((a) => { a.covariance.matrix = [[1e-200, 0.5], [0.5, 1e200]] }))
  assert.equal(mixed.inspection.covariance.effectiveRank, 2)
})

test("covariance axes, both stored triangles, PSD and tangent metadata are strict", () => {
  for (const mutate of [
    (a: Row) => { a.covariance.variables.reverse() },
    (a: Row) => { a.covariance.units[0] = "km" },
    (a: Row) => { a.covariance.matrix = [[1, 0.8], [-0.8, 1]] },
    (a: Row) => { a.covariance.matrix = [[0, 0.01], [0.01, 1]] },
    (a: Row) => { a.covariance.matrix = [[1, 2], [2, 1]] },
    (a: Row) => { a.covariance.frame.semantics = "tangent" },
    (a: Row) => { a.covariance.status = "unknown" },
  ]) assert.throws(() => inspect(changed(mutate)))
  const indefinite = changed((a) => {
    a.components.push({ name: "up", unit: "m", value: 0 }); a.covariance.variables.push("up"); a.covariance.units.push("m"); a.covariance.frame.basis.push("up")
    a.covariance.matrix = [[1, -0.9, -0.9], [-0.9, 1, -0.9], [-0.9, -0.9, 1]]
  })
  assert.throws(() => inspect(indefinite), /positive semidefinite/)
})

test("actual observation core preserves UTC observation and receipt while support is explicit", () => {
  const request = mapRequest(), a = artifact()
  for (const key of ["result_id", "execution_ref", "operation_id", "created_at", "input_refs", "model_refs", "computation", "verification_refs", "applicability"]) delete a[key]
  Object.assign(a, { schema: "notation.instrument.observation-batch.v1", batch_id: "batch:synthetic-1", source_artifact_refs: ["source:fixture"], observed_at: "2026-10-27T12:00:00.123456789Z", received_at: "2026-10-27T12:00:01Z", clock_basis: "declared UTC" })
  request.artifactJson = JSON.stringify(a); request.mapping.sourceIdentity = a.batch_id; request.mapping.observedAt = a.observed_at; request.mapping.clockBasis = a.clock_basis
  const result = map(request)
  assert.equal(result.mapping.measurement.observationTimeOrigin, "FOREIGN_OBSERVATION_BOUND")
  assert.equal(result.inspection.time.observedAt, a.observed_at)
  request.mapping.observedAt = "2026-10-27T12:00:00.123456788Z"
  assert.throws(() => map(request), /event time/)
})

test("a valid failed verification remains a failed declared claim with no established independence", () => {
  const request = inspectRequest()
  request.artifactJson = JSON.stringify({ schema: "notation.instrument.verification-artifact.v1", verification_id: "verification:one", subject_ref: "result:one", verifier_ref: "verifier:declared", created_at: "2026-10-27T12:00:00Z", outcome: "failed", checks: [{ name: "declared replay", outcome: "failed", basis: "mismatched supplied output" }], independent: false, external_verifier_ref: null, limitations: [] })
  const result = inspect(request)
  assert.equal(result.status, "CONFORMANT_WITHIN_LOCAL_PROFILE")
  assert.equal(result.inspection.verificationClaim.derivedOutcome, "failed")
  assert.equal(result.inspection.verificationClaim.independenceEstablished, false)
  assert.equal(result.inspection.identities.verificationSubjectReference, "result:one")
  assert.deepEqual(result.inspection.identities.inputReferences, [])
  const independent = JSON.parse(request.artifactJson); independent.independent = true; independent.external_verifier_ref = "external:declared-only"
  request.artifactJson = JSON.stringify(independent)
  assert.equal(inspect(request).inspection.verificationClaim.declaredIndependence, true)
  assert.equal(inspect(request).inspection.independentVerificationEstablished, false)
  const a = JSON.parse(request.artifactJson); a.outcome = "passed"; request.artifactJson = JSON.stringify(a)
  assert.throws(() => inspect(request), /summary/)
})

test("producer authority and attestation extensions remain inert exact foreign text", () => {
  const request = changed((a) => { a.authoritative = true; a.admission = "ADMITTED"; a.executionAuthorized = true; a.computation.source_revision_status = "verified" })
  const result = inspect(request)
  assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false); assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.inspection.sourceRevisionStatus, "CALLER_SUPPLIED_UNATTESTED")
  assert.equal(result.inspection.authoritative, undefined)
  assert.equal(typeof result.artifact.exactJson, "string")
  assert.equal(result.inspection.foreignReferenceResolution, "NOT_PERFORMED")
})

test("mapping refuses implicit conversion, mismatched identity/time, forged calibration omission and verification input", () => {
  for (const mutate of [
    (r: MapInstrumentMeasurementRequest) => { r.mapping.units = ["km", "m"] },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.frame = "frame:other" },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.basis = "ROTATED-90-DEGREES" },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.sourceIdentity = "result:other" },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.end = r.mapping.observedAt },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.observedAt = "2026-02-30T00:00:00Z" },
    (r: MapInstrumentMeasurementRequest) => { r.mapping.observedAt = "0000-01-01T00:00:00Z" },
  ]) { const r = mapRequest(); mutate(r); assert.throws(() => map(r)) }
  const r = mapRequest(), a = artifact(); a.calibration_refs = ["calibration:one"]; r.artifactJson = JSON.stringify(a); assert.throws(() => map(r), /unnecessary/)
  const collision = mapRequest(), c = artifact(); c.result_id = "pilot-exchange-mapping.covariance"; collision.mapping.sourceIdentity = c.result_id; collision.artifactJson = JSON.stringify(c)
  assert.throws(() => map(collision), /distinct/)
})

test("duplicate keys, overflow, depth/byte budgets and caller hooks refuse before execution", () => {
  for (const source of ['{"schema":"first","schema":"second"}', '{"number":1e999}', '{"number":1e-999}', '{"number":9007199254740993}', "[".repeat(25) + "0" + "]".repeat(25), " ".repeat(21 * 1024)]) {
    const r = inspectRequest(); r.artifactJson = source; assert.throws(() => inspect(r))
  }
  const underflow = inspectRequest(); underflow.artifactJson = underflow.artifactJson.replace('"value":1.2', '"value":1e-999')
  assert.throws(() => inspect(underflow), /underflow/)
  let calls = 0
  const hook = { ...inspectRequest(), toJSON() { calls++; return inspectRequest() } }
  const getter = inspectRequest(); Object.defineProperty(getter, "artifactJson", { enumerable: true, get() { calls++; return "{}" } })
  assert.throws(() => inspect(hook)); assert.throws(() => inspect(getter)); assert.equal(calls, 0)
  const unbound = inspectRequest(); unbound.inputObservationIds.push("obs-unrelated"); assert.throws(() => inspect(unbound), /source union/)
  assert.throws(() => executeInstrumentExchange("network.fetch", inspectRequest()))
})
