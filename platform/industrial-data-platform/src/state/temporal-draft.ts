import { FoundationError } from "../foundation/canonical"
import { retainedObservationReferences, type RetainedObservationReference } from "../pilot/governed-compute"
import { createTemporalClaim, validateTemporalJson, type TemporalClaim, type TemporalInterval } from "./bitemporal"

export type TemporalDraft = {
  id: string; entityId: string; predicate: string; value: unknown; valid: TemporalInterval
  sourceEvidence: Pick<RetainedObservationReference, "observationId" | "observationDigest">[]
  corrects: string | null; status: "ASSERTED" | "RETRACTED"
}

export function prepareTemporalDraft(raw: unknown): TemporalDraft {
  validateTemporalJson(raw)
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "corrects,entityId,id,predicate,sourceEvidence,status,valid,value") throw new FoundationError("temporal-input", "A temporal draft requires exactly id, entityId, predicate, value, valid, sourceEvidence, corrects and status.")
  const input = raw as TemporalDraft
  const references = retainedObservationReferences(input.sourceEvidence)
  const claim = createTemporalClaim({ id: input.id, tenantId: "validation-only", entityId: input.entityId, predicate: input.predicate,
    value: input.value, valid: input.valid, recordedAt: "2000-01-01T00:00:00.000Z", publishedAt: null,
    sourceObservationIds: references.map((entry) => entry.observationId), corrects: input.corrects, status: input.status })
  return { id: claim.id, entityId: claim.entityId, predicate: claim.predicate, value: claim.value,
    valid: { from: new Date(claim.valid.from).toISOString(), to: claim.valid.to === null ? null : new Date(claim.valid.to).toISOString() },
    sourceEvidence: references.map(({ observationId, observationDigest }) => ({ observationId, observationDigest })), corrects: claim.corrects, status: claim.status }
}

export type TemporalRecord = { claim: TemporalClaim; sourceEvidence: TemporalDraft["sourceEvidence"] }

export function temporalRecordFromRow(tenantId: string, row: { draft: unknown; recorded_at: Date | string }): TemporalRecord {
  const draft = prepareTemporalDraft(row.draft)
  const claim = createTemporalClaim({ id: draft.id, tenantId, entityId: draft.entityId, predicate: draft.predicate, value: draft.value,
    valid: draft.valid, recordedAt: new Date(row.recorded_at).toISOString(), publishedAt: null,
    sourceObservationIds: draft.sourceEvidence.map((entry) => entry.observationId), corrects: draft.corrects, status: draft.status })
  return { claim, sourceEvidence: draft.sourceEvidence }
}
