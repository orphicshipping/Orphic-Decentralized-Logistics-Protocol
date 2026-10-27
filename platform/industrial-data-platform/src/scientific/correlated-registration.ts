import { FoundationError, hashCanonical } from "../foundation/canonical"

export type Vec3 = [number, number, number]
export type RigidTransform = { rotation: number[][]; translationM: Vec3 }

export type RegistrationControl = {
  id: string
  sourceM: Vec3
  observedReferenceM: Vec3
  sourceObservationId: string
}

export type CorrelatedRegistrationInput = {
  id: string
  sourceFrameId: string
  referenceFrameId: string
  classification: "SYNTHETIC" | "RECORDED"
  sourceTreatment: "FIXED_CONDITIONAL"
  initial: RigidTransform
  fit: RegistrationControl[]
  heldOut: RegistrationControl[]
  noise: {
    convention: "REFERENCE_XYZ_RESIDUAL_M2"
    controlOrder: string[]
    covariance: number[][]
    sourceObservationId: string
  }
  heldOutIndependence: "SYNTHETIC" | "OPERATOR_DECLARED" | "UNKNOWN"
}

export const CORRELATED_REGISTRATION_CONTRACT = {
  id: "registration.rigid-correlated",
  version: "registration.rigid-correlated.v1",
  solver: "GAUSS_NEWTON_BACKTRACKING_WHITENED_REORTHOGONALIZED_QR",
  residualCovariance: "DENSE_REFERENCE_XYZ_M2",
  sourceTreatment: "FIXED_CONDITIONAL",
  perturbation: "REFERENCE_TRANSLATION_XYZ_AND_LEFT_ROTATION_XYZ",
  maxIterations: 40,
  rankTolerance: 1e-8,
  translationStepToleranceM: 1e-8,
  rotationStepToleranceRad: 1e-8,
  outputAdmission: "UNADMITTED",
} as const

export function registerCorrelatedRigid(raw: CorrelatedRegistrationInput) {
  const input = validateRegistration(raw)
  const factor = cholesky(input.noise.covariance)
  let estimate = structuredClone(input.initial)
  let status: "ITERATION_LIMIT" | "UNOBSERVABLE_OR_ILL_CONDITIONED" | "LOCAL_STATIONARY" | "NO_DESCENT" = "ITERATION_LIMIT"
  let iterations = 0

  const evaluate = (transform: RigidTransform) => {
    const residual = lowerSolve(factor, residuals(input.fit, transform).flatMap((row) => row.vectorM))
    return { residual, cost: dot(residual, residual) }
  }
  const linearize = (transform: RigidTransform) => {
    const rawJacobian = input.fit.flatMap((control) => {
      const [x, y, z] = applyRigid({ rotation: transform.rotation, translationM: [0, 0, 0] }, control.sourceM)
      return [[1, 0, 0, 0, z, -y], [0, 1, 0, -z, 0, x], [0, 0, 1, y, -x, 0]]
    })
    const columns = Array.from({ length: 6 }, (_, index) => lowerSolve(factor, rawJacobian.map((row) => row[index])))
    return qr(rawJacobian.map((_, row) => columns.map((column) => column[row])), evaluate(transform).residual)
  }

  for (; iterations < CORRELATED_REGISTRATION_CONTRACT.maxIterations; iterations += 1) {
    const system = linearize(estimate)
    if (!system) {
      status = "UNOBSERVABLE_OR_ILL_CONDITIONED"
      break
    }
    if (
      norm(system.delta.slice(0, 3)) <= CORRELATED_REGISTRATION_CONTRACT.translationStepToleranceM
      && norm(system.delta.slice(3)) <= CORRELATED_REGISTRATION_CONTRACT.rotationStepToleranceRad
    ) {
      status = "LOCAL_STATIONARY"
      break
    }
    const cost = evaluate(estimate).cost
    let accepted = false
    for (let backtrack = 0; backtrack < 20; backtrack += 1) {
      const trial = retract(estimate, system.delta, 2 ** -backtrack)
      if (evaluate(trial).cost < cost) {
        estimate = trial
        accepted = true
        break
      }
    }
    if (!accepted) {
      status = "NO_DESCENT"
      break
    }
  }

  const system = linearize(estimate)
  const usable = status === "LOCAL_STATIONARY" && system !== null
  if (usable) validateTransform(estimate)
  const fitResiduals = usable ? residuals(input.fit, estimate) : []
  const heldOutResiduals = usable ? residuals(input.heldOut, estimate) : []
  const rms = (rows: typeof fitResiduals) => rows.length
    ? Math.sqrt(rows.reduce((sum, row) => sum + row.distanceM ** 2, 0) / rows.length)
    : null
  const lineage = [...new Set([
    ...input.fit.map((control) => control.sourceObservationId),
    ...input.heldOut.map((control) => control.sourceObservationId),
    input.noise.sourceObservationId,
  ])].sort()
  const payload = {
    contract: CORRELATED_REGISTRATION_CONTRACT.id,
    contractVersion: CORRELATED_REGISTRATION_CONTRACT.version,
    id: input.id,
    inputDigest: hashCanonical(input),
    method: CORRELATED_REGISTRATION_CONTRACT,
    status,
    iterations,
    sourceFrameId: input.sourceFrameId,
    referenceFrameId: input.referenceFrameId,
    units: "m" as const,
    classification: input.classification,
    transform: usable ? estimate : null,
    covariance: usable ? {
      convention: CORRELATED_REGISTRATION_CONTRACT.perturbation,
      units: "m_and_rad" as const,
      matrix: system.covariance,
      interpretation: "LOCAL_APPROXIMATION_CONDITIONAL_ON_SUPPLIED_ABSOLUTE_COVARIANCE" as const,
    } : null,
    fit: { residuals: fitResiduals, rmsM: rms(fitResiduals), weightedSquaredResidual: usable ? evaluate(estimate).cost : null },
    heldOut: { residuals: heldOutResiduals, rmsM: rms(heldOutResiduals), independence: input.heldOutIndependence, usedForEstimation: false },
    sourceObservationIds: lineage,
    fieldAccuracyEstablished: false,
    admission: "UNADMITTED" as const,
    authoritative: false,
  }
  return { ...payload, digest: hashCanonical(payload) }
}

export function applyRigid(transform: RigidTransform, point: Vec3): Vec3 {
  return transform.rotation.map((row, index) => row.reduce((sum, value, axis) => sum + value * point[axis], transform.translationM[index])) as Vec3
}

function validateRegistration(raw: CorrelatedRegistrationInput): CorrelatedRegistrationInput {
  const input = structuredClone(raw)
  exactKeys(input, ["id", "sourceFrameId", "referenceFrameId", "classification", "sourceTreatment", "initial", "fit", "heldOut", "noise", "heldOutIndependence"])
  if (!identifier(input.id) || !identifier(input.sourceFrameId) || !identifier(input.referenceFrameId) || input.sourceFrameId === input.referenceFrameId) {
    throw new FoundationError("registration", "Registration needs distinct, bounded input and reference frame identities.")
  }
  if (!(["SYNTHETIC", "RECORDED"] as const).includes(input.classification) || input.sourceTreatment !== "FIXED_CONDITIONAL") {
    throw new FoundationError("registration", "The correlated registration contract accepts synthetic or recorded fixed-source controls.")
  }
  if (!(["SYNTHETIC", "OPERATOR_DECLARED", "UNKNOWN"] as const).includes(input.heldOutIndependence)) {
    throw new FoundationError("registration", "Held-out independence must remain explicit.")
  }
  validateTransform(input.initial)
  if (!Array.isArray(input.fit) || input.fit.length < 3 || input.fit.length > 32 || !Array.isArray(input.heldOut) || input.heldOut.length > 32) {
    throw new FoundationError("registration", "Registration accepts 3–32 fit controls and at most 32 held-out controls.")
  }
  const ids = new Set<string>()
  for (const control of [...input.fit, ...input.heldOut]) {
    exactKeys(control, ["id", "sourceM", "observedReferenceM", "sourceObservationId"])
    if (!identifier(control.id) || ids.has(control.id) || !identifier(control.sourceObservationId)) {
      throw new FoundationError("registration", "Fit and held-out controls require unique identities and source observations.")
    }
    ids.add(control.id)
    vector(control.sourceM, 3, 10_000)
    vector(control.observedReferenceM, 3, 10_000)
  }
  exactKeys(input.noise, ["convention", "controlOrder", "covariance", "sourceObservationId"])
  if (
    input.noise.convention !== "REFERENCE_XYZ_RESIDUAL_M2"
    || !identifier(input.noise.sourceObservationId)
    || !Array.isArray(input.noise.controlOrder)
    || input.noise.controlOrder.length !== input.fit.length
    || new Set(input.noise.controlOrder).size !== input.fit.length
    || input.noise.controlOrder.some((controlId) => !input.fit.some((control) => control.id === controlId))
  ) {
    throw new FoundationError("registration", "Dense covariance requires a complete explicit fit-control order and source observation.")
  }
  const size = input.fit.length * 3
  if (!Array.isArray(input.noise.covariance) || input.noise.covariance.length !== size) {
    throw new FoundationError("registration", "Dense covariance must be a full 3N-by-3N matrix.")
  }
  for (const row of input.noise.covariance) vector(row, size, Number.MAX_VALUE)
  input.fit.sort((left, right) => left.id.localeCompare(right.id))
  input.heldOut.sort((left, right) => left.id.localeCompare(right.id))
  const order = input.fit.flatMap((control) => [0, 1, 2].map((axis) => input.noise.controlOrder.indexOf(control.id) * 3 + axis))
  input.noise.covariance = order.map((row) => order.map((column) => input.noise.covariance[row][column]))
  input.noise.controlOrder = input.fit.map((control) => control.id)
  cholesky(input.noise.covariance)
  return input
}

function validateTransform(transform: RigidTransform): void {
  exactKeys(transform, ["rotation", "translationM"])
  vector(transform.translationM, 3, 1e9)
  if (!Array.isArray(transform.rotation) || transform.rotation.length !== 3) throw new FoundationError("registration", "Rotation must be 3 by 3.")
  for (const row of transform.rotation) vector(row, 3, 2)
  for (let left = 0; left < 3; left += 1) {
    for (let right = 0; right < 3; right += 1) {
      const product = transform.rotation[left].reduce((sum, value, axis) => sum + value * transform.rotation[right][axis], 0)
      if (Math.abs(product - (left === right ? 1 : 0)) > 1e-8) throw new FoundationError("registration", "Rotation must be orthonormal.")
    }
  }
  const [a, b, c] = transform.rotation
  const determinant = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
  if (Math.abs(determinant - 1) > 1e-8) throw new FoundationError("registration", "Reflections are not rigid rotations.")
}

function residuals(controls: RegistrationControl[], transform: RigidTransform) {
  return controls.map((control) => {
    const predicted = applyRigid(transform, control.sourceM)
    const vectorM = predicted.map((value, index) => value - control.observedReferenceM[index])
    return { id: control.id, sourceObservationId: control.sourceObservationId, vectorM, distanceM: norm(vectorM) }
  })
}

function cholesky(matrix: number[][]): number[][] {
  const size = matrix.length
  const scale = Math.max(...matrix.map((row, index) => Math.abs(row[index])))
  const lower = matrix.map(() => Array(size).fill(0) as number[])
  if (!(scale > 0)) throw new FoundationError("registration-covariance", "Residual covariance must be positive definite.")
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      if (Math.abs(matrix[row][column] - matrix[column][row]) > scale * 1e-12) throw new FoundationError("registration-covariance", "Residual covariance must be symmetric.")
      const value = matrix[row][column] - lower[row].slice(0, column).reduce((sum, item, index) => sum + item * lower[column][index], 0)
      if (!Number.isFinite(value)) throw new FoundationError("registration-covariance", "Covariance factorization exceeded finite numerical range.")
      if (row === column) {
        if (value <= scale * 1e-12) throw new FoundationError("registration-covariance", "Residual covariance is singular, indefinite, or too ill-conditioned.")
        lower[row][column] = Math.sqrt(value)
      } else lower[row][column] = value / lower[column][column]
    }
  }
  return lower
}

function lowerSolve(lower: number[][], right: number[]): number[] {
  const result: number[] = []
  for (let row = 0; row < right.length; row += 1) result.push((right[row] - lower[row].slice(0, row).reduce((sum, value, column) => sum + value * result[column], 0)) / lower[row][row])
  return result
}

function upperSolve(upper: number[][], right: number[]): number[] {
  const result = Array(right.length).fill(0) as number[]
  for (let row = right.length - 1; row >= 0; row -= 1) result[row] = (right[row] - upper[row].slice(row + 1).reduce((sum, value, offset) => sum + value * result[row + offset + 1], 0)) / upper[row][row]
  return result
}

function qr(jacobian: number[][], residual: number[]) {
  const columns = Array.from({ length: 6 }, (_, column) => jacobian.map((row) => row[column]))
  const scales = columns.map(norm)
  if (scales.some((scale) => !Number.isFinite(scale) || scale === 0)) return null
  const q: number[][] = []
  const upper = Array.from({ length: 6 }, () => Array(6).fill(0) as number[])
  for (let column = 0; column < 6; column += 1) {
    const working = columns[column].map((value) => value / scales[column])
    for (let pass = 0; pass < 2; pass += 1) {
      for (let prior = 0; prior < column; prior += 1) {
        const amount = dot(q[prior], working)
        upper[prior][column] += amount
        working.forEach((_, row) => { working[row] -= amount * q[prior][row] })
      }
    }
    upper[column][column] = norm(working)
    if (upper[column][column] < CORRELATED_REGISTRATION_CONTRACT.rankTolerance) return null
    q.push(working.map((value) => value / upper[column][column]))
  }
  const delta = upperSolve(upper, q.map((column) => -dot(column, residual))).map((value, index) => value / scales[index])
  const inverseColumns = Array.from({ length: 6 }, (_, column) => upperSolve(upper, Array.from({ length: 6 }, (_, row) => row === column ? 1 : 0)))
  const inverse = Array.from({ length: 6 }, (_, row) => inverseColumns.map((column) => column[row] / scales[row]))
  return { delta, covariance: inverse.map((row) => inverse.map((other) => dot(row, other))) }
}

function retract(transform: RigidTransform, delta: number[], scale: number): RigidTransform {
  const rotationVector = delta.slice(3).map((value) => value * scale)
  const angle = norm(rotationVector)
  const [x, y, z] = rotationVector
  const skew = [[0, -z, y], [z, 0, -x], [-y, x, 0]]
  const first = angle < 1e-8 ? 1 - angle * angle / 6 : Math.sin(angle) / angle
  const second = angle < 1e-8 ? 0.5 - angle * angle / 24 : (1 - Math.cos(angle)) / (angle * angle)
  const exponential = skew.map((row, rowIndex) => row.map((value, columnIndex) => (rowIndex === columnIndex ? 1 : 0) + first * value + second * dot(row, skew.map((item) => item[columnIndex]))))
  return {
    rotation: exponential.map((row) => [0, 1, 2].map((column) => dot(row, transform.rotation.map((item) => item[column])))),
    translationM: transform.translationM.map((value, index) => value + scale * delta[index]) as Vec3,
  }
}

function exactKeys(value: object, expected: string[]): void {
  const keys = Object.keys(value).sort()
  const wanted = [...expected].sort()
  if (keys.length !== wanted.length || keys.some((key, index) => key !== wanted[index])) throw new FoundationError("registration-contract", "Registration input has missing or unexpected fields.")
}

function vector(value: unknown, length: number, maximum: number): asserts value is number[] {
  if (!Array.isArray(value) || value.length !== length || value.some((item) => typeof item !== "number" || !Number.isFinite(item) || Math.abs(item) > maximum)) {
    throw new FoundationError("registration", "Registration vectors and matrices must have bounded finite values.")
  }
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value)
}

function dot(left: number[], right: number[]): number {
  return left.reduce((sum, value, index) => sum + value * right[index], 0)
}

function norm(value: number[]): number {
  return Math.hypot(...value)
}
