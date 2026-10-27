import { FoundationError, hashCanonical } from "../foundation/canonical"

export type PartialCovarianceCoverage = {
  isPartial: boolean
  absentQuantityIds: readonly string[]
  treatment: "none" | "excluded-no-contribution"
  note: string | null
}

export type CovarianceArtifact = {
  contract: "governed-covariance-artifact.v1"
  id: string
  quantityIds: readonly string[]
  units: readonly string[]
  frame: string
  basis: string
  referenceValues: readonly number[]
  matrix: readonly (readonly number[])[]
  sourceObservationIds: readonly string[]
  coverage: PartialCovarianceCoverage
  assumptions: readonly string[]
}

export type CovariancePropagationRequest = {
  contract: "governed-covariance-propagation.request.v1"
  operationId: string
  operationVersion: string
  input: CovarianceArtifact
  jacobian: readonly (readonly number[])[]
  output: {
    id: string
    quantityIds: readonly string[]
    units: readonly string[]
    frame: string
    basis: string
    referenceValues: readonly number[]
  }
  linearizationPoint: readonly number[]
  modelNodeId: string
  modelContentDigest: string
}

export type CovariancePropagationReceipt = {
  contract: "governed-covariance-propagation.receipt.v1"
  operationId: string
  operationVersion: string
  inputDigest: string
  modelNodeId: string
  modelContentDigest: string
  linearizationPoint: number[]
  jacobianDigest: string
  output: CovarianceArtifact
  outputDigest: string
  method: "first-order-jacobian-pushforward"
  limitations: readonly string[]
  standing: "UNADMITTED"
  authoritative: false
}

const DIGEST = /^sha256:[0-9a-f]{64}$/
const MAX_DIMENSION = 256
// Eligibility tolerances are dimensionless correlation tolerances, never floors
// on variances expressed in the quantities' potentially different units.
const SYMMETRY_TOLERANCE = 1e-12
const PSD_TOLERANCE = 1e-12
const MAX_EXACT_ZERO_TERMS = 1_048_576

export function covarianceArtifactDigest(artifact: CovarianceArtifact): string {
  validateCovarianceArtifact(artifact)
  return `sha256:${hashCanonical(artifact)}`
}

export function validateCovarianceArtifact(artifact: CovarianceArtifact): CovarianceArtifact {
  if (!isPlainObject(artifact) || artifact.contract !== "governed-covariance-artifact.v1" || !bounded(artifact.id)) {
    throw new FoundationError("covariance-artifact", "A covariance artifact needs its v1 contract and identity.")
  }
  if (!Array.isArray(artifact.quantityIds) || !Array.isArray(artifact.units) || !Array.isArray(artifact.referenceValues) || !Array.isArray(artifact.matrix)
    || !Array.isArray(artifact.sourceObservationIds) || !Array.isArray(artifact.assumptions) || !isPlainObject(artifact.coverage) || !Array.isArray(artifact.coverage.absentQuantityIds)) {
    throw new FoundationError("covariance-artifact", "A covariance artifact is malformed.")
  }
  const dimension = artifact.quantityIds.length
  if (dimension < 1 || dimension > MAX_DIMENSION) throw new FoundationError("covariance-dimension", `Covariance dimension must be from 1 through ${MAX_DIMENSION}.`)
  if (new Set(artifact.quantityIds).size !== dimension || artifact.quantityIds.some((id) => !bounded(id))) {
    throw new FoundationError("covariance-quantity", "Covariance quantity identities must be non-empty and unique.")
  }
  if (artifact.units.length !== dimension || artifact.units.some((unit) => !bounded(unit))) throw new FoundationError("covariance-unit", "Every covariance quantity needs an ordered unit.")
  if (artifact.referenceValues.length !== dimension) throw new FoundationError("covariance-reference", "Reference values must follow the ordered quantities.")
  finiteVector(artifact.referenceValues, "reference values")
  finiteMatrix(artifact.matrix, dimension, dimension, "covariance")
  validateCovarianceMatrix(artifact.matrix)
  if (!bounded(artifact.frame) || !bounded(artifact.basis)) throw new FoundationError("covariance-basis", "Covariance frame and basis are required.")
  if (artifact.sourceObservationIds.length < 1 || artifact.sourceObservationIds.length > 1_000 || new Set(artifact.sourceObservationIds).size !== artifact.sourceObservationIds.length || artifact.sourceObservationIds.some((id) => !bounded(id))) {
    throw new FoundationError("covariance-lineage", "Source observation identities must be unique and non-empty.")
  }
  if (artifact.assumptions.length < 1 || artifact.assumptions.length > 256 || artifact.assumptions.some((value) => !bounded(value, 4_096))) {
    throw new FoundationError("covariance-assumptions", "Covariance assumptions must be bounded and explicit.")
  }
  if (artifact.coverage.note !== null && !bounded(artifact.coverage.note, 4_096)) throw new FoundationError("covariance-coverage", "Coverage notes must be null or bounded text.")
  const absent = artifact.coverage.absentQuantityIds
  if (typeof artifact.coverage.isPartial !== "boolean" || (artifact.coverage.treatment !== "none" && artifact.coverage.treatment !== "excluded-no-contribution")
    || new Set(absent).size !== absent.length || absent.some((id) => !bounded(id) || artifact.quantityIds.includes(id))) {
    throw new FoundationError("covariance-coverage", "Absent quantities must be unique and outside the represented covariance order.")
  }
  if (artifact.coverage.isPartial !== (absent.length > 0)) throw new FoundationError("covariance-coverage", "Partial coverage must match the declared absent quantities.")
  if (artifact.coverage.isPartial && artifact.coverage.treatment !== "excluded-no-contribution") {
    throw new FoundationError("covariance-coverage", "Partial covariance must state that absent contributions remain excluded.")
  }
  if (!artifact.coverage.isPartial && artifact.coverage.treatment !== "none") throw new FoundationError("covariance-coverage", "Complete covariance cannot declare an absent-input treatment.")
  return artifact
}

export function propagateCovariance(request: CovariancePropagationRequest): CovariancePropagationReceipt {
  if (!isPlainObject(request) || request.contract !== "governed-covariance-propagation.request.v1" || !bounded(request.operationId) || !bounded(request.operationVersion)) {
    throw new FoundationError("covariance-request", "Covariance propagation needs a versioned operation identity.")
  }
  if (!isPlainObject(request.output) || !Array.isArray(request.jacobian) || !Array.isArray(request.linearizationPoint) || !Array.isArray(request.output.quantityIds)
    || !Array.isArray(request.output.units) || !Array.isArray(request.output.referenceValues)) throw new FoundationError("covariance-request", "The covariance propagation request is malformed.")
  const input = validateCovarianceArtifact(request.input)
  const inputDimension = input.quantityIds.length
  const outputDimension = request.output.quantityIds.length
  if (outputDimension < 1 || outputDimension > MAX_DIMENSION) throw new FoundationError("covariance-dimension", "The output covariance dimension is outside the supported bound.")
  finiteMatrix(request.jacobian, outputDimension, inputDimension, "Jacobian")
  if (request.linearizationPoint.length !== inputDimension) throw new FoundationError("covariance-linearization", "The linearization point must follow the input quantity order.")
  finiteVector(request.linearizationPoint, "linearization point")
  if (request.linearizationPoint.some((value, index) => value !== input.referenceValues[index])) {
    throw new FoundationError("covariance-linearization", "The linearization point must match the covariance artifact reference values.")
  }
  if (request.output.units.length !== outputDimension || request.output.referenceValues.length !== outputDimension) {
    throw new FoundationError("covariance-output", "Output quantities, units, and reference values must have the same order and length.")
  }
  if (!bounded(request.output.id) || new Set(request.output.quantityIds).size !== outputDimension || request.output.quantityIds.some((id) => !bounded(id))) {
    throw new FoundationError("covariance-output", "Output quantity identities must be non-empty and unique.")
  }
  if (request.output.units.some((unit) => !bounded(unit)) || !bounded(request.output.frame) || !bounded(request.output.basis)) {
    throw new FoundationError("covariance-output", "Output units, frame, and basis are required.")
  }
  finiteVector(request.output.referenceValues, "output reference values")
  if (!bounded(request.modelNodeId) || !DIGEST.test(request.modelContentDigest)) throw new FoundationError("covariance-model", "The model must have bounded identity and content address.")

  const outputMatrix = pushforwardCovarianceMatrix(request.jacobian, input.matrix)
  const output: CovarianceArtifact = {
    contract: "governed-covariance-artifact.v1",
    id: request.output.id,
    quantityIds: [...request.output.quantityIds],
    units: [...request.output.units],
    frame: request.output.frame,
    basis: request.output.basis,
    referenceValues: [...request.output.referenceValues],
    matrix: outputMatrix,
    sourceObservationIds: [...input.sourceObservationIds],
    coverage: {
      isPartial: input.coverage.isPartial,
      absentQuantityIds: [...input.coverage.absentQuantityIds],
      treatment: input.coverage.treatment,
      note: input.coverage.isPartial
        ? "This is a partial pushforward. Absent input contributions remain unknown and are not represented as zero variance."
        : null,
    },
    assumptions: [...input.assumptions],
  }
  validateCovarianceArtifact(output)
  const inputDigest = covarianceArtifactDigest(input)
  const jacobianDigest = `sha256:${hashCanonical({
    inputQuantityIds: input.quantityIds,
    outputQuantityIds: request.output.quantityIds,
    jacobian: request.jacobian,
    linearizationPoint: request.linearizationPoint,
  })}`
  return {
    contract: "governed-covariance-propagation.receipt.v1",
    operationId: request.operationId,
    operationVersion: request.operationVersion,
    inputDigest,
    modelNodeId: request.modelNodeId,
    modelContentDigest: request.modelContentDigest,
    linearizationPoint: [...request.linearizationPoint],
    jacobianDigest,
    output,
    outputDigest: covarianceArtifactDigest(output),
    method: "first-order-jacobian-pushforward",
    limitations: [
      ...(input.coverage.isPartial ? ["The result excludes unknown contributions from absent quantities."] : []),
      "For nonlinear models this local first-order result requires separate validity testing.",
      "Binary64 arithmetic is bounded: nonfinite intermediates and nonzero underflow are refused. Computed zero dot products/variances are checked against the exact supplied binary64 values within a 1048576-term budget; no jitter or variance clipping is applied.",
    ],
    standing: "UNADMITTED",
    authoritative: false,
  }
}

/** Shared checked numerical core, also used by affine constraint projection. */
export function pushforwardCovarianceMatrix(jacobian: readonly (readonly number[])[], covariance: readonly (readonly number[])[]): number[][] {
  if (covariance.length < 1 || covariance.length > MAX_DIMENSION || jacobian.length < 1 || jacobian.length > MAX_DIMENSION) throw new FoundationError("covariance-dimension", "Linear covariance dimensions are outside the supported bound.")
  finiteMatrix(covariance, covariance.length, covariance.length, "covariance")
  finiteMatrix(jacobian, jacobian.length, covariance.length, "Jacobian")
  validateCovarianceMatrix(covariance)
  const exact: ExactZeroContext = { remaining: MAX_EXACT_ZERO_TERMS, parts: new Map() }
  const output = multiply(multiply(jacobian, covariance, exact), transpose(jacobian), exact)
  // Check the computed matrix before any roundoff symmetrization. A tiny
  // negative variance or material asymmetry must not disappear in cleanup.
  validateCovarianceMatrix(output)
  verifyZeroVariances(output, jacobian, covariance, exact)
  cleanSymmetry(output)
  validateCovarianceMatrix(output)
  return output
}

/** Standard binary64 dot product; exact diagnostics refuse false zero claims. */
export function checkedLinearDotProduct(left: readonly number[], right: readonly number[]): number {
  if (left.length < 1 || left.length > MAX_DIMENSION || left.length !== right.length) throw new FoundationError("covariance-shape", "Linear dot-product boundaries do not match the supported dimensions.")
  finiteVector(left, "left vector"); finiteVector(right, "right vector")
  return multiply([left], right.map((value) => [value]), { remaining: MAX_EXACT_ZERO_TERMS, parts: new Map() })[0]![0]!
}

function finiteVector(values: readonly number[], label: string): void {
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) throw new FoundationError("covariance-number", `${label} must contain only finite numbers.`)
}

function finiteMatrix(matrix: readonly (readonly number[])[], rows: number, columns: number, label: string): void {
  if (matrix.length !== rows || matrix.some((row) => row.length !== columns)) throw new FoundationError("covariance-shape", `${label} has the wrong matrix shape.`)
  for (const row of matrix) finiteVector(row, label)
}

function validateCovarianceMatrix(matrix: readonly (readonly number[])[]): void {
  if (matrix.some((row, i) => !Number.isFinite(row[i]) || row[i]! < 0)) {
    throw new FoundationError("covariance-psd", "Covariance diagonal entries are finite non-negative variances.")
  }
  const active: number[] = []
  for (let i = 0; i < matrix.length; i += 1) {
    if (matrix[i]![i] === 0) {
      if (matrix.some((row, j) => row[i] !== 0 || matrix[i]![j] !== 0)) throw new FoundationError("covariance-psd", "Zero variance requires an exactly zero row and column.")
    } else active.push(i)
  }
  const scales = active.map((i) => Math.sqrt(matrix[i]![i]!))
  const normalized = active.map((i, row) => active.map((j, column) => {
    if (row === column) return 1
    // Dividing by the larger standard deviation first avoids an overflowing
    // product of scales, including mixed units spanning the binary64 range.
    const value = matrix[i]![j]! / Math.max(scales[row]!, scales[column]!) / Math.min(scales[row]!, scales[column]!)
    if (!Number.isFinite(value) || Math.abs(value) > 1 + PSD_TOLERANCE) throw new FoundationError("covariance-psd", "Covariance violates normalized pairwise PSD bounds.")
    return value
  }))
  requireSymmetric(normalized)
  // A permitted last-bit symmetry difference cannot conceal an indefinite
  // triangle. Neither check edits the supplied covariance.
  requirePositiveSemidefinite(normalized, false)
  requirePositiveSemidefinite(normalized, true)
}

function requireSymmetric(matrix: readonly (readonly number[])[]): void {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = row + 1; column < matrix.length; column += 1) {
      if (Math.abs(matrix[row]![column]! - matrix[column]![row]!) > SYMMETRY_TOLERANCE) {
        throw new FoundationError("covariance-symmetry", "Covariance must be symmetric in correlation coordinates; the source is never repaired silently.")
      }
    }
  }
}

/** Diagonally pivoted LDLᵀ in correlation coordinates; no jitter or inversion. */
function requirePositiveSemidefinite(matrix: readonly (readonly number[])[], upper: boolean): void {
  const size = matrix.length
  const work = matrix.map((row, i) => row.map((_, j) => upper ? matrix[Math.min(i, j)]![Math.max(i, j)]! : matrix[Math.max(i, j)]![Math.min(i, j)]!))
  for (let step = 0; step < size; step += 1) {
    let pivotIndex = step
    for (let i = step; i < size; i += 1) {
      if (!Number.isFinite(work[i]![i]) || work[i]![i]! < -PSD_TOLERANCE) throw new FoundationError("covariance-psd", "Covariance is not positive semidefinite.")
      if (work[i]![i]! > work[pivotIndex]![pivotIndex]!) pivotIndex = i
    }
    const pivot = work[pivotIndex]![pivotIndex]!
    if (pivot <= PSD_TOLERANCE) {
      for (let i = step; i < size; i += 1) for (let j = step; j < size; j += 1) {
        if (!Number.isFinite(work[i]![j]) || Math.abs(work[i]![j]!) > PSD_TOLERANCE) throw new FoundationError("covariance-psd", "Covariance has a nonzero residual at a semidefinite pivot.")
      }
      return
    }
    if (pivotIndex !== step) {
      ;[work[step], work[pivotIndex]] = [work[pivotIndex]!, work[step]!]
      for (const row of work) [row[step], row[pivotIndex]] = [row[pivotIndex]!, row[step]!]
    }
    for (let i = step + 1; i < size; i += 1) for (let j = i; j < size; j += 1) {
      const value = work[i]![j]! - work[i]![step]! * work[j]![step]! / pivot
      if (!Number.isFinite(value)) throw new FoundationError("covariance-psd", "Covariance elimination exceeded its finite numerical envelope.")
      work[i]![j] = work[j]![i] = value
    }
  }
}

function transpose(matrix: readonly (readonly number[])[]): number[][] {
  return Array.from({ length: matrix[0]!.length }, (_, row) => matrix.map((values) => values[row]!))
}

function multiply(left: readonly (readonly number[])[], right: readonly (readonly number[])[], exact: ExactZeroContext): number[][] {
  if (left[0]!.length !== right.length) throw new FoundationError("covariance-shape", "Matrix multiplication boundaries do not match.")
  return left.map((row) => Array.from({ length: right[0]!.length }, (_, column) => {
    let value = 0
    let underflow = false, hasTerms = false
    for (let k = 0; k < right.length; k += 1) {
      const a = row[k]!, b = right[k]![column]!, product = a * b
      if (a !== 0 && b !== 0) { hasTerms = true; if (product === 0) underflow = true }
      value += product
      if (!Number.isFinite(product) || !Number.isFinite(value)) throw new FoundationError("covariance-arithmetic", "Covariance multiplication overflowed; no clipped output is substituted.")
    }
    if (value === 0 && hasTerms) {
      const terms = (function* () { for (let k = 0; k < right.length; k += 1) yield [row[k]!, right[k]![column]!] })()
      if (!exactProductsAreZero(terms, exact)) throw new FoundationError("covariance-arithmetic", "A nonzero exact dot product collapsed to zero in binary64.")
    } else if (underflow) throw new FoundationError("covariance-arithmetic", "A nonzero covariance product underflowed; no zero contribution is substituted.")
    return value
  }))
}

function cleanSymmetry(matrix: number[][]): void {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = row; column < matrix.length; column += 1) {
      const a = matrix[row]![column]!, b = matrix[column]![row]!
      // Equality preserves subnormals and avoids overflow at MAX_VALUE.
      // For unequal values, this split midpoint cannot overflow the sum.
      const value = a === b ? a : a / 2 + b / 2
      matrix[row]![column] = value
      matrix[column]![row] = value
    }
  }
}

type Dyadic = { coefficient: bigint; exponent: number }
type ExactZeroContext = { remaining: number; parts: Map<number, Dyadic> }

/** A zero diagnostic on the exact supplied doubles, not a replacement solver. */
function exactProductsAreZero(terms: Iterable<readonly number[]>, context: ExactZeroContext): boolean {
  let sum = BigInt(0), exponent = 0
  for (const factors of terms) {
    if (factors.some((value) => value === 0)) continue
    if (--context.remaining < 0) throw new FoundationError("covariance-arithmetic", "Exact zero verification exceeded its bounded term budget.")
    let coefficient = BigInt(1), termExponent = 0
    for (const value of factors) {
      let part = context.parts.get(value)
      if (!part) {
        const data = new DataView(new ArrayBuffer(8)); data.setFloat64(0, value)
        const bits = data.getBigUint64(0), encodedExponent = Number((bits >> BigInt(52)) & BigInt(2047)), fraction = bits & ((BigInt(1) << BigInt(52)) - BigInt(1))
        part = { coefficient: (bits >> BigInt(63) ? -BigInt(1) : BigInt(1)) * (encodedExponent ? fraction + (BigInt(1) << BigInt(52)) : fraction), exponent: encodedExponent ? encodedExponent - 1075 : -1074 }
        context.parts.set(value, part)
      }
      coefficient *= part.coefficient; termExponent += part.exponent
    }
    if (sum === BigInt(0)) { sum = coefficient; exponent = termExponent }
    else if (termExponent < exponent) { sum = (sum << BigInt(exponent - termExponent)) + coefficient; exponent = termExponent }
    else sum += coefficient << BigInt(termExponent - exponent)
  }
  return sum === BigInt(0)
}

function verifyZeroVariances(output: number[][], jacobian: readonly (readonly number[])[], covariance: readonly (readonly number[])[], context: ExactZeroContext): void {
  for (let row = 0; row < output.length; row += 1) {
    if (output[row]![row] !== 0) continue
    const active = jacobian[row]!.flatMap((value, i) => value !== 0 && covariance[i]![i] !== 0 ? [i] : [])
    const terms = (function* () { for (const i of active) for (const j of active) yield [jacobian[row]![i]!, covariance[i]![j]!, jacobian[row]![j]!] })()
    if (!exactProductsAreZero(terms, context)) throw new FoundationError("covariance-arithmetic", "A computed zero variance differs from the exact supplied quadratic form.")
  }
}

function bounded(value: unknown, maximum = 256): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value)
}

function isPlainObject(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}
