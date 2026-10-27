import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const ACQUISITION_SCIENCE_TRANSFORMATIONS = {
  "science.align-observations": { version: "science.align-observations.v1", entrypoint: "src/scientific/acquisition-science.ts", inputSchema: "science.align-observations.request.v1", outputSchema: "science.align-observations.receipt.v1" },
  "science.replicate-covariance": { version: "science.replicate-covariance.v1", entrypoint: "src/scientific/acquisition-science.ts", inputSchema: "science.replicate-covariance.request.v1", outputSchema: "science.replicate-covariance.receipt.v1" },
} as const

export const ACQUISITION_ABSENCE_REASONS = ["not_measured", "below_detection", "above_range", "withheld", "lost_in_acquisition"] as const
type Value = Record<string, unknown>
type Context = { id: string; subjectId: string; conditions: Value }
type Column = { id: string; property: string; unit: string; frame: string; methodId: string | null; calibration: { status: string; id: string | null } }
type Observation = Value & { id: string; sampleId: string; contextId: string; columnId: string; recordId: string; support: Value | null; uncertainty: Value; partial: boolean; conflictsWith: string[]; value?: number; valueAbsence?: string }
type Cell = { columnId: string; status: string; reasons: string[]; observations: Value[] }
type Row = { sampleId: string; contextId: string; cells: Cell[]; reasons: string[]; complete: boolean; recordId: string | null }

/** Pure bounded request projection, not a second observation store or a canonical admission path. */
export function executeAcquisitionScience(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(ACQUISITION_SCIENCE_TRANSFORMATIONS, id)) fail("Unknown acquisition science operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected acquisition science contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant identity.")
  const input = identities(request.inputObservationIds), data = object(request.data)
  exact(data, ["contexts", "columns", "rowKeys", "observations", "missingPolicy", "rankRelativeTolerance"])
  if (!["refuse-ragged", "complete-cases-explicit"].includes(data.missingPolicy as string)) fail("Complete-case selection must be explicit.")
  const tolerance = finite(data.rankRelativeTolerance); if (!(tolerance >= 1e-12 && tolerance < 0.01)) fail("Rank tolerance must lie in [1e-12,0.01) for this binary64 profile.")
  const contexts = list(data.contexts, 1, 32).map(readContext), columns = list(data.columns, 1, 8).map(readColumn)
  unique(contexts.map((c) => c.id), "context"); unique(columns.map((c) => c.id), "column")
  unique(columns.map((c) => canonical([c.property, c.unit, c.frame, c.methodId, c.calibration])), "scientific column")
  const contextMap = new Map(contexts.map((c) => [c.id, c])), columnMap = new Map(columns.map((c) => [c.id, c]))
  const rowKeys = list(data.rowKeys, 1, 32).map((value) => { const row = object(value); exact(row, ["sampleId", "contextId"]); const sampleId = identity(row.sampleId), contextId = identity(row.contextId); if (!contextMap.has(contextId)) fail("Row context is undeclared."); return { sampleId, contextId } })
  unique(rowKeys.map((row) => canonical([contextMeaning(contextMap.get(row.contextId)!), row.sampleId])), "sample and scientific context")
  const observations = list(data.observations, 1, 256).map(readObservation)
  unique(observations.map((o) => o.id), "source observation")
  const allReferences = [...new Set(observations.flatMap((o) => [o.id, ...o.conflictsWith]))].sort()
  if (canonical(input) !== canonical(allReferences)) fail("Input lineage must exactly equal every supplied observation and conflict, including excluded cells.")
  const rowLookup = new Set(rowKeys.map((row) => canonical([row.sampleId, row.contextId])))
  for (const observation of observations) if (!contextMap.has(observation.contextId) || !columnMap.has(observation.columnId) || !rowLookup.has(canonical([observation.sampleId, observation.contextId]))) fail("Observation refers to an undeclared row, context or column.")
  const conflicting = new Set(observations.flatMap((o) => o.conflictsWith))
  const rows: Row[] = rowKeys.map((row) => {
    const context = contextMap.get(row.contextId)!, reasons: string[] = []
    if (Object.keys(context.conditions).length === 0 || Object.values(context.conditions).some((value) => value === null)) reasons.push("CONDITION_SUPPORT_UNESTABLISHED")
    const cells = columns.map((column): Cell => {
      const matched = observations.filter((o) => o.sampleId === row.sampleId && o.contextId === row.contextId && o.columnId === column.id), cellReasons: string[] = []
      if (!matched.length) cellReasons.push("OBSERVATION_NOT_SUPPLIED")
      if (matched.length > 1) cellReasons.push("CONFLICTING_VALUE_FOR_A_RUN")
      if (column.methodId === null) cellReasons.push("MEASUREMENT_METHOD_UNESTABLISHED")
      if (column.calibration.status === "unknown") cellReasons.push("CALIBRATION_CONTEXT_UNESTABLISHED")
      for (const observation of matched) {
        if (observation.valueAbsence !== undefined) cellReasons.push(`VALUE_ABSENT:${observation.valueAbsence}`)
        if (observation.partial) cellReasons.push("SOURCE_DECLARED_PARTIAL")
        if (observation.conflictsWith.length || conflicting.has(observation.id)) cellReasons.push("SOURCE_DECLARED_CONFLICTS")
        if (observation.support === null) cellReasons.push("OBSERVATION_SUPPORT_UNESTABLISHED")
        if (observation.uncertainty.calibrationId !== null && column.calibration.status === "declared" && observation.uncertainty.calibrationId !== column.calibration.id) cellReasons.push("UNCERTAINTY_CALIBRATION_CONTEXT_MISMATCH")
      }
      return { columnId: column.id, status: matched.length === 0 ? "UNAVAILABLE" : cellReasons.length ? "PARTIAL" : "ALIGNED", reasons: [...new Set(cellReasons)], observations: matched.map(({ sampleId: _sample, contextId: _context, columnId: _column, ...retained }) => { void _sample; void _context; void _column; return retained }) }
    })
    for (const cell of cells) reasons.push(...cell.reasons.map((reason) => `${cell.columnId}:${reason}`))
    const paired = observations.filter((o) => o.sampleId === row.sampleId && o.contextId === row.contextId)
    const records = new Set(paired.map((o) => o.recordId)), supports = new Set(paired.map((o) => canonical(o.support)))
    if (records.size > 1) reasons.push("AMBIGUOUS_RUN_IDENTITY")
    if (supports.size > 1) reasons.push("MISMATCHED_WITHIN_RUN_SUPPORT")
    return { ...row, cells, reasons, complete: reasons.length === 0, recordId: records.size === 1 ? [...records][0] : null }
  })
  // Naming one acquisition record twice cannot create two replicate draws.
  const recordOwners = new Map<string, Row[]>()
  for (const row of rows) if (row.recordId !== null) recordOwners.set(row.recordId, [...recordOwners.get(row.recordId) ?? [], row])
  for (const owned of recordOwners.values()) if (owned.length > 1) for (const row of owned) { row.reasons.push("RECORD_REUSED_ACROSS_SAMPLES"); row.complete = false }
  const base = { contexts, columns, rows, contextDiagnostics: contextDiagnostics(rows, contexts), valueAbsenceReasons: ACQUISITION_ABSENCE_REASONS, structurallyUnprovidedCell: "OBSERVATION_NOT_SUPPLIED", valuesImputed: false, unitsConverted: false, contextInferred: false }
  const groups = id === "science.replicate-covariance" ? covarianceGroups(rows, contexts, columns, data.missingPolicy as string, tolerance) : null
  const partial = rows.some((row) => !row.complete) || groups !== null && groups.some((group) => group.status !== "COMPUTED")
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: allReferences,
    status: partial ? "PARTIAL" : "COMPUTED", partial, result: { ...base, groups },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["A bounded declared projection over retained observation references; no source lookup, source truth, calibration verification, canonical admission or physical execution is established.", "Empirical covariance describes paired complete replicate dispersion under exactly declared context. It is not measurement-error covariance, covariance of a mean, independent draws, stationarity or a pooled population parameter.", "Random and systematic uncertainty magnitudes, methods and calibration references remain separate source declarations. No total uncertainty, independence, error subtraction, unit conversion or statistical imputation is inferred."],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function covarianceGroups(rows: Row[], contexts: Context[], columns: Column[], policy: string, tolerance: number): Value[] {
  const map = new Map<string, { contexts: Context[]; rows: Row[] }>()
  for (const context of contexts) {
    const key = contextMeaning(context), group = map.get(key) ?? { contexts: [], rows: [] }
    group.contexts.push(context); group.rows.push(...rows.filter((row) => row.contextId === context.id)); map.set(key, group)
  }
  return [...map.values()].map((group) => {
    const included = group.rows.filter((row) => row.complete), excluded = group.rows.filter((row) => !row.complete), reasons: string[] = []
    if (excluded.length) reasons.push(policy === "refuse-ragged" ? "RAGGED_REPLICATE_SET_REFUSED" : "EXPLICIT_COMPLETE_CASE_SUBSET")
    if (included.length < 2) reasons.push("TOO_FEW_RUNS_FOR_A_COVARIANCE")
    let estimate: Value | null = null
    if (included.length >= 2 && (policy === "complete-cases-explicit" || excluded.length === 0)) {
      const values = included.map((row) => row.cells.map((cell) => cell.observations[0].value as number)), n = values.length
      // Center before summation so a large shared offset does not erase small scatter.
      const anchor = values[0], shifts = values.map((row) => row.map((x, j) => x - anchor[j])), shiftMeans = columns.map((_, j) => sum(shifts.map((row) => row[j])) / n)
      const centered = shifts.map((row) => row.map((x, j) => x - shiftMeans[j])), means = anchor.map((x, j) => x + shiftMeans[j])
      const covariance = columns.map((_, i) => columns.map((__, j) => quotient(sum(centered.map((row) => product(row[i], row[j]))), n - 1)))
      const correlation = covariance.map((row, i) => row.map((value, j) => {
        if (covariance[i][i] === 0 || covariance[j][j] === 0) return null
        if (i === j) return 1
        const r = quotient(quotient(value, Math.sqrt(covariance[i][i])), Math.sqrt(covariance[j][j]))
        if (Math.abs(r) > 1) { reasons.push("CORRELATION_ROUNDOFF_OUTSIDE_DOMAIN"); return null }
        return r
      }))
      const rank = centeredRank(centered, tolerance)
      if (covariance.some((row, i) => row[i] === 0)) reasons.push("DEGENERATE_VARIABLE")
      if (columns.length === 1) reasons.push("ONLY_SELF_CORRELATION_AVAILABLE")
      if (rank < columns.length) reasons.push("RANK_DEFICIENT_REPLICATE_DISPERSION")
      estimate = { n, degreesOfFreedom: n - 1, normalization: "unbiased-sample-n-minus-one", means, covariance, correlation, covarianceUnits: columns.map((left) => columns.map((right) => `${left.unit}*${right.unit}`)), quantityOrder: columns.map((column) => column.id), centeredSampleRank: rank, rankTheoreticalUpperBound: Math.min(n - 1, columns.length), rankRelativeTolerance: tolerance, rankBasis: "column-max-absolute-centered-scale-two-pass-pivoted-gram-schmidt", positiveDefinitenessEstablished: false, measurementErrorCovarianceEstablished: false, covarianceOfMeanEstablished: false, independentReplicatesEstablished: false, stationarityEstablished: false }
    }
    return { contextIds: group.contexts.map((context) => context.id), subjectId: group.contexts[0].subjectId, conditions: group.contexts[0].conditions, status: estimate === null ? "UNKNOWN" : reasons.length ? "PARTIAL" : "COMPUTED", reasons: [...new Set(reasons)], missingPolicy: policy, eligibleSampleIds: included.map((row) => row.sampleId), includedSampleIds: estimate === null ? [] : included.map((row) => row.sampleId), includedObservationIds: estimate === null ? [] : included.flatMap((row) => row.cells.flatMap((cell) => cell.observations.map((observation) => observation.id))), excludedRows: excluded.map((row) => ({ sampleId: row.sampleId, contextId: row.contextId, reasons: row.reasons, observationIds: row.cells.flatMap((cell) => cell.observations.map((observation) => observation.id)) })), estimate }
  })
}

function centeredRank(rows: number[][], tolerance: number): number {
  const vectors = rows[0].map((_, j) => { const scale = Math.max(...rows.map((row) => Math.abs(row[j]))); return rows.map((row) => scale === 0 ? 0 : row[j] / scale) })
  const largest = Math.max(...vectors.map((v) => Math.hypot(...v))), basis: number[][] = []
  while (vectors.length && basis.length < rows.length - 1) {
    vectors.sort((a, b) => Math.hypot(...b) - Math.hypot(...a))
    const v = vectors.shift()!, norm = Math.hypot(...v)
    if (norm <= tolerance * largest) break
    const q = v.map((x) => x / norm); basis.push(q)
    for (const other of vectors) for (let pass = 0; pass < 2; pass++) { const projection = other.reduce((s, x, i) => s + x * q[i], 0); for (let i = 0; i < other.length; i++) other[i] -= projection * q[i] }
  }
  return basis.length
}
function contextDiagnostics(rows: Row[], contexts: Context[]): Value[] {
  const diagnostic: Value[] = [], contextMap = new Map(contexts.map((context) => [context.id, context]))
  for (const key of new Set(contexts.flatMap((context) => Object.keys(context.conditions)))) {
    const buckets = new Map<string, Row[]>()
    for (const row of rows) {
      const context = contextMap.get(row.contextId)!
      if (!Object.hasOwn(context.conditions, key) || row.recordId === null) continue
      const rest = Object.fromEntries(Object.entries(context.conditions).filter(([name]) => name !== key)), bucket = canonical([context.subjectId, rest])
      buckets.set(bucket, [...buckets.get(bucket) ?? [], row])
    }
    for (const bucket of buckets.values()) if (bucket.length > 1 && new Set(bucket.map((row) => row.recordId)).size === bucket.length && new Set(bucket.map((row) => canonical(contextMap.get(row.contextId)!.conditions[key]))).size === bucket.length) diagnostic.push({ reason: "EVERY_RUN_DIFFERS_IN", condition: key, sampleIds: bucket.map((row) => row.sampleId), contextIds: [...new Set(bucket.map((row) => row.contextId))], interpretation: "Either a genuine changing condition or an acquisition locator entered context; no pooling or diagnosis is inferred." })
  }
  return diagnostic
}
function readContext(value: unknown): Context {
  const c = object(value); exact(c, ["id", "subjectId", "conditions"])
  const conditions = object(c.conditions); if (Object.keys(conditions).length > 8) fail("At most eight explicit context conditions.")
  for (const [key, value] of Object.entries(conditions)) { identity(key); if (["sampleId", "sample_id", "property", "value", "valueAbsence", "value_absence", "recordId", "columnId", "row_index", "position"].includes(key)) fail("A context condition cannot shadow an acquisition or quantity identity."); if (typeof value === "number") finite(value); else if (typeof value === "string") text(value, 128); else if (value !== null && typeof value !== "boolean") fail("Context condition values must be explicit scalar declarations.") }
  return { id: identity(c.id), subjectId: identity(c.subjectId), conditions }
}
function readColumn(value: unknown): Column {
  const c = object(value); exact(c, ["id", "property", "unit", "frame", "methodId", "calibration"])
  const calibration = object(c.calibration); exact(calibration, ["status", "id"])
  if (!["declared", "not_applicable", "unknown"].includes(calibration.status as string) || (calibration.status === "declared") !== (calibration.id !== null)) fail("Calibration identity requires a declared, not_applicable or unknown status.")
  if (calibration.id !== null) identity(calibration.id)
  return { id: identity(c.id), property: identity(c.property), unit: text(c.unit, 64), frame: identity(c.frame), methodId: c.methodId === null ? null : identity(c.methodId), calibration: calibration as Column["calibration"] }
}
function readObservation(value: unknown): Observation {
  const o = object(value), hasValue = Object.hasOwn(o, "value"), hasAbsence = Object.hasOwn(o, "valueAbsence")
  if (hasValue === hasAbsence) fail("A cell must carry either a finite value or a structural source absence reason, never both.")
  exact(o, ["id", "sampleId", "contextId", "columnId", "recordId", "support", "uncertainty", "partial", "conflictsWith", hasValue ? "value" : "valueAbsence"])
  for (const key of ["id", "sampleId", "contextId", "columnId", "recordId"]) identity(o[key])
  if (hasValue) finite(o.value); else if (!ACQUISITION_ABSENCE_REASONS.includes(o.valueAbsence as typeof ACQUISITION_ABSENCE_REASONS[number])) fail("Unknown source absence taxonomy.")
  if (typeof o.partial !== "boolean") fail("Source partiality must be explicit.")
  const conflicts = identities(o.conflictsWith, true); if (conflicts.includes(o.id as string)) fail("Self-conflicting source identity.")
  if (o.support !== null) { const s = object(o.support); exact(s, ["clock", "start", "end", "convention"]); identity(s.clock); const start = finite(s.start), end = finite(s.end); if (!(s.convention === "point" && start === end || s.convention === "half-open" && start < end)) fail("Observation support must be an exact point or a nonempty half-open interval.") }
  const u = object(o.uncertainty); exact(u, ["kind", "randomStd", "systematicStd", "method", "calibrationId"])
  if (!["stated", "estimated", "propagated", "absent"].includes(u.kind as string)) fail("Unknown source uncertainty kind.")
  for (const component of [u.randomStd, u.systematicStd]) if (component !== null && finite(component) < 0) fail("Uncertainty components are nonnegative magnitudes.")
  if ((u.kind === "absent") !== (u.randomStd === null && u.systematicStd === null)) fail("Absent uncertainty and known component magnitudes must remain distinct.")
  if (u.method !== null) identity(u.method); if (u.calibrationId !== null) identity(u.calibrationId)
  return { ...o, conflictsWith: conflicts } as Observation
}
function contextMeaning(context: Context): string { return canonical({ subjectId: context.subjectId, conditions: context.conditions }) }
function unique(items: string[], kind: string): void { if (new Set(items).size !== items.length) fail(`Duplicate ${kind} identity.`) }
function object(value: unknown): Value { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain JSON object required."); return value as Value }
function exact(value: Value, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing scientific contract field.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Scientific array exceeds dimension bounds."); return value }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12) fail("Finite bounded scientific quantity required; no sentinel or coercion."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Stable typed scientific identity required."); return value }
function text(value: unknown, max: number): string { if (typeof value !== "string" || value.trim().length === 0 || value.length > max) fail("Explicit bounded unit or condition text required."); return value }
function identities(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 512).map(identity); unique(ids, "source reference"); return ids.sort() }
function sum(values: number[]): number { let result = 0, correction = 0; for (const value of values) { const y = value - correction, next = result + y; correction = (next - result) - y; result = next } if (!Number.isFinite(result)) fail("Scientific sum overflow."); return result }
function product(a: number, b: number): number { const p = a * b; if (!Number.isFinite(p) || a !== 0 && b !== 0 && p === 0) fail("Nonzero scatter product underflow/overflow; no zero-dispersion substitute."); return p }
function quotient(a: number, b: number): number { const q = a / b; if (!Number.isFinite(q) || a !== 0 && q === 0) fail("Scatter quotient underflow/overflow."); return q }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("acquisition-science-invalid", message) }
function inspect(value: unknown): void {
  let nodes = 0; const seen = new Set<object>(), tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (x: unknown, depth: number) => {
    if (++nodes > 4096 || depth > 32) fail("Scientific JSON exceeds node/depth bounds.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite JSON sentinel."); return }
    if (typeof x === "string") { if (x.length > 2048) fail("Oversized scientific text."); return }
    if (!x || typeof x !== "object" || seen.has(x)) fail("Only finite acyclic JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("Accessor/symbol input is not scientific JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense plain arrays with the standard prototype required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Plain enumerable scientific objects required.")
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("Unsafe scientific JSON key.")
      if (key === "tenantId" && descriptor.value !== tenant) fail("Nested scientific tenant mismatch.")
      if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Nested authority grant prohibited.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished"].includes(key) && descriptor.value !== false) fail("Nested authority grant prohibited.")
    }
    seen.add(x); for (const child of Object.values(x)) visit(child, depth + 1); seen.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Scientific JSON exceeds58KiB.")
}
