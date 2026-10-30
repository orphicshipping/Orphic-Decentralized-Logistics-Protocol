import type { ActionEvent } from "../logistics/action-reconciliation"
import type { PilotRehearsalCase } from "./rehearsal"

/** Synthetic retained claims only; no real booking or external action. */
export function actionReconciliationFixture(tenantId = "pilot-huron-south") {
  const binding = { tenantId, actionId: "synthetic-resin-handoff", recipientId: "synthetic-handler", payloadDigest: `sha256:${"a".repeat(64)}`, idempotencyKey: "synthetic-stable-key" }
  const event = (id: string, sequence: number, kind: ActionEvent["kind"], occurredAt: string): ActionEvent => ({ ...binding, id, sequence, attemptId: "attempt-1", authorizationId: "claim-1", kind, occurredAt, receivedAt: occurredAt,
    recipientReceiptId: null, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-action-history"] })
  return {
    contract: "logistics.action-reconciliation.request.v1", tenantId, operationId: "action-reconciliation-example", asOf: "2026-10-29T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-action-history"],
    support: { observedAt: "2026-10-29T11:30:00.000Z", receivedAt: "2026-10-29T11:30:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", partial: false, conflictsWith: [] as string[], sourceObservationIds: ["obs-pilot-action-history"] },
    data: {
      action: { ...binding, kind: "HANDOFF_NOTICE", sourceObservationIds: ["obs-pilot-action-history"] },
      historyCoverage: "COMPLETE_DECLARED_ACTION_HISTORY",
      authorizations: [{ ...binding, authorizationId: "claim-1", issuedAt: "2026-10-29T10:00:00.000Z", expiresAt: "2026-10-30T00:00:00.000Z", receivedAt: "2026-10-29T10:00:00.000Z" as string | null,
        revocation: null as { occurredAt: string; receivedAt: string; sourceObservationIds: string[] } | null, sourceObservationIds: ["obs-pilot-action-history"] }],
      nextAuthorizationId: "claim-1" as string | null,
      events: [event("intent-1", 0, "INTENT_RECORDED", "2026-10-29T11:00:00.000Z"), event("send-1", 1, "SEND_STARTED", "2026-10-29T11:01:00.000Z"), event("timeout-1", 2, "OUTCOME_UNKNOWN", "2026-10-29T11:02:00.000Z")],
    },
  }
}

export function actionReconciliationRehearsalCases(tenantId = "pilot-huron-south"): PilotRehearsalCase[] {
  return [{ transformationId: "logistics.action-reconciliation", outputKind: "artifact", payload: actionReconciliationFixture(tenantId) }]
}
