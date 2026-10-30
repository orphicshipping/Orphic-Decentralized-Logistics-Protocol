import assert from "node:assert/strict"
import test from "node:test"
import { assessActionReconciliation, type ActionEvent } from "../src/logistics/action-reconciliation"
import { actionReconciliationFixture } from "../src/pilot/action-reconciliation-rehearsal"

type Request = ReturnType<typeof actionReconciliationFixture>
const append = (r: Request, kind: ActionEvent["kind"], extra: Partial<ActionEvent> = {}) => {
  const sequence = r.data.events.length, e = { ...r.data.events[0]!, id: `event-${sequence}`, sequence, kind,
    occurredAt: "2026-10-29T11:10:00.000Z", receivedAt: "2026-10-29T11:10:00.000Z", ...extra }
  r.data.events.push(e); return e
}

test("a post-send timeout remains unknown and cannot authorize any retry or external action", () => {
  const input = actionReconciliationFixture(), before = structuredClone(input), receipt = assessActionReconciliation(input)
  assert.equal(receipt.result.effectState, "UNKNOWN")
  assert.equal(receipt.result.nextStep, "RECONCILE_UNKNOWN")
  assert.equal(receipt.result.retryAuthorized, false)
  assert.equal(receipt.result.externalActionPerformed, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.partial, true)
  assert.deepEqual(input, before)
})

test("known pre-send failure permits only review, whereas local failure after send cannot clear uncertainty", () => {
  const r = actionReconciliationFixture(); r.data.events.length = 1
  append(r, "NOT_SENT")
  const review = assessActionReconciliation(r)
  assert.equal(review.result.effectState, "REPORTED_NOT_APPLIED")
  assert.equal(review.result.nextStep, "REVIEWABLE_RETRY")
  assert.equal(review.result.authorizationRecheckRequired, true)
  const ambiguous = actionReconciliationFixture(); append(ambiguous, "NOT_SENT")
  const held = assessActionReconciliation(ambiguous)
  assert.equal(held.result.status, "HELD")
  assert.equal(held.result.nextStep, "RECONCILE_UNKNOWN")
  assert.equal(held.result.transitionFailures[0]!.reason, "LOCAL_FAILURE_CANNOT_CLEAR_SENT_EFFECT")
})

test("an existing intent remains bound to its authorization and is distinct from creating another attempt", () => {
  const r = actionReconciliationFixture(); r.data.events.length = 1
  assert.equal(assessActionReconciliation(r).result.nextStep, "REVIEWABLE_PENDING_INTENT")
  r.data.authorizations.push({ ...r.data.authorizations[0]!, authorizationId: "replacement-claim" })
  r.data.nextAuthorizationId = "replacement-claim"
  const result = assessActionReconciliation(r)
  assert.equal(result.result.nextStep, "REQUEST_EVIDENCE")
  assert.ok(result.result.nextAuthorizationHolds.includes("PENDING_INTENT_AUTHORIZATION_DIFFERS"))
})

test("recipient evidence resolves ambiguity but acceptance never proves physical delivery", () => {
  for (const kind of ["ACK_ACCEPTED", "RECONCILED_ACCEPTED", "ACK_REFUSED", "RECONCILED_NOT_APPLIED"] as const) {
    const r = actionReconciliationFixture(); append(r, kind, { recipientReceiptId: "recipient-receipt-1" })
    const output = assessActionReconciliation(r), accepted = kind.endsWith("ACCEPTED")
    assert.equal(output.result.effectState, accepted ? "REPORTED_ACCEPTED" : "REPORTED_NOT_APPLIED")
    assert.equal(output.result.nextStep, accepted ? "NO_RETRY" : "REVIEWABLE_RETRY")
    assert.equal(output.result.physicalCompletionEstablished, false)
    assert.equal(output.result.recipientEvidenceVerified, false)
    assert.deepEqual(output.result.attempts[0]!.recipientReceiptIds, ["recipient-receipt-1"])
  }
})

test("late acknowledgements do not change an earlier known-at result and preserve the old history", () => {
  const r = actionReconciliationFixture(), original = assessActionReconciliation(r)
  append(r, "ACK_ACCEPTED", { recipientReceiptId: "recipient-receipt-1", receivedAt: "2026-10-29T12:30:00.000Z" })
  const prior = assessActionReconciliation(r)
  assert.equal(prior.result.effectState, original.result.effectState)
  assert.equal(prior.result.nextStep, original.result.nextStep)
  assert.deepEqual(prior.result.events.at(-1)!.reasons, ["AFTER_AS_OF"])
  r.asOf = "2026-10-29T13:00:00.000Z"; r.support.receivedAt = "2026-10-29T12:30:00.000Z"
  const later = assessActionReconciliation(r)
  assert.equal(later.result.effectState, "REPORTED_ACCEPTED")
  assert.equal(original.result.effectState, "UNKNOWN")
  assert.equal(later.result.actionIdentityDigest, prior.result.actionIdentityDigest)
  assert.notEqual(later.contentDigest, prior.contentDigest)
})

test("an exact repeated event is idempotent; identity reuse with changed bytes is rejected", () => {
  const r = actionReconciliationFixture(), first = assessActionReconciliation(r)
  r.data.events.push(structuredClone(r.data.events[1]!))
  const replay = assessActionReconciliation(r)
  assert.equal(replay.result.historyDigest, first.result.historyDigest)
  assert.deepEqual(replay.result.duplicateEventIds, ["send-1"])
  assert.equal(replay.result.attempts.length, 1)
  r.data.events.at(-1)!.payloadDigest = `sha256:${"b".repeat(64)}`
  assert.throws(() => assessActionReconciliation(r), /binding differs/)
  r.data.events.at(-1)!.payloadDigest = r.data.action.payloadDigest
  r.data.events.at(-1)!.receivedAt = "2026-10-29T11:01:01.000Z"
  assert.throws(() => assessActionReconciliation(r), /changed bytes/)
})

test("a second send or a new attempt cannot evade an unresolved outcome", () => {
  const r = actionReconciliationFixture(); append(r, "SEND_STARTED")
  assert.equal(assessActionReconciliation(r).result.transitionFailures[0]!.reason, "DUPLICATE_OR_UNRESOLVED_SEND")
  const parallel = actionReconciliationFixture(); append(parallel, "INTENT_RECORDED", { attemptId: "attempt-2" })
  assert.equal(assessActionReconciliation(parallel).result.transitionFailures[0]!.reason, "NEW_ATTEMPT_BEFORE_NONAPPLICATION_RESOLVED")
})

test("reconciled nonapplication permits a separately identified attempt with the same bound key", () => {
  const r = actionReconciliationFixture(); append(r, "RECONCILED_NOT_APPLIED", { recipientReceiptId: "reconciled-receipt-1" })
  append(r, "INTENT_RECORDED", { attemptId: "attempt-2" })
  append(r, "SEND_STARTED", { attemptId: "attempt-2" })
  const next = assessActionReconciliation(r)
  assert.equal(next.result.status, "ASSESSED")
  assert.deepEqual(next.result.attempts.map(a => a.state), ["REPORTED_NOT_APPLIED", "UNKNOWN"])
  assert.equal(next.result.nextStep, "RECONCILE_UNKNOWN")
  assert.equal(new Set(next.result.events.map(e => e.idempotencyKey)).size, 1)
})

test("tenant, payload, recipient, key and authorization bindings reject substitution", () => {
  for (const key of ["tenantId", "actionId", "recipientId", "payloadDigest", "idempotencyKey"] as const) {
    const r = actionReconciliationFixture(); r.data.events[1]![key] = key === "payloadDigest" ? `sha256:${"c".repeat(64)}` : "different-value"
    assert.throws(() => assessActionReconciliation(r), /binding differs/)
    const a = actionReconciliationFixture(); a.data.authorizations[0]![key] = key === "payloadDigest" ? `sha256:${"c".repeat(64)}` : "different-value"
    assert.throws(() => assessActionReconciliation(a), /binding differs/)
  }
  const r = actionReconciliationFixture(); r.data.events[1]!.authorizationId = "unknown-claim"
  assert.throws(() => assessActionReconciliation(r), /authorization claim missing/)
})

test("receipt replay and changing authorization within an attempt cannot clear a new possible effect", () => {
  const r = actionReconciliationFixture(); append(r, "RECONCILED_NOT_APPLIED", { recipientReceiptId: "receipt-reused" })
  append(r, "INTENT_RECORDED", { attemptId: "attempt-2" }); append(r, "SEND_STARTED", { attemptId: "attempt-2" })
  append(r, "ACK_ACCEPTED", { attemptId: "attempt-2", recipientReceiptId: "receipt-reused" })
  assert.throws(() => assessActionReconciliation(r), /receipt identity reused/)
  const switched = actionReconciliationFixture()
  switched.data.authorizations.push({ ...switched.data.authorizations[0]!, authorizationId: "claim-2" })
  switched.data.events[1]!.authorizationId = "claim-2"
  assert.equal(assessActionReconciliation(switched).result.transitionFailures[0]!.reason, "EVENT_ATTEMPT_OR_AUTHORIZATION_MISMATCH")
})

test("expiry is exclusive and revocation is known-at scoped; prior sends retain their possible effects", () => {
  const r = actionReconciliationFixture(); r.data.events = []
  r.data.authorizations[0]!.expiresAt = r.asOf
  assert.equal(assessActionReconciliation(r).result.nextStep, "REQUEST_EVIDENCE")
  r.data.authorizations[0]!.expiresAt = "2026-10-29T12:00:00.001Z"
  assert.equal(assessActionReconciliation(r).result.nextStep, "REVIEWABLE_NEW_ATTEMPT")
  r.data.authorizations[0]!.revocation = { occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T12:30:00.000Z", sourceObservationIds: ["obs-pilot-action-history"] }
  assert.equal(assessActionReconciliation(r).result.nextStep, "REVIEWABLE_NEW_ATTEMPT")
  r.data.authorizations[0]!.revocation.receivedAt = "2026-10-29T11:30:00.000Z"
  assert.deepEqual(assessActionReconciliation(r).result.nextAuthorizationHolds, ["AUTHORIZATION_REVOKED"])
  const sent = actionReconciliationFixture(); sent.data.authorizations[0]!.expiresAt = "2026-10-29T11:01:00.000Z"
  const output = assessActionReconciliation(sent)
  assert.ok(output.result.holds.includes("OBSERVED_SEND_AUTHORIZATION_EXPIRED"))
  assert.equal(output.result.effectState, "UNKNOWN")
})

test("missing authorization, partial/conflicted history and missing sequence cannot create a retry candidate", () => {
  const missing = actionReconciliationFixture(); missing.data.events = []; missing.data.authorizations = []; missing.data.nextAuthorizationId = null
  assert.deepEqual(assessActionReconciliation(missing).result.nextAuthorizationHolds, ["AUTHORIZATION_SUPPORT_UNKNOWN"])
  for (const coverage of ["PARTIAL", "UNKNOWN"]) {
    const r = actionReconciliationFixture(); r.data.events = []; r.data.historyCoverage = coverage
    assert.equal(assessActionReconciliation(r).result.nextStep, "REQUEST_EVIDENCE")
  }
  const conflicted = actionReconciliationFixture(); conflicted.data.events[1]!.conflictsWith = ["obs-conflict"]
  conflicted.inputObservationIds.push("obs-conflict"); conflicted.support.conflictsWith.push("obs-conflict")
  assert.equal(assessActionReconciliation(conflicted).result.status, "HELD")
  const absent = actionReconciliationFixture(); absent.data.events.splice(1, 1)
  assert.equal(assessActionReconciliation(absent).result.transitionFailures[0]!.reason, "KNOWN_HISTORY_PREFIX_MISSING")
})

test("unknown event time and authorization evidence arriving after send remain explicit support failures", () => {
  const unknown = actionReconciliationFixture(); unknown.data.events[1]!.occurredAt = null
  const held = assessActionReconciliation(unknown)
  assert.equal(held.result.status, "HELD")
  assert.ok(held.result.events[1]!.reasons.includes("EVENT_TIME_UNKNOWN"))
  const missingAuthority = actionReconciliationFixture(); missingAuthority.data.authorizations[0]!.receivedAt = "2026-10-29T11:02:00.000Z"
  const output = assessActionReconciliation(missingAuthority)
  assert.equal(output.result.effectState, "UNKNOWN")
  assert.ok(output.result.holds.includes("OBSERVED_SEND_AUTHORIZATION_SUPPORT_UNKNOWN"))
})

test("closed bounded contract rejects authority injection, missing recipient evidence, extra lineage and accessors", () => {
  const r = actionReconciliationFixture()
  assert.throws(() => assessActionReconciliation({ ...r, executionAuthorized: true }))
  assert.throws(() => assessActionReconciliation({ ...r, data: { ...r.data, authorized: true } }))
  append(r, "ACK_ACCEPTED")
  assert.throws(() => assessActionReconciliation(r), /receipt identity/)
  const extra = actionReconciliationFixture(); extra.inputObservationIds.push("unreferenced"); extra.support.sourceObservationIds.push("unreferenced")
  assert.throws(() => assessActionReconciliation(extra), /exactly equal/)
  const accessor = Object.defineProperty({}, "contract", { enumerable: true, get() { throw Error("getter ran") } })
  assert.throws(() => assessActionReconciliation(accessor), error => !String(error).includes("getter ran"))
  const big = actionReconciliationFixture(); big.data.events = Array.from({ length: 129 }, () => big.data.events[0]!)
  assert.throws(() => assessActionReconciliation(big))
})
