import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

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
  const normalized = { ...structuredClone(input), sourceObservationIds: [...new Set(input.sourceObservationIds)].sort() }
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
  const resolved = new Set<string>()
  for (const claim of claims) {
    const chain = new Set<string>()
    let current: TemporalClaim | undefined = claim
    while (current && !resolved.has(current.id)) {
      if (chain.has(current.id)) throw new FoundationError("temporal-correction", "Temporal correction edges contain a cycle.")
      chain.add(current.id)
      current = current.corrects ? byId.get(current.corrects) : undefined
    }
    for (const id of chain) resolved.add(id)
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
  validateTemporalJson(input)
  if (!input || Object.keys(input).sort().join(",") !== "corrects,entityId,id,predicate,publishedAt,recordedAt,sourceObservationIds,status,tenantId,valid,value"
    || !temporalIdentifier(input.id) || typeof input.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(input.tenantId)
    || !temporalIdentifier(input.entityId) || !temporalIdentifier(input.predicate)
    || !Array.isArray(input.sourceObservationIds) || input.sourceObservationIds.length < 1 || input.sourceObservationIds.length > 100
    || input.sourceObservationIds.some((id) => !temporalIdentifier(id))
    || !["ASSERTED", "RETRACTED"].includes(input.status)
    || (input.corrects !== null && (!temporalIdentifier(input.corrects) || input.corrects === input.id))
    || (input.status === "RETRACTED" && input.corrects === null)
    || !input.valid || typeof input.valid !== "object" || Object.keys(input.valid).sort().join(",") !== "from,to"
  ) throw new FoundationError("temporal-claim", "A temporal claim needs bounded identities, exact fields, a valid status and source lineage.")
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
  const match = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value) : null
  const parsed = Date.parse(value)
  if (!match || !Number.isFinite(parsed) || !Number(value.slice(0, 4)) || new Date(parsed).toISOString() !== `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`) throw new FoundationError("temporal-time", `${name} must be a valid UTC ISO timestamp.`)
  return parsed
}

export function temporalIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value)
}

/** The durable JSON boundary must not silently lose absent/nonfinite values. */
export function validateTemporalJson(value: unknown): void {
  let nodes = 0
  const seen = new Set<object>()
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 8192 || depth > 24) throw new FoundationError("temporal-size", "Temporal JSON exceeds its structural bound.", 413)
    if (item === null || typeof item === "boolean" || (typeof item === "number" && Number.isFinite(item))) return
    if (typeof item === "string" && item.isWellFormed() && !item.includes("\u0000")) return
    if (!item || typeof item !== "object" || seen.has(item)) throw new FoundationError("temporal-json", "Temporal values must be finite, acyclic JSON.")
    seen.add(item)
    if (Array.isArray(item)) {
      if (Object.getPrototypeOf(item) !== Array.prototype || Object.keys(item).length !== item.length) throw new FoundationError("temporal-json", "Temporal arrays must be dense JSON arrays.")
      for (let i = 0; i < item.length; i++) if (!Object.hasOwn(item, i)) throw new FoundationError("temporal-json", "Temporal arrays cannot contain holes.")
    } else if (![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw new FoundationError("temporal-json", "Temporal objects must be plain JSON objects.")
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(item))) {
      if (Array.isArray(item) && key === "length") continue
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value") || !key.isWellFormed() || key.includes("\u0000")) throw new FoundationError("temporal-json", "Temporal JSON cannot contain accessors or hidden properties.")
      visit(descriptor.value, depth + 1)
    }
    if (Object.getOwnPropertySymbols(item).length) throw new FoundationError("temporal-json", "Temporal JSON cannot contain symbol keys.")
    seen.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value), "utf8") > 32_768) throw new FoundationError("temporal-size", "Temporal JSON exceeds 32 KiB.", 413)
}

function contains(interval: TemporalInterval, at: number): boolean {
  return Date.parse(interval.from) <= at && (interval.to == null || at < Date.parse(interval.to))
}
