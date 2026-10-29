import { economicBase, economicReceipt, exact, identities, identity, integer, invalid, list, object, parseGame, supportHolds } from "./economic-contract"

export const POLICY_REPLAY_TRANSFORMATIONS = {
  "simulation.policy-replay": { version: "simulation.policy-replay.v1", entrypoint: "src/logistics/policy-replay.ts", inputSchema: "simulation.policy-replay.request.v1", outputSchema: "simulation.policy-replay.receipt.v1" },
} as const
const POLICIES = ["ALWAYS_0", "ALWAYS_1", "ALTERNATING", "TIT_FOR_TAT", "SEEDED_RANDOM"] as const
type Policy = typeof POLICIES[number]
type Actor = { id: string; policy: Policy; view: "PAIR" | "DECLARED_POPULATION"; visibleActorIds: string[] }
type Event = { index: number; round: number; firstActorId: string; secondActorId: string; actions: [number, number]; costs: [number, number] }

/** Original bounded round-robin CPU reference. Histories, RNG and mutable policy
 * contexts belong to this invocation. No shared self-play object or live agent. */
export function replayPopulationPolicies(value: unknown) {
  const base = economicBase(value, "simulation.policy-replay.request.v1"), data = base.data
  exact(data, ["game", "actors", "seed", "rounds", "maxEvents"])
  const game = parseGame(object(data.game), false)
  if (game.actors.length !== 2 || game.actors.some(a => a.actions.length !== 2) || game.minimumProbability !== 0) invalid("policy replay requires a two-role binary game without mandatory mixing")
  const seed = integer(data.seed, 1, 0xffff_ffff), rounds = integer(data.rounds, 1, 32), maxEvents = integer(data.maxEvents, 0, 512)
  const actors: Actor[] = list(data.actors, 2, 16).map(v => {
    const a = object(v); exact(a, ["id", "policy", "view", "visibleActorIds"])
    if (!POLICIES.includes(a.policy as Policy) || !["PAIR", "DECLARED_POPULATION"].includes(String(a.view))) invalid("unsupported policy or information view")
    return { id: identity(a.id), policy: a.policy as Policy, view: a.view as Actor["view"], visibleActorIds: identities(a.visibleActorIds, 0, 15) }
  })
  if (new Set(actors.map(a => a.id)).size !== actors.length || actors.some(a => a.visibleActorIds.some(id => id === a.id || !actors.some(other => other.id === id)))) invalid("population identities or visibility")
  const holds = supportHolds(base)
  if (game.costs.some(t => t.some(c => c === null))) holds.push("COST_UNKNOWN")
  const events: Event[] = [], contexts = new Map(actors.map(a => {
    let rng = (2_166_136_261 ^ seed) >>> 0
    for (let i = 0; i < a.id.length; i++) rng = Math.imul(rng ^ a.id.charCodeAt(i), 16_777_619) >>> 0
    return [a.id, { moves: 0, rng: rng || 0x9e3779b9 }] as [string, { moves: number; rng: number }]
  }))
  const random = (context: { rng: number }) => { let state = context.rng; state ^= state << 13; state ^= state >>> 17; state ^= state << 5; context.rng = state >>> 0; return context.rng / 0x1_0000_0000 }
  const action = (actor: Actor, opponent: Actor): number => {
    const context = contexts.get(actor.id)!, move = context.moves++
    if (actor.policy === "ALWAYS_0") return 0
    if (actor.policy === "ALWAYS_1") return 1
    if (actor.policy === "ALTERNATING") return move % 2
    if (actor.policy === "SEEDED_RANDOM") return random(context) < 0.5 ? 0 : 1
    if (!actor.visibleActorIds.includes(opponent.id)) return 0
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i]!
      if (actor.view === "PAIR" && ![event.firstActorId, event.secondActorId].includes(actor.id)) continue
      if (event.firstActorId === opponent.id) return event.actions[0]
      if (event.secondActorId === opponent.id) return event.actions[1]
    }
    return 0
  }
  if (!holds.length) {
    execution: for (let round = 0; round < rounds; round++) for (let first = 0; first < actors.length; first++) for (let second = first + 1; second < actors.length; second++) {
      if (events.length >= maxEvents) break execution
      const a = actors[first]!, b = actors[second]!, firstAction = action(a, b), secondAction = action(b, a), cell = 2 * firstAction + secondAction
      events.push({ index: events.length, round, firstActorId: a.id, secondActorId: b.id, actions: [firstAction, secondAction], costs: [game.costs[0]![cell]!, game.costs[1]![cell]!] })
    }
  }
  const requiredEvents = rounds * actors.length * (actors.length - 1) / 2
  const termination = holds.length ? "HELD" : events.length === requiredEvents ? "COMPLETE" : "BUDGET_EXHAUSTED"
  const statistics = actors.map(actor => {
    let interactions = 0, totalCost = 0, actionZeroCount = 0
    for (const event of events) {
      const role = event.firstActorId === actor.id ? 0 : event.secondActorId === actor.id ? 1 : null
      if (role !== null) { interactions++; totalCost += event.costs[role]; if (event.actions[role] === 0) actionZeroCount++ }
    }
    return { id: actor.id, policy: actor.policy, view: actor.view, interactions, totalCost: holds.length ? null : totalCost,
      meanCost: interactions ? totalCost / interactions : null, actionZeroFraction: interactions ? actionZeroCount / interactions : null }
  })
  return economicReceipt("simulation.policy-replay.receipt.v1", base, value, {
    termination, holds, seed, rng: "PER_ACTOR_XORSHIFT32_FNV1A_SEED_V1", rounds, eventBudget: maxEvents, requiredEvents, processedEvents: events.length,
    schedule: "INPUT_ACTOR_ORDER_DISTINCT_UNORDERED_PAIRS_PER_ROUND", actorOrder: actors.map(a => a.id), events, actors: statistics,
    censored: termination !== "COMPLETE", informationAuthority: "DECLARED_SYNTHETIC_VIEWS_ONLY", costUnit: game.costUnit,
    assumptions: ["Only the supplied fictional population exists; real counterparties are not predicted.", "The first and second actor use the declared first and second cost tensors; role exposure can differ.", "Mean costs normalize processed interactions only; censored totals are not full-horizon estimates.", "Information masks are scenario declarations, not a grant to access real cross-tenant data."],
  }, base.support.partial || termination !== "COMPLETE")
}
