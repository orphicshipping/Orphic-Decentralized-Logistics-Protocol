import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { domainInstrumentationRehearsalCases } from "../src/pilot/domain-instrumentation-rehearsal"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { DOMAIN_TRANSFORMATIONS, executeDomainInstrumentation, type DomainInstrumentationRequest, type LyapunovVerdictRequest, type BimDispositionRequest, type RetainedCandidateRankRequest, type YieldBudgetRequest } from "../src/scientific/domain-instrumentation"

function fixture<T extends DomainInstrumentationRequest>(id: keyof typeof DOMAIN_TRANSFORMATIONS): T {
  return structuredClone(domainInstrumentationRehearsalCases().find((row) => row.transformationId === id)!.payload) as T
}
function run(id: string, payload: unknown) { return executeDomainInstrumentation(id, payload).result }

test("all four domain operations preserve exact request custody, digests and non-authority", () => {
  assert.equal(domainInstrumentationRehearsalCases().length, 4)
  for (const item of domainInstrumentationRehearsalCases()) {
    const payload = item.payload as DomainInstrumentationRequest, before = structuredClone(payload)
    const retained = createRetainedObservationEnvelope(payload.tenantId, createOperationsRequestObservation(`obs-pilot-${payload.assessmentId}`, payload.tenantId, payload))
    assert.deepEqual(retained.observation.request, payload)
    const receipt = executeDomainInstrumentation(item.transformationId, payload)
    const { contentDigest, ...body } = receipt
    assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(receipt.inputDigest, `sha256:${hashCanonical(payload)}`)
    assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false)
    assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.executionAuthorized, false)
    assert.deepEqual(receipt.sourceObservationIds, [...payload.inputObservationIds].sort())
    assert.deepEqual(payload, before); assert.deepEqual(executeDomainInstrumentation(item.transformationId, payload), receipt)
  }
})

test("continuous and discrete declared Lyapunov forms match analytic diagonal cases", () => {
  const p = fixture<LyapunovVerdictRequest>("control.lyapunov-verdict")
  let result = run("control.lyapunov-verdict", p)
  assert.equal(result.status, "CONDITIONAL_DECREASE"); assert.deepEqual(result.decreaseMatrix, [[2, 0], [0, 4]])
  assert.equal(result.controllerSafetyEstablished, false)
  p.mode = "discrete"; p.model.A = [[0.5, 0], [0, 0.25]]
  result = run("control.lyapunov-verdict", p)
  assert.equal(result.status, "CONDITIONAL_DECREASE"); assert.deepEqual(result.decreaseMatrix, [[0.75, 0], [0, 0.9375]])
  p.model.A = [[2, 0], [0, 0.5]]
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED")
  p.model.A = null
  assert.equal(run("control.lyapunov-verdict", p).status, "UNKNOWN")
})

test("Lyapunov numerical cancellation, indefinite/tiny P, unknown binding and partial models cannot certify", () => {
  const p = fixture<LyapunovVerdictRequest>("control.lyapunov-verdict")
  p.model.P = [[1, 2], [2, 1]]
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED")
  p.model.P = [[1e-280, 0], [0, 1e-280]]; p.minimumDecrease = 0
  assert.equal(run("control.lyapunov-verdict", p).status, "CONDITIONAL_DECREASE", "No absolute scale floor swallows valid tiny certificates")
  p.model.A = [[0, 1], [-1, 0]]
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED", "Pure rotation has no strict decrease")
  p.model.A = [[-1, 0], [0, -2]]; p.model.partial = true
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED")
  p.model.partial = false; p.model.P = [[1, 0], [0, 1]]; p.model.A = [[-1e-320, 0], [0, -1e-320]]
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED", "Subnormal formation cannot use a normal relative-roundoff proof")
  p.model.partial = false; p.model.frame = null
  assert.equal(run("control.lyapunov-verdict", p).status, "NOT_ESTABLISHED")
  p.model.P = [[1, 0], [1e-16, 1]]
  assert.throws(() => run("control.lyapunov-verdict", p), /symmetric/)
})

test("facility intervals distinguish within, outside and uncertain tolerance without acceptance", () => {
  const p = fixture<BimDispositionRequest>("facility.bim-disposition")
  const row = () => (run("facility.bim-disposition", p).evidence as { status: string; accepted: boolean }[])[0]
  assert.equal(row().status, "WITHIN_DECLARED_TOLERANCE"); assert.equal(row().accepted, false)
  p.evidence[0].value = { lower: 4.1, upper: 4.2 }
  assert.equal(row().status, "OUTSIDE_DECLARED_TOLERANCE")
  p.evidence[0].value = { lower: 4, upper: 4.1 }
  assert.equal(row().status, "HELD")
  p.evidence[0].value = { lower: 3.99, upper: 4.01 }
  assert.equal(row().status, "HELD", "Expanded tolerance boundary arithmetic remains conservative")
  p.evidence[0].value = null
  assert.equal(row().status, "HELD")
})

test("facility identity revision frame freshness partiality and conflict holds are independently conservative", () => {
  const baseline = fixture<BimDispositionRequest>("facility.bim-disposition")
  for (const patch of [{ facilityId: "foreign" }, { entityId: "foreign" }, { quantityId: "height" }, { revisionDigest: null }, { frame: null }, { observedAt: null }, { observedAt: "2026-10-27T13:00:00.000Z" }, { observedAt: "2026-10-26T12:00:00.000Z" }, { partial: true }]) {
    const p = structuredClone(baseline); Object.assign(p.evidence[0], patch)
    assert.equal((run("facility.bim-disposition", p).evidence as { status: string }[])[0].status, "HELD")
  }
  baseline.evidence[0].conflictsWith = ["obs-pilot-conflict"]; baseline.inputObservationIds.push("obs-pilot-conflict")
  assert.equal((run("facility.bim-disposition", baseline).evidence as { status: string }[])[0].status, "HELD")
})

test("retained retrieval uses bounded exact terms, type, time and explicit content binding", () => {
  const p = fixture<RetainedCandidateRankRequest>("retrieval.retained-candidate-rank")
  const base = structuredClone(p.candidates[0])
  p.candidates.push({ ...structuredClone(base), id: "less-matches", terms: ["gate"] }, { ...structuredClone(base), id: "wrong-kind", kind: "quote" }, { ...structuredClone(base), id: "unbound", contentDigest: null }, { ...structuredClone(base), id: "partial", partial: true })
  const result = run("retrieval.retained-candidate-rank", p)
  assert.deepEqual(result.selectedIds, [base.id, "less-matches"])
  assert.equal(result.eligibleCount, 2); assert.equal(result.remoteCallsPerformed, 0); assert.equal(result.semanticRelevanceEstablished, false)
  p.candidates[0].terms = ["gateway", "widths"]
  assert.equal((run("retrieval.retained-candidate-rank", p).candidates as { status: string }[])[0].status, "HELD", "No inferred semantic token matches")
  p.candidates[0].recordedAt = "2026-10-28T12:00:00.000Z"
  assert.equal((run("retrieval.retained-candidate-rank", p).candidates as { status: string }[])[0].status, "HELD")
})

test("yield plan and declared actual comparison keep caps, existing holds and unspent amounts separate", () => {
  const p = fixture<YieldBudgetRequest>("workload.yield-budget")
  p.proposals.push({ ...structuredClone(p.proposals[0]), id: "large", declaredYield: 1, requested: { tokens: 70, computeMillis: 700 }, actual: null })
  let result = run("workload.yield-budget", p)
  assert.deepEqual(result.availableBeforePlan, { tokens: 80, computeMillis: 800 })
  assert.deepEqual(result.planned, { tokens: 20, computeMillis: 200 })
  assert.deepEqual(result.unplannedAvailable, { tokens: 60, computeMillis: 600 })
  assert.deepEqual(result.actualKnownLowerBound, { tokens: 15, computeMillis: 150 }); assert.equal(result.unknownActualCount, 1)
  assert.equal(result.actualUsageComplete, false); assert.equal(result.reservationCreated, false); assert.equal(result.budgetMutated, false)
  const rows = result.proposals as { comparison: string; unusedPlanned: unknown }[]
  assert.equal(rows[0].comparison, "WITHIN_PLANNED_CAP"); assert.deepEqual(rows[0].unusedPlanned, { tokens: 5, computeMillis: 50 })
  p.proposals[0].actual = { tokens: 90, computeMillis: 900 }
  result = run("workload.yield-budget", p)
  assert.equal((result.proposals as { comparison: string }[])[0].comparison, "EXCEEDS_PLANNED_CAP")
  assert.equal(result.declaredActualCapsExceeded, true)
  p.proposals[0].requested = null; p.proposals[0].actual = { tokens: 1, computeMillis: 1 }
  assert.equal((run("workload.yield-budget", p).proposals as { comparison: string }[])[0].comparison, "UNPLANNED_DECLARED_USAGE")
})

test("strict JSON shape, reference closure, units, time, CPU and integer bounds reject adversarial requests", () => {
  const lyap = fixture<LyapunovVerdictRequest>("control.lyapunov-verdict")
  assert.throws(() => run("missing", lyap), /Unsupported/)
  assert.throws(() => run("control.lyapunov-verdict", { ...lyap, authoritative: true }), /properties/)
  assert.throws(() => run("control.lyapunov-verdict", { ...lyap, inputObservationIds: ["undeclared"] }), /union/)
  assert.throws(() => run("control.lyapunov-verdict", { ...lyap, minimumDecrease: -1 }), /finite/)
  lyap.model.A = Array.from({ length: 9 }, () => Array(9).fill(1))
  assert.throws(() => run("control.lyapunov-verdict", lyap), /bounds/)
  const budget = fixture<YieldBudgetRequest>("workload.yield-budget")
  budget.budget.caps.tokens = 10.1
  assert.throws(() => run("workload.yield-budget", budget), /integer/)
  budget.budget.caps.tokens = 1
  assert.throws(() => run("workload.yield-budget", budget), /exceed/)
  const bim = fixture<BimDispositionRequest>("facility.bim-disposition")
  assert.throws(() => run("facility.bim-disposition", { ...bim, asOf: "2026-02-30T12:00:00.000Z" }), /calendar/)
  Object.assign(bim.evidence[0], { unit: "mm" })
  assert.throws(() => run("facility.bim-disposition", bim), /Unit/)
  const getter = Object.defineProperty({}, "contract", { enumerable: true, get() { throw new Error("getter executed") } })
  assert.throws(() => run("control.lyapunov-verdict", getter), /Accessors/)
  const accessorArray = Object.defineProperty([0], "0", { enumerable: true, get() { throw new Error("array getter executed") } })
  assert.throws(() => run("control.lyapunov-verdict", { ...lyap, inputObservationIds: accessorArray }), /Array accessors/)
  assert.throws(() => run("control.lyapunov-verdict", { ...lyap, tenantId: "x".repeat(100_000) }), /byte budget/)
})
