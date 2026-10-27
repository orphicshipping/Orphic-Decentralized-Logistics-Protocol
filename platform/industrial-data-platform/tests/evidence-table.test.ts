import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { evidenceTableDigest, leftJoinEvidenceTables, type EvidenceCell, type EvidenceTable, type EvidenceTableJoinRequest } from "../src/scientific/evidence-table"

const cell = (value: EvidenceCell["value"], source = "obs-cell"): EvidenceCell => ({
  value, sourceObservationIds: value === null ? [] : [source], absenceReason: value === null ? "confirmation-absent" : null,
})

function table(id: string, values: [string | null, number | null][]): EvidenceTable {
  const body: Omit<EvidenceTable, "contentDigest"> = {
    id, columns: [{ name: "facility", type: "string", unit: null }, { name: "capacity", type: "number", unit: "t" }],
    rows: values.map(([facility, capacity], index) => ({
      id: `${id}-${index}`, cells: { facility: cell(facility), capacity: cell(capacity) }, sourceObservationIds: ["obs-row"],
    })),
    partial: false, sourceObservationIds: ["obs-schema"],
  }
  return { ...body, contentDigest: evidenceTableDigest(body) }
}

function request(): EvidenceTableJoinRequest {
  return {
    contract: "transformation.evidence-table.join-request.v1", tenantId: "tenant-a", operationId: "join-capacity",
    inputObservationIds: ["obs-cell", "obs-row", "obs-schema"],
    left: table("loads", [["yard-a", 12], ["yard-b", 0], ["yard-a", 15]]),
    right: table("yards", [["yard-a", 20], ["yard-c", null]]),
    keys: { leftColumn: "facility", rightColumn: "facility" }, nullKeyPolicy: "never-match",
  }
}

function redigest(value: EvidenceTable): EvidenceTable {
  const { contentDigest: ignored, ...body } = value
  void ignored
  return { ...body, contentDigest: evidenceTableDigest(body) }
}

test("typed left join preserves left row order, duplicate left keys, zeros and exact cell lineage", () => {
  const input = request()
  const before = structuredClone(input)
  const result = leftJoinEvidenceTables(input)
  assert.equal(result.status, "JOINED")
  assert.deepEqual(result.rows.map((row) => row.leftRowId), ["loads-0", "loads-1", "loads-2"])
  assert.deepEqual(result.rows.map((row) => row.rightRowId), ["yards-0", null, "yards-0"])
  assert.equal(result.rows[0]!.cells["right.capacity"]!.value, 20)
  assert.equal(result.rows[1]!.cells["left.capacity"]!.value, 0)
  assert.deepEqual(result.rows[0]!.cells["right.capacity"]!.sourceObservationIds, ["obs-cell"])
  assert.deepEqual(result.rows[0]!.sourceObservationIds, ["obs-cell", "obs-row", "obs-schema"])
  assert.deepEqual(result.columns.map((column) => column.name), ["left.facility", "left.capacity", "right.facility", "right.capacity"])
  assert.deepEqual(result.coverage, { isPartial: true, scope: "supplied-rows-only", leftRows: 3, rightRows: 2, matchedRows: 2, unmatchedRows: 1, missingCells: 2 })
  assert.deepEqual(input, before, "The frozen source tables must remain unchanged.")
})

test("unmatched right cells stay absent rather than acquiring zero, false, text or source support", () => {
  const result = leftJoinEvidenceTables(request())
  const missing = result.rows[1]!.cells["right.capacity"]!
  assert.deepEqual(missing, { value: null, sourceObservationIds: [], absenceReason: "unmatched-right-key" })
  assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.executionAuthorized, false)
})

test("a missing value in a matched right row retains its original reason and partial standing", () => {
  const input = request()
  input.left = table("loads", [["yard-c", 1]])
  const result = leftJoinEvidenceTables(input)
  assert.equal(result.rows[0]!.match, "MATCHED")
  assert.deepEqual(result.rows[0]!.cells["right.capacity"], cell(null))
  assert.equal(result.coverage.isPartial, true)
})

test("duplicate right keys hold the whole join instead of multiplying rows or choosing an arbitrary match", () => {
  const input = request()
  input.right = table("yards", [["yard-a", 20], ["yard-a", 30]])
  const result = leftJoinEvidenceTables(input)
  assert.equal(result.status, "HELD")
  assert.deepEqual(result.rows, [])
  assert.deepEqual(result.diagnostics, [{ code: "DUPLICATE_RIGHT_KEY", tableId: "yards", rowIds: ["yards-0", "yards-1"], sourceObservationIds: ["obs-cell", "obs-row"] }])
  assert.equal(result.coverage.isPartial, true)
})

test("null keys never join each other; explicit reject policy holds both offending source populations", () => {
  const input = request()
  input.left = table("loads", [[null, 5], ["yard-a", 12]])
  input.right = table("yards", [[null, 50], [null, 60], ["yard-a", 20]])
  const result = leftJoinEvidenceTables(input)
  assert.equal(result.status, "JOINED")
  assert.equal(result.rows[0]!.match, "NULL_LEFT_KEY")
  assert.equal(result.rows[0]!.rightRowId, null)
  assert.equal(result.rows[0]!.cells["right.capacity"]!.absenceReason, "null-left-key-not-matched")
  input.nullKeyPolicy = "reject"
  const refused = leftJoinEvidenceTables(input)
  assert.equal(refused.status, "HELD")
  assert.deepEqual(refused.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.rowIds]), [["NULL_KEY_REJECTED", ["loads-0"]], ["NULL_KEY_REJECTED", ["yards-0", "yards-1"]]])
})

test("empty right table is a retained empty relation, and a declared partial input remains partial", () => {
  const input = request()
  input.right = table("yards", [])
  const result = leftJoinEvidenceTables(input)
  assert.equal(result.rows.length, 3)
  assert.equal(result.coverage.unmatchedRows, 3)
  input.left = table("loads", [])
  input.inputObservationIds = ["obs-schema"]
  const empty = leftJoinEvidenceTables(input)
  assert.equal(empty.status, "JOINED")
  assert.deepEqual(empty.rows, [])
  input.left = redigest({ ...input.left, partial: true })
  assert.equal(leftJoinEvidenceTables(input).coverage.isPartial, true)
})

test("join key types and units are explicit and never coerced", () => {
  const input = request()
  input.keys = { leftColumn: "capacity", rightColumn: "capacity" }
  input.right = redigest({ ...input.right, columns: input.right.columns.map((column) => ({ ...column, unit: column.name === "capacity" ? "kg" : null })) })
  assert.throws(() => leftJoinEvidenceTables(input), /types and units must match/)
  input.right = table("yards", [["yard-a", 20]])
  input.keys = { leftColumn: "facility", rightColumn: "capacity" }
  assert.throws(() => leftJoinEvidenceTables(input), /types and units must match/)
})

test("request and content digests bind schema, values, sources and policy, including held receipts", () => {
  const input = request()
  const result = leftJoinEvidenceTables(input)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
  const altered = structuredClone(input)
  Object.assign(altered.right.rows[0]!.cells, { capacity: cell(21) })
  assert.throws(() => leftJoinEvidenceTables(altered), /Frozen table content digest/)
  altered.right = redigest(altered.right)
  assert.notEqual(leftJoinEvidenceTables(altered).contentDigest, result.contentDigest)
})

test("numeric join identities must be safe integers rather than rounded fractional or large identities", () => {
  for (const value of [0.1, 9_007_199_254_740_992]) {
    const input = request()
    input.keys = { leftColumn: "capacity", rightColumn: "capacity" }
    Object.assign(input.left.rows[0]!.cells, { capacity: cell(value) })
    input.left = redigest(input.left)
    assert.throws(() => leftJoinEvidenceTables(input), /safe integers/)
  }
})

test("malformed schema, row/cell identities, lineage, numeric values and authority flags fail closed", () => {
  for (const mutate of [
    (input: EvidenceTableJoinRequest) => { input.inputObservationIds = ["obs-cell"] },
    (input: EvidenceTableJoinRequest) => { input.inputObservationIds = [...input.inputObservationIds, "obs-extra"] },
    (input: EvidenceTableJoinRequest) => { input.left = { ...input.left, rows: [...input.left.rows, input.left.rows[0]!] } },
    (input: EvidenceTableJoinRequest) => { input.left = { ...input.left, columns: [...input.left.columns, input.left.columns[0]!] } },
    (input: EvidenceTableJoinRequest) => { Object.assign(input.left.rows[0]!.cells, { capacity: cell(Number.NaN) }) },
    (input: EvidenceTableJoinRequest) => { Object.assign(input.left.rows[0]!.cells, { capacity: cell(-0) }) },
    (input: EvidenceTableJoinRequest) => { Object.assign(input.left.rows[0]!.cells, { capacity: cell("12") }) },
    (input: EvidenceTableJoinRequest) => { Object.assign(input.left.rows[0]!.cells, { capacity: { value: null, sourceObservationIds: [], absenceReason: null } }) },
    (input: EvidenceTableJoinRequest) => { (input as unknown as Record<string, unknown>).authoritative = true },
  ]) {
    const input = request()
    mutate(input)
    assert.throws(() => leftJoinEvidenceTables(input))
  }
})

test("the pure table function refuses non-string tenant and identifiers without coercion", () => {
  for (const tenantId of [null, 42, ["tenant-a"]]) {
    const input = request()
    Object.assign(input, { tenantId })
    assert.throws(() => leftJoinEvidenceTables(input), /bounded tenant identifier/)
  }
  let coerced = false
  const input = request()
  Object.assign(input, { tenantId: { toString: () => { coerced = true; return "tenant-a" } } })
  assert.throws(() => leftJoinEvidenceTables(input), /bounded tenant identifier/)
  assert.equal(coerced, false, "Tenant validation must not invoke a user-supplied string conversion.")

  for (const mutate of [
    (value: EvidenceTableJoinRequest) => { Object.assign(value, { operationId: 123 }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.left, { id: ["table-a"] }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.left.rows[0]!, { id: null }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.left.columns[0]!, { name: ["facility"] }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.keys, { leftColumn: ["facility"] }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.left.columns[1]!, { unit: ["t"] }) },
    (value: EvidenceTableJoinRequest) => { Object.assign(value.left, { sourceObservationIds: [["obs-schema"]] }) },
  ]) {
    const value = request()
    mutate(value)
    assert.throws(() => leftJoinEvidenceTables(value), /identifier|column name|unit label/)
  }
})

test("JSON boundaries reject getters, sparse arrays, prototype objects and oversized retained requests", () => {
  const getter = request()
  let invoked = false
  Object.defineProperty(getter.left.rows[0]!.cells, "capacity", { enumerable: true, get: () => { invoked = true; return cell(12) } })
  assert.throws(() => leftJoinEvidenceTables(getter), /accessor/)
  assert.equal(invoked, false)
  const sparse = request()
  sparse.left = { ...sparse.left, rows: new Array(2) }
  assert.throws(() => leftJoinEvidenceTables(sparse), /sparse/)
  const extra = request()
  Object.setPrototypeOf(extra.left, { authoritative: true })
  assert.throws(() => leftJoinEvidenceTables(extra), /plain JSON/)
  const oversized = request()
  oversized.left = table("loads", Array.from({ length: 256 }, () => ["x".repeat(1_024), 1]))
  assert.throws(() => leftJoinEvidenceTables(oversized), /60 KiB/)
})
