import { FoundationError } from "../foundation/canonical"

const TASKS = {
  "mass-sum-2": {
    coordinates: ["mass-1", "mass-2"] as const,
    unit: "kg" as const,
    evaluate(point: readonly [number, number]) { return [point[0] + point[1]] },
    analytic() { return [[1, 1]] as const },
  },
} as const
type TaskId = keyof typeof TASKS

/** An independent reference for one declared task. A caller-supplied matrix is not derivative evidence. */
export function checkDeclaredDerivative(input: {
  taskId: TaskId
  frame: string
  time: string
  point: readonly [number, number]
  suppliedJacobian: readonly (readonly number[])[]
  evidence: "SUPPLIED_MATRIX" | "INDEPENDENT_ORACLE"
}) {
  const task = TASKS[input.taskId]
  if (!task) fail("The derivative task is not in the independent reference set.")
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(input.frame)) fail("Derivative evidence requires an explicit coordinate frame.")
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.time) || new Date(input.time).toISOString() !== input.time) fail("Derivative evidence requires a canonical UTC time association.")
  if (input.point.length !== 2 || input.point.some(value => !Number.isSafeInteger(value) || value < -1000 || value > 1000)) fail("This reference accepts two integer coordinates inside its bound.")
  const analytic = task.analytic().map(row => [...row])
  const difference = centralDifference(task.evaluate, input.point)
  const suppliedMatches = sameMatrix(input.suppliedJacobian, analytic) && sameMatrix(difference, analytic)
  const independent = input.evidence === "INDEPENDENT_ORACLE"
  return {
    contract: "scientific.derivative-oracle.v1" as const,
    taskId: input.taskId,
    sourceAssociation: { frame: input.frame, time: input.time, coordinates: [...task.coordinates], unit: task.unit },
    analyticJacobian: analytic,
    finiteDifferenceJacobian: difference,
    derivativeCheck: independent && suppliedMatches ? "INDEPENDENT_REFERENCE_MATCH" as const : "UNQUALIFIED" as const,
    qualifiedDerivativeEvidence: independent && suppliedMatches,
    suppliedMatrixAloneQualified: false as const,
    fieldQualificationEstablished: false as const,
    reason: independent ? (suppliedMatches ? null : "SUPPLIED_JACOBIAN_DIFFERS_FROM_INDEPENDENT_REFERENCE") : "SUPPLIED_MATRIX_IS_NOT_DERIVATIVE_EVIDENCE",
  }
}

function centralDifference(evaluate: (point: readonly [number, number]) => number[], point: readonly [number, number]) {
  return [0, 1].map(column => {
    const plus = [...point] as [number, number]
    const minus = [...point] as [number, number]
    plus[column] += 1
    minus[column] -= 1
    const upper = evaluate(plus), lower = evaluate(minus)
    return upper.map((value, row) => (value - lower[row]!) / 2)
  }).reduce<number[][]>((rows, column, index) => {
    column.forEach((value, row) => { rows[row] ??= []; rows[row]![index] = value })
    return rows
  }, [])
}
function sameMatrix(left: readonly (readonly number[])[], right: readonly (readonly number[])[]) {
  return left.length === right.length && left.every((row, i) => row.length === right[i]!.length && row.every((value, j) => value === right[i]![j]))
}
function fail(message: string): never { throw new FoundationError("derivative-oracle", message, 409) }
