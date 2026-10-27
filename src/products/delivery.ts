import { FoundationError, hashCanonical } from "../foundation/canonical"

export type PackageMember = { id: string; digest: string; dependsOn: string[] }
export type DeliveryPackage = {
  contract: "product.delivery-package.v1"
  id: string
  tenantId: string
  version: string
  members: PackageMember[]
  createdAt: string
  digest: string
}
export type DeliveryGrant = {
  id: string
  tenantId: string
  recipientId: string
  packageId: string
  packageDigest: string
  purpose: string
  issuedAt: string
  expiresAt: string
  revokedAt: string | null
  evidenceDigest: string
}
export type DeliveryReceipt = {
  contract: "product.delivery-receipt.v1"
  id: string
  tenantId: string
  recipientId: string
  packageId: string
  packageDigest: string
  grantId: string
  purpose: string
  deliveredAt: string
  acknowledgedAt: string | null
  digest: string
}

export function createDeliveryPackage(input: Omit<DeliveryPackage, "contract" | "digest">): DeliveryPackage {
  if (!input.id || !input.tenantId || !input.version || !Number.isFinite(Date.parse(input.createdAt)) || input.members.length === 0) throw new FoundationError("delivery-package", "A delivery package needs identity, tenant, version, time, and exact members.")
  const ids = new Set<string>()
  const members = input.members.map((member) => {
    if (!member.id || !/^[a-f0-9]{64}$/i.test(member.digest) || ids.has(member.id)) throw new FoundationError("delivery-package", "Package members need unique IDs and SHA-256 digests.")
    ids.add(member.id)
    return { ...member, dependsOn: [...new Set(member.dependsOn)].sort() }
  }).sort((a, b) => a.id.localeCompare(b.id))
  for (const member of members) if (member.dependsOn.some((id) => !ids.has(id))) throw new FoundationError("delivery-package", `Member ${member.id} depends on an object outside the exact package.`)
  const base = { contract: "product.delivery-package.v1" as const, ...input, members }
  return { ...base, digest: hashCanonical(base) }
}

export function deliverPackage(input: { id: string; package: DeliveryPackage; grant: DeliveryGrant; purpose: string; at: string }): DeliveryReceipt {
  const at = Date.parse(input.at)
  if (!input.id || !Number.isFinite(at) || input.grant.tenantId !== input.package.tenantId || input.grant.packageId !== input.package.id || input.grant.packageDigest !== input.package.digest || input.grant.purpose !== input.purpose || !/^[a-f0-9]{64}$/i.test(input.grant.evidenceDigest) || Date.parse(input.grant.issuedAt) > at || Date.parse(input.grant.expiresAt) <= at || (input.grant.revokedAt != null && Date.parse(input.grant.revokedAt) <= at)) {
    throw new FoundationError("delivery-grant", "Delivery requires a current grant bound to the exact tenant, package digest, recipient, and purpose.", 403)
  }
  const base = { contract: "product.delivery-receipt.v1" as const, id: input.id, tenantId: input.package.tenantId, recipientId: input.grant.recipientId, packageId: input.package.id, packageDigest: input.package.digest, grantId: input.grant.id, purpose: input.purpose, deliveredAt: input.at, acknowledgedAt: null }
  return { ...base, digest: hashCanonical(base) }
}

export function correctionClosure(input: { package: DeliveryPackage; deliveries: DeliveryReceipt[]; correctedMemberIds: string[]; acknowledgedReceiptIds?: string[] }) {
  const corrected = new Set(input.correctedMemberIds)
  const affected = new Set(corrected)
  let changed = true
  while (changed) {
    changed = false
    for (const member of input.package.members) {
      if (!affected.has(member.id) && member.dependsOn.some((id) => affected.has(id))) {
        affected.add(member.id)
        changed = true
      }
    }
  }
  const membership = new Set(input.package.members.map((member) => member.id))
  const affectedMembers = [...affected].filter((id) => membership.has(id)).sort()
  const acknowledgments = new Set(input.acknowledgedReceiptIds ?? [])
  const recipients = affectedMembers.length === 0 ? [] : input.deliveries
    .filter((receipt) => receipt.packageId === input.package.id && receipt.packageDigest === input.package.digest)
    .map((receipt) => ({ receiptId: receipt.id, recipientId: receipt.recipientId, acknowledged: acknowledgments.has(receipt.id) || receipt.acknowledgedAt != null }))
    .sort((a, b) => a.recipientId.localeCompare(b.recipientId) || a.receiptId.localeCompare(b.receiptId))
  const base = { contract: "product.correction-closure.v1" as const, packageId: input.package.id, packageDigest: input.package.digest, correctedMemberIds: [...corrected].sort(), affectedMemberIds: affectedMembers, recipients, unresolvedRecipientIds: recipients.filter((recipient) => !recipient.acknowledged).map((recipient) => recipient.recipientId) }
  return { ...base, closed: base.unresolvedRecipientIds.length === 0, digest: hashCanonical(base) }
}
