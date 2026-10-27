import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const DOMAIN_TRANSFORMATIONS = {
  "control.lyapunov-verdict": { version: "1.0.0", entrypoint: "src/scientific/domain-instrumentation.ts", inputSchema: "control.lyapunov-verdict.request.v1", outputSchema: "control.lyapunov-verdict.receipt.v1" },
  "facility.bim-disposition": { version: "1.0.0", entrypoint: "src/scientific/domain-instrumentation.ts", inputSchema: "facility.bim-disposition.request.v1", outputSchema: "facility.bim-disposition.receipt.v1" },
  "retrieval.retained-candidate-rank": { version: "1.0.0", entrypoint: "src/scientific/domain-instrumentation.ts", inputSchema: "retrieval.retained-candidate-rank.request.v1", outputSchema: "retrieval.retained-candidate-rank.receipt.v1" },
  "workload.yield-budget": { version: "1.0.0", entrypoint: "src/scientific/domain-instrumentation.ts", inputSchema: "workload.yield-budget.request.v1", outputSchema: "workload.yield-budget.receipt.v1" },
} as const

type Base = { contract: string; tenantId: string; assessmentId: string; inputObservationIds: string[] }
type Sources = { sourceObservationIds: string[] }
type Interval = { lower: number; upper: number }
type Resources = { tokens: number; computeMillis: number }
export type LyapunovVerdictRequest = Base & {
  contract: "control.lyapunov-verdict.request.v1"
  mode: "continuous" | "discrete"
  minimumDecrease: number
  model: Sources & { A: number[][] | null; P: number[][] | null; modelDigest: string | null; frame: string | null; partial: boolean; conflictsWith: string[] }
}
export type BimDispositionRequest = Base & {
  contract: "facility.bim-disposition.request.v1"; asOf: string; maximumAgeSeconds: number; toleranceM: number
  target: Sources & { facilityId: string; entityId: string; quantityId: string; revisionDigest: string; frame: string; unit: "m"; value: Interval }
  evidence: (Sources & { id: string; facilityId: string; entityId: string; quantityId: string; revisionDigest: string | null; frame: string | null; unit: "m"; value: Interval | null; observedAt: string | null; partial: boolean; conflictsWith: string[] })[]
}
export type RetainedCandidateRankRequest = Base & {
  contract: "retrieval.retained-candidate-rank.request.v1"
  query: Sources & { entityId: string; kind: string; terms: string[]; minimumTermMatches: number; asOf: string; maximumAgeSeconds: number; limit: number }
  candidates: (Sources & { id: string; entityId: string; kind: string; contentDigest: string | null; recordedAt: string | null; terms: string[]; partial: boolean; conflictsWith: string[] })[]
}
export type YieldBudgetRequest = Base & {
  contract: "workload.yield-budget.request.v1"
  budget: Sources & { caps: Resources; previouslySpent: Resources; previouslyReserved: Resources }
  proposals: (Sources & { id: string; declaredYield: number | null; requested: Resources | null; actual: Resources | null; partial: boolean })[]
}
export type DomainInstrumentationRequest = LyapunovVerdictRequest | BimDispositionRequest | RetainedCandidateRankRequest | YieldBudgetRequest
export type DomainInstrumentationReceipt = {
  contract: string; tenantId: string; assessmentId: string; inputDigest: string; sourceObservationIds: string[]
  standing: "UNADMITTED"; authoritative: false; sourceLinkage: "DECLARED_REFERENCES"; measurementSupportEstablished: false; executionAuthorized: false
  result: Record<string, unknown>; limitations: string[]; contentDigest: string
}

/** Original bounded local instruments. Declarations are evaluated; no provider, controller or ledger is invoked. */
export function executeDomainInstrumentation(id: string, payload: unknown): DomainInstrumentationReceipt {
  if (!Object.hasOwn(DOMAIN_TRANSFORMATIONS, id)) fail("Unsupported domain instrumentation operation.")
  const spec = DOMAIN_TRANSFORMATIONS[id as keyof typeof DOMAIN_TRANSFORMATIONS]
  snapshot(payload)
  const request = record(payload)
  textId(request.tenantId); textId(request.assessmentId)
  if (request.contract !== spec.inputSchema) fail("The exact operation request contract is required.")
  refs(request.inputObservationIds)
  const nested = new Set<string>()
  let result: Record<string, unknown>, limitations: string[]
  if (id === "control.lyapunov-verdict") {
    keys(request, [...BASE, "mode", "minimumDecrease", "model"])
    result = lyapunov(request as LyapunovVerdictRequest, nested)
    limitations = ["Only the supplied constant linear A and quadratic P in the declared coordinates are assessed. No nonlinear, uncertain, parameter-varying or physical plant is qualified.", "A sufficient strictly diagonally dominant matrix test is used after scale normalization. Failure or numerical inconclusiveness is not proof of instability. No Lyapunov equation solver, controller or actuator runs."]
  } else if (id === "facility.bim-disposition") {
    keys(request, [...BASE, "asOf", "maximumAgeSeconds", "toleranceM", "target", "evidence"])
    result = bim(request as BimDispositionRequest, nested)
    limitations = ["Scalar metre intervals are compared only after declared identity, model revision, frame and freshness checks. No IFC parsing, point-cloud registration, probabilistic belief update, geometry clearance or as-built acceptance is performed.", "Intervals, timestamps and conflicts are caller declarations. A within-tolerance result creates no facility, construction or operational approval."]
  } else if (id === "retrieval.retained-candidate-rank") {
    keys(request, [...BASE, "query", "candidates"])
    result = retrieval(request as RetainedCandidateRankRequest, nested)
    limitations = ["This is exact local metadata filtering and normalized term matching over the supplied bounded candidate list. It is not semantic retrieval, embedding evaluation, graph inference, remote search or source admission.", "Content digests and observation IDs are declared references; their possession, authenticity and execution provenance are not verified by this method."]
  } else {
    keys(request, [...BASE, "budget", "proposals"])
    result = workload(request as YieldBudgetRequest, nested)
    limitations = ["A deterministic greedy order by declared yield plans integer token and compute-millisecond caps separately. It is not an optimal allocation, semantic yield measurement, financial settlement or billing reconciliation.", "Actual usage is caller-declared and may be incomplete. No reservation capability, durable spend, refund, job execution or live budget mutation is created. Existing workload and freight settlement authorities remain controlling."]
  }
  const all = sorted(request.inputObservationIds as string[])
  if (canonical(all) !== canonical([...nested].sort())) fail("inputObservationIds must equal the union of nested source and conflict references.")
  const body = { contract: spec.outputSchema, tenantId: request.tenantId as string, assessmentId: request.assessmentId as string,
    inputDigest: digest(request), sourceObservationIds: all, standing: "UNADMITTED" as const, authoritative: false as const,
    sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const,
    result, limitations }
  return { ...body, contentDigest: digest(body) }
}

const BASE = ["contract", "tenantId", "assessmentId", "inputObservationIds"]
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/
function fail(message: string): never { throw new FoundationError("domain-instrumentation", message) }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("A plain JSON object is required.")
  return value as Record<string, unknown>
}
function keys(value: unknown, expected: string[]): void {
  const actual = Object.keys(record(value)).sort()
  if (canonical(actual) !== canonical([...expected].sort())) fail("Unexpected or missing contract properties.")
}
function textId(value: unknown): asserts value is string { if (typeof value !== "string" || !ID.test(value)) fail("A bounded identifier is required.") }
function number(value: unknown, min = -1e12, max = 1e12): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("A finite number within the declared bound is required.") }
function integer(value: unknown, min = 0, max = 1e9): asserts value is number { number(value, min, max); if (!Number.isSafeInteger(value)) fail("An exact bounded integer is required.") }
function bool(value: unknown): asserts value is boolean { if (typeof value !== "boolean") fail("A boolean is required.") }
function array(value: unknown, max = 32, min = 0): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array length exceeds contract bounds.") }
function refs(value: unknown): asserts value is string[] {
  array(value, 128, 1); value.forEach(textId)
  if (new Set(value).size !== value.length) fail("Duplicate observation references are not accepted.")
}
function sources(value: Sources, union: Set<string>): void { refs(value.sourceObservationIds); value.sourceObservationIds.forEach((item) => union.add(item)) }
function conflicts(value: unknown, union: Set<string>): asserts value is string[] { array(value); value.forEach(textId); if (new Set(value).size !== value.length) fail("Duplicate conflict references."); value.forEach((item) => union.add(item as string)) }
function sorted(values: string[]): string[] { return [...values].sort() }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function compareText(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function checksum(value: unknown): asserts value is string { if (typeof value !== "string" || !DIGEST.test(value)) fail("A sha256 content digest is required.") }
function instant(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("A millisecond UTC instant is required.")
  const ms = Date.parse(value); if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) fail("Invalid UTC calendar instant.")
  return ms
}
function interval(value: unknown): asserts value is Interval { keys(value, ["lower", "upper"]); const row = value as Interval; number(row.lower); number(row.upper); if (row.lower > row.upper) fail("Interval bounds are reversed.") }
function resource(value: unknown): asserts value is Resources { keys(value, ["tokens", "computeMillis"]); const row = value as Resources; integer(row.tokens); integer(row.computeMillis) }
function snapshot(value: unknown): void {
  const pending = [{ value, depth: 0 }], seen = new Set<object>(); let nodes = 0, bytes = 0
  while (pending.length) {
    const current = pending.pop()!; nodes++
    if (nodes > 3072 || current.depth > 24) fail("Input structural complexity exceeds the instrument budget.")
    const item = current.value
    if (item === null || typeof item === "boolean") { bytes += 5; continue }
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Non-finite input."); bytes += 24; continue }
    if (typeof item === "string") { bytes += Buffer.byteLength(item, "utf8") * 6 + 2 }
    else if (typeof item === "object") {
      if (seen.has(item)) fail("Repeated object identities and cycles are outside the JSON contract.")
      seen.add(item)
      if (Array.isArray(item)) {
        if (item.length > 128) fail("Array exceeds the instrument budget.")
        if (Object.getOwnPropertySymbols(item).length) fail("Array symbols are not JSON.")
        const descriptors = Object.getOwnPropertyDescriptors(item)
        if (Object.keys(descriptors).length !== item.length + 1) fail("Sparse or extended arrays are outside the JSON contract.")
        for (let i = 0; i < item.length; i++) {
          const descriptor = descriptors[String(i)]
          if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail("Array accessors are not JSON.")
          pending.push({ value: descriptor.value, depth: current.depth + 1 })
        }
      } else {
        record(item)
        const descriptors = Object.getOwnPropertyDescriptors(item)
        if (Object.keys(descriptors).length > 32 || Object.getOwnPropertySymbols(item).length) fail("Object exceeds the instrument JSON contract.")
        for (const [key, descriptor] of Object.entries(descriptors)) {
          if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail("Accessors and non-enumerable fields are not JSON.")
          bytes += Buffer.byteLength(key, "utf8") * 6 + 4
          pending.push({ value: descriptor.value, depth: current.depth + 1 })
        }
      }
    } else fail("Only plain finite JSON values are accepted.")
    if (bytes > 58 * 1024) fail("Input exceeds the bounded byte budget.")
  }
}

function lyapunov(request: LyapunovVerdictRequest, union: Set<string>): Record<string, unknown> {
  if (!["continuous", "discrete"].includes(request.mode)) fail("Unsupported time domain.")
  number(request.minimumDecrease, 0)
  const m = request.model
  keys(m, ["A", "P", "modelDigest", "frame", "partial", "conflictsWith", "sourceObservationIds"])
  sources(m, union); bool(m.partial); conflicts(m.conflictsWith, union)
  if (m.modelDigest !== null) checksum(m.modelDigest)
  if (m.frame !== null) textId(m.frame)
  for (const matrix of [m.A, m.P]) if (matrix !== null) {
    array(matrix, 8, 1)
    matrix.forEach((row) => { array(row, matrix.length, matrix.length); row.forEach((cell) => number(cell, -1e6, 1e6)) })
  }
  if (m.A !== null && m.P !== null && m.A.length !== m.P.length) fail("A and P dimensions must agree.")
  const reasons: string[] = []
  if (m.partial) reasons.push("partial-model")
  if (m.conflictsWith.length) reasons.push("unresolved-model-conflicts")
  if (m.modelDigest === null || m.frame === null) reasons.push("missing-model-binding")
  if (m.A === null || m.P === null) return { status: "UNKNOWN", mode: request.mode, decreaseMatrix: null, reasons: [...reasons, "missing-A-or-P"], controllerSafetyEstablished: false }
  const A = m.A, P = m.P, n = A.length
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (P[i][j] !== P[j][i]) fail("P must be exactly symmetric; no repair is applied.")
  // Bounded products retain a conservative formation-error scale including cancellation terms.
  let formationMagnitude = 0
  const Q = A.map((_, i) => A.map((__, j) => {
    let value = request.mode === "discrete" ? P[i][j] : 0
    let magnitude = Math.abs(value)
    for (let k = 0; k < n; k++) {
      if (request.mode === "continuous") {
        const left = A[k][i] * P[k][j], right = P[i][k] * A[k][j]
        value -= left + right; magnitude += Math.abs(left) + Math.abs(right)
      } else for (let l = 0; l < n; l++) {
        const term = A[k][i] * P[k][l] * A[l][j]
        value -= term; magnitude += Math.abs(term)
      }
    }
    formationMagnitude = Math.max(formationMagnitude, magnitude)
    return value
  }))
  const pScale = Math.max(...P.flat().map(Math.abs)), qScale = Math.max(formationMagnitude, request.minimumDecrease)
  const pBound = positiveLowerBound(P, pScale, 128 * n * Number.EPSILON)
  const shifted = Q.map((row, i) => row.map((value, j) => value - (i === j ? request.minimumDecrease : 0)))
  const qBound = positiveLowerBound(shifted, qScale, 256 * n * n * Number.EPSILON)
  if (pBound === null) reasons.push("positive-P-not-established-by-sufficient-test")
  if (qBound === null) reasons.push("strict-decrease-margin-not-established-by-sufficient-test")
  return { status: reasons.length ? "NOT_ESTABLISHED" : "CONDITIONAL_DECREASE", mode: request.mode, decreaseMatrix: Q,
    minimumDecrease: request.minimumDecrease, sufficientTest: "scale-normalized-strict-diagonal-dominance", pLowerBound: pBound,
    decreaseAboveMarginLowerBound: qBound, formationMagnitude, reasons, controllerSafetyEstablished: false }
}

// Gershgorin gives a sufficient eigenvalue lower bound. No failed test is labelled instability.
function positiveLowerBound(matrix: number[][], scale: number, relativeRoundoff: number): number | null {
  // Relative binary64 error bounds require a normal formation scale; subnormal arithmetic is held.
  if (!(scale >= 2 ** -1022) || !Number.isFinite(scale)) return null
  let bound = Infinity
  for (let i = 0; i < matrix.length; i++) {
    let radius = 0
    for (let j = 0; j < matrix.length; j++) if (j !== i) {
      // Include the larger of either transpose entry; no symmetry repair hides arithmetic error.
      radius += Math.max(Math.abs(matrix[i][j]), Math.abs(matrix[j][i])) / scale
    }
    bound = Math.min(bound, matrix[i][i] / scale - radius)
  }
  const guarded = bound - relativeRoundoff
  const lower = guarded * scale
  return guarded > 0 && lower > 0 && Number.isFinite(lower) ? lower : null
}

function bim(request: BimDispositionRequest, union: Set<string>): Record<string, unknown> {
  const asOf = instant(request.asOf); number(request.maximumAgeSeconds, 0, 31_536_000); number(request.toleranceM, 0, 1e6)
  const t = request.target
  keys(t, ["facilityId", "entityId", "quantityId", "revisionDigest", "frame", "unit", "value", "sourceObservationIds"])
  for (const value of [t.facilityId, t.entityId, t.quantityId, t.frame]) textId(value)
  checksum(t.revisionDigest); interval(t.value); sources(t, union)
  if (t.unit !== "m") fail("Only metre length intervals are supported.")
  array(request.evidence, 32)
  const ids = new Set<string>()
  const rows = request.evidence.map((e) => {
    keys(e, ["id", "facilityId", "entityId", "quantityId", "revisionDigest", "frame", "unit", "value", "observedAt", "partial", "conflictsWith", "sourceObservationIds"])
    for (const value of [e.id, e.facilityId, e.entityId, e.quantityId]) textId(value)
    if (ids.has(e.id)) fail("Duplicate evidence IDs."); ids.add(e.id)
    sources(e, union); conflicts(e.conflictsWith, union); bool(e.partial)
    if (e.revisionDigest !== null) checksum(e.revisionDigest)
    if (e.frame !== null) textId(e.frame)
    if (e.unit !== "m") fail("Unit conversion requires a separate contract.")
    if (e.value !== null) interval(e.value)
    const observed = e.observedAt === null ? null : instant(e.observedAt)
    const reasons: string[] = []
    for (const key of ["facilityId", "entityId", "quantityId", "revisionDigest", "frame"] as const) if (e[key] !== t[key]) reasons.push(`${key}-mismatch-or-unknown`)
    if (observed === null) reasons.push("observation-time-unknown")
    else if (observed > asOf || asOf - observed > request.maximumAgeSeconds * 1000) reasons.push("observation-stale-or-future")
    if (e.partial) reasons.push("partial-evidence")
    if (e.conflictsWith.length) reasons.push("unresolved-conflicts")
    if (e.value === null) reasons.push("measurement-interval-missing")
    let status = "HELD"
    if (!reasons.length && e.value !== null) {
      const lower = t.value.lower - request.toleranceM, upper = t.value.upper + request.toleranceM
      const guard = 8 * Number.EPSILON * Math.max(Math.abs(t.value.lower), Math.abs(t.value.upper), Math.abs(e.value.lower), Math.abs(e.value.upper), request.toleranceM)
      const insideTarget = e.value.lower >= t.value.lower && e.value.upper <= t.value.upper
      if (insideTarget || e.value.lower >= lower + guard && e.value.upper <= upper - guard) status = "WITHIN_DECLARED_TOLERANCE"
      else if (e.value.upper < lower - guard || e.value.lower > upper + guard) status = "OUTSIDE_DECLARED_TOLERANCE"
      else reasons.push("measurement-interval-straddles-tolerance")
    }
    return { id: e.id, status, reasons, sourceObservationIds: sorted(e.sourceObservationIds), accepted: false }
  })
  return { evidence: rows, targetRevisionDigest: t.revisionDigest, coverage: "supplied-scalar-evidence-only", facilityAcceptanceEstablished: false }
}

function terms(value: unknown): asserts value is string[] {
  array(value, 16)
  for (const term of value) if (typeof term !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(term)) fail("Terms must be bounded exact lexical tokens.")
  if (new Set((value as string[]).map((term) => term.toLowerCase())).size !== value.length) fail("Normalized duplicate terms.")
}
function retrieval(request: RetainedCandidateRankRequest, union: Set<string>): Record<string, unknown> {
  const q = request.query
  keys(q, ["entityId", "kind", "terms", "minimumTermMatches", "asOf", "maximumAgeSeconds", "limit", "sourceObservationIds"])
  textId(q.entityId); textId(q.kind); terms(q.terms); integer(q.minimumTermMatches, 0, q.terms.length); integer(q.limit, 1, 32)
  const at = instant(q.asOf); number(q.maximumAgeSeconds, 0, 31_536_000); sources(q, union)
  array(request.candidates, 32); const ids = new Set<string>()
  const rows = request.candidates.map((c) => {
    keys(c, ["id", "entityId", "kind", "contentDigest", "recordedAt", "terms", "partial", "conflictsWith", "sourceObservationIds"])
    for (const value of [c.id, c.entityId, c.kind]) textId(value)
    if (ids.has(c.id)) fail("Duplicate candidate IDs."); ids.add(c.id)
    if (c.contentDigest !== null) checksum(c.contentDigest)
    terms(c.terms); bool(c.partial); sources(c, union); conflicts(c.conflictsWith, union)
    const time = c.recordedAt === null ? null : instant(c.recordedAt)
    const normalized = new Set(c.terms.map((term) => term.toLowerCase()))
    const matches = q.terms.filter((term) => normalized.has(term.toLowerCase())).length
    const reasons: string[] = []
    if (c.entityId !== q.entityId || c.kind !== q.kind) reasons.push("entity-or-kind-mismatch")
    if (matches < q.minimumTermMatches) reasons.push("insufficient-exact-term-matches")
    if (time === null || c.contentDigest === null) reasons.push("missing-content-or-time-binding")
    else if (time > at || at - time > q.maximumAgeSeconds * 1000) reasons.push("stale-or-future-record")
    if (c.partial) reasons.push("partial-candidate")
    if (c.conflictsWith.length) reasons.push("unresolved-conflicts")
    return { id: c.id, status: reasons.length ? "HELD" : "ELIGIBLE", termMatches: matches, termScore: q.terms.length ? matches / q.terms.length : null,
      recordedAt: c.recordedAt, contentDigest: c.contentDigest, reasons, sourceObservationIds: sorted(c.sourceObservationIds) }
  })
  const ranked = rows.filter((row) => row.status === "ELIGIBLE").sort((a, b) => b.termMatches - a.termMatches || compareText(b.recordedAt ?? "", a.recordedAt ?? "") || compareText(a.id, b.id))
  return { candidates: rows, selectedIds: ranked.slice(0, q.limit).map((row) => row.id), eligibleCount: ranked.length, ranking: "exact-term-matches-desc-then-time-desc-then-id", remoteCallsPerformed: 0, semanticRelevanceEstablished: false }
}

function workload(request: YieldBudgetRequest, union: Set<string>): Record<string, unknown> {
  const b = request.budget
  keys(b, ["caps", "previouslySpent", "previouslyReserved", "sourceObservationIds"])
  resource(b.caps); resource(b.previouslySpent); resource(b.previouslyReserved); sources(b, union)
  const available: Resources = { tokens: 0, computeMillis: 0 }
  for (const key of ["tokens", "computeMillis"] as const) {
    available[key] = b.caps[key] - b.previouslySpent[key] - b.previouslyReserved[key]
    if (available[key] < 0) fail("Existing spend and holds exceed the declared cap.")
  }
  array(request.proposals, 32); const ids = new Set<string>()
  for (const p of request.proposals) {
    keys(p, ["id", "declaredYield", "requested", "actual", "partial", "sourceObservationIds"])
    textId(p.id); if (ids.has(p.id)) fail("Duplicate proposal IDs."); ids.add(p.id)
    if (p.declaredYield !== null) number(p.declaredYield, 0, 1e6)
    if (p.requested !== null) resource(p.requested)
    if (p.actual !== null) resource(p.actual)
    bool(p.partial); sources(p, union)
  }
  const remaining = { ...available }, planned: Resources = { tokens: 0, computeMillis: 0 }, actualKnown: Resources = { tokens: 0, computeMillis: 0 }
  const rows = [...request.proposals].sort((a, b) => (b.declaredYield ?? -1) - (a.declaredYield ?? -1) || compareText(a.id, b.id)).map((p) => {
    let status = "HELD"
    const reasons: string[] = []
    if (p.partial || p.requested === null || p.declaredYield === null) reasons.push("partial-or-missing-proposal")
    else if (p.requested.tokens <= remaining.tokens && p.requested.computeMillis <= remaining.computeMillis) {
      status = "PLANNED_WITHIN_DECLARED_CAPS"
      for (const key of ["tokens", "computeMillis"] as const) { remaining[key] -= p.requested[key]; planned[key] += p.requested[key] }
    } else reasons.push("insufficient-declared-budget")
    let comparison = "ACTUAL_USAGE_UNKNOWN"
    let unusedPlanned: Resources | null = null
    if (p.actual !== null) {
      for (const key of ["tokens", "computeMillis"] as const) actualKnown[key] += p.actual[key]
      comparison = status !== "PLANNED_WITHIN_DECLARED_CAPS" ? "UNPLANNED_DECLARED_USAGE" : p.requested !== null && p.actual.tokens <= p.requested.tokens && p.actual.computeMillis <= p.requested.computeMillis ? "WITHIN_PLANNED_CAP" : "EXCEEDS_PLANNED_CAP"
      if (comparison === "WITHIN_PLANNED_CAP" && p.requested !== null) unusedPlanned = { tokens: p.requested.tokens - p.actual.tokens, computeMillis: p.requested.computeMillis - p.actual.computeMillis }
    }
    return { id: p.id, status, reasons, declaredYield: p.declaredYield, requested: p.requested, actual: p.actual, comparison, unusedPlanned, sourceObservationIds: sorted(p.sourceObservationIds) }
  })
  const unknownActualCount = request.proposals.filter((p) => p.actual === null).length
  return { proposals: rows, availableBeforePlan: available, planned, unplannedAvailable: remaining, actualKnownLowerBound: actualKnown, unknownActualCount,
    declaredActualCapsExceeded: actualKnown.tokens > available.tokens || actualKnown.computeMillis > available.computeMillis,
    actualUsageComplete: unknownActualCount === 0, actualUsageVerified: false, reservationCreated: false, budgetMutated: false, allocationGloballyOptimal: false }
}
