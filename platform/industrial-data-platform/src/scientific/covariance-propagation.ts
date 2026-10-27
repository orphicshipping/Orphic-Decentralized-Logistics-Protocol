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
const SYMMETRY_TOLERANCE = 1e-10
const PSD_TOLERANCE = 1e-10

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
  requireSymmetric(artifact.matrix)
  requirePositiveSemidefinite(artifact.matrix)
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

  const outputMatrix = multiply(multiply(request.jacobian, input.matrix), transpose(request.jacobian))
  cleanSymmetry(outputMatrix)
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
    limitations: input.coverage.isPartial
      ? ["The result excludes unknown contributions from absent quantities.", "For nonlinear models this local first-order result requires separate validity testing."]
      : ["For nonlinear models this local first-order result requires separate validity testing."],
    standing: "UNADMITTED",
    authoritative: false,
  }
}

function finiteVector(values: readonly number[], label: string): void {
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) throw new FoundationError("covariance-number", `${label} must contain only finite numbers.`)
}

function finiteMatrix(matrix: readonly (readonly number[])[], rows: number, columns: number, label: string): void {
  if (matrix.length !== rows || matrix.some((row) => row.length !== columns)) throw new FoundationError("covariance-shape", `${label} has the wrong matrix shape.`)
  for (const row of matrix) finiteVector(row, label)
}

function requireSymmetric(matrix: readonly (readonly number[])[]): void {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = row + 1; column < matrix.length; column += 1) {
      const scale = Math.max(1, Math.abs(matrix[row]![column]!), Math.abs(matrix[column]![row]!))
      if (Math.abs(matrix[row]![column]! - matrix[column]![row]!) > SYMMETRY_TOLERANCE * scale) {
        throw new FoundationError("covariance-symmetry", "Covariance must be symmetric; it is never repaired silently.")
      }
    }
  }
}

/** Symmetric LDLᵀ check that accepts semidefinite matrices without adding jitter. */
function requirePositiveSemidefinite(matrix: readonly (readonly number[])[]): void {
  const size = matrix.length
  if (matrix.some((row, index) => row[index]! < 0)) {
    throw new FoundationError("covariance-psd", "Covariance diagonal entries are variances and cannot be negative.")
  }
  const lower = Array.from({ length: size }, () => Array<number>(size).fill(0))
  const diagonal = Array<number>(size).fill(0)
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < row; column += 1) {
      let residual = matrix[row]![column]!
      for (let k = 0; k < column; k += 1) residual -= lower[row]![k]! * diagonal[k]! * lower[column]![k]!
      if (Math.abs(diagonal[column]!) <= PSD_TOLERANCE) {
        if (Math.abs(residual) > PSD_TOLERANCE) throw new FoundationError("covariance-psd", "Covariance is not positive semidefinite.")
        lower[row]![column] = 0
      } else lower[row]![column] = residual / diagonal[column]!
    }
    let pivot = matrix[row]![row]!
    for (let k = 0; k < row; k += 1) pivot -= lower[row]![k]! * lower[row]![k]! * diagonal[k]!
    if (pivot < -PSD_TOLERANCE) throw new FoundationError("covariance-psd", "Covariance is not positive semidefinite.")
    diagonal[row] = Math.abs(pivot) <= PSD_TOLERANCE ? 0 : pivot
    lower[row]![row] = 1
  }
}

function transpose(matrix: readonly (readonly number[])[]): number[][] {
  return Array.from({ length: matrix[0]!.length }, (_, row) => matrix.map((values) => values[row]!))
}

function multiply(left: readonly (readonly number[])[], right: readonly (readonly number[])[]): number[][] {
  if (left[0]!.length !== right.length) throw new FoundationError("covariance-shape", "Matrix multiplication boundaries do not match.")
  return left.map((row) => Array.from({ length: right[0]!.length }, (_, column) => {
    let value = 0
    for (let k = 0; k < right.length; k += 1) value += row[k]! * right[k]![column]!
    return value
  }))
}

function cleanSymmetry(matrix: number[][]): void {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = row; column < matrix.length; column += 1) {
      const average = (matrix[row]![column]! + matrix[column]![row]!) / 2
      const value = Math.abs(average) < Number.EPSILON ? 0 : average
      matrix[row]![column] = value
      matrix[column]![row] = value
    }
  }
}

function bounded(value: unknown, maximum = 256): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value)
}

function isPlainObject(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}
