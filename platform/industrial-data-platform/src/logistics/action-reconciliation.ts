import { canonical, hashCanonical } from "../foundation/canonical"
import { economicBase, economicReceipt, exact, identities, identity, integer, invalid, list, object, instant, supportHolds } from "./economic-contract"

export const ACTION_RECONCILIATION_TRANSFORMATIONS = {
  "logistics.action-reconciliation": { version: "logistics.action-reconciliation.v1", entrypoint: "src/logistics/action-reconciliation.ts", inputSchema: "logistics.action-reconciliation.request.v1", outputSchema: "logistics.action-reconciliation.receipt.v1" },
} as const

type Binding = { tenantId: string; actionId: string; recipientId: string; payloadDigest: string; idempotencyKey: string }
type AuthorizationClaim = Binding & {
  authorizationId: string; issuedAt: string; expiresAt: string; receivedAt: string | null
  sourceObservationIds: string[]
  revocation: { occurredAt: string; receivedAt: string; sourceObservationIds: string[] } | null
}
export type ActionEventKind = "INTENT_RECORDED" | "SEND_STARTED" | "NOT_SENT" | "ACK_ACCEPTED" | "ACK_REFUSED" | "OUTCOME_UNKNOWN" | "RECONCILED_ACCEPTED" | "RECONCILED_NOT_APPLIED"
export type ActionEvent = Binding & {
  id: string; sequence: number; attemptId: string; authorizationId: string | null; kind: ActionEventKind
  occurredAt: string | null; receivedAt: string | null; recipientReceiptId: string | null
  partial: boolean; sourceObservationIds: string[]; conflictsWith: string[]
}
type AttemptState = "INTENT_RECORDED" | "UNKNOWN" | "REPORTED_NOT_APPLIED" | "REPORTED_ACCEPTED" | "CONFLICT"
type Attempt = { attemptId: string; authorizationId: string | null; state: AttemptState; eventIds: string[]; recipientReceiptIds: string[] }
const BINDING = ["tenantId", "actionId", "recipientId", "payloadDigest", "idempotencyKey"] as const
const EVENT_KINDS: readonly ActionEventKind[] = ["INTENT_RECORDED", "SEND_STARTED", "NOT_SENT", "ACK_ACCEPTED", "ACK_REFUSED", "OUTCOME_UNKNOWN", "RECONCILED_ACCEPTED", "RECONCILED_NOT_APPLIED"]
const RECIPIENT_OUTCOMES: readonly ActionEventKind[] = ["ACK_ACCEPTED", "ACK_REFUSED", "RECONCILED_ACCEPTED", "RECONCILED_NOT_APPLIED"]
const digest = (value: unknown) => `sha256:${hashCanonical(value)}`

/** A no-network replay of supplied action-history claims. A timeout after send
 * is ambiguous until recipient evidence reconciles it. This does not verify
 * authorizations, issue commands, reserve keys or grant retry permission. */
export function assessActionReconciliation(value: unknown) {
  const base = economicBase(value, "logistics.action-reconciliation.request.v1"), data = base.data
  exact(data, ["action", "historyCoverage", "authorizations", "nextAuthorizationId", "events"])
  const used = new Set(base.support.conflictsWith)
  const sources = (v: unknown, empty = false) => {
    const refs = identities(v, empty ? 0 : 1, 16)
    refs.forEach(ref => { if (!base.inputObservationIds.includes(ref)) invalid("action source outside retained lineage"); used.add(ref) })
    return refs
  }
  const a = object(data.action); exact(a, [...BINDING, "kind", "sourceObservationIds"])
  const binding = parseBinding(a)
  if (binding.tenantId !== base.tenantId) invalid("action tenant mismatch")
  if (!["BOOKING_REQUEST", "HANDOFF_NOTICE", "DOCUMENT_DELIVERY"].includes(String(a.kind))) invalid("unsupported action kind")
  const action = { ...binding, kind: a.kind as "BOOKING_REQUEST" | "HANDOFF_NOTICE" | "DOCUMENT_DELIVERY", sourceObservationIds: sources(a.sourceObservationIds) }
  if (!["COMPLETE_DECLARED_ACTION_HISTORY", "PARTIAL", "UNKNOWN"].includes(String(data.historyCoverage))) invalid("explicit action history coverage required")
  const checkBinding = (row: Record<string, unknown>) => { const parsed = parseBinding(row); if (canonical(parsed) !== canonical(binding)) invalid("action payload, recipient, key or tenant binding differs"); return parsed }
  const authorizations: AuthorizationClaim[] = list(data.authorizations, 0, 16).map(v => {
    const r = object(v); exact(r, [...BINDING, "authorizationId", "issuedAt", "expiresAt", "receivedAt", "sourceObservationIds", "revocation"])
    const b = checkBinding(r), authorizationId = identity(r.authorizationId), issuedAt = instant(r.issuedAt), expiresAt = instant(r.expiresAt), receivedAt = time(r.receivedAt)
    if (issuedAt >= expiresAt || receivedAt !== null && issuedAt > receivedAt) invalid("authorization validity or receipt chronology")
    let revocation: AuthorizationClaim["revocation"] = null
    if (r.revocation !== null) {
      const revoke = object(r.revocation); exact(revoke, ["occurredAt", "receivedAt", "sourceObservationIds"])
      revocation = { occurredAt: instant(revoke.occurredAt), receivedAt: instant(revoke.receivedAt), sourceObservationIds: sources(revoke.sourceObservationIds) }
      if (revocation.occurredAt > revocation.receivedAt || revocation.occurredAt < issuedAt) invalid("revocation chronology")
    }
    return { ...b, authorizationId, issuedAt, expiresAt, receivedAt, revocation, sourceObservationIds: sources(r.sourceObservationIds) }
  })
  if (new Set(authorizations.map(r => r.authorizationId)).size !== authorizations.length) invalid("duplicate authorization identity")
  const nextAuthorizationId = data.nextAuthorizationId === null ? null : identity(data.nextAuthorizationId)
  if (nextAuthorizationId !== null && !authorizations.some(r => r.authorizationId === nextAuthorizationId)) invalid("next authorization claim missing")
  const eventMap = new Map<string, ActionEvent>(), duplicateEventIds = new Set<string>()
  for (const v of list(data.events, 0, 128)) {
    const r = object(v); exact(r, [...BINDING, "id", "sequence", "attemptId", "authorizationId", "kind", "occurredAt", "receivedAt", "recipientReceiptId", "partial", "sourceObservationIds", "conflictsWith"])
    const b = checkBinding(r), id = identity(r.id), sequence = integer(r.sequence, 0, 127), attemptId = identity(r.attemptId)
    const authorizationId = r.authorizationId === null ? null : identity(r.authorizationId), occurredAt = time(r.occurredAt), receivedAt = time(r.receivedAt)
    if (authorizationId !== null && !authorizations.some(a => a.authorizationId === authorizationId)) invalid("event authorization claim missing")
    if (!EVENT_KINDS.includes(r.kind as ActionEventKind) || typeof r.partial !== "boolean") invalid("action event kind or partiality")
    if (occurredAt !== null && receivedAt !== null && occurredAt > receivedAt) invalid("event follows its receipt")
    const kind = r.kind as ActionEventKind, recipientReceiptId = r.recipientReceiptId === null ? null : identity(r.recipientReceiptId)
    if (RECIPIENT_OUTCOMES.includes(kind) !== (recipientReceiptId !== null)) invalid("recipient outcome requires an exact receipt identity; other events cannot claim one")
    const event: ActionEvent = { ...b, id, sequence, attemptId, authorizationId, kind, occurredAt, receivedAt, recipientReceiptId,
      partial: r.partial, sourceObservationIds: sources(r.sourceObservationIds), conflictsWith: sources(r.conflictsWith, true) }
    const prior = eventMap.get(id)
    if (prior) { if (canonical(prior) !== canonical(event)) invalid("same action event identity has changed bytes"); duplicateEventIds.add(id) }
    else eventMap.set(id, event)
  }
  if (used.size !== base.inputObservationIds.length || base.inputObservationIds.some(ref => !used.has(ref))) invalid("action lineage must exactly equal all nested source and conflict references")
  const events = [...eventMap.values()].sort((x, y) => x.sequence - y.sequence)
  if (new Set(events.map(e => e.sequence)).size !== events.length) invalid("different action events claim the same sequence")
  const recipientReceipts = events.flatMap(e => e.recipientReceiptId === null ? [] : [e.recipientReceiptId])
  if (new Set(recipientReceipts).size !== recipientReceipts.length) invalid("recipient receipt identity reused across distinct action events")
  if (new Set(events.map(e => e.attemptId)).size > 16) invalid("action attempt budget exceeded")
  const holds = supportHolds(base)
  if (base.support.partial || data.historyCoverage !== "COMPLETE_DECLARED_ACTION_HISTORY") holds.push("ACTION_HISTORY_INCOMPLETE")
  const assessedEvents = events.map(event => {
    const reasons: string[] = []
    if (event.receivedAt === null || event.occurredAt === null) reasons.push("EVENT_TIME_UNKNOWN")
    if (event.receivedAt !== null && event.receivedAt > base.asOf || event.occurredAt !== null && event.occurredAt > base.asOf) reasons.push("AFTER_AS_OF")
    if (event.partial) reasons.push("PARTIAL_EVENT")
    if (event.conflictsWith.length) reasons.push("CONFLICTED_EVENT")
    // Later-received claims remain in lineage, but cannot change an earlier
    // known-at verdict. Unsupported already-known events hold that verdict.
    if (!reasons.includes("AFTER_AS_OF")) {
      if (reasons.length) holds.push("ACTION_EVENT_SUPPORT_INSUFFICIENT")
      if (base.support.receivedAt !== null && event.receivedAt !== null && event.receivedAt > base.support.receivedAt) holds.push("EVENT_AFTER_SUPPORT_RECEIPT")
    }
    return { ...event, included: reasons.length === 0, reasons }
  })
  const known = assessedEvents.filter(e => e.included)
  const attempts: Attempt[] = [], transitionFailures: { eventId: string; reason: string }[] = []
  let current: Attempt | null = null, previousTime: string | null = null
  const failTransition = (event: ActionEvent, reason: string) => {
    transitionFailures.push({ eventId: event.id, reason }); holds.push("ACTION_HISTORY_CONFLICT")
    if (current) current.state = "CONFLICT"
  }
  const authorizationHolds = (authorizationId: string | null, at: string, observedBy: string): string[] => {
    const claim = authorizations.find(r => r.authorizationId === authorizationId)
    if (!claim || claim.receivedAt === null || claim.receivedAt > observedBy) return ["AUTHORIZATION_SUPPORT_UNKNOWN"]
    const result: string[] = []
    if (at < claim.issuedAt) result.push("AUTHORIZATION_NOT_YET_VALID")
    if (at >= claim.expiresAt) result.push("AUTHORIZATION_EXPIRED")
    if (claim.revocation && claim.revocation.receivedAt <= base.asOf && claim.revocation.occurredAt <= at) result.push("AUTHORIZATION_REVOKED")
    return result
  }
  for (let i = 0; i < known.length; i++) {
    const event = known[i]!
    if (event.sequence !== i) { failTransition(event, "KNOWN_HISTORY_PREFIX_MISSING"); break }
    if (previousTime !== null && event.occurredAt! < previousTime) { failTransition(event, "EVENT_SEQUENCE_TIME_REGRESSION"); break }
    previousTime = event.occurredAt!
    if (event.kind === "INTENT_RECORDED") {
      if (attempts.some(a => a.attemptId === event.attemptId)) { failTransition(event, "ATTEMPT_ID_REUSED"); break }
      if (current !== null && current.state !== "REPORTED_NOT_APPLIED") { failTransition(event, "NEW_ATTEMPT_BEFORE_NONAPPLICATION_RESOLVED"); break }
      current = { attemptId: event.attemptId, authorizationId: event.authorizationId, state: "INTENT_RECORDED", eventIds: [event.id], recipientReceiptIds: [] }
      attempts.push(current)
      continue
    }
    if (!current || current.attemptId !== event.attemptId || current.authorizationId !== event.authorizationId) { failTransition(event, "EVENT_ATTEMPT_OR_AUTHORIZATION_MISMATCH"); break }
    current.eventIds.push(event.id)
    if (event.kind === "SEND_STARTED") {
      if (current.state !== "INTENT_RECORDED") { failTransition(event, "DUPLICATE_OR_UNRESOLVED_SEND"); break }
      // Record the possible effect even when the supplied authorization claim
      // would have forbidden the observed send. Never convert it to NOT_SENT.
      current.state = "UNKNOWN"
      holds.push(...authorizationHolds(event.authorizationId, event.occurredAt!, event.occurredAt!).map(reason => `OBSERVED_SEND_${reason}`))
    } else if (event.kind === "NOT_SENT") {
      if (current.state !== "INTENT_RECORDED") { failTransition(event, "LOCAL_FAILURE_CANNOT_CLEAR_SENT_EFFECT"); break }
      current.state = "REPORTED_NOT_APPLIED"
    } else if (event.kind === "OUTCOME_UNKNOWN") {
      if (current.state !== "UNKNOWN") { failTransition(event, "UNKNOWN_REQUIRES_UNRESOLVED_SEND"); break }
    } else {
      if (current.state !== "UNKNOWN") { failTransition(event, "RECIPIENT_OUTCOME_REQUIRES_UNRESOLVED_SEND"); break }
      current.state = event.kind === "ACK_ACCEPTED" || event.kind === "RECONCILED_ACCEPTED" ? "REPORTED_ACCEPTED" : "REPORTED_NOT_APPLIED"
      current.recipientReceiptIds.push(event.recipientReceiptId!)
    }
  }
  const effectState = transitionFailures.length ? "CONFLICT" : current?.state ?? "NOT_STARTED"
  const nextAuthorizationHolds = authorizationHolds(nextAuthorizationId, base.asOf, base.asOf)
  if (effectState === "INTENT_RECORDED" && current?.authorizationId !== nextAuthorizationId) nextAuthorizationHolds.push("PENDING_INTENT_AUTHORIZATION_DIFFERS")
  let nextStep: "REVIEWABLE_NEW_ATTEMPT" | "REVIEWABLE_PENDING_INTENT" | "REVIEWABLE_RETRY" | "RECONCILE_UNKNOWN" | "NO_RETRY" | "REQUEST_EVIDENCE"
  if (effectState === "UNKNOWN" || effectState === "CONFLICT") nextStep = "RECONCILE_UNKNOWN"
  else if (effectState === "REPORTED_ACCEPTED") nextStep = "NO_RETRY"
  else if (holds.length || nextAuthorizationHolds.length) nextStep = "REQUEST_EVIDENCE"
  else nextStep = effectState === "REPORTED_NOT_APPLIED" ? "REVIEWABLE_RETRY" : effectState === "INTENT_RECORDED" ? "REVIEWABLE_PENDING_INTENT" : "REVIEWABLE_NEW_ATTEMPT"
  const body = economicReceipt("logistics.action-reconciliation.receipt.v1", base, value, {
    status: holds.length ? "HELD" : "ASSESSED", action, actionIdentityDigest: digest({ ...binding, kind: action.kind }),
    historyDigest: digest(events), historyCoverage: data.historyCoverage, effectState, nextStep,
    attempts, events: assessedEvents, duplicateEventIds: [...duplicateEventIds].sort(), transitionFailures,
    holds: [...new Set(holds)], nextAuthorizationId, nextAuthorizationHolds,
    authorizationClaimsVerified: false, recipientEvidenceVerified: false, physicalCompletionEstablished: false,
    externalActionPerformed: false, retryAuthorized: false, authorizationRecheckRequired: true,
    limitations: [
      "This no-network replay assesses supplied, retained action-history claims. Recipient acknowledgement is not physical completion or independent recipient authentication.",
      "A complete declared snapshot and absent key are not transactional replay protection. Existing authenticated execution owners must reserve the exact action/key and recheck current authorization before any external action.",
      "REVIEWABLE_NEW_ATTEMPT, REVIEWABLE_PENDING_INTENT and REVIEWABLE_RETRY describe metadata eligible for human review only. No send, retry, authorization, booking, payment or physical command is performed.",
      "A send with no conclusive recipient outcome remains UNKNOWN. Local timeout or local post-send failure never establishes nonapplication.",
    ],
  }, holds.length > 0 || effectState === "UNKNOWN" || effectState === "CONFLICT" || nextAuthorizationHolds.length > 0, "RETAINED_CLAIM_ASSESSMENT")
  if (Buffer.byteLength(canonical(body)) > 256 * 1024) invalid("action receipt byte budget exceeded")
  return body
}

function parseBinding(r: Record<string, unknown>): Binding {
  if (typeof r.payloadDigest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(r.payloadDigest)) invalid("exact SHA-256 action payload binding required")
  return { tenantId: identity(r.tenantId), actionId: identity(r.actionId), recipientId: identity(r.recipientId), payloadDigest: r.payloadDigest, idempotencyKey: identity(r.idempotencyKey) }
}
function time(value: unknown): string | null { return value === null ? null : instant(value) }
