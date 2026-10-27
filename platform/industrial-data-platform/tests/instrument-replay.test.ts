import assert from "node:assert/strict"
import test from "node:test"
import { canonical, hashCanonical } from "../src/foundation/canonical"
import { createOperationsRequestObservation, createRetainedObservationEnvelope, prepareGovernedComputeSubmission, retainedComputeResultDigest } from "../src/pilot/governed-compute"
import { computeSubmissionCustodyKey, createComputeSubmissionCustody, createReplayOriginalSummary, executeInstrumentReplay, replayInvocationId, validateComputeSubmissionCustody, type InstrumentReplayRequest } from "../src/pilot/instrument-replay"
import { instrumentReplayRehearsalCases } from "../src/pilot/instrument-replay-rehearsal"
import { instrumentWorkflowRehearsalCases } from "../src/pilot/instrument-workflows-rehearsal"
import { executeOperationsTransformation, OPERATIONS_TRANSFORMATIONS, validateOperationsOutput } from "../src/pilot/operations-compute"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../src/scientific/crs-projection"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { repoRoot } from "./support"

const declarations = { "spatial.crs-project": { version: "spatial.crs-project.v1", inputSchema: "spatial.crs-project.request.v1", outputSchema: "spatial.crs-project.receipt.v1" } }
const fixture = () => structuredClone(instrumentReplayRehearsalCases()[0]!.payload) as InstrumentReplayRequest
const execute = (_id: string, payload: unknown) => projectCrsCoordinates(payload as CrsProjectionRequest)
const run = (input = fixture()) => executeInstrumentReplay(input, input.tenantId, declarations, execute)

test("explicit replay invokes the actual current kernel on unchanged input and preserves the original", () => {
  const input = fixture(), original = structuredClone(input)
  let calls = 0
  const output = executeInstrumentReplay(input, input.tenantId, declarations, (id, payload) => { calls++; return execute(id, payload) })
  assert.equal(calls, 1)
  assert.equal(output.invocationId, input.invocationId)
  assert.notEqual(output.invocationId, input.original.jobId)
  assert.equal(output.original.jobId, input.original.jobId)
  assert.equal(output.original.resultDigest, input.original.resultDigest)
  assert.equal(output.numericalComparison.match, true)
  assert.equal(output.resultContentComparison.match, true)
  assert.equal(output.softwareBindingComparison.sourceDigestMatch, null)
  assert.equal(output.softwareBindingComparison.imageDigestMatch, null)
  assert.equal(output.softwareBindingComparison.completeBindingIdentityEstablished, false)
  assert.equal(output.original.originalRecordVerification, "NOT_ESTABLISHED_BY_NUMERICAL_KERNEL")
  assert.equal(output.independentVerificationEstablished, false)
  assert.equal(output.authoritative, false); assert.equal(output.executionAuthorized, false); assert.equal(output.standing, "UNADMITTED")
  assert.equal(output.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = output
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(input, original)
})

test("numerical and scientific-content comparisons stay separate from changed software/image declarations", () => {
  const input = fixture()
  input.original.summary.resultBinding.contractVersion = "spatial.crs-project.historical-v0"
  input.currentSoftwareBinding.imageDigest = `sha256:${"2".repeat(64)}`
  const output = run(input)
  assert.equal(output.numericalComparison.match, true)
  assert.equal(output.resultContentComparison.match, true)
  assert.equal(output.softwareBindingComparison.contractVersionMatch, false)
  assert.equal(output.softwareBindingComparison.imageDigestMatch, false)
  assert.equal(output.softwareBindingComparison.currentBindingStatus, "DECLARED_REQUEST_SNAPSHOT_NOT_RUNTIME_ATTESTATION")
})

test("a changed declared historical comparison is reported as a mismatch without pretending commitments prove original custody", () => {
  const input = fixture()
  input.original.summary.comparison.numericalContentDigest = `sha256:${"0".repeat(64)}`
  input.original.summary.comparison.resultContentDigest = `sha256:${"0".repeat(64)}`
  const output = run(input)
  assert.equal(output.numericalComparison.match, false)
  assert.equal(output.resultContentComparison.match, false)
  assert.equal(output.original.originalRecordVerification, "NOT_ESTABLISHED_BY_NUMERICAL_KERNEL")
})

test("exact original/result/input binding, tenant, authority, source closure and unsafe requests fail closed", () => {
  const mutations: ((input: InstrumentReplayRequest) => void)[] = [
    (r) => { r.original.resultDigest = "not-a-digest" },
    (r) => { r.original.payload.tenantId = "other-tenant" },
    (r) => { r.inputObservationIds.pop() },
    (r) => { r.inputObservationIds.push("unrelated-source") },
    (r) => { r.original.requestObservationId = "obs-pilot-replay-source" },
    (r) => { r.currentSoftwareBinding.contractVersion = "unknown-version" },
    (r) => { (r.original.summary.resultBinding as Record<string, unknown>).authoritative = true },
    (r) => { r.original.payload.extra = Array.from({ length: 4096 }, () => 0) },
    (r) => { r.original.payload.extra = "x".repeat(60_000) },
  ]
  for (const mutate of mutations) { const input = fixture(); mutate(input); assert.throws(() => run(input)) }
  let invoked = false
  const input = fixture(); Object.defineProperty(input.original.payload, "contract", { enumerable: true, get() { invoked = true; return "wrong" } })
  assert.throws(() => run(input), /accessors/); assert.equal(invoked, false)
})

test("direct and indirect recursive replay are refused and release the reentrancy guard", () => {
  const recursive = fixture(); recursive.original.summary.resultBinding.contractId = "instrumentation.replay-check"
  assert.throws(() => run(recursive), /non-replay/)
  const input = fixture()
  assert.throws(() => executeInstrumentReplay(input, input.tenantId, declarations, () => run(input)), /recursively/)
  assert.equal(run(input).numericalComparison.match, true, "A refused nested replay must release its reentrancy guard.")
})

test("large identified and calibrated retained compositions replay through bounded comparison commitments", () => {
  for (const item of instrumentWorkflowRehearsalCases()) {
    const input = fixture(), originalPayload = structuredClone(item.payload) as Record<string, unknown>
    const spec = scalingTransformationCatalog(repoRoot).find((candidate) => candidate.id === item.transformationId)!
    assert.ok(item.transformationId === "instrumentation.identified-design" || item.transformationId === "instrumentation.calibrated-process")
    const value = executeOperationsTransformation(item.transformationId, originalPayload, input.tenantId)
    const retained = { jobId: input.original.jobId, contractId: item.transformationId, contractVersion: spec.version, imageDigest: `sha256:${"1".repeat(64)}`, admission: "UNADMITTED" as const, value }
    input.original.payload = originalPayload
    input.original.summary = createReplayOriginalSummary(retained, originalPayload)
    input.original.resultDigest = retainedComputeResultDigest(retained)
    input.inputObservationIds = [...originalPayload.inputObservationIds as string[], input.original.requestObservationId, input.original.resultObservationId]
    input.currentSoftwareBinding = { contractId: spec.id, contractVersion: spec.version, sourceDigest: spec.sourceDigest, imageDigest: null, libraries: spec.libraries }
    const before = canonical(retained)
    if (item.transformationId === "instrumentation.identified-design") assert.ok(Buffer.byteLength(before) > 60 * 1024)
    assert.ok(Buffer.byteLength(canonical(input)) < 58 * 1024)
    assert.doesNotThrow(() => createRetainedObservationEnvelope(input.tenantId, createOperationsRequestObservation("request-bounded-composed-replay", input.tenantId, input)))
    const output = executeInstrumentReplay(input, input.tenantId, OPERATIONS_TRANSFORMATIONS, (id, payload, tenant) => {
      assert.ok(id === "instrumentation.identified-design" || id === "instrumentation.calibrated-process")
      return executeOperationsTransformation(id, payload, tenant)
    })
    assert.equal(output.numericalComparison.match, true); assert.equal(output.resultContentComparison.match, true); assert.equal(output.exactOutputComparison.match, true)
    assert.equal(canonical(retained), before)
  }
})

test("fresh idempotency identities produce new replay input/result identities while same-key retry remains stable", () => {
  const a = fixture(), b = fixture()
  a.invocationId = replayInvocationId(a.tenantId, a.original.jobId, "review-replay-a")
  b.invocationId = replayInvocationId(b.tenantId, b.original.jobId, "review-replay-b")
  assert.equal(a.invocationId, replayInvocationId(a.tenantId, a.original.jobId, "review-replay-a"))
  assert.notEqual(a.invocationId, b.invocationId)
  assert.notEqual(run(a).inputDigest, run(b).inputDigest)
  assert.notEqual(run(a).contentDigest, run(b).contentDigest)
  assert.equal(run(a).numericalComparison.replayedDigest, run(b).numericalComparison.replayedDigest)
})

test("durable submission custody reconstructs exact bindings and refuses payload/digest/tenant/ref substitution", () => {
  const input = fixture().original.payload
  const source = createRetainedObservationEnvelope("pilot-huron-south", { id: "obs-pilot-replay-source", value: 10 })
  const request = createRetainedObservationEnvelope("pilot-huron-south", createOperationsRequestObservation("request-review-original", "pilot-huron-south", input))
  const ref = ({ observationId, observationDigest }: typeof source) => ({ observationId, observationDigest })
  const submission = prepareGovernedComputeSubmission({ tenantId: "pilot-huron-south", contractId: "spatial.crs-project", contractVersion: "spatial.crs-project.v1", idempotencyKey: "original-review", payload: input,
    sourceEvidence: [ref(source)], requestEvidence: ref(request) })
  const registry = new TransformationRegistry()
  registry.register(scalingTransformationCatalog(repoRoot).find((spec) => spec.id === submission.contractId)!)
  const queue = new ReferenceComputeQueue({ registry }); queue.setQuota({ tenantId: "pilot-huron-south", maxQueued: 2, maxActive: 1, maxPayloadBytes: 65_536 })
  const job = queue.enqueue({ ...submission, tenantId: "pilot-huron-south" }).job
  const custody = createComputeSubmissionCustody(job, submission)
  assert.equal(canonical(validateComputeSubmissionCustody(custody, job)), canonical(submission))
  assert.equal(computeSubmissionCustodyKey(job.id, job.inputDigest), `compute/${job.id}/inputs/${job.inputDigest}.json`)
  for (const change of [
    { tenantId: "other-tenant" }, { inputDigest: "0".repeat(64) }, { parameterDigest: "0".repeat(64) },
    { payload: { ...input, projectionId: "substituted" } }, { parameters: { ...custody.parameters, sourceEvidence: [] } },
    { jobId: "other-job" }, { standing: "ADMITTED" },
  ]) assert.throws(() => validateComputeSubmissionCustody({ ...custody, ...change }, job), /custody|bound/)
})

test("the real supervisor recomputes replay and refuses a self-rehashed forged comparison", () => {
  const input = fixture()
  assert.ok(Object.hasOwn(OPERATIONS_TRANSFORMATIONS, "instrumentation.replay-check"), "Root wiring must register replay on the existing dispatcher.")
  const output = executeOperationsTransformation("instrumentation.replay-check", input, input.tenantId) as ReturnType<typeof run>
  const forged = structuredClone(output); forged.numericalComparison.match = false
  const { contentDigest: _old, ...body } = forged; void _old; forged.contentDigest = `sha256:${hashCanonical(body)}`
  assert.throws(() => validateOperationsOutput("instrumentation.replay-check", input, input.tenantId, forged), /differs from its exact/)
})
