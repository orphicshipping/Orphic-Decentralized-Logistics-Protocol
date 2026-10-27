import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { loadRetainedComputeResult, MAX_RETAINED_OBSERVATION_BYTES, retainedObservationReferences, validateRetainedObservationEnvelope } from "../pilot/governed-compute"
import type { PilotObjectStore } from "../pilot/object-store"
import type { PostgresComputeStore } from "../scaling/postgres"
import { createDeliveryPackage, preparePackageSource, productArray, productId, productRecord, productString, productTime, validateDeliveryPackage, type DeliveryPackage, type PackageMember, type PackageMemberSource } from "./delivery"

export type PackageDraft = { id: string; version: string; members: { id: string; dependsOn: string[]; source: PackageMemberSource }[] }
export type ResolvedPackageDraft = { id: string; version: string; members: (PackageMember & { source: PackageMemberSource })[] }
export type PackageGrantDraft = { id: string; packageId: string; version: string; recipientId: string; purpose: string; expiresAt: string; evidence: { observationId: string; observationDigest: string } }
export type PackageCorrectionDraft = { id: string; packageId: string; version: string; correctedMemberIds: string[]; replacementPackage: { packageId: string; version: string } | null; evidence: { observationId: string; observationDigest: string } }
export const MAX_PACKAGE_BUNDLE_BYTES = 4 * 1024 * 1024

export function preparePackageDraft(raw: unknown): PackageDraft {
  productRecord(raw, ["id", "version", "members"])
  const input = raw as PackageDraft
  if (!productId(input.id, 128) || !productId(input.version, 64)) throw new FoundationError("delivery-input", "A package requires a bounded ID and version.")
  productArray(input.members, 100)
  if (!input.members.length) throw new FoundationError("delivery-input", "A package needs members.")
  const members = input.members.map((member) => {
    productRecord(member, ["id", "dependsOn", "source"])
    if (!productId(member.id)) throw new FoundationError("delivery-input", "Each package member needs a bounded ID.")
    productArray(member.dependsOn, 100)
    if (member.dependsOn.some((id) => !productId(id))) throw new FoundationError("delivery-input", "Package dependencies need bounded IDs.")
    return { id: member.id, dependsOn: [...new Set(member.dependsOn)].sort(), source: preparePackageSource(member.source) }
  }).sort((a, b) => a.id.localeCompare(b.id))
  // Reuse exact membership validation; these temporary zero digests are never
  // retained or treated as source evidence. Resolution below supplies real hashes.
  createDeliveryPackage({ id: input.id, tenantId: "validation-only", version: input.version, createdAt: "2000-01-01T00:00:00.000Z", members: members.map((member) => ({ ...member, digest: "0".repeat(64) })) })
  return { id: input.id, version: input.version, members }
}

export function preparePackageGrantDraft(raw: unknown): PackageGrantDraft {
  productRecord(raw, ["id", "packageId", "version", "recipientId", "purpose", "expiresAt", "evidence"])
  const input = raw as PackageGrantDraft
  if (!productId(input.id, 128) || !productId(input.packageId, 128) || !productId(input.version, 64) || !productString(input.recipientId, 256) || !productId(input.purpose, 128)) throw new FoundationError("delivery-input", "A grant requires exact package, recipient, ASCII purpose identifier and identity bindings.")
  const [evidence] = retainedObservationReferences([input.evidence])
  return { id: input.id, packageId: input.packageId, version: input.version, recipientId: input.recipientId, purpose: input.purpose,
    expiresAt: new Date(productTime(input.expiresAt)).toISOString(), evidence: { observationId: evidence.observationId, observationDigest: evidence.observationDigest } }
}

export async function verifyPackageGrantEvidence(tenantId: string, draft: PackageGrantDraft, objects: PilotObjectStore): Promise<void> {
  return verifyPackageEvidence(tenantId, draft.evidence, objects)
}

export async function verifyPackageEvidence(tenantId: string, evidence: PackageGrantDraft["evidence"], objects: PilotObjectStore): Promise<void> {
  const [reference] = retainedObservationReferences([evidence])
  validateRetainedObservationEnvelope(await objects.getJson(tenantId, reference.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), tenantId, reference)
}

export function preparePackageCorrectionDraft(raw: unknown): PackageCorrectionDraft {
  productRecord(raw, ["id", "packageId", "version", "correctedMemberIds", "replacementPackage", "evidence"])
  const input = raw as PackageCorrectionDraft
  if (!productId(input.id, 128) || !productId(input.packageId, 128) || !productId(input.version, 64)) throw new FoundationError("delivery-input", "A correction requires exact identity and package version.")
  productArray(input.correctedMemberIds, 100)
  if (!input.correctedMemberIds.length || input.correctedMemberIds.some((id) => !productId(id))) throw new FoundationError("delivery-input", "A correction needs exact member identities.")
  let replacementPackage: PackageCorrectionDraft["replacementPackage"] = null
  if (input.replacementPackage !== null) {
    productRecord(input.replacementPackage, ["packageId", "version"])
    if (!productId(input.replacementPackage.packageId, 128) || !productId(input.replacementPackage.version, 64)) throw new FoundationError("delivery-input", "A replacement needs an exact package version.")
    replacementPackage = { ...input.replacementPackage }
  }
  const [evidence] = retainedObservationReferences([input.evidence])
  return { id: input.id, packageId: input.packageId, version: input.version, correctedMemberIds: [...new Set(input.correctedMemberIds)].sort(), replacementPackage,
    evidence: { observationId: evidence.observationId, observationDigest: evidence.observationDigest } }
}

export function packageSourceLoader(tenantId: string, store: PostgresComputeStore, objects: PilotObjectStore) {
  const cache = new Map<string, unknown>()
  const temporal = new Map<string, Awaited<ReturnType<PostgresComputeStore["temporalRecords"]>>>()
  return async (source: PackageMemberSource): Promise<unknown> => {
    const key = canonical(source)
    if (cache.has(key)) return structuredClone(cache.get(key))
    let payload: unknown
    if (source.kind === "observation") {
      const [reference] = retainedObservationReferences([{ observationId: source.observationId, observationDigest: source.observationDigest }])
      payload = validateRetainedObservationEnvelope(await objects.getJson(tenantId, reference.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), tenantId, reference)
    } else if (source.kind === "compute-result") {
      const job = await store.tenantJob(tenantId, source.jobId)
      if (job.state !== "succeeded" || job.outputDigest !== source.outputDigest) throw new FoundationError("delivery-source", "The exact tenant-bound completed result is unavailable.", 409)
      payload = await loadRetainedComputeResult(job, (objectKey) => objects.getJson(tenantId, objectKey))
    } else {
      if (!temporal.has(source.entityId)) temporal.set(source.entityId, await store.temporalRecords(tenantId, source.entityId))
      const record = temporal.get(source.entityId)!.find((entry) => entry.claim.id === source.claimId && entry.claim.digest === source.claimDigest)
      if (!record) throw new FoundationError("delivery-source", "The exact tenant-bound temporal claim is unavailable.", 409)
      payload = record
    }
    cache.set(key, payload)
    return structuredClone(payload)
  }
}

export async function resolvePackageDraft(tenantId: string, draft: PackageDraft, load: (source: PackageMemberSource) => Promise<unknown>): Promise<ResolvedPackageDraft> {
  const members: ResolvedPackageDraft["members"] = []
  let bytes = 0
  for (const member of draft.members) {
    const value = await load(member.source)
    bytes += Buffer.byteLength(canonical(value), "utf8")
    if (bytes > MAX_PACKAGE_BUNDLE_BYTES) throw new FoundationError("delivery-size", "Package content exceeds the 4 MiB bundle boundary.", 413)
    members.push({ ...member, digest: hashCanonical(value) })
  }
  // Tenant is used by the final server-stamped manifest, never a caller field.
  createDeliveryPackage({ id: draft.id, tenantId, version: draft.version, createdAt: "2000-01-01T00:00:00.000Z", members })
  const resolved = { id: draft.id, version: draft.version, members }
  if (Buffer.byteLength(canonical(resolved), "utf8") > 65_536) throw new FoundationError("delivery-size", "Resolved package metadata exceeds 64 KiB.", 413)
  return resolved
}

export async function assemblePackageBundle(input: { package: DeliveryPackage; recipientId: string; grantId: string; deliveryId: string }, load: (source: PackageMemberSource) => Promise<unknown>) {
  productRecord(input, ["package", "recipientId", "grantId", "deliveryId"])
  if (!productString(input.recipientId, 256) || !productId(input.grantId, 128) || !productId(input.deliveryId, 128)) throw new FoundationError("delivery-input", "A bundle requires exact recipient, grant and delivery identity.")
  validateDeliveryPackage(input.package)
  const artifacts: { memberId: string; value: unknown }[] = []
  let bytes = 0
  for (const member of input.package.members) {
    if (!member.source) throw new FoundationError("delivery-source", "A durable package member needs an exact retained source binding.", 409)
    const value = await load(member.source)
    if (hashCanonical(value) !== member.digest) throw new FoundationError("delivery-source", "Retained package content no longer matches the exact manifest.", 409)
    bytes += Buffer.byteLength(canonical(value), "utf8")
    if (bytes > MAX_PACKAGE_BUNDLE_BYTES) throw new FoundationError("delivery-size", "Package content exceeds the 4 MiB bundle boundary.", 413)
    artifacts.push({ memberId: member.id, value })
  }
  const bundle = { contract: "product.retained-bundle.v1", tenantId: input.package.tenantId, recipientId: input.recipientId, grantId: input.grantId,
    deliveryId: input.deliveryId, package: input.package, artifacts, standing: "UNADMITTED", authoritative: false } as const
  if (Buffer.byteLength(canonical(bundle), "utf8") > MAX_PACKAGE_BUNDLE_BYTES) throw new FoundationError("delivery-size", "The complete bundle exceeds 4 MiB; no content is released.", 413)
  return bundle
}
