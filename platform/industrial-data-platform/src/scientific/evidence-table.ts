import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type EvidenceCell = {
  value: string | number | boolean | null
  sourceObservationIds: readonly string[]
  absenceReason: string | null
}

export type EvidenceColumn = { name: string; type: "string" | "number" | "boolean"; unit: string | null }
export type EvidenceTable = {
  id: string
  columns: readonly EvidenceColumn[]
  rows: readonly { id: string; cells: Readonly<Record<string, EvidenceCell>>; sourceObservationIds: readonly string[] }[]
  partial: boolean
  sourceObservationIds: readonly string[]
  contentDigest: string
}

export type EvidenceTableJoinRequest = {
  contract: "transformation.evidence-table.join-request.v1"
  tenantId: string
  operationId: string
  inputObservationIds: readonly string[]
  left: EvidenceTable
  right: EvidenceTable
  keys: { leftColumn: string; rightColumn: string }
  nullKeyPolicy: "never-match" | "reject"
}

export type EvidenceTableJoinReceipt = {
  contract: "transformation.evidence-table.join-receipt.v1"
  tenantId: string
  operationId: string
  inputDigest: string
  leftTableDigest: string
  rightTableDigest: string
  method: "typed-many-to-one-left-join"
  status: "JOINED" | "HELD"
  columns: (EvidenceColumn & { side: "left" | "right"; sourceColumn: string })[]
  rows: {
    leftRowId: string
    rightRowId: string | null
    match: "MATCHED" | "UNMATCHED" | "NULL_LEFT_KEY"
    cells: Record<string, EvidenceCell>
    sourceObservationIds: string[]
  }[]
  diagnostics: {
    code: "DUPLICATE_RIGHT_KEY" | "NULL_KEY_REJECTED"
    tableId: string
    rowIds: string[]
    sourceObservationIds: string[]
  }[]
  coverage: { isPartial: boolean; scope: "supplied-rows-only"; leftRows: number; rightRows: number; matchedRows: number; unmatchedRows: number; missingCells: number }
  sourceObservationIds: string[]
  limitations: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  contentDigest: string
}

const DIGEST = /^sha256:[0-9a-f]{64}$/
const MAX_ROWS = 256
const MAX_COLUMNS = 24

/** Digests a JSON-shaped frozen table. The caller must retain its declared schema and source claims. */
export function evidenceTableDigest(table: Omit<EvidenceTable, "contentDigest">): string {
  return `sha256:${hashCanonical(table)}`
}

/** Preserves the left population, refuses multiplicative right keys, and never treats missing values as zero. */
export function leftJoinEvidenceTables(request: EvidenceTableJoinRequest): EvidenceTableJoinReceipt {
  validateRequest(request)
  const leftKey = request.left.columns.find((column) => column.name === request.keys.leftColumn)!
  const rightKey = request.right.columns.find((column) => column.name === request.keys.rightColumn)!
  if (leftKey.type !== rightKey.type || leftKey.unit !== rightKey.unit) fail("Join key scalar types and units must match exactly; conversion is not implicit.")
  for (const [table, key] of [[request.left, leftKey], [request.right, rightKey]] as const) {
    if (key.type === "number" && table.rows.some((row) => row.cells[key.name]!.value !== null && !Number.isSafeInteger(row.cells[key.name]!.value))) {
      fail("Numeric join keys must be safe integers; use retained string identities for fractional or large keys.")
    }
  }

  const diagnostics: EvidenceTableJoinReceipt["diagnostics"] = []
  const index = new Map<string, EvidenceTable["rows"][number][]>()
  for (const row of request.right.rows) {
    const value = row.cells[rightKey.name]!.value
    if (value === null) continue
    const key = canonical(value)
    const matches = index.get(key) ?? []
    matches.push(row)
    index.set(key, matches)
  }
  for (const rows of index.values()) {
    if (rows.length > 1) diagnostics.push({
      code: "DUPLICATE_RIGHT_KEY", tableId: request.right.id,
      rowIds: rows.map((row) => row.id),
      sourceObservationIds: sortedSources(rows.flatMap((row) => [...row.sourceObservationIds, ...row.cells[rightKey.name]!.sourceObservationIds])),
    })
  }
  if (request.nullKeyPolicy === "reject") {
    for (const [table, key] of [[request.left, leftKey], [request.right, rightKey]] as const) {
      const rows = table.rows.filter((row) => row.cells[key.name]!.value === null)
      if (rows.length) diagnostics.push({
        code: "NULL_KEY_REJECTED", tableId: table.id, rowIds: rows.map((row) => row.id),
        sourceObservationIds: sortedSources(rows.flatMap((row) => [...row.sourceObservationIds, ...row.cells[key.name]!.sourceObservationIds])),
      })
    }
  }
  const columns: EvidenceTableJoinReceipt["columns"] = [
    ...request.left.columns.map((column) => ({ ...column, name: `left.${column.name}`, side: "left" as const, sourceColumn: column.name })),
    ...request.right.columns.map((column) => ({ ...column, name: `right.${column.name}`, side: "right" as const, sourceColumn: column.name })),
  ]
  const rows: EvidenceTableJoinReceipt["rows"] = diagnostics.length ? [] : request.left.rows.map((left) => {
    const key = left.cells[leftKey.name]!.value
    const right = key === null ? undefined : index.get(canonical(key))?.[0]
    const cells = Object.fromEntries([
      ...request.left.columns.map((column) => [`left.${column.name}`, cloneCell(left.cells[column.name]!)]),
      ...request.right.columns.map((column) => [`right.${column.name}`, right
        ? cloneCell(right.cells[column.name]!)
        : { value: null, sourceObservationIds: [], absenceReason: key === null ? "null-left-key-not-matched" : "unmatched-right-key" }]),
    ]) as Record<string, EvidenceCell>
    return {
      leftRowId: left.id, rightRowId: right?.id ?? null,
      match: right ? "MATCHED" as const : key === null ? "NULL_LEFT_KEY" as const : "UNMATCHED" as const,
      cells,
      sourceObservationIds: sortedSources([...request.left.sourceObservationIds, ...request.right.sourceObservationIds, ...left.sourceObservationIds, ...(right?.sourceObservationIds ?? []), ...Object.values(cells).flatMap((cell) => [...cell.sourceObservationIds])]),
    }
  })
  const matchedRows = rows.filter((row) => row.match === "MATCHED").length
  const missingCells = rows.reduce((sum, row) => sum + Object.values(row.cells).filter((cell) => cell.value === null).length, 0)
  const payload: Omit<EvidenceTableJoinReceipt, "contentDigest"> = {
    contract: "transformation.evidence-table.join-receipt.v1", tenantId: request.tenantId, operationId: request.operationId,
    inputDigest: `sha256:${hashCanonical(request)}`, leftTableDigest: request.left.contentDigest, rightTableDigest: request.right.contentDigest,
    method: "typed-many-to-one-left-join", status: diagnostics.length ? "HELD" : "JOINED", columns, rows, diagnostics,
    coverage: {
      isPartial: diagnostics.length > 0 || request.left.partial || request.right.partial || rows.length - matchedRows > 0 || missingCells > 0,
      scope: "supplied-rows-only", leftRows: request.left.rows.length, rightRows: request.right.rows.length,
      matchedRows, unmatchedRows: rows.length - matchedRows, missingCells,
    },
    sourceObservationIds: [...request.inputObservationIds].sort(),
    limitations: [
      "Only the supplied frozen rows are joined; absent rows outside those tables are unknown. No completeness of the physical population is established.",
      "Many-to-one means right non-null keys must be unique. Duplicate right keys or a rejected null key hold the entire join, without row multiplication or selecting an arbitrary match.",
      "Null keys never match each other. Missing cells retain their reason and do not become zero, false or an empty string. Key types and units are never coerced.",
      "Numeric join keys are restricted to safe integers; other numeric identities must be retained as strings to avoid binary64 equality ambiguity.",
      "Source references, table digests and schema preserve declared custody, not independent support of each cell by a source document. This does not authorize an operational action.",
      "This bounded original TypeScript adapter accepts typed frozen exports. It does not execute DataFrames.jl, CSV, SQL, arbitrary Julia functions or provider code.",
    ],
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
  }
  return { ...payload, contentDigest: `sha256:${hashCanonical(payload)}` }
}

function validateRequest(request: EvidenceTableJoinRequest): void {
  exactObject(request, ["contract", "tenantId", "operationId", "inputObservationIds", "left", "right", "keys", "nullKeyPolicy"], "request")
  if (request.contract !== "transformation.evidence-table.join-request.v1") fail("Unsupported table request contract.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("A bounded tenant identifier is required.")
  id(request.operationId)
  sources(request.inputObservationIds, false)
  exactObject(request.keys, ["leftColumn", "rightColumn"], "keys")
  columnName(request.keys.leftColumn); columnName(request.keys.rightColumn)
  if (request.nullKeyPolicy !== "never-match" && request.nullKeyPolicy !== "reject") fail("Null key policy must be explicit.")
  const used = new Set<string>()
  for (const table of [request.left, request.right]) validateTable(table, used)
  if (!request.left.columns.some((column) => column.name === request.keys.leftColumn)
    || !request.right.columns.some((column) => column.name === request.keys.rightColumn)) fail("A declared key column is absent from its table schema.")
  if (request.inputObservationIds.length !== used.size || request.inputObservationIds.some((source) => !used.has(source))) fail("Input lineage must equal the complete table, row and cell source union.")
  if (Buffer.byteLength(canonical(request), "utf8") > 60 * 1024) fail("Table request exceeds the 60 KiB input limit.")
}

function validateTable(table: EvidenceTable, used: Set<string>): void {
  exactObject(table, ["id", "columns", "rows", "partial", "sourceObservationIds", "contentDigest"], "table")
  id(table.id)
  if (typeof table.partial !== "boolean") fail("Table partiality must be explicit.")
  sources(table.sourceObservationIds, false); table.sourceObservationIds.forEach((source) => used.add(source))
  array(table.columns, MAX_COLUMNS, "columns")
  if (!table.columns.length) fail("A table requires at least one declared column.")
  const schema = new Map<string, EvidenceColumn>()
  for (const column of table.columns) {
    exactObject(column, ["name", "type", "unit"], "column")
    columnName(column.name)
    if (schema.has(column.name)) fail("Table column names must be unique.")
    if (!["string", "number", "boolean"].includes(column.type)) fail("Column type must be string, number or boolean.")
    if (column.unit !== null && (typeof column.unit !== "string" || !/^[A-Za-z][A-Za-z0-9_.:/-]{0,63}$/.test(column.unit))) fail("Column unit must be a bounded unit label or null.")
    if (column.type !== "number" && column.unit !== null) fail("Only numeric columns can carry units.")
    schema.set(column.name, column)
  }
  array(table.rows, MAX_ROWS, "rows")
  const rowIds = new Set<string>()
  for (const row of table.rows) {
    exactObject(row, ["id", "cells", "sourceObservationIds"], "row")
    id(row.id)
    if (rowIds.has(row.id)) fail("Row IDs must be unique within each table.")
    rowIds.add(row.id)
    sources(row.sourceObservationIds, false); row.sourceObservationIds.forEach((source) => used.add(source))
    exactObject(row.cells, [...schema.keys()], "row cells")
    for (const [name, column] of schema) {
      const cell = row.cells[name]!
      exactObject(cell, ["value", "sourceObservationIds", "absenceReason"], "cell")
      sources(cell.sourceObservationIds, cell.value === null)
      cell.sourceObservationIds.forEach((source) => used.add(source))
      if (cell.value === null) {
        if (typeof cell.absenceReason !== "string" || cell.absenceReason.trim().length === 0 || cell.absenceReason.length > 256) fail("A missing cell needs a bounded absence reason.")
      } else {
        if (cell.absenceReason !== null || typeof cell.value !== column.type) fail("Observed cell scalar type must match its column and cannot carry an absence reason.")
        if (typeof cell.value === "number" && (!Number.isFinite(cell.value) || Object.is(cell.value, -0))) fail("Numeric cells must be finite; negative zero is rejected rather than normalized silently.")
        if (typeof cell.value === "string" && (cell.value.length > 1_024 || /[\u0000-\u001f\u007f]/.test(cell.value))) fail("String cells must be bounded text without control characters.")
      }
    }
  }
  const { contentDigest, ...body } = table
  if (typeof contentDigest !== "string" || !DIGEST.test(contentDigest) || contentDigest !== evidenceTableDigest(body)) fail("Frozen table content digest does not match its schema, rows and declared lineage.")
}

function cloneCell(cell: EvidenceCell): EvidenceCell {
  return { value: cell.value, sourceObservationIds: [...cell.sourceObservationIds], absenceReason: cell.absenceReason }
}
function sortedSources(values: string[]): string[] { return [...new Set(values)].sort() }
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Expected a bounded identifier.")
}
function columnName(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) || ["constructor", "prototype"].includes(value)) fail("Expected a safe, bounded column name.")
}
function sources(value: unknown, allowEmpty: boolean): asserts value is readonly string[] {
  array(value, 256, "source IDs")
  if ((!allowEmpty && value.length === 0) || new Set(value).size !== value.length) fail("Source identities must be nonempty for observed data and unique.")
  value.forEach(id)
}
function array(value: unknown, maximum: number, label: string): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum || Object.getOwnPropertySymbols(value).length) fail(`${label} must be a bounded JSON array.`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.keys(descriptors).length !== value.length + 1) fail(`${label} cannot be sparse or carry extra fields.`)
  for (let index = 0; index < value.length; index++) {
    const descriptor = descriptors[String(index)]
    if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail(`${label} cannot contain accessors or hidden fields.`)
  }
}
function exactObject(value: unknown, keys: readonly string[], label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${label} must be a plain JSON object.`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.getOwnPropertySymbols(value).length || Object.keys(descriptors).length !== keys.length
    || keys.some((key) => !Object.hasOwn(descriptors, key))
    || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value") || !descriptor.enumerable)) fail(`${label} has missing, extra, hidden or accessor fields.`)
}
function fail(message: string): never { throw new FoundationError("evidence-table-invalid", message) }
