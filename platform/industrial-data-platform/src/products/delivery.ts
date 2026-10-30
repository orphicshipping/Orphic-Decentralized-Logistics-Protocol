import { FoundationError, hashCanonical } from "../foundation/canonical"

export type PackageMemberSource =
  | { kind: "observation"; observationId: string; observationDigest: string }
  | { kind: "compute-result"; jobId: string; outputDigest: string }
  | { kind: "temporal-claim"; entityId: string; claimId: string; claimDigest: string }
export type PackageMember = { id: string; digest: string; dependsOn: string[]; source?: PackageMemberSource }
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
  productRecord(input, ["id", "tenantId", "version", "createdAt", "members"])
  if (!productId(input.id, 128) || !tenant(input.tenantId) || !productId(input.version, 64)) throw new FoundationError("delivery-package", "A delivery package needs bounded identity, tenant and version.")
  productTime(input.createdAt)
  productArray(input.members, 100)
  if (input.members.length === 0) throw new FoundationError("delivery-package", "A delivery package needs exact members.")
  const ids = new Set<string>()
  const members = input.members.map((member) => {
    productRecord(member, ["id", "digest", "dependsOn"], ["source"])
    if (!productId(member.id) || !productDigest(member.digest) || ids.has(member.id)) throw new FoundationError("delivery-package", "Package members need unique IDs and SHA-256 digests.")
    productArray(member.dependsOn, 100)
    if (member.dependsOn.some((id) => !productId(id))) throw new FoundationError("delivery-package", "Dependency identities must be bounded.")
    ids.add(member.id)
    return { id: member.id, digest: member.digest, dependsOn: [...new Set(member.dependsOn)].sort(), ...(Object.hasOwn(member, "source") ? { source: preparePackageSource(member.source) } : {}) }
  }).sort((a, b) => a.id.localeCompare(b.id))
  for (const member of members) if (member.dependsOn.some((id) => !ids.has(id))) throw new FoundationError("delivery-package", `Member ${member.id} depends on an object outside the exact package.`)
  const base = { contract: "product.delivery-package.v1" as const, ...input, members }
  return { ...base, digest: hashCanonical(base) }
}

export function deliverPackage(input: { id: string; package: DeliveryPackage; grant: DeliveryGrant; purpose: string; at: string }): DeliveryReceipt {
  productRecord(input, ["id", "package", "grant", "purpose", "at"])
  validateDeliveryPackage(input.package)
  validateDeliveryGrant(input.grant)
  const at = productTime(input.at)
  if (!productId(input.id, 128) || input.grant.tenantId !== input.package.tenantId || input.grant.packageId !== input.package.id || input.grant.packageDigest !== input.package.digest || input.grant.purpose !== input.purpose || productTime(input.grant.issuedAt) > at || productTime(input.grant.expiresAt) <= at || (input.grant.revokedAt != null && productTime(input.grant.revokedAt) <= at)) {
    throw new FoundationError("delivery-grant", "Delivery requires a current grant bound to the exact tenant, package digest, recipient, and purpose.", 403)
  }
  const base = { contract: "product.delivery-receipt.v1" as const, id: input.id, tenantId: input.package.tenantId, recipientId: input.grant.recipientId, packageId: input.package.id, packageDigest: input.package.digest, grantId: input.grant.id, purpose: input.purpose, deliveredAt: input.at, acknowledgedAt: null }
  return { ...base, digest: hashCanonical(base) }
}

export function correctionClosure(input: { package: DeliveryPackage; deliveries: DeliveryReceipt[]; correctedMemberIds: string[]; acknowledgedReceiptIds?: string[] }) {
  productRecord(input, ["package", "deliveries", "correctedMemberIds"], ["acknowledgedReceiptIds"])
  validateDeliveryPackage(input.package)
  productArray(input.deliveries, 1000); productArray(input.correctedMemberIds, 100)
  const deliveryIds = new Set<string>()
  for (const receipt of input.deliveries) {
    validateDeliveryReceipt(receipt)
    if (receipt.tenantId !== input.package.tenantId || deliveryIds.has(receipt.id)) throw new FoundationError("delivery-receipt", "Correction receipts need unique tenant-bound identities.")
    deliveryIds.add(receipt.id)
  }
  const corrected = new Set(input.correctedMemberIds)
  if ([...corrected].some((id) => !productId(id) || !input.package.members.some((member) => member.id === id))) throw new FoundationError("delivery-correction", "A correction must identify exact members of its package.")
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
  if (input.acknowledgedReceiptIds !== undefined) productArray(input.acknowledgedReceiptIds, 1000)
  if ([...acknowledgments].some((id) => !deliveryIds.has(id))) throw new FoundationError("delivery-correction", "Correction acknowledgements must identify supplied delivery receipts.")
  const recipients = affectedMembers.length === 0 ? [] : input.deliveries
    .filter((receipt) => receipt.packageId === input.package.id && receipt.packageDigest === input.package.digest)
    .map((receipt) => ({ receiptId: receipt.id, recipientId: receipt.recipientId, acknowledged: acknowledgments.has(receipt.id) || receipt.acknowledgedAt != null }))
    .sort((a, b) => a.recipientId.localeCompare(b.recipientId) || a.receiptId.localeCompare(b.receiptId))
  const base = { contract: "product.correction-closure.v1" as const, packageId: input.package.id, packageDigest: input.package.digest, correctedMemberIds: [...corrected].sort(), affectedMemberIds: affectedMembers, recipients, unresolvedRecipientIds: [...new Set(recipients.filter((recipient) => !recipient.acknowledged).map((recipient) => recipient.recipientId))] }
  return { ...base, closed: base.unresolvedRecipientIds.length === 0, digest: hashCanonical(base) }
}

export function validateDeliveryPackage(value: DeliveryPackage): void {
  productRecord(value, ["contract", "id", "tenantId", "version", "members", "createdAt", "digest"])
  const expected = createDeliveryPackage({ id: value.id, tenantId: value.tenantId, version: value.version, members: value.members, createdAt: value.createdAt })
  if (value.contract !== expected.contract || value.digest !== expected.digest) throw new FoundationError("delivery-package", "The exact package failed digest verification.")
}

export function validateDeliveryGrant(value: DeliveryGrant): void {
  productRecord(value, ["id", "tenantId", "recipientId", "packageId", "packageDigest", "purpose", "issuedAt", "expiresAt", "revokedAt", "evidenceDigest"])
  if (!productId(value.id, 128) || !tenant(value.tenantId) || !productString(value.recipientId, 256) || !productId(value.packageId, 128) || !productDigest(value.packageDigest) || !productString(value.purpose, 128) || !productDigest(value.evidenceDigest)) throw new FoundationError("delivery-grant", "A grant requires bounded identity, recipient, purpose and digest bindings.", 403)
  const issued = productTime(value.issuedAt), expires = productTime(value.expiresAt)
  if (expires <= issued || (value.revokedAt !== null && productTime(value.revokedAt) < issued)) throw new FoundationError("delivery-grant", "A grant needs a valid issue, expiry and revocation time interval.", 403)
}

export function validateDeliveryReceipt(value: DeliveryReceipt): void {
  productRecord(value, ["contract", "id", "tenantId", "recipientId", "packageId", "packageDigest", "grantId", "purpose", "deliveredAt", "acknowledgedAt", "digest"])
  if (value.contract !== "product.delivery-receipt.v1" || !productId(value.id, 128) || !tenant(value.tenantId) || !productString(value.recipientId, 256) || !productId(value.packageId, 128) || !productId(value.grantId, 128) || !productString(value.purpose, 128) || !productDigest(value.packageDigest)) throw new FoundationError("delivery-receipt", "A receipt needs exact tenant, recipient, package and grant identity.")
  const delivered = productTime(value.deliveredAt)
  if (value.acknowledgedAt !== null && productTime(value.acknowledgedAt) < delivered) throw new FoundationError("delivery-receipt", "Acknowledgement cannot precede delivery.")
  const { digest, ...body } = value
  if (digest !== hashCanonical(body)) throw new FoundationError("delivery-receipt", "The receipt failed digest verification.")
}

export function preparePackageSource(value: unknown): PackageMemberSource {
  productRecord(value, ["kind"], ["observationId", "observationDigest", "jobId", "outputDigest", "entityId", "claimId", "claimDigest"])
  const source = value as PackageMemberSource
  if (source.kind === "observation") {
    productRecord(source, ["kind", "observationId", "observationDigest"])
    if (productId(source.observationId) && typeof source.observationDigest === "string" && /^sha256:[a-f0-9]{64}$/i.test(source.observationDigest)) return { ...source, observationDigest: source.observationDigest.toLowerCase() }
  } else if (source.kind === "compute-result") {
    productRecord(source, ["kind", "jobId", "outputDigest"])
    if (productId(source.jobId) && productDigest(source.outputDigest)) return { ...source, outputDigest: source.outputDigest.toLowerCase() }
  } else if (source.kind === "temporal-claim") {
    productRecord(source, ["kind", "entityId", "claimId", "claimDigest"])
    if (productId(source.entityId) && productId(source.claimId) && productDigest(source.claimDigest)) return { ...source, claimDigest: source.claimDigest.toLowerCase() }
  }
  throw new FoundationError("delivery-source", "Package sources require an exact retained observation, completed result or temporal claim binding.")
}

export function productRecord(value: unknown, required: string[], optional: string[] = []): void {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.getOwnPropertySymbols(value).length) throw new FoundationError("delivery-shape", "Product data requires a plain JSON record.")
  const fields = Object.getOwnPropertyDescriptors(value), allowed = new Set([...required, ...optional])
  if (required.some((key) => !Object.hasOwn(fields, key)) || Object.entries(fields).some(([key, field]) => !allowed.has(key) || !field.enumerable || !Object.hasOwn(field, "value"))) throw new FoundationError("delivery-shape", "Product data has missing, hidden or unsupported fields.")
}

export function productArray(value: unknown, maximum: number): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum || Object.getOwnPropertySymbols(value).length || Object.keys(value).length !== value.length || Object.getOwnPropertyNames(value).length !== value.length + 1) throw new FoundationError("delivery-shape", "Product arrays must be bounded dense JSON arrays.")
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, String(i))!, "value")) throw new FoundationError("delivery-shape", "Product arrays cannot contain holes or accessors.")
}
export function productString(value: unknown, max = 256): value is string { return typeof value === "string" && value.length > 0 && value.length <= max && value.trim() === value && value.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(value) }
export function productId(value: unknown, max = 256): value is string { return productString(value, max) && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value) }
export function productDigest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value) }
function tenant(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(value) }
export function productTime(value: unknown): number {
  const match = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value) : null
  const parsed = typeof value === "string" ? Date.parse(value) : NaN
  if (!match || !Number.isFinite(parsed) || !Number((value as string).slice(0, 4)) || new Date(parsed).toISOString() !== `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`) throw new FoundationError("delivery-time", "Product dates must be valid UTC ISO timestamps.")
  return parsed
}

export type DeliveryAttempt = {
  contract: "product.delivery-attempt.v1"
  id: string
  attempt: number
  packageVersion: string
  receipt: DeliveryReceipt
  acceptanceEstablished: false
  digest: string
}
export type DeliveryAcknowledgement = {
  contract: "product.delivery-ack.v1"
  attemptId: string
  receiptId: string
  recipientId: string
  packageId: string
  packageVersion: string
  acknowledgedAt: string
  downstreamAccepted: false
  digest: string
}

/** Record one exact recipient/version attempt. Delivery is not downstream acceptance. */
export function recordDeliveryAttempt(input: { id: string; attempt: number; package: DeliveryPackage; grant: DeliveryGrant; purpose: string; at: string }): DeliveryAttempt {
  productRecord(input, ["id", "attempt", "package", "grant", "purpose", "at"])
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1 || input.attempt > 16) throw new FoundationError("delivery-attempt", "A delivery attempt number must be 1..16.")
  const receipt = deliverPackage({ id: input.id, package: input.package, grant: input.grant, purpose: input.purpose, at: input.at })
  const unsigned = { contract: "product.delivery-attempt.v1" as const, id: input.id, attempt: input.attempt, packageVersion: input.package.version, receipt, acceptanceEstablished: false as const }
  return { ...unsigned, digest: hashCanonical(unsigned) }
}

export function acknowledgeDeliveryAttempt(attempt: DeliveryAttempt, at: string): DeliveryAcknowledgement {
  const { digest, ...unsigned } = attempt
  if (attempt.contract !== "product.delivery-attempt.v1" || digest !== hashCanonical(unsigned)) throw new FoundationError("delivery-attempt", "The delivery attempt failed digest verification.")
  productTime(at)
  if (productTime(at) < productTime(attempt.receipt.deliveredAt)) throw new FoundationError("delivery-ack", "Acknowledgement cannot precede the attempt.")
  const body = { contract: "product.delivery-ack.v1" as const, attemptId: attempt.id, receiptId: attempt.receipt.id, recipientId: attempt.receipt.recipientId, packageId: attempt.receipt.packageId, packageVersion: attempt.packageVersion, acknowledgedAt: at, downstreamAccepted: false as const }
  return { ...body, digest: hashCanonical(body) }
}

export function pageDeliveryHistory(attempts: DeliveryAttempt[], cursor: string | null, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new FoundationError("delivery-history", "Delivery history pages are limited to 1..50 attempts.")
  const ordered = [...attempts].sort(compareAttempts)
  const start = cursor === null ? 0 : ordered.findIndex(attempt => attempt.id === cursor) + 1
  if (cursor !== null && start === 0) throw new FoundationError("delivery-history", "The history cursor does not identify a supplied attempt.")
  const page = ordered.slice(start, start + limit)
  return { contract: "product.delivery-history-page.v1" as const, attempts: page, nextCursor: start + page.length < ordered.length ? page.at(-1)!.id : null }
}

export function reconstructDeliveryHistory(pages: { attempts: DeliveryAttempt[] }[]) {
  const attempts = pages.flatMap(page => page.attempts)
  const seen = new Set<string>()
  for (const attempt of attempts) {
    const { digest, ...unsigned } = attempt
    if (digest !== hashCanonical(unsigned) || seen.has(attempt.id)) throw new FoundationError("delivery-history", "History reconstruction requires exact, unique attempts.")
    seen.add(attempt.id)
  }
  const ordered = [...attempts].sort(compareAttempts)
  const groups = new Map<string, number>()
  for (const attempt of ordered) {
    const key = `${attempt.receipt.tenantId}:${attempt.receipt.packageId}:${attempt.packageVersion}:${attempt.receipt.recipientId}`
    const expected = (groups.get(key) ?? 0) + 1
    if (attempt.attempt !== expected) throw new FoundationError("delivery-history", "History reconstruction refuses a missing or reordered attempt.")
    groups.set(key, expected)
  }
  return { contract: "product.delivery-history.v1" as const, attempts: ordered, downstreamAccepted: false as const }
}

function compareAttempts(left: DeliveryAttempt, right: DeliveryAttempt) {
  return left.receipt.packageId.localeCompare(right.receipt.packageId) || left.packageVersion.localeCompare(right.packageVersion) || left.receipt.recipientId.localeCompare(right.receipt.recipientId) || left.attempt - right.attempt || left.id.localeCompare(right.id)
}
