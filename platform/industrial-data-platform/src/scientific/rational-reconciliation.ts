import { FoundationError, hashCanonical } from "../foundation/canonical"

export const RATIONAL_RECONCILIATION_TRANSFORMATIONS = {
  "reconciliation.rational-constraints": {
    version: "reconciliation.rational-constraints.v1",
    entrypoint: "src/scientific/rational-reconciliation.ts",
    inputSchema: "reconciliation.rational-constraints.request.v1",
    outputSchema: "reconciliation.rational-constraints.receipt.v1",
  },
} as const

export type RationalConstraintsRequest = {
  contract: "reconciliation.rational-constraints.request.v1"
  tenantId: string
  systemId: string
  frame: string
  inputObservationIds: string[]
  variables: { id: string; unit: string }[]
  constraints: { id: string; coefficients: string[]; rightHandSide: string; unit: string; sourceObservationIds: string[] }[]
  partial: boolean
  conflictsWith: string[]
}

type Rational = { n: bigint; d: bigint }
const MAX_BITS = 4096
const ZERO: Rational = { n: BigInt(0), d: BigInt(1) }
const ONE: Rational = { n: BigInt(1), d: BigInt(1) }
function fail(code: string, message: string): never { throw new FoundationError(`rational-${code}`, message) }

/** Original exact arithmetic over bounded caller-supplied rational strings, never inferred binary64 inputs. */
export function executeRationalReconciliation(payload: unknown) {
  inspectJson(payload)
  if (Buffer.byteLength(JSON.stringify(payload)) > 58 * 1024) fail("bounds", "Request exceeds the bounded byte envelope.")
  const request = object(payload)
  exact(request, ["contract", "tenantId", "systemId", "frame", "inputObservationIds", "variables", "constraints", "partial", "conflictsWith"])
  if (request.contract !== "reconciliation.rational-constraints.request.v1") fail("contract", "Unsupported rational constraint contract.")
  id(request.tenantId); id(request.systemId); id(request.frame)
  if (typeof request.partial !== "boolean") fail("source", "Partiality must be explicit.")
  const inputIds = ids(request.inputObservationIds), conflicts = ids(request.conflictsWith, true)
  const variables = list(request.variables, 1, 8).map((raw) => { const v = object(raw); exact(v, ["id", "unit"]); return { id: id(v.id), unit: id(v.unit) } })
  if (new Set(variables.map((v) => v.id)).size !== variables.length) fail("variables", "Variable identities must be unique and ordered.")
  const seen = new Set<string>(), sourceIds = new Set<string>(conflicts)
  const constraints = list(request.constraints, 1, 16).map((raw) => {
    const c = object(raw); exact(c, ["id", "coefficients", "rightHandSide", "unit", "sourceObservationIds"])
    const identity = id(c.id), unit = id(c.unit)
    if (seen.has(identity)) fail("constraints", "Constraint identities must be unique.")
    seen.add(identity)
    const coefficients = list(c.coefficients, variables.length, variables.length).map(parse)
    coefficients.forEach((v, i) => { if (v.n && variables[i]!.unit !== unit) fail("units", "Nonzero coefficients require explicitly matching variable and constraint units.") })
    ids(c.sourceObservationIds).forEach((v) => sourceIds.add(v))
    return { id: identity, coefficients, rightHandSide: parse(c.rightHandSide), unit }
  })
  if (JSON.stringify([...sourceIds].sort()) !== JSON.stringify([...inputIds].sort())) fail("lineage", "Input observations must exactly equal the constraint and conflict source union.")
  const n = variables.length, work = constraints.map((c) => [...c.coefficients, c.rightHandSide])
  const pivots: number[] = []
  let rank = 0
  for (let col = 0; col < n && rank < work.length; col++) {
    const pivot = work.findIndex((row, i) => i >= rank && row[col]!.n !== BigInt(0))
    if (pivot < 0) continue
    ;[work[rank], work[pivot]] = [work[pivot]!, work[rank]!]
    const scale = work[rank]![col]!
    work[rank] = work[rank]!.map((v) => divide(v, scale))
    for (let i = 0; i < work.length; i++) {
      if (i === rank || work[i]![col]!.n === BigInt(0)) continue
      const multiplier = work[i]![col]!
      work[i] = work[i]!.map((v, j) => subtract(v, multiply(multiplier, work[rank]![j]!)))
    }
    pivots.push(col); rank++
  }
  const inconsistent = work.some((row) => row.slice(0, n).every((v) => v.n === BigInt(0)) && row[n]!.n !== BigInt(0))
  const free = Array.from({ length: n }, (_, i) => i).filter((col) => !pivots.includes(col))
  const basis = free.map((col) => {
    const v = Array.from({ length: n }, () => ZERO); v[col] = ONE
    pivots.forEach((pivot, i) => { v[pivot] = negate(work[i]![col]!) })
    return v
  })
  const particular = inconsistent ? null : Array.from({ length: n }, () => ZERO)
  if (particular) pivots.forEach((col, row) => { particular[col] = work[row]![n]! })
  const residuals = particular ? constraints.map((c) => subtract(dot(c.coefficients, particular), c.rightHandSide)) : null
  if (residuals?.some((v) => v.n !== BigInt(0))) fail("internal", "Exact elimination failed its original-constraint residual check.")
  const encoding = particular ? projectBinary64(particular, constraints) : null
  const reasons = [...(inconsistent ? ["declared-constraints-inconsistent"] : []), ...(request.partial ? ["source-declared-partial"] : []), ...(conflicts.length ? ["source-declared-conflicts"] : [])]
  const body = {
    contract: "reconciliation.rational-constraints.receipt.v1" as const,
    tenantId: request.tenantId, systemId: request.systemId, methodVersion: "reconciliation.rational-constraints.v1",
    inputDigest: digest(request), sourceObservationIds: [...sourceIds].sort(), partial: request.partial,
    conflictsWith: conflicts, status: reasons.length ? "HELD" : "COMPUTED", reasons,
    result: {
      feasibility: inconsistent ? "INCONSISTENT" : "FEASIBLE", frame: request.frame, variables,
      rank, augmentedRank: rank + (inconsistent ? 1 : 0), pivotColumns: pivots, freeColumns: free,
      particularSolution: particular?.map(format) ?? null, nullspaceBasis: basis.map((v) => v.map(format)),
      reducedRows: work.map((row) => ({ coefficients: row.slice(0, n).map(format), rightHandSide: format(row[n]!) })),
      exactConstraintResiduals: residuals?.map(format) ?? null,
      exactFeasibilityEstablished: !inconsistent, binary64Projection: encoding,
      covarianceReconciled: false, nearestEstimateEstablished: false,
    },
    numericalPolicy: { input: "RATIONAL_STRINGS", maximumVariables: 8, maximumConstraints: 16, maximumIntegerDigits: 128, maximumIntermediateBits: MAX_BITS, maximumRequestBytes: 58 * 1024, maximumJsonDepth: 32, maximumJsonNodes: 4096 },
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const,
    measurementSupportEstablished: false as const, executionAuthorized: false as const,
    limitations: [
      "Exact feasibility and nullspace concern the supplied rational affine declarations only; no physical law, source truth or evidence admission is established.",
      "This method does not perform covariance-weighted state reconciliation or choose a nearest estimate. Free variables in its particular solution are set to zero by declared convention.",
      "Binary64 projection is separate: exact residuals evaluate the actual encoded finite values against the original rational constraints. It is not an exact-output or correctly-rounded rational conversion guarantee.",
    ],
  }
  return { ...body, contentDigest: digest(body) }
}

function projectBinary64(solution: Rational[], constraints: { coefficients: Rational[]; rightHandSide: Rational }[]) {
  const values = solution.map((q) => Number(q.n) / Number(q.d))
  if (values.some((v) => !Number.isFinite(v))) return { values: null, exactConstraintResiduals: null, closureEstablished: null, reason: "finite-binary64-conversion-unavailable" }
  try {
    const encoded = values.map(binary64Rational)
    const residuals = constraints.map((c) => subtract(dot(c.coefficients, encoded), c.rightHandSide))
    return { values, exactConstraintResiduals: residuals.map(format), closureEstablished: residuals.every((v) => v.n === BigInt(0)), reason: null }
  } catch (error) {
    if (!(error instanceof FoundationError) || error.code !== "rational-bounds") throw error
    return { values, exactConstraintResiduals: null, closureEstablished: null, reason: "encoded-residual-exceeds-computation-bound" }
  }
}
function binary64Rational(value: number): Rational {
  if (value === 0) return ZERO
  const buffer = new ArrayBuffer(8), view = new DataView(buffer); view.setFloat64(0, value, false)
  const bits = view.getBigUint64(0, false), sign = (bits >> BigInt(63)) ? -BigInt(1) : BigInt(1)
  const exponent = Number((bits >> BigInt(52)) & BigInt(0x7ff)), mantissa = bits & ((BigInt(1) << BigInt(52)) - BigInt(1))
  const significand = exponent === 0 ? mantissa : mantissa + (BigInt(1) << BigInt(52))
  const power = exponent === 0 ? -1074 : exponent - 1023 - 52
  return power >= 0 ? rational(sign * (significand << BigInt(power)), BigInt(1)) : rational(sign * significand, BigInt(1) << BigInt(-power))
}
function parse(value: unknown): Rational {
  if (typeof value !== "string" || value.length > 258 || !/^-?(?:0|[1-9][0-9]{0,127})(?:\/(?:[1-9][0-9]{0,127}))?$/.test(value)) fail("number", "Numbers must be bounded integer or numerator/positive-denominator strings.")
  const [numerator, denominator] = value.split("/")
  return rational(BigInt(numerator!), BigInt(denominator ?? "1"))
}
function rational(n: bigint, d: bigint): Rational {
  if (d === BigInt(0)) fail("division", "Division by zero is unavailable.")
  bound(n); bound(d)
  if (n === BigInt(0)) return ZERO
  if (d < BigInt(0)) { n = -n; d = -d }
  let a = n < BigInt(0) ? -n : n, b = d
  while (b) { const r = a % b; a = b; b = r }
  return { n: n / a, d: d / a }
}
function bound(v: bigint): void { if ((v < BigInt(0) ? -v : v).toString(2).length > MAX_BITS) fail("bounds", "Exact arithmetic exceeds the bounded intermediate bit size.") }
function multiply(a: Rational, b: Rational): Rational { return rational(a.n * b.n, a.d * b.d) }
function divide(a: Rational, b: Rational): Rational { return rational(a.n * b.d, a.d * b.n) }
function subtract(a: Rational, b: Rational): Rational { return rational(a.n * b.d - b.n * a.d, a.d * b.d) }
function negate(a: Rational): Rational { return { n: -a.n, d: a.d } }
function dot(a: Rational[], b: Rational[]): Rational { return a.reduce((sum, v, i) => subtract(sum, negate(multiply(v, b[i]!))), ZERO) }
function format(q: Rational): string { return q.d === BigInt(1) ? q.n.toString() : `${q.n}/${q.d}` }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) fail("shape", "A plain JSON object is required.")
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("shape", "Unsupported or missing request fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("shape", "Array exceeds its declared dimension envelope."); return value }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identity", "A bounded identity or unit is required."); return value }
function ids(value: unknown, empty = false): string[] { const out = list(value, empty ? 0 : 1, 128).map(id); if (new Set(out).size !== out.length) fail("lineage", "Source identities must be unique."); return out }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }

/** Inspect descriptors before serialization; caller objects cannot run getters or toJSON hooks. */
function inspectJson(value: unknown): void {
  const active = new Set<object>()
  let nodes = 0
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("bounds", "Request exceeds the JSON structural limits.")
    if (item === null || typeof item === "string" || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("shape", "JSON numbers must be finite."); return }
    if (typeof item !== "object") fail("shape", "Request must contain JSON data only.")
    const array = Array.isArray(item), proto = Object.getPrototypeOf(item)
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail("shape", "Request requires plain JSON containers.")
    if (active.has(item)) fail("shape", "Cyclic JSON is unavailable.")
    active.add(item)
    const descriptors = Object.getOwnPropertyDescriptors(item)
    const keys = Reflect.ownKeys(descriptors)
    if (keys.some((key) => typeof key !== "string")) fail("shape", "Symbol properties are unavailable.")
    if (array) {
      const length = descriptors.length!.value as number
      if (keys.length !== length + 1) fail("shape", "Sparse arrays and extra array properties are unavailable.")
      for (let i = 0; i < length; i++) {
        const descriptor = descriptors[String(i)]
        if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) fail("shape", "Array elements must be enumerable data properties.")
        visit(descriptor.value, depth + 1)
      }
    } else {
      for (const key of keys as string[]) {
        const descriptor = descriptors[key]!
        if (key === "toJSON" || !descriptor.enumerable || !("value" in descriptor)) fail("shape", "JSON hooks, accessors and hidden properties are unavailable.")
        visit(descriptor.value, depth + 1)
      }
    }
    active.delete(item)
  }
  visit(value, 0)
}
