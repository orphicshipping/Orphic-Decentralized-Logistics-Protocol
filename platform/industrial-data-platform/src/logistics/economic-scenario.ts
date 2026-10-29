import { assessMoldingReadiness } from "./molding-readiness"
import { assessFiniteGame } from "./finite-game"
import { economicBase, economicReceipt, exact, identity, invalid, list, object, supportHolds, unique } from "./economic-contract"

export const ECONOMIC_SCENARIO_TRANSFORMATIONS = {
  "logistics.economic-scenario": { version: "logistics.economic-scenario.v1", entrypoint: "src/logistics/economic-scenario.ts", inputSchema: "logistics.economic-scenario.request.v1", outputSchema: "logistics.economic-scenario.receipt.v1" },
} as const

/** Compose existing material/tool/machine feasibility with game diagnostics.
 * A valid abstract game never rescues an unsupported physical operating plan. */
export function assessEconomicScenario(value: unknown) {
  const base = economicBase(value, "logistics.economic-scenario.request.v1"), data = base.data
  exact(data, ["molding", "game", "decisionActorId", "actionPlans"])
  const moldingInput = object(data.molding), gameInput = object(data.game)
  for (const child of [moldingInput, gameInput]) if (child.tenantId !== base.tenantId || child.asOf !== base.asOf) invalid("children must share parent tenant and evidence cutoff")
  const molding = assessMoldingReadiness(moldingInput), game = assessFiniteGame(gameInput)
  const childRefs = new Set([...molding.sourceObservationIds, ...game.sourceObservationIds])
  if (childRefs.size !== base.inputObservationIds.length || base.inputObservationIds.some(id => !childRefs.has(id))) invalid("composition requires exact child source union")
  const decisionActorId = identity(data.decisionActorId), actorIndex = game.result.actorOrder.indexOf(decisionActorId)
  if (actorIndex < 0) invalid("decision actor not declared in game")
  const actions = game.result.actionOrder[actorIndex]!
  const actionPlans = list(data.actionPlans, actions.length, actions.length).map(v => { const p = object(v); exact(p, ["actionId", "planId"]); return { actionId: identity(p.actionId), planId: identity(p.planId) } })
  unique(actionPlans.map(p => p.actionId))
  if (actions.some(action => !actionPlans.some(p => p.actionId === action))) invalid("every decision action requires a plan mapping")
  const actionSupport = actions.map(actionId => {
    const planId = actionPlans.find(p => p.actionId === actionId)!.planId
    const plan = molding.result.scenarios.find(p => p.id === planId)
    if (!plan) invalid("mapped molding plan is absent")
    return { actionId, planId, status: plan.status, reasons: plan.reasons }
  })
  const holds = supportHolds(base)
  if (game.result.status !== "CANDIDATES_VALIDATED") holds.push("GAME_CANDIDATE_NOT_VALIDATED")
  const candidates = game.result.candidates.map((candidate, index) => {
    const unsupportedActionIds = candidate.assessment.valid
      ? actionSupport.filter((s, i) => candidate.probabilities[actorIndex]![i]! > 0 && s.status !== "REVIEW_CANDIDATE").map(s => s.actionId)
      : [...actions]
    return { candidateIndex: index, reviewSupported: candidate.assessment.valid && holds.length === 0 && unsupportedActionIds.length === 0, unsupportedActionIds }
  })
  const reviewSupported = candidates.some(c => c.reviewSupported)
  if (!reviewSupported) holds.push("NO_OPERATIONALLY_SUPPORTED_CANDIDATE")
  return economicReceipt("logistics.economic-scenario.receipt.v1", base, value, {
    status: reviewSupported ? "REVIEW_CANDIDATES" : "HELD", holds, decisionActorId, actionSupport, candidates, molding, game,
    interpretation: "Conditional review of supplied incentive and physical-plan claims; no price, substitution, booking or dispatch is authorized.",
  }, base.support.partial || molding.partial || game.partial || !reviewSupported)
}
