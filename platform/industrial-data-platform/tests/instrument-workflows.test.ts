import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeMeasurementInstrumentation, MEASUREMENT_TRANSFORMATIONS } from "../src/scientific/measurement-instrumentation"
import { executeEstimationInstrumentation, ESTIMATION_TRANSFORMATIONS } from "../src/scientific/estimation-instrumentation"
import { executeDomainInstrumentation, DOMAIN_TRANSFORMATIONS } from "../src/scientific/domain-instrumentation"
import { executeInstrumentWorkflow, type CalibratedProcessRequest, type IdentifiedDesignRequest } from "../src/pilot/instrument-workflows"
import { instrumentWorkflowRehearsalCases } from "../src/pilot/instrument-workflows-rehearsal"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Test assertions inspect heterogeneous nested pure-kernel receipts.
type Value = Record<string, any>
const declarations = { ...MEASUREMENT_TRANSFORMATIONS, ...ESTIMATION_TRANSFORMATIONS, ...DOMAIN_TRANSFORMATIONS }
const calls: string[] = []
function execute(id: string, payload: unknown) { calls.push(id); return Object.hasOwn(MEASUREMENT_TRANSFORMATIONS, id) ? executeMeasurementInstrumentation(payload) : Object.hasOwn(ESTIMATION_TRANSFORMATIONS, id) ? executeEstimationInstrumentation(id, payload) : executeDomainInstrumentation(id, payload) }
function calibrated(): CalibratedProcessRequest { return instrumentWorkflowRehearsalCases()[0].payload as CalibratedProcessRequest }
function identified(): IdentifiedDesignRequest { return instrumentWorkflowRehearsalCases()[1].payload as IdentifiedDesignRequest }
function run(input: CalibratedProcessRequest | IdentifiedDesignRequest): Value { return executeInstrumentWorkflow(input.contract.replace(".request.v1", ""), input, input.tenantId, execute, declarations) }
function near(actual: number, expected: number, tolerance = 1e-10) { assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`) }
function rehashCovariance(input: CalibratedProcessRequest) { const c = input.calibratedCovarianceDeclaration; c.contentDigest = `sha256:${hashCanonical({ policy: c.policy, matrix: input.calibratedCovariance, sourceObservationIds: [...c.sourceObservationIds].sort(), quantityIds: input.model.quantityIds, units: input.model.units })}` }
function rehashModel(input: CalibratedProcessRequest) { const { contentDigest: _ignored, ...model } = input.model; void _ignored; input.model.contentDigest = `sha256:${hashCanonical(model)}` }

test("source-bound calibrated process preserves correlated evidence and independently calculated analytic results", () => {
  const input = calibrated(), copy = structuredClone(input), output = run(input), result = output.result
  assert.equal(output.status, "COMPUTED"); assert.equal(output.steps.length, 7)
  assert.equal(result.observability.result.rank, 2); near(result.observabilityCondition, 1)
  assert.deepEqual(result.clocks.map((r: Value) => r.result.time.convenienceSumS), [5, 5])
  assert.deepEqual(result.calibrations.map((r: Value) => r.result.correctedValue), [52, 46])
  const candidate = result.unreconciledPosterior.result
  near(candidate.posteriorValues[0], 50 + 7 / 12); near(candidate.posteriorValues[1], 50 - 11 / 12)
  near(candidate.posteriorCovariance[0][0], 19 / 96); near(candidate.posteriorCovariance[0][1], 1 / 96)
  assert.deepEqual(candidate.innovation, [2, -4]); assert.deepEqual(candidate.innovationCovariance, [[1.25, 0.25], [0.25, 1.25]])
  near(result.innovation.result.nis, 58 / 3)
  assert.deepEqual(result.conservation.reconciled.estimate, [50.75, 49.25])
  assert.deepEqual(input, copy)
  const { contentDigest, ...body } = output
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`); assert.equal(output.inputDigest, `sha256:${hashCanonical(input)}`)
  assert.equal(output.standing, "UNADMITTED"); assert.equal(output.authoritative, false); assert.equal(output.executionAuthorized, false); assert.equal(output.measurementSupportEstablished, false)
})

test("identified design binds one fitted A to all candidate gates and uses original covariance rather than conservation", () => {
  const input = identified(), output = run(input), result = output.result
  assert.equal(output.status, "COMPUTED"); assert.equal(result.selectedCandidateId, "precise-tank-2")
  near(result.modelBinding.transition[0][0], 0.9); near(result.modelBinding.transition[0][1], 0.1)
  near(result.modelBinding.inputMatrix[0][0], 0.05); near(result.modelBinding.inputMatrix[1][0], -0.05)
  for (const candidate of result.candidateAssessments) assert.equal(candidate.modelBinding, result.fittedModel.contentDigest)
  const boundA = result.modelBinding.transition
  for (const step of output.steps.filter((s: Value) => s.name.startsWith("candidate-"))) {
    assert.equal(step.output.result.horizon, input.design.horizon)
    assert.equal(step.output.modelId, `identified:${result.fittedModel.contentDigest.slice(7, 39)}`)
  }
  assert.ok(boundA.every((row: number[]) => row.every(Number.isFinite)))
  near(result.prediction.covariance[0][0], 209 / 1200); near(result.prediction.covariance[0][1], 53 / 1200)
  near(result.prediction.covariance[0][0] + result.prediction.covariance[1][1], 209 / 600)
  assert.equal(result.prediction.usesConservationAdjustedState, false); assert.equal(result.prediction.futureMeasurementObserved, false)
  assert.equal(result.parameterCovariance, null); assert.equal(result.modelBinding.conditionalParameterCovariance, null)
  assert.ok(result.candidateAssessments.find((c: Value) => c.id === "sum-only").reasons.includes("observability-or-conditioning-held"))
  assert.ok(result.candidateAssessments.find((c: Value) => c.id === "premium-two-channel").reasons.includes("observation-cost-exceeds-budget"))
  assert.ok(result.holdoutInnovation.result.nis < 1e-20)
})

test("observation affordability and advisory computation caps are separate", () => {
  const cheap = identified(); cheap.design.observationBudget = 2
  assert.equal(run(cheap).result.selectedCandidateId, "standard-tank-1")
  const denied = identified(); denied.computationBudget.caps.tokens = 0
  const output = run(denied)
  assert.equal(output.result.selectedCandidateId, "precise-tank-2"); assert.equal(output.status, "HELD")
  assert.ok(output.reasons.includes("advisory-computation-budget-held"))
  assert.equal(output.result.advisoryComputation.result.reservationCreated, false)
})

test("unknown covariance, partial sources and held conservation remain explicit without manufactured zeros", () => {
  const unknown = calibrated(); unknown.calibratedCovariance = null; unknown.calibratedCovarianceDeclaration.policy = "unknown"; rehashCovariance(unknown)
  const held = run(unknown)
  assert.equal(held.status, "HELD"); assert.equal(held.result.unreconciledPosterior, null)
  assert.equal(held.result.calibratedCovariance, null)
  const partial = identified(); partial.calibratedProcess.source.partial = true
  const partialOutput = run(partial)
  assert.equal(partialOutput.status, "HELD"); assert.equal(partialOutput.result.fittedModel, null)
  const noNoise = identified(); noNoise.prediction.processNoisePolicy = "unknown"
  assert.equal(run(noNoise).result.design, null)
  const noInnovationCov = identified(); noInnovationCov.holdoutInnovation.covariance = null
  const unclear = run(noInnovationCov)
  assert.equal(unclear.status, "HELD"); assert.equal(unclear.result.holdoutInnovation, null)
  const conservedHeld = identified(); conservedHeld.calibratedProcess.conservation!.totalKg = 1000
  const advisory = run(conservedHeld)
  assert.equal(advisory.result.upstream.conservation.status, "HELD")
  assert.equal(advisory.result.selectedCandidateId, "precise-tank-2")
  assert.equal(advisory.result.prediction.usesConservationAdjustedState, false)
})

test("exact source clock, calibration, model and covariance bindings survive rehashed substitution attempts", () => {
  const wrongClock = calibrated(); wrongClock.channels[0].calibration.acquisitionTimeS = 6
  assert.throws(() => run(wrongClock), /source-bound reconciled/)
  const wrongNominal = calibrated(); wrongNominal.snapshot.measurementValues[0] = 99
  assert.throws(() => run(wrongNominal), /actual calibration outputs/)
  const wrongCov = calibrated(); wrongCov.calibratedCovariance![0][0] = 2; rehashCovariance(wrongCov)
  assert.throws(() => run(wrongCov), /diagonal differs/)
  const wrongBlock = calibrated(); wrongBlock.snapshot.jointCovariance![2][3] = 0; wrongBlock.snapshot.jointCovariance![3][2] = 0
  assert.throws(() => run(wrongBlock), /measurement block differs/)
  const moving = calibrated(); moving.model.transition[0][1] = 1; rehashModel(moving)
  assert.throws(() => run(moving), /stationary F=H=I/)
  const frame = identified(); (frame.identification.coordinates as Value).frame = "other-frame"
  assert.throws(() => run(frame), /ordered coordinates/)
})

test("mandatory disjoint holdout, bounded trajectory, future training and explicit zero input are enforced", () => {
  const missing = identified(); missing.identification.holdout = null
  assert.throws(() => run(missing), /separate holdout/)
  const overlap = identified(); (overlap.identification.holdout as Value).sourceObservationIds = ["obs-pilot-identified-training"]
  assert.throws(() => run(overlap), /disjoint/)
  const future = identified(); (future.identification.training as Value).times[0] = 7
  assert.throws(() => run(future), /after the retained prior/)
  const input = identified(); input.prediction.nextInput = [1]
  assert.throws(() => run(input), /explicitly zero/)
  const many = identified(); (many.identification.training as Value).states = Array.from({ length: 17 }, () => [1, 1])
  assert.throws(() => run(many), /fixed bounds/)
})

test("full rank but ill-conditioned candidates are excluded separately from information ranking", () => {
  const input = identified()
  input.design.candidates = [{ ...input.design.candidates[0], id: "conditioned-out", observationMatrix: [[1, 0], [0, 1e-7]], noiseCovariance: [[1, 0], [0, 1]] }]
  input.design.horizon = 1; input.design.conditionLimit = 1000
  const output = run(input), candidate = output.result.candidateAssessments[0]
  assert.equal(candidate.observability.result.rank, 2)
  assert.ok(candidate.conditionNumber > 1e6)
  assert.equal(output.status, "HELD"); assert.equal(output.result.selectedCandidateId, null)
})

test("callbacks cannot substitute declarations or forged receipts; no recursive child graphs are dispatched", () => {
  const input = calibrated(), allowed = { ...declarations, "measurement.clock-affine": { ...declarations["measurement.clock-affine"], version: "forged" } }
  assert.throws(() => executeInstrumentWorkflow("instrumentation.calibrated-process", input, input.tenantId, execute, allowed), /declaration differs/)
  const forged = (id: string, payload: unknown) => { const result = execute(id, payload) as Value; result.authoritative = true; return result }
  assert.throws(() => executeInstrumentWorkflow("instrumentation.calibrated-process", input, input.tenantId, forged, declarations), /authority binding/)
  calls.length = 0; run(identified())
  assert.ok(calls.length <= 15)
  assert.ok(calls.every((id) => !/replay|investigate|identified-design|calibrated-process/.test(id)))
  assert.throws(() => run({ ...input, steps: [] } as CalibratedProcessRequest), /workflow field/)
})

test("real retained request envelopes accept both fixtures and fixture mutation is isolated", () => {
  for (const item of instrumentWorkflowRehearsalCases()) {
    const input = item.payload as CalibratedProcessRequest | IdentifiedDesignRequest
    const observation = createOperationsRequestObservation(`obs-pilot-${input.workflowId}-request`, input.tenantId, input)
    const retained = createRetainedObservationEnvelope(input.tenantId, observation)
    assert.equal(retained.standing, "UNADMITTED"); assert.ok(Buffer.byteLength(JSON.stringify(retained)) < 60 * 1024)
  }
  const cases = instrumentWorkflowRehearsalCases(), first = cases[0].payload as CalibratedProcessRequest, second = cases[1].payload as IdentifiedDesignRequest
  first.inputObservationIds.push("obs-pilot-mutation"); first.model.transition[0][0] = 9
  assert.deepEqual(second.calibratedProcess.inputObservationIds, ["obs-pilot-calibrated-process"])
  assert.equal(second.calibratedProcess.model.transition[0][0], 1)
})


test("calibrated subgraph cannot borrow outer training evidence and cross-covariance declarations bind their content", () => {
  const input = identified()
  input.calibratedProcess.channels[0].calibration.inputObservationIds = ["obs-pilot-identified-training"]
  input.calibratedProcess.channels[0].calibration.source.sourceObservationIds = ["obs-pilot-identified-training"]
  assert.throws(() => run(input), /calibrated process source boundary/)
  const substituted = calibrated(); substituted.calibratedCovariance![0][1] = 0; substituted.calibratedCovariance![1][0] = 0
  assert.throws(() => run(substituted), /declaration content/)
  const unknown = calibrated(); unknown.calibratedCovarianceDeclaration.policy = "unknown"; rehashCovariance(unknown)
  const held = run(unknown)
  assert.equal(held.status, "HELD"); assert.equal(held.result.unreconciledPosterior, null)
})


test("pure boundary refuses excess candidate channels, sparse decorated arrays, getters and oversized snapshots", () => {
  const input = identified(); input.design.candidates[0].observationMatrix = [[1, 0], [0, 1], [1, 1]]
  assert.throws(() => run(input), /two measurement channels/)
  const sparse = calibrated(), refs = ["obs-pilot-calibrated-process", "obs-pilot-extra"]
  delete (refs as (string | undefined)[])[1]
  Object.defineProperty(refs, "decoration", { value: "obs-pilot-extra", enumerable: true })
  sparse.inputObservationIds = refs
  assert.throws(() => run(sparse), /Sparse\/decorated/)
  const getter = Object.defineProperty({}, "contract", { enumerable: true, get() { throw new Error("getter ran") } })
  assert.throws(() => executeInstrumentWorkflow("instrumentation.calibrated-process", getter, "pilot-huron-south", execute, declarations), /Accessors/)
  const large = calibrated(); large.workflowId = "x".repeat(60000)
  assert.throws(() => run(large), /byte budget/)
})
