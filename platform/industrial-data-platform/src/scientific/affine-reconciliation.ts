import { FoundationError, hashCanonical } from "../foundation/canonical"
import {
  covarianceArtifactDigest,
  validateCovarianceArtifact,
  type CovarianceArtifact,
} from "./covariance-propagation"

export type AffineConstraint = {
  id: string
  coefficients: readonly number[]
  rightHandSide: number
  unit: string
  exact: true
  sourceObservationIds: readonly string[]
}

export type AffineReconciliationRequest = {
  contract: "governed-affine-reconciliation.request.v1"
  operationId: string
  operationVersion: string
  candidateId: string
  estimate: readonly number[]
  covariance: CovarianceArtifact
  constraints: readonly AffineConstraint[]
  normalizedResidualHoldAbove: number
  outputCovarianceId: string
}

export type AffineReconciliationReceipt = {
  contract: "governed-affine-reconciliation.receipt.v1"
  operationId: string
  operationVersion: string
  requestDigest: string
  candidateId: string
  candidateRetained: {
    estimate: number[]
    covarianceDigest: string
  }
  status: "ACCEPTED" | "HELD"
  normalizedResidual: number
  threshold: number
  preResidual: number[]
  postResidual: number[] | null
  correction: number[] | null
  constraintIds: string[]
  reconciled: {
    estimate: number[]
    covariance: CovarianceArtifact
    covarianceDigest: string
  } | null
  sourceObservationIds: string[]
  limitations: readonly string[]
  standing: "UNADMITTED"
  authoritative: false
}

const MAX_STATE_DIMENSION = 16
const MAX_CONSTRAINTS = 16
const PIVOT_TOLERANCE = 1e-12

/**
 * Applies a declared exact affine constraint to a candidate Gaussian state.
 * It does not discover a law, admit its evidence, or authorize the result.
 */
export function reconcileAffineState(request: AffineReconciliationRequest): AffineReconciliationReceipt {
  if (!plain(request) || request.contract !== "governed-affine-reconciliation.request.v1" || !bounded(request.operationId) || !bounded(request.operationVersion)) {
    throw new FoundationError("affine-request", "Affine reconciliation needs a versioned operation identity.")
  }
  if (!bounded(request.candidateId) || !bounded(request.outputCovarianceId) || !Array.isArray(request.estimate) || !Array.isArray(request.constraints)) {
    throw new FoundationError("affine-request", "Affine reconciliation needs bounded candidate/output identities, an estimate, and constraints.")
  }
  const covariance = validateCovarianceArtifact(request.covariance)
  const dimension = request.estimate.length
  if (dimension < 1 || dimension > MAX_STATE_DIMENSION || covariance.quantityIds.length !== dimension) {
    throw new FoundationError("affine-dimension", `Candidate dimension must be from 1 through ${MAX_STATE_DIMENSION} and match covariance order.`)
  }
  finiteVector(request.estimate, "candidate estimate")
  if (request.estimate.some((value, index) => value !== covariance.referenceValues[index])) {
    throw new FoundationError("affine-reference", "The candidate estimate must match the covariance reference values.")
  }
  if (request.constraints.length < 1 || request.constraints.length > MAX_CONSTRAINTS) {
    throw new FoundationError("affine-constraints", `Constraint count must be from 1 through ${MAX_CONSTRAINTS}.`)
  }
  if (!Number.isFinite(request.normalizedResidualHoldAbove) || request.normalizedResidualHoldAbove < 0) {
    throw new FoundationError("affine-threshold", "The normalized-residual hold threshold must be finite and non-negative.")
  }
  const ids = new Set<string>()
  for (const constraint of request.constraints) {
    if (!plain(constraint) || !bounded(constraint.id) || ids.has(constraint.id)) throw new FoundationError("affine-constraint", "Constraint identities must be unique and bounded.")
    ids.add(constraint.id)
    if (constraint.exact !== true || !bounded(constraint.unit)) throw new FoundationError("affine-constraint", `Constraint ${constraint.id} is not an exact, unit-declared law.`)
    if (!Array.isArray(constraint.coefficients) || constraint.coefficients.length !== dimension) throw new FoundationError("affine-shape", `Constraint ${constraint.id} does not follow the state order.`)
    finiteVector(constraint.coefficients, `constraint ${constraint.id}`)
    if (!Number.isFinite(constraint.rightHandSide)) throw new FoundationError("affine-number", `Constraint ${constraint.id} has a non-finite right-hand side.`)
    if (constraint.coefficients.some((coefficient: number, index: number) => coefficient !== 0 && covariance.units[index] !== constraint.unit)) {
      throw new FoundationError("affine-unit", `Constraint ${constraint.id} combines a state quantity without a declared unit conversion.`)
    }
    if (!Array.isArray(constraint.sourceObservationIds) || constraint.sourceObservationIds.length < 1 || constraint.sourceObservationIds.length > 1_000
      || new Set(constraint.sourceObservationIds).size !== constraint.sourceObservationIds.length || constraint.sourceObservationIds.some((id: string) => !bounded(id))) {
      throw new FoundationError("affine-lineage", `Constraint ${constraint.id} has invalid source lineage.`)
    }
  }

  const constraintMatrix = request.constraints.map((constraint) => [...constraint.coefficients])
  const rightHandSide = request.constraints.map((constraint) => constraint.rightHandSide)
  const residual = subtract(multiplyVector(constraintMatrix, request.estimate), rightHandSide)
  const covarianceMatrix = covariance.matrix.map((row) => [...row])
  const innovationCovariance = multiply(multiply(constraintMatrix, covarianceMatrix), transpose(constraintMatrix))
  const innovationInverse = inverse(innovationCovariance)
  const normalizedResidual = dot(residual, multiplyVector(innovationInverse, residual)) / request.constraints.length
  if (!Number.isFinite(normalizedResidual)) throw new FoundationError("affine-number", "The normalized residual is not finite.")
  const sourceObservationIds = [...new Set([
    ...covariance.sourceObservationIds,
    ...request.constraints.flatMap((constraint) => constraint.sourceObservationIds),
  ])].sort()
  const requestDigest = `sha256:${hashCanonical(request)}`
  const base = {
    contract: "governed-affine-reconciliation.receipt.v1" as const,
    operationId: request.operationId,
    operationVersion: request.operationVersion,
    requestDigest,
    candidateId: request.candidateId,
    candidateRetained: { estimate: [...request.estimate], covarianceDigest: covarianceArtifactDigest(covariance) },
    normalizedResidual,
    threshold: request.normalizedResidualHoldAbove,
    preResidual: residual,
    constraintIds: request.constraints.map((constraint) => constraint.id),
    sourceObservationIds,
    limitations: [
      "Constraint validity is declared by the caller and is not established by reconciliation.",
      "Only exact affine constraints are represented; uncertain or nonlinear laws need another versioned method.",
    ],
    standing: "UNADMITTED" as const,
    authoritative: false as const,
  }
  if (normalizedResidual > request.normalizedResidualHoldAbove) {
    return { ...base, status: "HELD", postResidual: null, correction: null, reconciled: null }
  }

  const gain = multiply(multiply(covarianceMatrix, transpose(constraintMatrix)), innovationInverse)
  const correction = multiplyVector(gain, residual).map((value) => -value)
  const estimate = request.estimate.map((value, index) => value + correction[index]!)
  const reconciledMatrix = subtractMatrices(covarianceMatrix, multiply(multiply(gain, constraintMatrix), covarianceMatrix))
  cleanSymmetry(reconciledMatrix)
  const reconciledCovariance: CovarianceArtifact = {
    ...covariance,
    id: request.outputCovarianceId,
    referenceValues: estimate,
    matrix: reconciledMatrix,
    sourceObservationIds,
    assumptions: [...covariance.assumptions],
  }
  validateCovarianceArtifact(reconciledCovariance)
  const postResidual = subtract(multiplyVector(constraintMatrix, estimate), rightHandSide).map(cleanNumber)
  return {
    ...base,
    status: "ACCEPTED",
    postResidual,
    correction: correction.map(cleanNumber),
    reconciled: {
      estimate: estimate.map(cleanNumber),
      covariance: reconciledCovariance,
      covarianceDigest: covarianceArtifactDigest(reconciledCovariance),
    },
  }
}

function finiteVector(values: readonly number[], label: string): void {
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) throw new FoundationError("affine-number", `${label} must contain only finite numbers.`)
}

function transpose(matrix: readonly (readonly number[])[]): number[][] {
  return Array.from({ length: matrix[0]!.length }, (_, row) => matrix.map((values) => values[row]!))
}

function multiply(left: readonly (readonly number[])[], right: readonly (readonly number[])[]): number[][] {
  if (left[0]!.length !== right.length) throw new FoundationError("affine-shape", "Matrix multiplication boundaries do not match.")
  return left.map((row) => Array.from({ length: right[0]!.length }, (_, column) => {
    let value = 0
    for (let k = 0; k < right.length; k += 1) value += row[k]! * right[k]![column]!
    return value
  }))
}

function multiplyVector(matrix: readonly (readonly number[])[], vector: readonly number[]): number[] {
  if (matrix[0]!.length !== vector.length) throw new FoundationError("affine-shape", "Matrix and vector boundaries do not match.")
  return matrix.map((row) => dot(row, vector))
}

function dot(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) throw new FoundationError("affine-shape", "Vector boundaries do not match.")
  return left.reduce((total, value, index) => total + value * right[index]!, 0)
}

function subtract(left: readonly number[], right: readonly number[]): number[] {
  if (left.length !== right.length) throw new FoundationError("affine-shape", "Vector boundaries do not match.")
  return left.map((value, index) => value - right[index]!)
}

function subtractMatrices(left: readonly (readonly number[])[], right: readonly (readonly number[])[]): number[][] {
  if (left.length !== right.length || left.some((row, index) => row.length !== right[index]!.length)) throw new FoundationError("affine-shape", "Matrix boundaries do not match.")
  return left.map((row, rowIndex) => row.map((value, columnIndex) => value - right[rowIndex]![columnIndex]!))
}

function inverse(matrix: readonly (readonly number[])[]): number[][] {
  const size = matrix.length
  if (size === 0 || matrix.some((row) => row.length !== size)) throw new FoundationError("affine-invert", "Constraint innovation covariance must be square.")
  const scale = Math.max(1, ...matrix.flatMap((row) => row.map(Math.abs)))
  const augmented = matrix.map((row, index) => [
    ...row,
    ...Array.from({ length: size }, (_, column) => index === column ? 1 : 0),
  ])
  for (let column = 0; column < size; column += 1) {
    let pivotRow = column
    for (let row = column + 1; row < size; row += 1) if (Math.abs(augmented[row]![column]!) > Math.abs(augmented[pivotRow]![column]!)) pivotRow = row
    if (Math.abs(augmented[pivotRow]![column]!) <= PIVOT_TOLERANCE * scale) {
      throw new FoundationError("affine-singular", "Constraint covariance is singular or constraints are redundant; no correction was manufactured.")
    }
    ;[augmented[column], augmented[pivotRow]] = [augmented[pivotRow]!, augmented[column]!]
    const pivot = augmented[column]![column]!
    augmented[column] = augmented[column]!.map((value) => value / pivot)
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue
      const factor = augmented[row]![column]!
      augmented[row] = augmented[row]!.map((value, index) => value - factor * augmented[column]![index]!)
    }
  }
  return augmented.map((row) => row.slice(size))
}

function cleanSymmetry(matrix: number[][]): void {
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = row; column < matrix.length; column += 1) {
      const value = cleanNumber((matrix[row]![column]! + matrix[column]![row]!) / 2)
      matrix[row]![column] = value
      matrix[column]![row] = value
    }
  }
}

function cleanNumber(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value
}

function bounded(value: unknown, maximum = 256): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value)
}

function plain(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}
