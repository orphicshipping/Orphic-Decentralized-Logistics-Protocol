import { FoundationError, hashCanonical } from "../foundation/canonical"

export type TemporalInterval = { from: string; to: string | null }

export type TemporalClaim = {
  contract: "state.temporal-claim.v1"
  id: string
  tenantId: string
  entityId: string
  predicate: string
  value: unknown
  valid: TemporalInterval
  recordedAt: string
  publishedAt: string | null
  sourceObservationIds: string[]
  corrects: string | null
  status: "ASSERTED" | "RETRACTED"
  digest: string
}

export function createTemporalClaim(input: Omit<TemporalClaim, "contract" | "digest">): TemporalClaim {
  validateInput(input)
  const normalized = { ...input, sourceObservationIds: [...new Set(input.sourceObservationIds)].sort() }
  return { contract: "state.temporal-claim.v1", ...normalized, digest: hashCanonical({ contract: "state.temporal-claim.v1", ...normalized }) }
}

export function reconstructState(
  claims: TemporalClaim[],
  query: { tenantId: string; validAt: string; knownAt: string },
): { contract: "state.reconstruction.v1"; validAt: string; knownAt: string; claims: TemporalClaim[]; conflicts: { entityId: string; predicate: string; claimIds: string[] }[]; digest: string } {
  const validAt = timestamp(query.validAt, "validAt")
  const knownAt = timestamp(query.knownAt, "knownAt")
  const byId = new Map<string, TemporalClaim>()
  for (const claim of claims) {
    validateClaim(claim)
    if (byId.has(claim.id)) throw new FoundationError("temporal-claim", `Duplicate temporal claim ${claim.id}.`)
    byId.set(claim.id, claim)
  }
  for (const claim of claims) {
    if (!claim.corrects) continue
    const prior = byId.get(claim.corrects)
    if (!prior || prior.tenantId !== claim.tenantId || prior.entityId !== claim.entityId || prior.predicate !== claim.predicate || Date.parse(prior.recordedAt) > Date.parse(claim.recordedAt)) {
      throw new FoundationError("temporal-correction", `Claim ${claim.id} has an invalid correction edge.`)
    }
  }
  const visible = claims.filter((claim) => claim.tenantId === query.tenantId && Date.parse(claim.recordedAt) <= knownAt && contains(claim.valid, validAt))
  const corrected = new Set(visible.map((claim) => claim.corrects).filter((id): id is string => id != null))
  const current = visible.filter((claim) => !corrected.has(claim.id) && claim.status === "ASSERTED")
    .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.predicate.localeCompare(b.predicate) || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
  const groups = new Map<string, TemporalClaim[]>()
  for (const claim of current) {
    const key = `${claim.entityId}\u0000${claim.predicate}`
    groups.set(key, [...(groups.get(key) ?? []), claim])
  }
  const conflicts = [...groups.values()].filter((group) => new Set(group.map((claim) => hashCanonical(claim.value))).size > 1)
    .map((group) => ({ entityId: group[0].entityId, predicate: group[0].predicate, claimIds: group.map((claim) => claim.id).sort() }))
    .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.predicate.localeCompare(b.predicate))
  const base = { contract: "state.reconstruction.v1" as const, validAt: query.validAt, knownAt: query.knownAt, claims: current, conflicts }
  return { ...base, digest: hashCanonical(base) }
}

function validateInput(input: Omit<TemporalClaim, "contract" | "digest">): void {
  if (!input.id || !input.tenantId || !input.entityId || !input.predicate || input.sourceObservationIds.length === 0) throw new FoundationError("temporal-claim", "A temporal claim needs identity, tenant, entity, predicate, and source lineage.")
  const from = timestamp(input.valid.from, "valid.from")
  const to = input.valid.to == null ? null : timestamp(input.valid.to, "valid.to")
  if (to != null && to <= from) throw new FoundationError("temporal-claim", "A claim validity interval must end after it begins.")
  timestamp(input.recordedAt, "recordedAt")
  if (input.publishedAt != null) timestamp(input.publishedAt, "publishedAt")
}

function validateClaim(claim: TemporalClaim): void {
  const input = {
    id: claim.id,
    tenantId: claim.tenantId,
    entityId: claim.entityId,
    predicate: claim.predicate,
    value: claim.value,
    valid: claim.valid,
    recordedAt: claim.recordedAt,
    publishedAt: claim.publishedAt,
    sourceObservationIds: claim.sourceObservationIds,
    corrects: claim.corrects,
    status: claim.status,
  }
  validateInput(input)
  if (claim.contract !== "state.temporal-claim.v1" || claim.digest !== hashCanonical({ contract: claim.contract, ...input })) throw new FoundationError("temporal-claim", `Claim ${claim.id} failed its digest contract.`)
}

function timestamp(value: string, name: string): number {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new FoundationError("temporal-time", `${name} must be an ISO timestamp.`)
  return parsed
}

function contains(interval: TemporalInterval, at: number): boolean {
  return Date.parse(interval.from) <= at && (interval.to == null || at < Date.parse(interval.to))
}
