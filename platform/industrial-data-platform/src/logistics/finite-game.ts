import { economicBase, economicReceipt, identity, invalid, list, object, exact, parseGame, supportHolds, type FiniteGame, type GameCandidate } from "./economic-contract"
import { validateGameCandidate } from "./finite-game-validation"

export const ECONOMIC_GAME_TRANSFORMATIONS = {
  "simulation.finite-game": { version: "simulation.finite-game.v1", entrypoint: "src/logistics/finite-game.ts", inputSchema: "simulation.finite-game.request.v1", outputSchema: "simulation.finite-game.receipt.v1" },
} as const

export function assessFiniteGame(value: unknown) {
  const base = economicBase(value, "simulation.finite-game.request.v1"), game = parseGame(base.data)
  const holds = supportHolds(base)
  if (game.costs.some(t => t.some(c => c === null))) holds.push("COST_UNKNOWN")
  const supplied = base.data.candidate === null ? null : parseCandidate(base.data.candidate)
  const candidates: { probabilities: number[][]; solverId: string; assessment: ReturnType<typeof validateGameCandidate> }[] = []
  if (!holds.length) {
    for (const candidate of supplied ? [supplied] : generateGameCandidates(game)) {
      const assessment = validateGameCandidate(game, candidate)
      if (supplied || assessment.valid) candidates.push({ probabilities: candidate.probabilities, solverId: candidate.solverId, assessment })
    }
  }
  const status = holds.length ? "HELD" : candidates.length && candidates.every(c => c.assessment.valid) ? "CANDIDATES_VALIDATED" : supplied ? "CANDIDATE_REJECTED" : "NO_CANDIDATE_ESTABLISHED"
  return economicReceipt("simulation.finite-game.receipt.v1", base, value, {
    status, holds, candidates, actorOrder: game.actors.map(a => a.id), actionOrder: game.actors.map(a => a.actions),
    cellOrder: "ROW_MAJOR_LAST_ACTOR_FASTEST", objective: "MINIMIZE_DECLARED_COST", costUnit: game.costUnit,
    minimumProbability: game.minimumProbability, tolerance: game.tolerance,
    candidateMethod: supplied ? "SUPPLIED_CANDIDATE_INDEPENDENTLY_CHECKED" : "BOUNDED_PRODUCT_VERTICES_AND_INTERIOR_2X2",
    validator: "simulation.finite-game-reference.v1", completeEquilibriumSetEstablished: false,
    sensitivity: "NOT_COMPUTED", uncertainty: "SUPPLIED_COST_CLAIMS_ONLY_NO_EMPIRICAL_CALIBRATION",
  }, base.support.partial || holds.length > 0 || status !== "CANDIDATES_VALIDATED")
}

function parseCandidate(value: unknown): GameCandidate {
  const c = object(value); exact(c, ["solverId", "status", "probabilities"])
  const solverId = identity(c.solverId)
  if (!["CONVERGED", "NONCONVERGED", "PARTIAL"].includes(String(c.status))) invalid("solver status required")
  const probabilities = list(c.probabilities, 0, 4).map(v => list(v, 0, 4).map(n => { if (typeof n !== "number") invalid("numeric probability required"); return n }))
  return { solverId, status: c.status as GameCandidate["status"], probabilities }
}

/** Original small CPU candidate generator. Correctness is checked separately;
 * this does not import PATH, assume uniqueness or cover every mixed N-player case. */
export function generateGameCandidates(game: FiniteGame): GameCandidate[] {
  const sizes = game.actors.map(a => a.actions.length), out: GameCandidate[] = []
  const add = (probabilities: number[][]) => {
    if (out.some(c => c.probabilities.every((p, i) => p.every((v, j) => Math.abs(v - probabilities[i]![j]!) < 1e-14)))) return
    out.push({ solverId: "orphic-cpu-finite-game-v1", status: "CONVERGED", probabilities })
  }
  for (let cell = 0; cell < game.costs[0]!.length; cell++) {
    let remaining = cell
    const chosen = sizes.map(() => 0)
    for (let i = sizes.length - 1; i >= 0; i--) { chosen[i] = remaining % sizes[i]!; remaining = Math.floor(remaining / sizes[i]!) }
    add(sizes.map((n, i) => Array.from({ length: n }, (_, a) => game.minimumProbability + (a === chosen[i] ? 1 - n * game.minimumProbability : 0))))
  }
  if (sizes.length === 2 && sizes.every(n => n === 2)) {
    const a = game.costs[0]!, b = game.costs[1]!
    const denominatorQ = a[0]! - a[1]! - a[2]! + a[3]!, denominatorP = b[0]! - b[1]! - b[2]! + b[3]!
    if (denominatorP !== 0 && denominatorQ !== 0) {
      const p = (b[3]! - b[2]!) / denominatorP, q = (a[3]! - a[1]!) / denominatorQ
      if ([p, q].every(v => Number.isFinite(v) && v >= game.minimumProbability && v <= 1 - game.minimumProbability)) add([[p, 1 - p], [q, 1 - q]])
    }
  }
  return out
}
