import test from "node:test"
import assert from "node:assert/strict"
import { hashCanonical } from "../src/foundation/canonical"
import { ESTIMATION_TRANSFORMATIONS, executeEstimationInstrumentation } from "../src/scientific/estimation-instrumentation"
import { buildEstimationInstrumentationRehearsal } from "../src/pilot/estimation-instrumentation-rehearsal"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Fixtures deliberately mutate differently shaped and malformed JSON inputs.
type Value = Record<string, any>
function fixture(id: string): Value { return structuredClone(buildEstimationInstrumentationRehearsal().find((item) => item.transformationId === id)!.payload) as Value }
function run(id: string, payload = fixture(id)): Value { return executeEstimationInstrumentation(id, payload) as Value }
function close(actual: number, expected: number, tolerance = 1e-10): void { assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`) }
function rejected(id: string, edit: (value: Value) => void, code: RegExp): void { const input = fixture(id); edit(input); assert.throws(() => run(id, input), (error: unknown) => error instanceof Error && code.test((error as Error & { code: string }).code)) }

test("six local kernels emit reproducible tenant/contract/lineage bound unadmitted receipts", () => {
  assert.equal(buildEstimationInstrumentationRehearsal().length, 6)
  for (const [id, metadata] of Object.entries(ESTIMATION_TRANSFORMATIONS)) {
    const input = fixture(id), original = structuredClone(input), output = run(id, input)
    assert.equal(output.contract, metadata.outputSchema); assert.equal(output.requestContract, metadata.inputSchema)
    assert.equal(output.operationVersion, metadata.version); assert.equal(output.tenantId, input.tenantId)
    assert.deepEqual(output.sourceObservationIds, [...input.inputObservationIds].sort())
    assert.equal(output.standing, "UNADMITTED"); assert.equal(output.authoritative, false)
    assert.equal(output.measurementSupportEstablished, false); assert.equal(output.executionAuthorized, false)
    assert.equal(output.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(output.inputDigest, `sha256:${hashCanonical(input)}`)
    const { contentDigest, ...body } = output; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(run(id, input), output); assert.deepEqual(input, original)
  }
})

test("Gaussian prediction and Joseph update retain full covariance and rectangular measurement mapping", () => {
  const r = run("estimation.linear-gaussian").result
  assert.deepEqual(r.predictedMean, [1, 1]); assert.deepEqual(r.predictedCovariance, [[6, 3], [3, 2]])
  close(r.gain[0][0], 0.75); close(r.gain[1][0], 0.375)
  close(r.posteriorMean[0], 4); close(r.posteriorMean[1], 2.5)
  close(r.posteriorCovariance[0][0], 1.5); close(r.posteriorCovariance[0][1], 0.75)
  close(r.posteriorCovariance[1][0], 0.75); close(r.posteriorCovariance[1][1], 0.875)
  close(r.nis, 2); close(r.residual[0], 1)
})

test("Gaussian full correlated measurement covariance changes cross gains", () => {
  const p = fixture("estimation.linear-gaussian")
  p.prior.mean = [0, 0]; p.transition = [[1, 0], [0, 1]]
  p.measurement = { ...p.measurement, values: [3, 0], covariance: [[2, 0], [0, 2]], coordinates: p.coordinates }
  p.observationMatrix = [[1, 0], [0, 1]]
  const r = run("estimation.linear-gaussian", p).result
  close(r.posteriorMean[0], 1.4); close(r.posteriorMean[1], 0.4)
  close(r.posteriorCovariance[0][0], 14 / 15); close(r.posteriorCovariance[0][1], 4 / 15)
  close(r.nis, 2.4)
})

test("Gaussian refuses missing measurements, invalid clocks, unknown noise independence and nonPSD process covariance", () => {
  rejected("estimation.linear-gaussian", (p) => { p.measurement.values = [null] }, /number/)
  rejected("estimation.linear-gaussian", (p) => { p.measurement.time = 2 }, /time/)
  rejected("estimation.linear-gaussian", (p) => { p.predictionTime = 0 }, /time/)
  rejected("estimation.linear-gaussian", (p) => { p.noisePolicy = "unknown" }, /independence/)
  rejected("estimation.linear-gaussian", (p) => { p.processCovariance = [[1, 2], [2, 1]] }, /covariance/)
  rejected("estimation.linear-gaussian", (p) => { p.prior.covariance = [[1, 1 + 1e-14], [1 + 1e-14, 1]] }, /covariance/)
})

test("Gaussian refuses subnormal covariance propagation that would fabricate zero uncertainty", () => {
  const p = fixture("estimation.linear-gaussian")
  p.coordinates = { frame: "scalar", names: ["x"], units: ["m"] }
  p.prior.mean = [0]; p.prior.covariance = [[Number.MIN_VALUE]]
  p.transition = [[0.5]]; p.processCovariance = [[0]]; p.observationMatrix = [[1]]
  p.measurement.values = [0]; p.measurement.covariance = [[1]]
  assert.throws(() => run("estimation.linear-gaussian", p), /underflows/)
})

test("scoped residual replay preserves unavailable reference and reports exact declared arithmetic mismatch", () => {
  const p = fixture("estimation.residual-replay"), r = run("estimation.residual-replay", p).result
  assert.equal(r.status, "INDETERMINATE"); assert.equal(r.rows[1].residual, null)
  assert.equal(r.rows[1].normalizedSquaredError, null); close(r.rows[0].normalizedSquaredError, 2)
  assert.deepEqual(r.bias, [1, 2]); assert.deepEqual(r.rmse, [1, 2]); assert.equal(r.independent, false)
  p.samples[0].claimedResidual = [9, 2]
  assert.equal(run("estimation.residual-replay", p).result.status, "MISMATCH")
  p.samples[0].covariance = [[1, 1], [1, 1]]
  assert.equal(run("estimation.residual-replay", p).result.rows[0].normalizedSquaredError, null)
})

test("finite horizon observability distinguishes full rank, null directions, zero and rescaled systems", () => {
  const id = "estimation.observability", p = fixture(id)
  assert.equal(run(id, p).result.rank, 2)
  p.transition = [[1, 0], [0, 1]]; p.observationMatrix = [[1, 1]]
  const r = run(id, p).result
  assert.equal(r.rank, 1); assert.equal(r.nullspace.length, 1)
  close(Math.abs(r.nullspace[0][0]), 1 / Math.sqrt(2)); close(r.nullspace[0][0] + r.nullspace[0][1], 0)
  close(r.normalizedNullResiduals[0], 0)
  p.observationMatrix = [[1e-100, 1e-100]]; assert.equal(run(id, p).result.rank, 1)
  p.observationMatrix = [[0, 0]]; assert.equal(run(id, p).result.rank, 0)
  rejected(id, (q) => { q.horizon = 17 }, /number/)
})

test("fully observed QR dynamics fit and untouched disjoint holdout recover independent analytical coefficients", () => {
  const id = "estimation.linear-fit", p = fixture(id), r = run(id, p).result
  assert.equal(r.status, "IDENTIFIED"); close(r.a[0][0], 0.5); close(r.b[0][0], 2)
  close(r.training.rmseByState[0], 0); close(r.holdout.rmseByState[0], 0)
  assert.equal(r.parameterCovariance, null)
  p.holdout.states[1][0] += 3
  const changed = run(id, p).result
  assert.deepEqual(changed.a, r.a); assert.deepEqual(changed.b, r.b)
  assert.ok(changed.holdout.rmseByState[0] > 1)
})

test("linear fit refuses leakage and irregular clocks; rank loss and ill conditioning produce no candidate", () => {
  const id = "estimation.linear-fit"
  rejected(id, (p) => { p.holdout.sampleIds[0] = p.training.sampleIds[0] }, /holdout/)
  rejected(id, (p) => { p.holdout.sourceObservationIds = p.training.sourceObservationIds }, /holdout/)
  rejected(id, (p) => { p.training.times[2] = 2.1 }, /time/)
  const p = fixture(id); p.training.inputs = [[0], [0], [0]]
  assert.equal(run(id, p).result.status, "NONIDENTIFIABLE"); assert.equal(run(id, p).result.coefficients, null)
  const conditioned = fixture(id); conditioned.conditionLimit = 1
  assert.equal(run(id, conditioned).result.status, "ILL_CONDITIONED")
})

test("linear fit refuses a nonzero coefficient outside binary64 instead of returning zero dynamics", () => {
  const id = "estimation.linear-fit", p = fixture(id)
  p.inputCoordinates = { frame: "autonomous", names: [], units: [] }
  p.training = { states: [[1e12], [1e-312]], inputs: [[]], times: [0, 1], sampleIds: ["train-0", "train-1"], sourceObservationIds: ["obs-pilot-fit-training"] }
  p.holdout = null; p.inputObservationIds = ["obs-pilot-fit-training"]
  assert.throws(() => run(id, p), /underflows/)
})

test("innovation monitor computes joint whitening rather than marginal score; inclusive CUSUM threshold resets after reporting", () => {
  const r = run("instrumentation.innovation-monitor").result
  close(r.nis, 2); close(r.whitened[0], 1 / Math.sqrt(2)); close(r.whitened[1], Math.sqrt(1.5))
  close(r.marginalZ[0] ** 2 + r.marginalZ[1] ** 2, 2.5)
  assert.deepEqual(r.cusum.observedState, { positive: 3, negative: 0, sampleCount: 4 })
  assert.deepEqual(r.cusum.alarmSides, ["positive"])
  assert.deepEqual(r.cusum.nextState, { positive: 0, negative: 0, sampleCount: 4 })
})

test("covariance policy rejects tiny indefinite, asymmetric, singular and nearly singular inputs without hidden repair", () => {
  const id = "instrumentation.innovation-monitor"
  rejected(id, (p) => { p.covariance = [[1e-200, 2e-200], [2e-200, 1e-200]] }, /covariance/)
  rejected(id, (p) => { p.covariance = [[2, 1], [1 + 1e-14, 2]] }, /covariance/)
  rejected(id, (p) => { p.covariance = [[1, 1], [1, 1]] }, /conditioning/)
  rejected(id, (p) => { p.covariance = [[1, 1 - 1e-14], [1 - 1e-14, 1]] }, /conditioning/)
  const p = fixture(id); p.covariance = [[1e-20, 0], [0, 1]]; p.residual = [1e-10, 1]
  close(run(id, p).result.nis, 2)
  rejected(id, (q) => { q.covariance = [[1e12, 0], [0, 1]]; q.residual = [1e-320, 0] }, /numerics/)
})

test("finite sensor information gain ranks independent alternatives and resolves exact ties by ID", () => {
  const id = "instrumentation.sensor-information", p = fixture(id), r = run(id, p).result
  assert.equal(r.selectedCandidateId, "pilot-precise")
  close(r.scores[0].logdetInformationGain, Math.log(2)); close(r.scores[1].logdetInformationGain, Math.log(1.25))
  close(r.scores[0].posteriorCovariance[0][0], 0.5); close(r.scores[0].posteriorCovariance[1][1], 1)
  p.candidates = [p.candidates[1], { ...p.candidates[1], id: "a-tied" }]
  assert.equal(run(id, p).result.selectedCandidateId, "a-tied")
  rejected(id, (q) => { q.noisePolicy = "unknown" }, /sensor/)
  rejected(id, (q) => { q.candidates[0].noiseCovariance = [[0]] }, /conditioning/)
})

test("strict request boundary refuses hidden authority, getters without evaluation, symbols, sparse arrays, oversized nodes and wrong contracts", () => {
  const id = "estimation.observability"
  rejected(id, (p) => { p.authoritative = true }, /shape/)
  rejected(id, (p) => { p.contract = "other" }, /contract/)
  rejected(id, (p) => { p.inputObservationIds = [] }, /shape/)
  let invoked = false
  const p = fixture(id); Object.defineProperty(p.transition[0], "0", { enumerable: true, get() { invoked = true; return 1 } })
  assert.throws(() => run(id, p)); assert.equal(invoked, false)
  const sparse = fixture(id); delete sparse.transition[0][0]; assert.throws(() => run(id, sparse))
  const large = fixture(id); large.extraneous = Array.from({ length: 4096 }, () => 0); assert.throws(() => run(id, large), /node\/depth/)
  const symbol = fixture(id); symbol[Symbol("hidden") as unknown as string] = 1; assert.throws(() => run(id, symbol), /Symbol/)
  assert.throws(() => executeEstimationInstrumentation("__proto__", {}), /Unknown/)
})
