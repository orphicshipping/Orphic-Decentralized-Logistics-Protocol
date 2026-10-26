import { FoundationError } from "../foundation/canonical"

/**
 * Order 04. Shared meaning for evidence through commercial records.
 * Unsupported values stay unresolved. They are not guessed.
 */

export const DOMAIN_CONTRACT = "industrial.domain.v1"

export const PRESENCES = ["unknown", "unavailable", "invalid", "withheld", "inferred", "observed"] as const
export type Presence = (typeof PRESENCES)[number]

export const RECORD_KINDS = [
  "source-evidence",
  "party",
  "facility",
  "asset",
  "material-specification",
  "lot",
  "observation",
  "transformation",
  "stock-movement",
  "custody",
  "consignment",
  "transport-leg",
  "commitment",
  "invoice-cost",
  "decision",
] as const

export type RecordKind = (typeof RECORD_KINDS)[number]

const DERIVED = new Set<RecordKind>(["transformation", "stock-movement", "custody", "decision", "invoice-cost"])

export type DomainRecord = {
  contract: typeof DOMAIN_CONTRACT
  kind: RecordKind
  id: string
  workspaceId: string
  validTime: string | null
  recordedTime: string
  presence: Presence
  unit: string | null
  quantity: number | null
  provenance: { inputDigests: string[]; parentIds: string[] }
  admission: "UNADMITTED" | "ADMITTED"
  synthetic: boolean
  scientificAuthority: false
  body: Record<string, unknown>
}

const DIGEST = /^sha256:[a-f0-9]{64}$/

export function assertDomainRecord(record: DomainRecord) {
  if (record.contract !== DOMAIN_CONTRACT || !RECORD_KINDS.includes(record.kind)) {
    throw new FoundationError("domain", "The record is not on industrial.domain.v1.")
  }
  if (!PRESENCES.includes(record.presence) || record.scientificAuthority !== false) {
    throw new FoundationError("domain", "Presence is explicit, and the record has no scientific authority.")
  }
  if (record.presence !== "observed" && record.quantity != null) {
    throw new FoundationError("domain", "An unresolved quantity has no number. Missing is not zero.")
  }
  if (!record.workspaceId || !record.recordedTime) {
    throw new FoundationError("domain", "A record needs a workspace and a recorded time.")
  }
}

export function assertProvenance(record: DomainRecord) {
  assertDomainRecord(record)
  if (!DERIVED.has(record.kind)) return
  if (record.provenance.inputDigests.length < 1 || record.provenance.inputDigests.some((item) => !DIGEST.test(item))) {
    throw new FoundationError("provenance", "A derived record cites the sha256 digest of its input.")
  }
}

export function assertNoSilentUnitChange(before: string, after: string, transform: string | null) {
  if (before !== after && !transform) {
    throw new FoundationError("unit", "A unit change needs a declared transform. It is not silent.")
  }
}

export function assertLotLineage(parentId: string, child: DomainRecord) {
  if (child.kind !== "lot" || !child.provenance.parentIds.includes(parentId)) {
    throw new FoundationError("identity", "A split or merge child cites its parent lot. History is not rewritten.")
  }
}

export function reconcileQuantities(input: {
  parent: number | null
  parentPresence: Presence
  children: { quantity: number | null; presence: Presence }[]
  boundary: string | null
  basis: string | null
  tolerance: number | null
}): { status: "balanced" | "imbalance-recorded" | "unresolved"; repaired: false; difference: number | null } {
  if (!input.boundary || !input.basis) {
    return { status: "unresolved", repaired: false, difference: null }
  }
  const rows = [{ quantity: input.parent, presence: input.parentPresence }, ...input.children]
  if (rows.some((row) => row.presence !== "observed" || row.quantity == null)) {
    return { status: "unresolved", repaired: false, difference: null }
  }
  const childSum = input.children.reduce((sum, row) => sum + (row.quantity ?? 0), 0)
  const difference = childSum - (input.parent ?? 0)
  const tolerance = input.tolerance ?? 0
  if (Math.abs(difference) <= tolerance) return { status: "balanced", repaired: false, difference }
  return { status: "imbalance-recorded", repaired: false, difference }
}

export function assertNoSelfAdmission(actor: "worker" | "admission-authority", admission: DomainRecord["admission"]) {
  if (actor === "worker" && admission === "ADMITTED") {
    throw new FoundationError("ncp-cannot-admit", "A worker cannot admit its own output.")
  }
}

export type PermittedUse = {
  ingest: boolean
  derive: boolean
  retrieve: boolean
  redistribute: boolean
  admission: boolean
}

export function assertNoRightsExpansion(before: PermittedUse, after: PermittedUse) {
  for (const key of Object.keys(before) as (keyof PermittedUse)[]) {
    if (before[key] === false && after[key] === true) {
      throw new FoundationError("rights", "A later record cannot grant a right the earlier record withheld.")
    }
  }
}

export function assertCurrentPolicy(requestedGeneration: number, currentGeneration: number) {
  if (requestedGeneration !== currentGeneration) {
    throw new FoundationError("stale-policy", "Retrieval uses the current policy generation.")
  }
}
