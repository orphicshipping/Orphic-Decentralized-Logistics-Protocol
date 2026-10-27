import { FoundationError, hashCanonical } from "../foundation/canonical"
import type { PackageCorrectionDraft } from "./package-custody"
import { correctionClosure, productArray, productDigest, productRecord, productTime, validateDeliveryPackage, validateDeliveryReceipt, type DeliveryPackage, type DeliveryReceipt } from "./delivery"

export type ProductCorrection = PackageCorrectionDraft & {
  contract: "product.correction.v1"; tenantId: string; packageDigest: string; replacementPackageDigest: string | null;
  createdAt: string; standing: "PROPOSED"; authoritative: false; digest: string
}
export type ProductCorrectionDetails = {
  package: DeliveryPackage; correction: ProductCorrection; deliveries: DeliveryReceipt[];
  notices: Record<string, unknown>[]; acknowledgements: Record<string, unknown>[]
}

export function validateProductCorrection(value: ProductCorrection): void {
  verifyProductRecord(value, "product.correction.v1", ["contract", "id", "tenantId", "packageId", "version", "correctedMemberIds", "replacementPackage", "replacementPackageDigest", "evidence", "packageDigest", "createdAt", "standing", "authoritative", "digest"])
  if (!productDigest(value.packageDigest) || (value.replacementPackageDigest !== null && !productDigest(value.replacementPackageDigest)) || value.standing !== "PROPOSED" || value.authoritative !== false) throw new FoundationError("delivery-correction", "A correction must retain its proposed standing and exact package binding.", 409)
  productTime(value.createdAt)
}

export function verifyProductRecord(value: Record<string, unknown>, contract: string, keys: string[]): void {
  productRecord(value, keys)
  const { digest, ...body } = value
  if (value.contract !== contract || !productDigest(digest) || digest !== hashCanonical(body)) throw new FoundationError("delivery-custody", "Product custody record failed its exact digest contract.", 409)
}

export function validateCorrectionNotice(notice: Record<string, unknown>, correction: ProductCorrection): void {
  verifyProductRecord(notice, "product.correction-notice.v1", ["contract", "tenantId", "correctionId", "correctionDigest", "deliveryId", "deliveryReceiptDigest", "recipientId", "packageDigest", "createdAt", "standing", "authoritative", "digest"])
  if (notice.tenantId !== correction.tenantId || notice.correctionId !== correction.id || notice.correctionDigest !== correction.digest
    || notice.packageDigest !== correction.packageDigest || notice.standing !== "PROPOSED" || notice.authoritative !== false
    || !productDigest(notice.deliveryReceiptDigest) || productTime(notice.createdAt) < productTime(correction.createdAt)) throw new FoundationError("delivery-custody", "The notice is not bound to the exact proposed correction.", 409)
}

export function validateCorrectionAcknowledgement(ack: Record<string, unknown>, notice: Record<string, unknown>): void {
  verifyProductRecord(ack, "product.correction-ack.v1", ["contract", "tenantId", "correctionId", "deliveryId", "noticeDigest", "correctionDigest", "recipientId", "acknowledgedAt", "digest"])
  if (ack.tenantId !== notice.tenantId || ack.correctionId !== notice.correctionId || ack.correctionDigest !== notice.correctionDigest || ack.deliveryId !== notice.deliveryId
    || ack.noticeDigest !== notice.digest || ack.recipientId !== notice.recipientId || productTime(ack.acknowledgedAt) < productTime(notice.createdAt)) throw new FoundationError("delivery-custody", "Acknowledgement is not bound to its exact recipient notice.", 409)
}

export function productCorrectionView(details: ProductCorrectionDetails) {
  productRecord(details, ["package", "correction", "deliveries", "notices", "acknowledgements"])
  validateDeliveryPackage(details.package); validateProductCorrection(details.correction)
  const correction = details.correction
  if (details.package.tenantId !== correction.tenantId || details.package.digest !== correction.packageDigest || details.package.id !== correction.packageId || details.package.version !== correction.version) throw new FoundationError("delivery-custody", "Correction package scope does not match its retained version.", 409)
  for (const rows of [details.deliveries, details.notices, details.acknowledgements]) productArray(rows, 1000)
  if (details.deliveries.length !== details.notices.length) throw new FoundationError("delivery-custody", "Every correction delivery needs its exact notice.", 409)
  const deliveries = new Map<string, DeliveryReceipt>(), notices = new Map<string, Record<string, unknown>>()
  for (const receipt of details.deliveries) {
    validateDeliveryReceipt(receipt)
    if (deliveries.has(receipt.id) || receipt.packageDigest !== correction.packageDigest || receipt.tenantId !== correction.tenantId || receipt.acknowledgedAt !== null) throw new FoundationError("delivery-custody", "Immutable release receipts and separate acknowledgement custody are required.", 409)
    deliveries.set(receipt.id, receipt)
  }
  for (const notice of details.notices) {
    validateCorrectionNotice(notice, correction)
    const delivery = deliveries.get(notice.deliveryId as string)
    if (!delivery || notices.has(delivery.id) || notice.deliveryReceiptDigest !== delivery.digest || notice.recipientId !== delivery.recipientId) throw new FoundationError("delivery-custody", "Correction notices do not match the exact prior releases.", 409)
    notices.set(delivery.id, notice)
  }
  const acknowledged = new Set<string>()
  for (const ack of details.acknowledgements) {
    const notice = notices.get(ack.deliveryId as string)
    if (!notice || acknowledged.has(ack.deliveryId as string)) throw new FoundationError("delivery-custody", "Correction acknowledgements need unique known notices.", 409)
    validateCorrectionAcknowledgement(ack, notice)
    acknowledged.add(ack.deliveryId as string)
  }
  // Original delivery acknowledgements are deliberately excluded. Only durable
  // acknowledgements of this exact correction notice can close its custody.
  const notificationClosure = correctionClosure({ package: details.package, deliveries: details.deliveries,
    correctedMemberIds: correction.correctedMemberIds, acknowledgedReceiptIds: [...acknowledged] })
  return { correction, notificationClosure, notices: details.notices, acknowledgements: details.acknowledgements, standing: "PROPOSED", authoritative: false } as const
}
