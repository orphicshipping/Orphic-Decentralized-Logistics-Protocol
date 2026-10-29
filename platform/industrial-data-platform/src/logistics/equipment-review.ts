import { canonical, hashCanonical } from "../foundation/canonical"
import { economicBase, economicReceipt, exact, identities, identity, instant, integer, invalid, list, object, supportHolds, unique } from "./economic-contract"
import { compare, industrialLineage, industrialTime } from "./material-genealogy"

export const EQUIPMENT_REVIEW_TRANSFORMATIONS = {
  "logistics.equipment-review": { version: "logistics.equipment-review.v1", entrypoint: "src/logistics/equipment-review.ts", inputSchema: "logistics.equipment-review.request.v1", outputSchema: "logistics.equipment-review.receipt.v1" },
} as const

/** The epoch covers every relevant retained event. It is a content identity,
 * not proof that the declared repair, inspection or approval happened. */
export function equipmentEpochDigest(prior: string | null, event: unknown): string {
  return `sha256:${hashCanonical({ contract: "logistics.equipment-epoch.v1", prior, event })}`
}
export function assessEquipmentReview(value: unknown) {
  const base = economicBase(value, "logistics.equipment-review.request.v1"), data = base.data
  exact(data, ["equipmentId", "requiredScopes", "events", "reviews", "cost"])
  const equipmentId = identity(data.equipmentId), commands = new Map<string, string>()
  const requiredScopes = identities(data.requiredScopes, 1, 3)
  if (requiredScopes.some(scope => !["HANDLING", "MOVE", "INSPECTION"].includes(scope))) invalid("equipment review scope")
  const rawEvents: Record<string, unknown>[] = [], duplicateCommandIds: string[] = []
  for (const v of list(data.events, 1, 64)) {
    const e = object(v); exact(e, ["id", "commandId", "equipmentId", "generation", "kind", "configurationRevision", "conditionRevision", "occurredAt", "receivedAt", "partial", "sourceObservationIds", "conflictsWith"])
    const commandId = identity(e.commandId), encoded = canonical(e), prior = commands.get(commandId)
    if (prior !== undefined) {
      if (prior !== encoded) invalid("equipment command id reused for different content")
      duplicateCommandIds.push(commandId); continue
    }
    commands.set(commandId, encoded); rawEvents.push(e)
  }
  const events = rawEvents.map(e => {
    const id = identity(e.id), generation = integer(e.generation, 0, 63)
    if (e.equipmentId !== equipmentId || !["BASELINE", "REPAIR", "CONFIGURATION", "CALIBRATION", "CONDITION", "CUSTODY"].includes(String(e.kind))) invalid("equipment event binding")
    return { id, commandId: identity(e.commandId), equipmentId, generation, kind: e.kind as string,
      configurationRevision: identity(e.configurationRevision), conditionRevision: identity(e.conditionRevision),
      ...industrialTime(e, base), ...industrialLineage(e, base), raw: e }
  }).sort((a, b) => a.generation - b.generation)
  unique(events.map(e => e.id))
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!
    if (e.generation !== i || (i === 0 ? e.kind !== "BASELINE" : e.kind === "BASELINE" || events[i - 1]!.occurredAt > e.occurredAt)) invalid("equipment generations must form one chronological baseline chain")
  }
  const holds = supportHolds(base); if (base.support.partial) holds.push("SOURCE_COVERAGE_PARTIAL")
  let epoch: string | null = null, currentGeneration: number | null = null, latestKnownTime: string | null = null, gap = false
  const epochs = events.map(e => {
    const { raw, ...retained } = e
    if (!e.included) { gap = true; return { ...retained, epochDigest: null } }
    if (gap) { holds.push("GENERATION_PREDECESSOR_NOT_KNOWN_AT"); return { ...retained, epochDigest: null } }
    epoch = equipmentEpochDigest(epoch, raw); currentGeneration = e.generation
    if (latestKnownTime === null || e.receivedAt > latestKnownTime) latestKnownTime = e.receivedAt
    if (e.partial || e.conflictsWith.length) holds.push("EQUIPMENT_EVENT_SUPPORT_HELD")
    return { ...retained, epochDigest: epoch }
  })
  if (currentGeneration === null) holds.push("BASELINE_NOT_KNOWN_AT")
  const reviews = list(data.reviews, 0, 64).map(v => {
    const r = object(v); exact(r, ["id", "equipmentId", "scope", "decision", "epochDigest", "supersedesReviewIds", "reviewedAt", "receivedAt", "validUntil", "partial", "sourceObservationIds", "conflictsWith"])
    const id = identity(r.id), reviewedAt = instant(r.reviewedAt), receivedAt = instant(r.receivedAt), validUntil = instant(r.validUntil), lineage = industrialLineage(r, base)
    const supersedesReviewIds = identities(r.supersedesReviewIds, 0, 16), included = reviewedAt <= base.asOf && receivedAt <= base.asOf
    if (r.equipmentId !== equipmentId || !["HANDLING", "MOVE", "INSPECTION"].includes(String(r.scope)) || !["ACCEPTABLE_CLAIM", "HOLD"].includes(String(r.decision))) invalid("equipment review binding")
    if (typeof r.epochDigest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(r.epochDigest) || validUntil <= reviewedAt || receivedAt < reviewedAt) invalid("equipment review epoch or validity")
    const reasons: string[] = []
    if (reviewedAt > base.asOf || receivedAt > base.asOf) reasons.push("REVIEW_AFTER_AS_OF")
    if (validUntil <= base.asOf) reasons.push("REVIEW_EXPIRED")
    if (r.epochDigest !== epoch) reasons.push("EQUIPMENT_EPOCH_CHANGED")
    if (latestKnownTime === null || reviewedAt < latestKnownTime) reasons.push("REVIEW_BEFORE_CURRENT_EVIDENCE")
    if (lineage.partial || lineage.conflictsWith.length) reasons.push("REVIEW_SUPPORT_HELD")
    if (r.decision === "HOLD") reasons.push("REVIEW_REPORTED_HOLD")
    return { id, equipmentId, scope: r.scope as string, decision: r.decision as string, epochDigest: r.epochDigest, supersedesReviewIds, included, reviewedAt, receivedAt, validUntil, ...lineage,
      status: reasons.length || holds.length ? "INVALID_OR_HELD" : "CURRENT_DECLARED_REVIEW", reasons }
  }).sort((a, b) => compare(a.id, b.id))
  unique(reviews.map(r => r.id))
  const byReview = new Map(reviews.map(r => [r.id, r]))
  for (const r of reviews) for (const id of r.supersedesReviewIds) {
    const prior = byReview.get(id)
    if (!prior || prior.scope !== r.scope || prior.reviewedAt >= r.reviewedAt || prior.receivedAt > r.receivedAt) invalid("review correction must bind earlier same-scope evidence")
  }
  // Preserve all rows. Only evidence known at the cutoff can supersede earlier
  // reviews. Expired/refused correction heads remain visible and cannot revive
  // an older acceptance. Epoch changes independently invalidate older reviews.
  const knownReviews = reviews.filter(r => r.included), superseded = new Set(knownReviews.flatMap(r => r.supersedesReviewIds))
  const scopeAssessments = [...requiredScopes].sort().map(scope => {
    const heads = knownReviews.filter(r => r.scope === scope && !superseded.has(r.id) && r.epochDigest === epoch)
    const reasons = [...holds]
    if (heads.length === 0) reasons.push("CURRENT_EPOCH_REVIEW_MISSING")
    if (heads.length > 1) reasons.push("COMPETING_CURRENT_REVIEW_HEADS")
    for (const head of heads) reasons.push(...head.reasons)
    return { scope, activeReviewIds: heads.map(r => r.id).sort(), status: reasons.length ? "HELD" : "CURRENT_DECLARED_REVIEW", reasons: [...new Set(reasons)].sort() }
  })
  const cost = object(data.cost); exact(cost, ["currency", "amountMinor"])
  if (cost.currency !== null && !["CAD", "USD"].includes(String(cost.currency))) invalid("equipment cost currency")
  const amountMinor = cost.amountMinor === null ? null : integer(cost.amountMinor, 0, 1e12)
  if (amountMinor !== null && cost.currency === null) invalid("known equipment cost needs a currency")
  const partial = holds.length > 0 || scopeAssessments.some(r => r.status !== "CURRENT_DECLARED_REVIEW")
  return economicReceipt("logistics.equipment-review.receipt.v1", base, value, { equipmentId, requiredScopes, currentGeneration, currentEpochDigest: epoch,
    status: partial ? "HELD" : "CURRENT_REVIEW_CLAIMS", holds: [...new Set(holds)].sort(), events: epochs, reviews, scopeAssessments, duplicateCommandIds: [...new Set(duplicateCommandIds)].sort(),
    cost: { currency: cost.currency as "CAD" | "USD" | null, amountMinor },
    repairVerified: false, reviewAuthorityEstablished: false, dispatchAuthorized: false, externalActionPerformed: false }, partial, "RETAINED_CLAIM_ASSESSMENT")
}
