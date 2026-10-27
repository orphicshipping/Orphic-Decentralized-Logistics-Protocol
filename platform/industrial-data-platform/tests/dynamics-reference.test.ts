import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { dynamicsReferenceRehearsalCases } from "../src/pilot/dynamics-reference-rehearsal"
import { DYNAMICS_REFERENCE_TRANSFORMATIONS, executeDynamicsReference } from "../src/scientific/dynamics-reference"

type Receipt = { contract: string; tenantId: string; inputDigest: string; contentDigest: string; sourceObservationIds: string[]; sourcePartial: boolean; standing: string; authoritative: boolean; sourceLinkage: string; measurementSupportEstablished: boolean; executionAuthorized: boolean; result: Record<string, unknown> }
function request(id: string): Record<string, unknown> { const item = dynamicsReferenceRehearsalCases().find((x) => x.transformationId === id); assert.ok(item); return structuredClone(item.payload) as Record<string, unknown> }
function run(id: string, change: Record<string, unknown> = {}): Receipt { const payload = request(id); payload.data = { ...payload.data as Record<string, unknown>, ...change }; return executeDynamicsReference(id, payload) as Receipt }
function close(actual: number, expected: number, tolerance = 1e-10): void { assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} differs from ${expected}`) }
function matrixClose(a: number[][], b: number[][], tolerance = 1e-10): void { a.forEach((row, i) => row.forEach((n, j) => close(n, b[i][j], tolerance))) }
const oscillator = "simulation.oscillator", curvature = "geometry.curvature-transfer"

test("local dynamics declarations produce deterministic tenant-bound unadmitted receipts", () => {
  assert.deepEqual(Object.keys(DYNAMICS_REFERENCE_TRANSFORMATIONS), [oscillator, curvature])
  for (const item of dynamicsReferenceRehearsalCases()) {
    const original = structuredClone(item.payload), r = executeDynamicsReference(item.transformationId, item.payload) as Receipt
    assert.equal(r.contract, `${item.transformationId}.receipt.v1`); assert.equal(r.tenantId, "pilot-huron-south")
    assert.equal(r.inputDigest, `sha256:${hashCanonical(item.payload)}`)
    const { contentDigest, ...body } = r; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(r.sourceObservationIds, ["obs-pilot-dynamics"])
    assert.equal(r.standing, "UNADMITTED"); assert.equal(r.authoritative, false); assert.equal(r.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(r.measurementSupportEstablished, false); assert.equal(r.executionAuthorized, false)
    assert.deepEqual(item.payload, original); assert.deepEqual(executeDynamicsReference(item.transformationId, item.payload), r)
  }
})

test("undamped oscillator quarter periods preserve analytic motion, energy and half-open playback", () => {
  const r = run(oscillator).result
  matrixClose([r.q as number[], r.v as number[]], [[1, 0, -1, 0], [0, -2, 0, 2]])
  ;(r.energy as number[]).forEach((e) => close(e, 2)); (r.energyRate as number[]).forEach((e) => close(e, 0))
  assert.deepEqual(r.timeSeconds, [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4])
  assert.deepEqual(r.supportIntervalSeconds, [0, Math.PI]); assert.equal(r.endpointIncluded, false); assert.equal(r.supportConvention, "half-open")
  assert.equal(r.evidenceKind, "SYNTHETIC_MODEL_OUTPUT"); assert.equal(r.calibrationBound, false)
  assert.deepEqual(r.playback, { mode: "retained-series", advancesHardware: false, checkpointContinuationEstablished: false })
})

test("oscillator full correlated starting covariance propagates into a cross-time joint matrix", () => {
  const r = run(oscillator).result, joint = r.jointStateCovariance as number[][]
  assert.equal(joint.length, 8); assert.ok(joint.every((row) => row.length === 8))
  matrixClose(joint.slice(0, 2).map((row) => row.slice(0, 2)), [[4, 1], [1, 9]])
  matrixClose(joint.slice(2, 4).map((row) => row.slice(2, 4)), [[9 / 4, -1], [-1, 16]])
  matrixClose(joint.slice(0, 2).map((row) => row.slice(2, 4)), [[0.5, -8], [4.5, -2]])
  joint.forEach((row, i) => row.forEach((value, j) => close(value, joint[j][i])))
  assert.equal(r.crossTimeIndependenceAssumed, false); assert.equal(r.energyUncertaintyPropagated, false)
})

test("damped oscillator matches the independent closed-form initial-value reference", () => {
  const gamma = 0.5, omega = 2, damped = Math.sqrt(3.75), r = run(oscillator, { gammaPerSecond: gamma, durationSeconds: 4, sampleCount: 16, initialCovariance: null }).result
  const times = r.timeSeconds as number[], q = r.q as number[], v = r.v as number[], energy = r.energy as number[]
  times.forEach((t, i) => {
    close(q[i], Math.exp(-gamma * t) * (Math.cos(damped * t) + gamma / damped * Math.sin(damped * t)))
    close(v[i], -(omega ** 2) / damped * Math.exp(-gamma * t) * Math.sin(damped * t))
    close((r.transferDeterminants as number[])[i], Math.exp(-2 * gamma * t))
    close((r.energyRate as number[])[i], -2 * gamma * v[i] ** 2)
    if (i > 0) assert.ok(energy[i] <= energy[i - 1] + 1e-12)
  })
  assert.equal(r.jointStateCovariance, null); assert.equal(r.covarianceStatus, "UNKNOWN")
})

test("near-critical underdamping remains finite without silently changing its model", () => {
  const r = run(oscillator, { omega0RadPerSecond: 1, gammaPerSecond: 1 - 1e-12, initialCovariance: null, durationSeconds: 2, sampleCount: 2 }).result
  close((r.q as number[])[1], 2 / Math.E, 1e-10)
  close((r.v as number[])[1], -1 / Math.E, 1e-10)
  assert.throws(() => run(oscillator, { gammaPerSecond: 2 }), /underdamped/)
})

test("partial initial oscillator state preserves absent samples and unknown covariance", () => {
  const payload = request(oscillator); payload.partial = true
  payload.data = { ...payload.data as Record<string, unknown>, initialState: [null, 1], initialCovariance: null }
  const receipt = executeDynamicsReference(oscillator, payload) as Receipt, r = receipt.result
  assert.equal(receipt.sourcePartial, true); assert.equal(r.status, "PARTIAL")
  assert.equal((r.q as (number | null)[])[0], null); assert.equal((r.v as (number | null)[])[0], 1)
  assert.ok((r.energy as (number | null)[]).every((e) => e === null)); assert.equal(r.jointStateCovariance, null)
})

test("zero-curvature Jacobi transfer, signed separation and full covariance match the affine reference", () => {
  const r = run(curvature, { gaussianCurvature: 0, arclength: [0, 1, 2], initialPerturbation: [0.02, 0.01], startingCovariance: { matrix: [[0.04, 0.01], [0.01, 0.09]], basis: "assumed", note: "Synthetic full starting covariance." } }).result
  matrixClose((r.transferMatrices as number[][][])[2], [[1, 2], [0, 1]])
  matrixClose((r.analyticReferenceMatrices as number[][][])[2], [[1, 2], [0, 1]])
  matrixClose((r.propagatedCovariance as number[][][])[2], [[0.44, 0.19], [0.19, 0.09]])
  matrixClose([r.separation as number[], r.headingChange as number[]], [[0.02, 0.03, 0.04], [0.01, 0.01, 0.01]])
  assert.ok((r.maximumAbsoluteReferenceErrors as number[]).every((e) => e === 0)); (r.wronskians as number[]).forEach((d) => close(d, 1))
  assert.equal(r.physicalGeometryInferred, false); assert.equal(r.embeddedGeometry, null)
})

test("positive and negative constant curvature retain distinct RK4 and analytic transfer values", () => {
  for (const k of [-1, 1]) {
    const r = run(curvature, { gaussianCurvature: k, arclength: [0, 0.1] }).result, exact = (r.analyticReferenceMatrices as number[][][])[1], numeric = (r.transferMatrices as number[][][])[1]
    const a = k > 0 ? Math.cos(0.1) : Math.cosh(0.1), b = k > 0 ? Math.sin(0.1) : Math.sinh(0.1)
    matrixClose(exact, [[a, b], [-k * b, a]])
    matrixClose(numeric, [[1 - k * 0.1 ** 2 / 2 + 0.1 ** 4 / 24, 0.1 - k * 0.1 ** 3 / 6], [-k * (0.1 - k * 0.1 ** 3 / 6), 1 - k * 0.1 ** 2 / 2 + 0.1 ** 4 / 24]])
    assert.ok((r.maximumAbsoluteReferenceErrors as number[])[1] > 0)
    assert.equal((r.resolution as { stepRefinementConvergenceEstablished: boolean }).stepRefinementConvergenceEstablished, false)
  }
})

test("RK4 error decreases under explicit grid refinement without asserting per-run convergence", () => {
  const grid = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n)
  const coarse = run(curvature, { arclength: grid(10) }).result, fine = run(curvature, { arclength: grid(20) }).result
  const error = (r: Record<string, unknown>) => (r.maximumAbsoluteReferenceErrors as number[]).at(-1)!
  assert.ok(error(coarse) / error(fine) > 12)
})

test("positive-curvature conjugate reference refuses heading inversion without inventing a global cut locus", () => {
  const r = run(curvature, { arclength: Array.from({ length: 41 }, (_, i) => Math.PI * i / 40) }).result
  const focusing = r.focusingReference as { firstPositiveConjugateArclength: number; firstConjugateInInterval: boolean; sampleHeadingInversionStatus: string[]; cutLocusEstablished: boolean; globalMinimizingPathEstablished: boolean }
  close(focusing.firstPositiveConjugateArclength, Math.PI); assert.equal(focusing.firstConjugateInInterval, true)
  assert.equal(focusing.sampleHeadingInversionStatus[0], "HELD_INITIAL_OR_NEAR_CONJUGATE"); assert.equal(focusing.sampleHeadingInversionStatus.at(-1), "HELD_INITIAL_OR_NEAR_CONJUGATE")
  assert.equal(focusing.cutLocusEstablished, false); assert.equal(focusing.globalMinimizingPathEstablished, false)
})

test("unknown Jacobi perturbation and covariance remain partial; heading scale never certifies lateral validity", () => {
  const r = run(curvature, { initialPerturbation: [null, 0.1], startingCovariance: null }).result
  assert.equal(r.status, "PARTIAL"); assert.equal((r.separation as (number | null)[])[0], null)
  assert.equal((r.headingChange as (number | null)[])[0], 0.1); assert.equal(r.propagatedCovariance, null); assert.equal(r.covarianceStatus, "UNKNOWN")
  const linear = r.linearizationReference as { lateralValidityEstablished: boolean; higherOrderRemainderBoundEstablished: boolean }
  assert.equal(linear.lateralValidityEstablished, false); assert.equal(linear.higherOrderRemainderBoundEstablished, false)
})

test("covariance validation refuses indefinite, asymmetric, unsupported and underflowing declarations", () => {
  for (const matrix of [[[1, 2], [2, 1]], [[1e-300, 2e-300], [2e-300, 1e-300]], [[1, 0.1], [0, 1]]]) assert.throws(() => run(curvature, { startingCovariance: { matrix, basis: "assumed", note: "Challenged covariance." } }), /bounds|PSD|symmetry/)
  assert.throws(() => run(curvature, { startingCovariance: { matrix: [[0, 0], [0, 0]], basis: "measured", note: "Unsupported basis." } }), /assumed/)
  assert.throws(() => run(oscillator, { initialState: [Number.MIN_VALUE, 0], initialCovariance: null }), /underflow/)
  assert.throws(() => run(curvature, { startingCovariance: { matrix: [[Number.MIN_VALUE, 0], [0, Number.MIN_VALUE]], basis: "assumed", note: "Nonzero covariance below propagated range." } }), /underflow/)
  assert.deepEqual(run(curvature, { startingCovariance: { matrix: [[0, 0], [0, 0]], basis: "assumed", note: "Declared exact zero covariance." } }).result.propagatedCovariance, Array(4).fill([[0, 0], [0, 0]]))
})

test("native-shaped curvature and bounded oscillator declarations fail closed outside their numerical envelopes", () => {
  for (const change of [{ arclength: [0, 0.2] }, { arclength: [0, 0] }, { gaussianCurvature: true }, { gaussianCurvature: 2 }, { relativeTolerance: 0 }, { units: { length: "degrees", angle: "radian" } }, { initialPerturbation: [0.2, 0] }, { arclength: Array.from({ length: 65 }, (_, i) => i / 100) }]) assert.throws(() => run(curvature, change))
  for (const change of [{ sampleCount: 17 }, { sampleCount: true }, { massKg: 0 }, { durationSeconds: 0 }, { omega0RadPerSecond: 100, gammaPerSecond: 99, durationSeconds: 16 }]) assert.throws(() => run(oscillator, change))
})

test("maximal supported playback and reference grids fit the retained JSON envelope", () => {
  const oscillatorReceipt = run(oscillator, { sampleCount: 16 }), curvedReceipt = run(curvature, { gaussianCurvature: -1, arclength: Array.from({ length: 64 }, (_, i) => i / 10) })
  assert.ok(Buffer.byteLength(JSON.stringify(oscillatorReceipt)) < 58 * 1024)
  assert.ok(Buffer.byteLength(JSON.stringify(curvedReceipt)) < 58 * 1024)
  assert.equal((oscillatorReceipt.result.jointStateCovariance as number[][]).length, 32)
})

test("source union, unknown contracts and hostile JSON refuse without invoking caller hooks", () => {
  const original = request(oscillator)
  assert.throws(() => executeDynamicsReference(oscillator, { ...original, sourceObservationIds: ["obs-other"] }), /source union/)
  assert.throws(() => executeDynamicsReference(oscillator, { ...original, inputObservationIds: ["obs-pilot-dynamics", "obs-pilot-dynamics"] }), /unique/)
  assert.throws(() => executeDynamicsReference("unknown", original), /Unknown/)
  assert.throws(() => executeDynamicsReference(oscillator, { ...original, authoritative: true }), /fields/)
  let invoked = false
  const accessor = { ...original }; Object.defineProperty(accessor, "hook", { enumerable: true, get: () => { invoked = true; return 0 } })
  assert.throws(() => executeDynamicsReference(oscillator, accessor), /accessors/); assert.equal(invoked, false)
  const toJSON = { ...original, toJSON() { invoked = true; return original } }; assert.throws(() => executeDynamicsReference(oscillator, toJSON)); assert.equal(invoked, false)
  const hidden = { ...original }; Object.defineProperty(hidden, "hidden", { value: 1 }); assert.throws(() => executeDynamicsReference(oscillator, hidden), /enumerable/)
  const cycle: Record<string, unknown> = { ...original }; cycle.loop = cycle; assert.throws(() => executeDynamicsReference(oscillator, cycle), /acyclic/)
})
