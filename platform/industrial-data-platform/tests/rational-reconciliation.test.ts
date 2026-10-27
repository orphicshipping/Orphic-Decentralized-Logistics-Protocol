import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { rationalReconciliationRehearsalCases } from "../src/pilot/rational-reconciliation-rehearsal"
import { executeRationalReconciliation, type RationalConstraintsRequest } from "../src/scientific/rational-reconciliation"

const request = () => structuredClone(rationalReconciliationRehearsalCases()[0]!.payload) as RationalConstraintsRequest

test("exact rational feasibility preserves partiality and distinguishes encoded closure", () => {
  const input = request(), original = structuredClone(input)
  const receipt = executeRationalReconciliation(input)
  assert.equal(receipt.status, "HELD"); assert.equal(receipt.partial, true)
  assert.equal(receipt.result.feasibility, "FEASIBLE")
  assert.deepEqual(receipt.result.particularSolution, ["1/3", "0"])
  assert.deepEqual(receipt.result.nullspaceBasis, [["0", "1"]])
  assert.deepEqual(receipt.result.exactConstraintResiduals, ["0"])
  assert.deepEqual(receipt.result.binary64Projection?.exactConstraintResiduals, ["-1/18014398509481984"])
  assert.equal(receipt.result.binary64Projection?.closureEstablished, false)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false)
  assert.equal(receipt.result.covarianceReconciled, false); assert.equal(receipt.executionAuthorized, false)
  assert.deepEqual(input, original); assert.deepEqual(executeRationalReconciliation(input), receipt)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})

test("dependent rational rows and exact nullspace retain affine feasibility", () => {
  const input = request(); input.partial = false
  input.constraints = [
    { ...input.constraints[0]!, coefficients: ["1", "1"], rightHandSide: "3/2" },
    { ...input.constraints[0]!, id: "same-law-scaled", coefficients: ["2", "2"], rightHandSide: "3" },
  ]
  const receipt = executeRationalReconciliation(input)
  assert.equal(receipt.status, "COMPUTED"); assert.equal(receipt.result.rank, 1)
  assert.deepEqual(receipt.result.particularSolution, ["3/2", "0"])
  assert.deepEqual(receipt.result.nullspaceBasis, [["-1", "1"]])
  assert.equal(receipt.result.binary64Projection?.closureEstablished, true)
})

test("inconsistent declared laws are held without a manufactured corrected state", () => {
  const input = request()
  input.constraints.push({ ...input.constraints[0]!, id: "contradictory-law", rightHandSide: "2" })
  const receipt = executeRationalReconciliation(input)
  assert.equal(receipt.status, "HELD"); assert.equal(receipt.result.feasibility, "INCONSISTENT")
  assert.equal(receipt.result.rank, 1); assert.equal(receipt.result.augmentedRank, 2)
  assert.equal(receipt.result.particularSolution, null); assert.equal(receipt.result.exactConstraintResiduals, null)
  assert.equal(receipt.result.binary64Projection, null)
})

test("exact unique solution uses original constraint residuals and retains conflicts", () => {
  const input = request(); input.partial = false; input.conflictsWith = ["obs-competing-law"]
  input.inputObservationIds.push("obs-competing-law")
  input.constraints = [
    { ...input.constraints[0]!, coefficients: ["1", "1"], rightHandSide: "5" },
    { ...input.constraints[0]!, id: "difference", coefficients: ["1", "-1"], rightHandSide: "1" },
  ]
  const receipt = executeRationalReconciliation(input)
  assert.equal(receipt.status, "HELD"); assert.deepEqual(receipt.result.particularSolution, ["3", "2"])
  assert.deepEqual(receipt.result.exactConstraintResiduals, ["0", "0"])
  assert.deepEqual(receipt.result.nullspaceBasis, []); assert.deepEqual(receipt.conflictsWith, input.conflictsWith)
  assert.deepEqual(receipt.sourceObservationIds, ["obs-competing-law", "obs-pilot-rational-law"])
})

test("malformed rationals, dimensional ambiguity, source mismatch and resource overruns refuse", () => {
  for (const value of ["1/0", "NaN", "1e-3", "01", "1/-2", "1/" + "9".repeat(129), 0.5]) {
    const input = request(); input.constraints[0]!.rightHandSide = value as string; assert.throws(() => executeRationalReconciliation(input))
  }
  const units = request(); units.variables[0]!.unit = "m"; assert.throws(() => executeRationalReconciliation(units), /units/)
  const lineage = request(); lineage.inputObservationIds.push("obs-unrelated"); assert.throws(() => executeRationalReconciliation(lineage), /source union/)
  const conflict = request(); conflict.conflictsWith.push("obs-unretained-conflict"); assert.throws(() => executeRationalReconciliation(conflict), /source union/)
  const wide = request(); wide.variables = Array.from({ length: 9 }, (_, i) => ({ id: `x-${i}`, unit: "kg" })); assert.throws(() => executeRationalReconciliation(wide))
  const extra = { ...request(), shellCommand: "unavailable" }; assert.throws(() => executeRationalReconciliation(extra))
})

test("safe JSON inspection refuses hooks and structural tricks without invoking caller code", () => {
  let calls = 0
  const getter = request(); Object.defineProperty(getter, "frame", { enumerable: true, get() { calls++; return "frame" } })
  const hook = { ...request(), toJSON() { calls++; return request() } }
  const hidden = request(); Object.defineProperty(hidden, "hidden", { value: "hidden", enumerable: false })
  const symbol = request(); Object.defineProperty(symbol, Symbol("hidden"), { value: true })
  const sparse = request(); sparse.constraints = Array(2)
  const cyclic = request() as unknown as Record<string, unknown>; cyclic.cycle = cyclic
  const nonfinite = { ...request(), extra: NaN }
  for (const input of [getter, hook, hidden, symbol, sparse, cyclic, nonfinite]) assert.throws(() => executeRationalReconciliation(input))
  assert.equal(calls, 0)
  let deep: unknown = null; for (let i = 0; i < 34; i++) deep = { next: deep }
  assert.throws(() => executeRationalReconciliation(deep), /structural limits/)
  assert.throws(() => executeRationalReconciliation(Array(4097).fill(null)), /structural limits/)
  assert.throws(() => executeRationalReconciliation({ ...request(), extra: "x".repeat(59 * 1024) }), /byte envelope/)
})

test("fraction growth is refused by the intermediate bit envelope before unbounded elimination", () => {
  const input = request(); input.variables = Array.from({ length: 8 }, (_, i) => ({ id: `x-${i}`, unit: "kg" }))
  let state = 912713
  const digits = () => {
    let out = "1"
    for (let i = 1; i < 120; i++) { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; out += state % 10 }
    return out
  }
  input.constraints = Array.from({ length: 8 }, (_, row) => ({
    id: `law-${row}`, coefficients: Array.from({ length: 8 }, digits), rightHandSide: digits(), unit: "kg", sourceObservationIds: [...input.inputObservationIds],
  }))
  assert.throws(() => executeRationalReconciliation(input), /bounded intermediate bit size/)
})
