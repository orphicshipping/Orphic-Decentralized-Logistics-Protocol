import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest, type PilotPrincipal } from "@/pilot/auth"
import { withDeniedRead } from "@/pilot/read-denial"
import { loadPilotConfig } from "@/pilot/config"
import { PilotObjectStore } from "@/pilot/object-store"
import { readPilotRequest } from "@/pilot/request-json"
import { productDigest, productId, productRecord, productString } from "@/products/delivery"
import { assemblePackageBundle, packageSourceLoader, preparePackageCorrectionDraft, preparePackageDraft, preparePackageGrantDraft, resolvePackageDraft, verifyPackageEvidence } from "@/products/package-custody"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"
const headers = { "cache-control": "no-store", vary: "authorization, x-tenant-id, x-read-purpose" }
const roles: Record<string, string> = { create: "pilot:package-write", "propose-grant": "pilot:package-govern", "revoke-grant": "pilot:package-govern",
  "acknowledge-delivery": "pilot:package-ack", correct: "pilot:package-write", "acknowledge-correction": "pilot:package-ack" }

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig(), principal = await authenticatePilotRequest(request, config.oidc, [])
    const raw = await readPilotRequest(request)
    if (typeof raw.operation !== "string" || !Object.hasOwn(roles, raw.operation)) throw new FoundationError("delivery-input", "A supported package operation is required.")
    requireRole(principal, roles[raw.operation])
    store = new PostgresComputeStore(config.databaseUrl)
    let response: object
    let duplicate = false
    if (raw.operation === "create") {
      productRecord(raw, ["operation", "draft"])
      const draft = preparePackageDraft(raw.draft), objects = new PilotObjectStore(config.objectStore)
      const resolved = await resolvePackageDraft(principal.tenantId, draft, packageSourceLoader(principal.tenantId, store, objects))
      const result = await store.createProductPackage({ tenantId: principal.tenantId, subject: principal.subject, draft: resolved })
      response = { ...result, standing: "UNADMITTED", authoritative: false }; duplicate = result.duplicate
    } else if (raw.operation === "propose-grant") {
      productRecord(raw, ["operation", "draft"])
      const draft = preparePackageGrantDraft(raw.draft), objects = new PilotObjectStore(config.objectStore)
      await verifyPackageEvidence(principal.tenantId, draft.evidence, objects)
      const result = await store.proposeProductGrant({ tenantId: principal.tenantId, subject: principal.subject, draft })
      response = { ...result, standing: "HELD", deliveryAuthorized: false }; duplicate = result.duplicate
    } else if (raw.operation === "revoke-grant") {
      productRecord(raw, ["operation", "grantId", "reason"])
      if (!productString(raw.reason, 2000)) throw new FoundationError("delivery-input", "A grant revocation needs a bounded reason.")
      const result = await store.revokeProductGrant({ tenantId: principal.tenantId, subject: principal.subject, grantId: id(raw.grantId), reason: raw.reason })
      response = result; duplicate = result.duplicate
    } else if (raw.operation === "acknowledge-delivery") {
      productRecord(raw, ["operation", "deliveryId", "receiptDigest"])
      const result = await store.acknowledgeProductDelivery({ tenantId: principal.tenantId, subject: principal.subject, deliveryId: id(raw.deliveryId), receiptDigest: digest(raw.receiptDigest) })
      response = result; duplicate = result.duplicate
    } else if (raw.operation === "correct") {
      productRecord(raw, ["operation", "draft"])
      const draft = preparePackageCorrectionDraft(raw.draft), objects = new PilotObjectStore(config.objectStore)
      await verifyPackageEvidence(principal.tenantId, draft.evidence, objects)
      const result = await store.createProductCorrection({ tenantId: principal.tenantId, subject: principal.subject, draft })
      response = { ...result, standing: "PROPOSED", authoritative: false }; duplicate = result.duplicate
    } else {
      productRecord(raw, ["operation", "correctionId", "deliveryId", "noticeDigest"])
      const result = await store.acknowledgeProductCorrection({ tenantId: principal.tenantId, subject: principal.subject,
        correctionId: id(raw.correctionId), deliveryId: id(raw.deliveryId), noticeDigest: digest(raw.noticeDigest) })
      response = result; duplicate = result.duplicate
    }
    return Response.json(response, { status: duplicate ? 200 : 201, headers })
  } catch (error) { return failed(error) }
  finally { await store?.close() }
}

export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig(), principal = await authenticatePilotRequest(request, config.oidc, [])
    const query = new URL(request.url).searchParams, mode = query.get("mode")
    store = new PostgresComputeStore(config.databaseUrl)
    if (mode === "delivery") {
      requireRole(principal, "pilot:package-read"); exactQuery(query, ["mode", "grantId", "deliveryId"])
      const grantId = id(query.get("grantId")), deliveryId = id(query.get("deliveryId"))
      const context = await store.authorizeProductDelivery(principal.tenantId, principal.subject, grantId)
      readPurpose(request, context.grant.purpose)
      const objects = new PilotObjectStore(config.objectStore)
      const bundle = await assemblePackageBundle({ package: context.package, recipientId: principal.subject, grantId, deliveryId }, packageSourceLoader(principal.tenantId, store, objects))
      const bundleDigest = hashCanonical(bundle)
      // The database rechecks current grant/reviews after retention reads. It
      // serializes release against grant/review revocation and correction holds.
      const committed = await store.commitProductDelivery({ tenantId: principal.tenantId, subject: principal.subject, grantId, deliveryId, bundleDigest, purpose: context.grant.purpose })
      return Response.json({ bundle, ...committed }, { headers: { ...headers, "x-result-digest": bundleDigest, "x-read-receipt-hash": committed.readReceipt.receiptHash } })
    }
    let response: object, resource: string, purpose: string, action: string, resultCount: number
    if (mode === "manifest") {
      requireRole(principal, "pilot:package-write"); exactQuery(query, ["mode", "packageId", "version"])
      purpose = "package-management"; readPurpose(request, purpose)
      const manifest = await store.getProductPackage(principal.tenantId, principal.subject, id(query.get("packageId")), id(query.get("version"), 64))
      response = { package: manifest, standing: "UNADMITTED", authoritative: false }; resource = `packages/${manifest.id}/${manifest.version}`; action = "package.metadata.read"; resultCount = manifest.members.length
    } else if (mode === "correction") {
      requireRole(principal, "pilot:package-write"); exactQuery(query, ["mode", "correctionId"])
      purpose = "package-correction-inspection"; readPurpose(request, purpose)
      const correctionId = id(query.get("correctionId")), view = await store.getProductCorrection(principal.tenantId, principal.subject, correctionId)
      response = view; resource = `corrections/${correctionId}`; action = "package.correction.read"; resultCount = view.notices.length
    } else if (mode === "notice") {
      requireRole(principal, "pilot:package-read"); exactQuery(query, ["mode", "correctionId", "deliveryId"])
      purpose = "package-correction-notice"; readPurpose(request, purpose)
      const correctionId = id(query.get("correctionId")), deliveryId = id(query.get("deliveryId"))
      response = await store.getProductCorrectionNotice(principal.tenantId, principal.subject, correctionId, deliveryId)
      resource = `corrections/${correctionId}/deliveries/${deliveryId}`; action = "package.correction.notice.read"; resultCount = 1
    } else throw new FoundationError("delivery-input", "Package reads require manifest, delivery, correction or notice mode.")
    const resultDigest = hashCanonical(response)
    const receipt = await store.recordReadReceipt({ tenantId: principal.tenantId, subject: principal.subject, surface: "api", purpose, resource, decision: "ALLOWED", resultDigest, resultCount })
    await store.recordAudit({ tenantId: principal.tenantId, actorId: principal.subject, serviceId: config.serviceId, action, resource, outcome: "allowed", detail: { resultDigest, readReceiptHash: receipt.receiptHash } })
    return Response.json(response, { headers: { ...headers, "x-result-digest": resultDigest, "x-read-receipt-hash": receipt.receiptHash } })
  } catch (error) { return failed(error) }
  finally { await store?.close() }
}

function requireRole(principal: PilotPrincipal, role: string) { if (!principal.roles.includes(role)) throw new FoundationError("forbidden", "The verified identity lacks the required package role.", 403) }
function id(value: unknown, maximum = 128): string { if (!productId(value, maximum)) throw new FoundationError("delivery-input", "A bounded product identifier is required."); return value }
function digest(value: unknown): string { if (!productDigest(value)) throw new FoundationError("delivery-input", "An exact SHA-256 digest is required."); return value.toLowerCase() }
function readPurpose(request: Request, purpose: string) { if (request.headers.get("x-read-purpose") !== purpose) throw new FoundationError("read-purpose", "The exact package read purpose is required.", 403) }
function exactQuery(query: URLSearchParams, keys: string[]) { if ([...query.keys()].length !== keys.length || keys.some((key) => query.getAll(key).length !== 1)) throw new FoundationError("delivery-input", "Package query fields must be exact and unambiguous.") }
function failed(error: unknown) { return isFoundationError(error) ? Response.json({ error: error.code, message: error.message }, { status: error.http, headers }) : Response.json({ error: "product-custody-unavailable", message: "The product operation failed closed." }, { status: 500, headers }) }
