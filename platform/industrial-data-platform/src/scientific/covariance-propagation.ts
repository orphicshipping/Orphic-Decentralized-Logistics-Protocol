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
  if (artifact.contract !== "governed-covariance-artifact.v1" || !artifact.id.trim()) {
    throw new FoundationError("covariance-artifact", "A covariance artifact needs its v1 contract and identity.")
  }
  const dimension = artifact.quantityIds.length
  if (dimension < 1 || dimension > MAX_DIMENSION) throw new FoundationError("covariance-dimension", `Covariance dimension must be from 1 through ${MAX_DIMENSION}.`)
  if (new Set(artifact.quantityIds).size !== dimension || artifact.quantityIds.some((id) => !id.trim())) {
    throw new FoundationError("covariance-quantity", "Covariance quantity identities must be non-empty and unique.")
  }
  if (artifact.units.length !== dimension || artifact.units.some((unit) => !unit.trim())) throw new FoundationError("covariance-unit", "Every covariance quantity needs an ordered unit.")
  if (artifact.referenceValues.length !== dimension) throw new FoundationError("covariance-reference", "Reference values must follow the ordered quantities.")
  finiteVector(artifact.referenceValues, "reference values")
  finiteMatrix(artifact.matrix, dimension, dimension, "covariance")
  requireSymmetric(artifact.matrix)
  requirePositiveSemidefinite(artifact.matrix)
  if (!artifact.frame.trim() || !artifact.basis.trim()) throw new FoundationError("covariance-basis", "Covariance frame and basis are required.")
  if (new Set(artifact.sourceObservationIds).size !== artifact.sourceObservationIds.length || artifact.sourceObservationIds.some((id) => !id.trim())) {
    throw new FoundationError("covariance-lineage", "Source observation identities must be unique and non-empty.")
  }
  const absent = artifact.coverage.absentQuantityIds
  if (new Set(absent).size !== absent.length || absent.some((id) => !id.trim() || artifact.quantityIds.includes(id))) {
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
  if (request.contract !== "governed-covariance-propagation.request.v1" || !request.operationId.trim() || !request.operationVersion.trim()) {
    throw new FoundationError("covariance-request", "Covariance propagation needs a versioned operation identity.")
  }
  const input = validateCovarianceArtifact(request.input)
  const inputDimension = input.quantityIds.length
  const outputDimension = request.output.quantityIds.length
  if (outputDimension < 1 || outputDimension > MAX_DIMENSION) throw new FoundationError("covariance-dimension", "The output covariance dimension is outside the supported bound.")
  finiteMatrix(request.jacobian, outputDimension, inputDimension, "Jacobian")
  if (request.linearizationPoint.length !== inputDimension) throw new FoundationError("covariance-linearization", "The linearization point must follow the input quantity order.")
  finiteVector(request.linearizationPoint, "linearization point")
  if (request.output.units.length !== outputDimension || request.output.referenceValues.length !== outputDimension) {
    throw new FoundationError("covariance-output", "Output quantities, units, and reference values must have the same order and length.")
  }
  if (new Set(request.output.quantityIds).size !== outputDimension || request.output.quantityIds.some((id) => !id.trim())) {
    throw new FoundationError("covariance-output", "Output quantity identities must be non-empty and unique.")
  }
  if (request.output.units.some((unit) => !unit.trim()) || !request.output.frame.trim() || !request.output.basis.trim()) {
    throw new FoundationError("covariance-output", "Output units, frame, and basis are required.")
  }
  finiteVector(request.output.referenceValues, "output reference values")
  if (!DIGEST.test(request.modelContentDigest)) throw new FoundationError("covariance-model", "The model must be content-addressed.")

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
    assumptions: [...input.assumptions, "first-order propagation around the declared linearization point"],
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
