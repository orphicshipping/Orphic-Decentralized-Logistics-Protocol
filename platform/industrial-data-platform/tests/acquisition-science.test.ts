import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { acquisitionScienceRehearsalCases } from "../src/pilot/acquisition-science-rehearsal"
import { ACQUISITION_ABSENCE_REASONS, ACQUISITION_SCIENCE_TRANSFORMATIONS, executeAcquisitionScience } from "../src/scientific/acquisition-science"

type Observation = { id: string; sampleId: string; contextId: string; columnId: string; recordId: string; support: { clock: string; start: number; end: number; convention: string } | null; value?: number; valueAbsence?: string; uncertainty: { kind: string; randomStd: number | null; systematicStd: number | null; method: string | null; calibrationId: string | null }; partial: boolean; conflictsWith: string[] }
type Request = { contract: string; tenantId: string; operationId: string; inputObservationIds: string[]; data: { contexts: { id: string; subjectId: string; conditions: Record<string, unknown> }[]; columns: { id: string; property: string; unit: string; frame: string; methodId: string | null; calibration: { status: string; id: string | null } }[]; rowKeys: { sampleId: string; contextId: string }[]; observations: Observation[]; missingPolicy: string; rankRelativeTolerance: number } }
type Group = { status: string; reasons: string[]; includedSampleIds: string[]; includedObservationIds: string[]; excludedRows: { sampleId: string; reasons: string[]; observationIds: string[] }[]; estimate: { n: number; degreesOfFreedom: number; normalization: string; means: number[]; covariance: number[][]; correlation: (number | null)[][]; centeredSampleRank: number; positiveDefinitenessEstablished: boolean; covarianceOfMeanEstablished: boolean; measurementErrorCovarianceEstablished: boolean; independentReplicatesEstablished: boolean } | null }
type Receipt = { contract: string; tenantId: string; inputDigest: string; contentDigest: string; status: string; partial: boolean; sourceObservationIds: string[]; standing: string; authoritative: boolean; sourceLinkage: string; measurementSupportEstablished: boolean; executionAuthorized: boolean; result: { rows: { sampleId: string; contextId: string; reasons: string[]; complete: boolean; cells: { columnId: string; status: string; reasons: string[]; observations: Observation[] }[] }[]; columns: Request["data"]["columns"]; groups: Group[] | null; valuesImputed: boolean } }
const align = "science.align-observations", covariance = "science.replicate-covariance"
function fixture(id = covariance): Request { const item = acquisitionScienceRehearsalCases().find((item) => item.transformationId === id); assert.ok(item); return structuredClone(item.payload) as Request }
function lineage(r: Request): void { r.inputObservationIds = [...new Set(r.data.observations.flatMap((o) => [o.id, ...o.conflictsWith]))].sort() }
function run(r: Request): Receipt { return executeAcquisitionScience(r.contract.replace(".request.v1", ""), r) as Receipt }
function near(a: number, b: number, tolerance = 1e-11): void { assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} differs from ${b}`) }
function nearMatrix(a: number[][], b: number[][]): void { a.forEach((row, i) => row.forEach((n, j) => near(n, b[i][j]))) }

test("both acquisition science methods retain deterministic exact lineage and unadmitted custody", () => {
  assert.deepEqual(Object.keys(ACQUISITION_SCIENCE_TRANSFORMATIONS), [align, covariance])
  for (const item of acquisitionScienceRehearsalCases()) {
    const input = item.payload as Request, original = structuredClone(input), receipt = run(input)
    assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
    const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(receipt.sourceObservationIds, [...input.inputObservationIds].sort())
    assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.executionAuthorized, false)
    assert.equal(receipt.result.valuesImputed, false); assert.deepEqual(input, original); assert.deepEqual(run(input), receipt)
  }
})

test("alignment joins exact sample/column keys rather than observation arrival order", () => {
  const r = fixture(align); r.data.observations.reverse(); r.data.rowKeys.reverse(); r.data.columns.reverse()
  const receipt = run(r)
  assert.equal(receipt.status, "COMPUTED")
  assert.deepEqual(receipt.result.rows.map((row) => row.sampleId), ["replicate-2", "replicate-1", "replicate-0"])
  assert.deepEqual(receipt.result.rows.map((row) => row.cells.map((cell) => cell.observations[0].value)), [[6, 3], [4, 2], [2, 1]])
  assert.deepEqual(receipt.result.columns.map((column) => column.unit), ["m3", "kg"])
})

test("all five source absence categories remain structural and distinct from a cell not supplied", () => {
  for (const reason of ACQUISITION_ABSENCE_REASONS) {
    const r = fixture(align), observation = r.data.observations[0]; delete observation.value; observation.valueAbsence = reason
    const retained = run(r).result.rows[0].cells[0].observations[0]
    assert.equal(Object.hasOwn(retained, "value"), false); assert.equal(retained.valueAbsence, reason)
  }
  const missing = fixture(align); missing.data.observations.shift(); lineage(missing)
  const cell = run(missing).result.rows[0].cells[0]
  assert.equal(cell.status, "UNAVAILABLE"); assert.ok(cell.reasons.includes("OBSERVATION_NOT_SUPPLIED")); assert.deepEqual(cell.observations, [])
  assert.equal(Object.hasOwn(cell, "valueAbsence"), false)
})

test("paired replicate sample covariance retains correlation and n−1 normalization without uncertainty-of-mean claims", () => {
  const r = run(fixture()), group = r.result.groups![0], estimate = group.estimate!
  assert.equal(estimate.n, 3); assert.equal(estimate.degreesOfFreedom, 2); assert.equal(estimate.normalization, "unbiased-sample-n-minus-one")
  assert.deepEqual(estimate.means, [2, 4]); nearMatrix(estimate.covariance, [[1, 2], [2, 4]])
  near(estimate.correlation[0][1]!, 1); assert.equal(estimate.centeredSampleRank, 1)
  assert.ok(group.reasons.includes("RANK_DEFICIENT_REPLICATE_DISPERSION")); assert.equal(group.includedObservationIds.length, 6)
  assert.equal(estimate.positiveDefinitenessEstablished, false); assert.equal(estimate.covarianceOfMeanEstablished, false)
  assert.equal(estimate.measurementErrorCovarianceEstablished, false); assert.equal(estimate.independentReplicatesEstablished, false)
})

test("altering only genuine pairing changes covariance while leaving marginal means and variances unchanged", () => {
  const first = fixture(), second = fixture()
  const volume = second.data.observations.filter((o) => o.columnId === "volume"); [volume[0].value, volume[2].value] = [volume[2].value, volume[0].value]
  const a = run(first).result.groups![0].estimate!, b = run(second).result.groups![0].estimate!
  assert.deepEqual(a.means, b.means); near(a.covariance[0][0], b.covariance[0][0]); near(a.covariance[1][1], b.covariance[1][1])
  near(a.covariance[0][1], 2); near(b.covariance[0][1], -2)
})

test("full-rank scatter and zero-variance correlations are separately reported", () => {
  const full = fixture(); full.data.observations.filter((o) => o.columnId === "volume")[2].value = 2
  const estimate = run(full).result.groups![0].estimate!
  nearMatrix(estimate.covariance, [[1, 0], [0, 4 / 3]]); assert.equal(estimate.centeredSampleRank, 2)
  const constant = fixture(); constant.data.observations.filter((o) => o.columnId === "mass").forEach((o) => { o.value = 1 })
  const group = run(constant).result.groups![0]; assert.deepEqual(group.estimate!.correlation[0], [null, null]); assert.ok(group.reasons.includes("DEGENERATE_VARIABLE"))
})

test("ragged groups are refused unless explicit complete-case selection retains every exclusion", () => {
  const r = fixture(), absent = r.data.observations[4]; delete absent.value; absent.valueAbsence = "withheld"
  const held = run(r)
  assert.equal(held.result.groups![0].estimate, null); assert.ok(held.result.groups![0].reasons.includes("RAGGED_REPLICATE_SET_REFUSED"))
  r.data.missingPolicy = "complete-cases-explicit"
  const partial = run(r), group = partial.result.groups![0]
  assert.equal(partial.partial, true); assert.equal(group.estimate!.n, 2); nearMatrix(group.estimate!.covariance, [[0.5, 1], [1, 2]])
  assert.deepEqual(group.includedSampleIds, ["replicate-0", "replicate-1"])
  assert.equal(group.excludedRows[0].sampleId, "replicate-2"); assert.ok(group.excludedRows[0].reasons.some((r) => r.includes("withheld")))
  assert.ok(partial.sourceObservationIds.includes(absent.id)); assert.ok(group.excludedRows[0].observationIds.includes(absent.id))
})

test("fewer than two complete runs remain unknown with no manufactured zero covariance", () => {
  const r = fixture(); r.data.rowKeys = r.data.rowKeys.slice(0, 1); r.data.observations = r.data.observations.slice(0, 2); lineage(r)
  const group = run(r).result.groups![0]
  assert.equal(group.status, "UNKNOWN"); assert.equal(group.estimate, null); assert.ok(group.reasons.includes("TOO_FEW_RUNS_FOR_A_COVARIANCE"))
})

test("subject and scientific conditions partition contexts while per-cell uncertainty stays out of grouping", () => {
  const r = fixture(); r.data.contexts.push({ id: "other-context", subjectId: "other-lot", conditions: { facility: "pilot-yard", temperatureC: 21 } })
  r.data.rowKeys[2].contextId = "other-context"; r.data.observations.slice(4).forEach((o) => { o.contextId = "other-context" })
  const groups = run(r).result.groups!
  assert.equal(groups.length, 2); assert.equal(groups[0].estimate!.n, 2); assert.equal(groups[1].estimate, null)
  const original = run(fixture()).result.groups![0]; assert.equal(original.estimate!.n, 3)
})

test("a condition changing on every acquisition is named without treating it as a locator or pooling", () => {
  const r = fixture()
  r.data.contexts = [0, 1, 2].map((i) => ({ id: `context-${i}`, subjectId: "pilot-material-lot", conditions: { temperatureC: 20 + i } }))
  r.data.rowKeys.forEach((row, i) => { row.contextId = `context-${i}` })
  r.data.observations.forEach((observation) => { observation.contextId = `context-${observation.sampleId.at(-1)}` })
  const receipt = run(r), result = receipt.result as Receipt["result"] & { contextDiagnostics: { reason: string; condition: string }[] }
  assert.equal(result.groups!.length, 3); assert.ok(result.groups!.every((group) => group.estimate === null))
  assert.ok(result.contextDiagnostics.some((diagnostic) => diagnostic.reason === "EVERY_RUN_DIFFERS_IN" && diagnostic.condition === "temperatureC"))
})

test("one exact acquisition record and matching clock/support are necessary for pairing", () => {
  const differentRecord = fixture(); differentRecord.data.observations[1].recordId = "other-acquisition"
  assert.ok(run(differentRecord).result.rows[0].reasons.includes("AMBIGUOUS_RUN_IDENTITY"))
  const differentClock = fixture(); differentClock.data.observations[1].support!.clock = "other-clock"
  assert.ok(run(differentClock).result.rows[0].reasons.includes("MISMATCHED_WITHIN_RUN_SUPPORT"))
  const reusedRecord = fixture(); reusedRecord.data.observations.slice(2, 4).forEach((o) => { o.recordId = "pilot-run-0" })
  const rows = run(reusedRecord).result.rows
  assert.ok(rows[0].reasons.includes("RECORD_REUSED_ACROSS_SAMPLES")); assert.ok(rows[1].reasons.includes("RECORD_REUSED_ACROSS_SAMPLES"))
  const noSupport = fixture(); noSupport.data.observations[0].support = null
  assert.ok(run(noSupport).result.rows[0].cells[0].reasons.includes("OBSERVATION_SUPPORT_UNESTABLISHED"))
})

test("duplicate candidate cells and both sides of conflicts remain visible without overwrite", () => {
  const duplicate = fixture(), extra = structuredClone(duplicate.data.observations[0]); extra.id = "obs-pilot-competing"; extra.value = 99; duplicate.data.observations.push(extra); lineage(duplicate)
  const cell = run(duplicate).result.rows[0].cells[0]
  assert.equal(cell.observations.length, 2); assert.ok(cell.reasons.includes("CONFLICTING_VALUE_FOR_A_RUN"))
  const conflicted = fixture(); conflicted.data.observations[0].conflictsWith = [conflicted.data.observations[2].id, "obs-pilot-external-conflict"]; lineage(conflicted)
  const receipt = run(conflicted)
  assert.ok(receipt.result.rows[0].cells[0].reasons.includes("SOURCE_DECLARED_CONFLICTS")); assert.ok(receipt.result.rows[1].cells[0].reasons.includes("SOURCE_DECLARED_CONFLICTS"))
  assert.ok(receipt.sourceObservationIds.includes("obs-pilot-external-conflict"))
})

test("source random/systematic magnitudes and unknown uncertainty stay separate without preventing descriptive scatter", () => {
  const r = fixture(), o = r.data.observations[0]
  o.uncertainty = { kind: "absent", randomStd: null, systematicStd: null, method: null, calibrationId: null }
  r.data.observations[1].uncertainty.systematicStd = 0.7
  const receipt = run(r), retained = receipt.result.rows[0].cells
  assert.deepEqual(retained[0].observations[0].uncertainty, o.uncertainty)
  assert.equal(retained[1].observations[0].uncertainty.systematicStd, 0.7); assert.equal(receipt.result.groups![0].estimate!.n, 3)
  for (const bad of [-0.1, true, "0.1", Number.NaN, Infinity]) { const invalid = fixture(); invalid.data.observations[0].uncertainty.randomStd = bad as number; assert.throws(() => run(invalid)) }
  const contradictory = fixture(); contradictory.data.observations[0].uncertainty.kind = "absent"; assert.throws(() => run(contradictory), /Absent uncertainty/)
})

test("partial source and unestablished method/calibration/context hold comparability without discarding values", () => {
  for (const alteration of [(r: Request) => { r.data.observations[0].partial = true }, (r: Request) => { r.data.columns[0].methodId = null }, (r: Request) => { r.data.columns[0].calibration.status = "unknown" }, (r: Request) => { r.data.contexts[0].conditions = {} }]) {
    const r = fixture(); alteration(r); const receipt = run(r)
    assert.equal(receipt.status, "PARTIAL"); assert.equal(receipt.result.rows[0].cells[0].observations[0].value, 1); assert.equal(receipt.result.groups![0].estimate, null)
  }
})

test("large shared offsets retain small scatter while numerical underflow never becomes exact zero dispersion", () => {
  const r = fixture(); r.data.observations.forEach((o) => { o.value = 1e11 + o.value! })
  nearMatrix(run(r).result.groups![0].estimate!.covariance, [[1, 2], [2, 4]])
  const tiny = fixture(); tiny.data.observations.forEach((o) => { o.value = o.value! * 1e-200 })
  assert.throws(() => run(tiny), /underflow/)
})

test("strict source/value/identity/resource contracts reject sentinels, coercion, undeclared cells and executable hooks", () => {
  for (const bad of [null, true, "1", Number.NaN, Infinity]) { const r = fixture(); r.data.observations[0].value = bad as number; assert.throws(() => run(r)) }
  const both = fixture(); both.data.observations[0].valueAbsence = "not_measured"; assert.throws(() => run(both), /either/)
  const unknown = fixture(); delete unknown.data.observations[0].value; unknown.data.observations[0].valueAbsence = "unknown"; assert.throws(() => run(unknown), /taxonomy/)
  const lineageMismatch = fixture(); lineageMismatch.inputObservationIds.push("obs-unused"); assert.throws(() => run(lineageMismatch), /exactly equal/)
  const renamed = fixture(); renamed.data.observations[0].sampleId = "unrequested"; assert.throws(() => run(renamed), /undeclared/)
  const tooMany = fixture(); tooMany.data.rowKeys = Array.from({ length: 33 }, (_, i) => ({ sampleId: `sample-${i}`, contextId: "pilot-yard-context" })); assert.throws(() => run(tooMany), /dimension/)
  const rankFloor = fixture(); rankFloor.data.rankRelativeTolerance = Number.MIN_VALUE; assert.throws(() => run(rankFloor), /binary64 profile/)
  let called = false; const hook = { ...fixture(), get injected() { called = true; return 1 } }; assert.throws(() => executeAcquisitionScience(covariance, hook), /Accessor/); assert.equal(called, false)
  const shadow = fixture(); shadow.data.contexts[0].conditions = { sample_id: "position" }; assert.throws(() => run(shadow), /shadow/)
})

test("array prototypes and nested authority or tenant substitutions cannot execute or escape receipt custody", () => {
  const r = fixture(); let invoked = false
  Object.setPrototypeOf(r.data.observations, Object.create(Array.prototype, { map: { value: () => { invoked = true; return [] } } }))
  assert.throws(() => run(r), /standard prototype/); assert.equal(invoked, false)
  for (const condition of [{ authoritative: true }, { standing: "ADMITTED" }, { admission: "ACCEPTED" }, { executionAuthorized: true }, { measurementSupportEstablished: true }, { tenantId: "other-tenant" }, { constructor: "injected" }]) {
    const changed = fixture(); changed.data.contexts[0].conditions = condition; assert.throws(() => run(changed), /authority|tenant|Unsafe/)
  }
})
