import { FoundationError } from "../foundation/canonical"

/**
 * Held-out comparison on supplied rows.
 * beatsBaseline is computed. It is not a flag the caller sets.
 */

export type HeldOutRow = {
  id: string
  actual: number
  model: number
  baseline: number
}

export function compareHeldOut(input: {
  modelVersion: string
  baselineVersion: string
  training: readonly HeldOutRow[]
  heldOut: readonly HeldOutRow[]
}): {
  heldOut: true
  beatsBaseline: boolean
  modelMae: number
  baselineMae: number
  modelVersion: string
  baselineVersion: string
  uncertainty: string
} {
  if (!input.modelVersion || !input.baselineVersion) {
    throw new FoundationError("model", "A comparison needs a model version and a baseline version.")
  }
  if (input.training.length < 1 || input.heldOut.length < 1) {
    throw new FoundationError("model", "Training rows and held-out rows are both required.")
  }
  const trainingIds = new Set(input.training.map((row) => row.id))
  if (input.heldOut.some((row) => trainingIds.has(row.id))) {
    throw new FoundationError("model", "A held-out row is also in the training rows. That comparison is refused.")
  }
  const modelMae = meanAbsolute(input.heldOut.map((row) => Math.abs(row.model - row.actual)))
  const baselineMae = meanAbsolute(input.heldOut.map((row) => Math.abs(row.baseline - row.actual)))
  return {
    heldOut: true,
    beatsBaseline: modelMae < baselineMae,
    modelMae,
    baselineMae,
    modelVersion: input.modelVersion,
    baselineVersion: input.baselineVersion,
    uncertainty: "Mean absolute error on the held-out ids. The rows are a fixture, not a customer history.",
  }
}

function meanAbsolute(values: number[]): number {
  if (values.some((value) => !Number.isFinite(value))) {
    throw new FoundationError("model", "A comparison row contains a non-finite number.")
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length
}
