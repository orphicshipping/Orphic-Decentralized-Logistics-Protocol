import type { FiniteGame, GameCandidate } from "./economic-contract"

/** Independent reference evaluator: no solver calls, inferred probabilities,
 * clipping, renormalization, surrogate derivatives or domain authority. */
export function validateGameCandidate(game: FiniteGame, candidate: GameCandidate) {
  const failures: string[] = []
  if (candidate.status !== "CONVERGED") failures.push("SOLVER_NOT_CONVERGED")
  const vectors = candidate.probabilities, sizes = game.actors.map(a => a.actions.length)
  const dimensions = vectors.length === sizes.length && vectors.every((p, i) => p.length === sizes[i])
  if (!dimensions) failures.push("STRATEGY_DIMENSIONS")
  if (vectors.some(p => p.some(v => !Number.isFinite(v) || v < game.minimumProbability || v > 1))) failures.push("PROBABILITY_BOUNDS")
  if (vectors.some(p => Math.abs(p.reduce((sum, v) => sum + v, 0) - 1) > 32 * Number.EPSILON * Math.max(1, p.length))) failures.push("PROBABILITY_NORMALIZATION")
  if (game.costs.some(t => t.some(c => c === null))) failures.push("COST_UNKNOWN")
  if (failures.length) return { valid: false, failures, expectedCosts: null, bestResponseCosts: null, deviationGains: null, maxDeviationGain: null, arithmeticErrorBound: null }
  const expectedCosts = Array<number>(sizes.length).fill(0), actionCosts = sizes.map(n => Array<number>(n).fill(0))
  for (let cell = 0; cell < game.costs[0]!.length; cell++) {
    let remaining = cell
    const actions = sizes.map(() => 0)
    for (let i = sizes.length - 1; i >= 0; i--) { actions[i] = remaining % sizes[i]!; remaining = Math.floor(remaining / sizes[i]!) }
    for (let actor = 0; actor < sizes.length; actor++) {
      let others = 1
      for (let j = 0; j < sizes.length; j++) if (j !== actor) others *= vectors[j]![actions[j]!]!
      const contribution = game.costs[actor]![cell]! * others
      actionCosts[actor]![actions[actor]!]! += contribution
      expectedCosts[actor]! += contribution * vectors[actor]![actions[actor]!]!
    }
  }
  // A restricted best response places the mandatory floor on every action,
  // with all remaining mass on a cheapest action.
  const bestResponseCosts = actionCosts.map((c, i) => game.minimumProbability * c.reduce((s, v) => s + v, 0) + (1 - sizes[i]! * game.minimumProbability) * Math.min(...c))
  const deviationGains = expectedCosts.map((v, i) => Math.max(0, v - bestResponseCosts[i]!))
  const arithmeticErrorBound = 64 * Number.EPSILON * game.costs[0]!.length * Math.max(1, ...game.costs.flat().map(v => Math.abs(v!)))
  const maxDeviationGain = Math.max(...deviationGains)
  if (maxDeviationGain > game.tolerance + arithmeticErrorBound) failures.push("PROFITABLE_UNILATERAL_DEVIATION")
  return { valid: failures.length === 0, failures, expectedCosts, bestResponseCosts, deviationGains, maxDeviationGain, arithmeticErrorBound }
}
