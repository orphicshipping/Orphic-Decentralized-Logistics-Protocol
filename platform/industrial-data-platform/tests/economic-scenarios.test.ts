import assert from "node:assert/strict"
import test from "node:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { economicCalculationDigest } from "../src/scaling/economic-source"
import { assessFiniteGame } from "../src/logistics/finite-game"
import { replayPopulationPolicies } from "../src/logistics/policy-replay"
import { assessEconomicScenario } from "../src/logistics/economic-scenario"
import { assessShipmentState, reconcileFinancialClaims } from "../src/logistics/operational-records"
import { economicScenarioFixture, financialClaimsFixture, finiteGameFixture, policyReplayFixture, shipmentStateFixture } from "../src/pilot/economic-scenarios-rehearsal"

test("matching pennies produces and independently validates the balanced profile", () => {
  const input = finiteGameFixture(), original = structuredClone(input)
  const result = assessFiniteGame(input)
  assert.equal(result.result.status, "CANDIDATES_VALIDATED")
  assert.deepEqual(result.result.candidates.map(c => c.probabilities), [[[0.5, 0.5], [0.5, 0.5]]])
  assert.deepEqual(result.result.candidates[0]!.assessment.expectedCosts, [0, 0])
  assert.equal(result.result.candidates[0]!.assessment.maxDeviationGain, 0)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.empiricalBehaviorEstablished, false)
  assert.deepEqual(input, original)
})

test("a failed solver, impossible weights and an averaged non-equilibrium never pass validation", () => {
  const input = finiteGameFixture()
  input.data.costs = [[-4, 0, 0, -1], [-4, 0, 0, -1]]
  input.data.candidate = { solverId: "external-declaration", status: "CONVERGED", probabilities: [[0.5, 0.5], [0.5, 0.5]] }
  let result = assessFiniteGame(input)
  assert.equal(result.result.status, "CANDIDATE_REJECTED")
  assert.equal(result.result.candidates[0]!.assessment.maxDeviationGain, 0.75)
  input.data.candidate.status = "NONCONVERGED"
  assert.equal(assessFiniteGame(input).result.status, "CANDIDATE_REJECTED")
  input.data.minimumProbability = 0.6
  assert.throws(() => assessFiniteGame(input), /minimum|probability/i)
  input.data.minimumProbability = 0
  input.data.candidate.probabilities[0] = [1.5, -0.5]
  result = assessFiniteGame(input)
  assert.equal(result.result.status, "CANDIDATE_REJECTED")
  input.data.candidate.probabilities[0] = [NaN, NaN]
  assert.throws(() => assessFiniteGame(input))
})

test("general multi-player candidates use explicit tensor axes and restricted best responses", () => {
  const input = finiteGameFixture()
  input.data.actors.push({ id: "facility", actions: ["a", "b"] })
  input.data.costs = [Array(8).fill(2), Array(8).fill(3), Array(8).fill(4)]
  input.data.minimumProbability = 0.1
  input.data.candidate = { solverId: "fixture", status: "CONVERGED", probabilities: [[0.1, 0.9], [0.2, 0.8], [0.3, 0.7]] }
  const result = assessFiniteGame(input)
  assert.equal(result.result.status, "CANDIDATES_VALIDATED")
  const assessment = result.result.candidates[0]!.assessment
  assessment.expectedCosts!.forEach((cost, i) => assert.ok(Math.abs(cost - (i + 2)) < 1e-12))
  assert.ok(assessment.maxDeviationGain! < 1e-12)
})

test("missing, stale, future and conflicted support is held; known-time history is not overwritten", () => {
  for (const change of [
    (r: ReturnType<typeof finiteGameFixture>) => { r.data.costs[0]![0] = null },
    (r: ReturnType<typeof finiteGameFixture>) => { r.support.receivedAt = null },
    (r: ReturnType<typeof finiteGameFixture>) => { r.support.validUntil = r.asOf },
    (r: ReturnType<typeof finiteGameFixture>) => { r.support.receivedAt = "2026-10-29T00:00:00.000Z" },
    (r: ReturnType<typeof finiteGameFixture>) => { r.support.conflictsWith = ["obs-conflict"]; r.inputObservationIds.push("obs-conflict") },
  ]) {
    const r = finiteGameFixture(); change(r)
    assert.equal(assessFiniteGame(r).result.status, "HELD")
  }
})

test("population replay has fresh independent contexts, deterministic seeds and exposure-normalized costs", () => {
  const r = policyReplayFixture(), original = structuredClone(r)
  const first = replayPopulationPolicies(r)
  assert.deepEqual(replayPopulationPolicies(r), first)
  assert.equal(first.result.termination, "COMPLETE")
  assert.equal(first.result.events.length, 12)
  assert.ok(first.result.events.every(e => e.firstActorId !== e.secondActorId))
  assert.deepEqual(first.result.events.slice(0, 3).map(e => e.actions), [[0, 0], [1, 0], [0, 1]])
  assert.deepEqual(first.result.actors.map(a => a.interactions), [8, 8, 8])
  for (const actor of first.result.actors) assert.equal(actor.meanCost, actor.totalCost! / actor.interactions)
  assert.deepEqual(r, original)
  r.data.actors[0]!.policy = "SEEDED_RANDOM"
  assert.deepEqual(replayPopulationPolicies(r), replayPopulationPolicies(r))
})

test("event budget exhaustion is partial and never complete, even with an empty processed prefix", () => {
  const r = policyReplayFixture(); r.data.maxEvents = 0
  const result = replayPopulationPolicies(r)
  assert.equal(result.result.termination, "BUDGET_EXHAUSTED")
  assert.equal(result.partial, true)
  assert.equal(result.result.events.length, 0)
  assert.ok(result.result.actors.every(a => a.meanCost === null))
})

test("global replay uses the last chronological authorized observation rather than pair insertion order", () => {
  const r = policyReplayFixture()
  r.data.actors[0]!.policy = "TIT_FOR_TAT"
  r.data.actors[1]!.policy = "ALTERNATING"
  r.data.actors[2]!.policy = "ALWAYS_0"
  const pair = replayPopulationPolicies(r)
  r.data.actors[0]!.view = "DECLARED_POPULATION"
  const wider = replayPopulationPolicies(r)
  assert.equal(pair.result.events[3]!.actions[0], 0)
  assert.equal(wider.result.events[3]!.actions[0], 1)
  r.data.actors[0]!.visibleActorIds = []
  assert.equal(replayPopulationPolicies(r).result.events[3]!.actions[0], 0)
})

test("linked economics cannot promote a held physical plan or mix tenants, cutoffs or lineage", () => {
  const r = economicScenarioFixture()
  const result = assessEconomicScenario(r)
  assert.equal(result.result.status, "REVIEW_CANDIDATES")
  assert.equal(result.executionAuthorized, false)
  r.data.actionPlans[0]!.planId = "baseline"
  const held = assessEconomicScenario(r)
  assert.equal(held.result.status, "HELD")
  assert.deepEqual(held.result.candidates[0]!.unsupportedActionIds, ["a"])
  r.data.game.tenantId = "foreign-tenant"
  assert.throws(() => assessEconomicScenario(r))
  r.data.game.tenantId = r.tenantId; r.data.game.asOf = "2026-10-28T13:00:00.000Z"
  assert.throws(() => assessEconomicScenario(r))
})

test("malformed solver dimensions remain a held linked result, and RNG streams stay isolated by actor", () => {
  const r = economicScenarioFixture()
  r.data.game.data.candidate = { solverId: "bad-external-result", status: "CONVERGED", probabilities: [] }
  assert.equal(assessEconomicScenario(r).result.status, "HELD")
  const p = policyReplayFixture(); p.data.actors[1]!.policy = "SEEDED_RANDOM"
  const actions = (value: ReturnType<typeof replayPopulationPolicies>) => value.result.events.filter(e => [e.firstActorId, e.secondActorId].includes("carrier-model")).map(e => e.actions[e.firstActorId === "carrier-model" ? 0 : 1])
  const first = actions(replayPopulationPolicies(p))
  p.data.actors[0]!.policy = "SEEDED_RANDOM"
  assert.deepEqual(actions(replayPopulationPolicies(p)), first)
})

test("unsupported policies, duplicate actors, accessors, extra authority and oversized tensors reject", () => {
  const r = policyReplayFixture()
  assert.throws(() => replayPopulationPolicies({ ...r, executionAuthorized: true }))
  const bad = structuredClone(r); bad.data.actors[1]!.id = bad.data.actors[0]!.id
  assert.throws(() => replayPopulationPolicies(bad))
  const accessor = Object.defineProperty({}, "contract", { enumerable: true, get() { throw Error("executed getter") } })
  assert.throws(() => assessFiniteGame(accessor), error => !String(error).includes("executed getter"))
  const game = finiteGameFixture(); game.data.actors[0]!.actions = Array.from({ length: 1000 }, (_, i) => `a${i}`)
  assert.throws(() => assessFiniteGame(game))
})

test("delivery requires every stop; later evidence produces a new assessment without changing prior history", () => {
  const complete = shipmentStateFixture()
  assert.equal(assessShipmentState(complete).result.status, "DELIVERY_REPORTED_COMPLETE")
  const missing = structuredClone(complete); missing.data.events = missing.data.events.filter(e => e.stopId !== "origin")
  const prior = assessShipmentState(missing), snapshot = structuredClone(prior)
  assert.equal(prior.result.status, "IN_PROGRESS")
  assert.deepEqual(prior.result.missingStopIds, ["origin"])
  assert.equal(prior.partial, true)
  assert.equal(assessShipmentState(complete).result.physicalDeliveryVerified, false)
  assert.deepEqual(prior, snapshot)
  const backdated = structuredClone(complete); backdated.data.events[2]!.occurredAt = "2026-10-28T10:05:00.000Z"
  assert.equal(assessShipmentState(backdated).result.status, "HELD")
  const future = structuredClone(complete); future.data.events[3]!.receivedAt = "2026-10-29T11:31:00.000Z"
  assert.equal(assessShipmentState(future).result.status, "IN_PROGRESS")
  assert.deepEqual(assessShipmentState(future).result.excludedEventIds, ["delivery-handoff"])
})

test("conflicting event claims are retained, not overwritten by a later report", () => {
  const r = shipmentStateFixture()
  r.data.events.push({ ...r.data.events[3]!, id: "later-correction-claim", occurredAt: "2026-10-28T11:32:00.000Z", receivedAt: "2026-10-28T11:33:00.000Z" })
  const result = assessShipmentState(r)
  assert.equal(result.result.status, "HELD")
  assert.equal(result.result.events.length, 5)
  assert.ok(result.result.stops[1]!.reasons.includes("CONFLICTING_HANDOFF_COMPLETED_CLAIMS"))
})

test("financial mismatches preserve original quantity, rate and total; missing money never becomes zero", () => {
  const r = financialClaimsFixture()
  assert.equal(reconcileFinancialClaims(r).result.status, "MATCH")
  r.data.lines[0]!.claimedTotalMinor = 3100
  const before = structuredClone(r), mismatch = reconcileFinancialClaims(r)
  assert.equal(mismatch.result.status, "MISMATCH")
  assert.equal(mismatch.result.lines[0]!.rateMinor, 2000)
  assert.equal(mismatch.result.lines[0]!.differenceMinor, 100)
  assert.equal(mismatch.result.lines[0]!.computedTotalMinor, 3000)
  assert.equal(mismatch.result.reconciliationAuthorized, false)
  assert.deepEqual(r, before)
  r.data.lines[0]!.rateMinor = null
  const partial = reconcileFinancialClaims(r)
  assert.equal(partial.result.computedGrandTotalMinor, null)
  assert.equal(partial.result.lines[0]!.computedTotalMinor, null)
})

test("minor-unit arithmetic rounds halves away from zero and refuses overflow and fractional input money", () => {
  const r = financialClaimsFixture(); r.data.lines[0]!.quantityMilli = 500; r.data.lines[0]!.rateMinor = 1
  assert.equal(reconcileFinancialClaims(r).result.lines[0]!.computedTotalMinor, 1)
  r.data.lines[0]!.rateMinor = -1
  assert.equal(reconcileFinancialClaims(r).result.lines[0]!.computedTotalMinor, -1)
  r.data.lines[0]!.rateMinor = 1.1
  assert.throws(() => reconcileFinancialClaims(r))
  r.data.lines[0]!.rateMinor = 1e12; r.data.lines[0]!.quantityMilli = 1e9
  assert.throws(() => reconcileFinancialClaims(r), /arithmetic limit/)
})

test("different or unknown quantity/rate units cannot manufacture a financial match", () => {
  const r = financialClaimsFixture(); r.data.lines[0]!.rateQuantityUnit = "kg"
  const mismatch = reconcileFinancialClaims(r)
  assert.equal(mismatch.result.status, "HELD")
  assert.equal(mismatch.result.lines[0]!.computedTotalMinor, null)
  assert.ok(mismatch.result.holds.includes("QUANTITY_RATE_UNITS_DIFFER"))
  r.data.lines[0]!.rateQuantityUnit = null
  assert.equal(reconcileFinancialClaims(r).result.status, "PARTIAL")
})

test("validator and shared-rule changes invalidate the calculation source identity", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "economic-source-test-"))
  try {
    for (const file of ["src/scaling/economic-source.ts", "src/logistics/finite-game.ts", "src/logistics/finite-game-validation.ts", "src/logistics/economic-contract.ts", "src/foundation/canonical.ts"]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.copyFileSync(path.resolve(file), path.join(root, file))
    }
    const before = economicCalculationDigest(root, "simulation.finite-game")
    fs.appendFileSync(path.join(root, "src/logistics/finite-game-validation.ts"), "\n// isolated mutation fixture\n")
    assert.notEqual(economicCalculationDigest(root, "simulation.finite-game"), before)
    assert.equal(economicCalculationDigest(root, "unrelated-method"), null)
  } finally { fs.rmSync(root, { recursive: true, force: false }) }
})
