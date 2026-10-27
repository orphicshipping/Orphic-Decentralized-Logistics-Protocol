import { createPublicKey, ECDH, verify } from "node:crypto"

import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"

/** An integrity review of a retained provider quote. This is not an approval,
 * payment verifier, provider registry or booking executor. */
export type BookingIntent = {
  contract: "orphic.provider-booking-intent.v1"
  tenantId: string
  providerId: string
  bookingId: string
  nonce: string
  capability: string
  endpoint: string
  scopeDigest: string
  network: string
  token: string
  recipient: string
  amountAtomic: string | null
  issuedAt: string
  expiresAt: string
}

export type BookingHandoffRequest = {
  contract: "logistics.booking-handoff.request.v1"
  tenantId: string
  requestId: string
  asOf: string
  inputObservationIds: string[]
  expected: {
    sourceObservationId: string
    providerId: string
    capability: string
    endpoint: string
    scopeDigest: string
    network: string
    token: string
    recipient: string
    keyFingerprint: string | null
    maxAmountAtomic: string | null
  }
  provider: {
    sourceObservationId: string
    providerId: string
    publicKeyHex: string
    capabilities: string[]
    endpoint: string
    network: string
    token: string
    recipient: string
    expiresAt: string
  } | null
  offer: { sourceObservationId: string; payload: BookingIntent; signatureHex: string } | null
  consumedNonces: { sourceObservationId: string; providerId: string; nonce: string }[]
}

export type BookingHandoffCheck = { code: string; status: "PASS" | "HOLD" | "FAIL" }
export type BookingHandoffReceipt = {
  contract: "logistics.booking-handoff.receipt.v1"
  tenantId: string
  requestId: string
  asOf: string
  requestDigest: string
  offerDigest: string | null
  sourceObservationIds: string[]
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  signatureIntegrity: "VALID" | "INVALID" | "MISSING"
  reviewable: boolean
  amountAtomic: string | null
  partial: boolean
  checks: BookingHandoffCheck[]
  holds: string[]
  nonceCheck: "snapshot-only"
  bookingStatus: "dry-run"
  executionAuthorized: false
  standing: "UNADMITTED"
  authoritative: false
  limitations: string[]
  contentDigest: string
}

const TERMS = ["providerId", "capability", "endpoint", "scopeDigest", "network", "token", "recipient"] as const
const IDS = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^[0-9a-f]{64}$/
const ATOMIC = /^(0|[1-9][0-9]{0,77})$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

export function assessBookingHandoff(input: BookingHandoffRequest): BookingHandoffReceipt {
  validate(input)
  const asOf = Date.parse(input.asOf)
  const checks: BookingHandoffCheck[] = []
  const add = (code: string, status: BookingHandoffCheck["status"]) => { checks.push({ code, status }) }
  const { provider, offer, expected } = input
  let signatureIntegrity: BookingHandoffReceipt["signatureIntegrity"] = "MISSING"
  if (!provider) add("provider-unobserved", "HOLD")
  else {
    for (const field of ["providerId", "endpoint", "network", "token", "recipient"] as const) {
      add(`provider-${field}-mismatch`, provider[field] === expected[field] ? "PASS" : "FAIL")
    }
    add("provider-capability-missing", provider.capabilities.includes(expected.capability) ? "PASS" : "FAIL")
    add("provider-expired", asOf < Date.parse(provider.expiresAt) ? "PASS" : "FAIL")
    add("provider-key-mismatch", expected.keyFingerprint == null ? "HOLD" : sha256(Buffer.from(provider.publicKeyHex, "hex")) === expected.keyFingerprint ? "PASS" : "FAIL")
  }
  if (!offer) add("offer-unobserved", "HOLD")
  else {
    for (const field of TERMS) add(`offer-${field}-mismatch`, offer.payload[field] === expected[field] ? "PASS" : "FAIL")
    add("offer-expired", asOf < Date.parse(offer.payload.expiresAt) ? "PASS" : "FAIL")
    add("offer-not-yet-issued", asOf >= Date.parse(offer.payload.issuedAt) ? "PASS" : "FAIL")
    add("nonce-already-observed", input.consumedNonces.some((row) => row.providerId === offer.payload.providerId && row.nonce === offer.payload.nonce) ? "FAIL" : "PASS")
    if (provider) {
      signatureIntegrity = verifyIntent(offer.payload, offer.signatureHex, provider.publicKeyHex) ? "VALID" : "INVALID"
      add("signature-invalid", signatureIntegrity === "VALID" ? "PASS" : "FAIL")
    } else add("signature-unverified", "HOLD")
    if (offer.payload.amountAtomic == null) add("amount-unobserved", "HOLD")
    if (expected.maxAmountAtomic == null) add("budget-unobserved", "HOLD")
    if (offer.payload.amountAtomic != null && expected.maxAmountAtomic != null) {
      add("amount-over-limit", BigInt(offer.payload.amountAtomic) <= BigInt(expected.maxAmountAtomic) ? "PASS" : "FAIL")
    }
  }
  const partial = provider == null || offer == null || expected.keyFingerprint == null || expected.maxAmountAtomic == null || offer.payload.amountAtomic == null
  const body: Omit<BookingHandoffReceipt, "contentDigest"> = {
    contract: "logistics.booking-handoff.receipt.v1", tenantId: input.tenantId, requestId: input.requestId, asOf: input.asOf,
    requestDigest: hashCanonical(input), offerDigest: offer ? hashCanonical(offer.payload) : null,
    sourceObservationIds: [...input.inputObservationIds].sort(), sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, signatureIntegrity,
    reviewable: checks.every((check) => check.status === "PASS"), amountAtomic: offer?.payload.amountAtomic ?? null, partial, checks,
    holds: [...checks.filter((check) => check.status !== "PASS").map((check) => check.code), "provider-admission-required", "payment-not-independently-verified", "execution-not-authorized"],
    nonceCheck: "snapshot-only", bookingStatus: "dry-run", executionAuthorized: false, standing: "UNADMITTED", authoritative: false,
    limitations: [
      "A valid signature proves possession of the supplied key, not independent provider identity or commercial admission.",
      "Expected terms and key fingerprint are retained claims; their admission and current exact-action review belong to the existing ledger.",
      "Nonce absence is only a retained-history snapshot; transactional replay prevention must occur at the existing execution authority.",
      "This deterministic result may be cached. Current expiry, review revocation, nonce state and payment settlement must be rechecked before any external action.",
      "No DNS, blockchain, payment, booking, network or physical execution occurred. This is an Orphic intent contract, not x402 or EIP-8004 protocol certification.",
    ],
  }
  return { ...body, contentDigest: hashCanonical(body) }
}

function verifyIntent(payload: BookingIntent, signatureHex: string, publicKeyHex: string): boolean {
  try {
    const point = ECDH.convertKey(Buffer.from(publicKeyHex, "hex"), "secp256k1", undefined, undefined, "uncompressed")
    if (!Buffer.isBuffer(point)) return false
    // SEC 1 uncompressed point inside the standard id-ecPublicKey/secp256k1 SPKI.
    const spki = Buffer.concat([Buffer.from("3056301006072a8648ce3d020106052b8104000a034200", "hex"), point])
    const key = createPublicKey({ key: spki, format: "der", type: "spki" })
    return verify("sha256", Buffer.from(canonical(payload)), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signatureHex, "hex"))
  } catch {
    return false
  }
}

function validate(input: BookingHandoffRequest): void {
  exact(input, ["contract", "tenantId", "requestId", "asOf", "inputObservationIds", "expected", "provider", "offer", "consumedNonces"])
  if (input.contract !== "logistics.booking-handoff.request.v1") fail("contract", "Unsupported booking handoff contract.")
  if (typeof input.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(input.tenantId)) fail("tenant", "Invalid tenant identity.")
  id(input.requestId); instant(input.asOf)
  list(input.inputObservationIds, 64); input.inputObservationIds.forEach(id)
  if (new Set(input.inputObservationIds).size !== input.inputObservationIds.length || input.inputObservationIds.length === 0) fail("lineage", "Input lineage must be nonempty and unique.")
  exact(input.expected, ["sourceObservationId", ...TERMS, "keyFingerprint", "maxAmountAtomic"])
  const used = new Set<string>()
  const source = (value: string) => { id(value); used.add(value) }
  source(input.expected.sourceObservationId)
  validateTerms(input.expected)
  if (input.expected.keyFingerprint !== null && (typeof input.expected.keyFingerprint !== "string" || !DIGEST.test(input.expected.keyFingerprint))) fail("key", "Expected key fingerprint must be SHA-256 or null.")
  atomic(input.expected.maxAmountAtomic)
  if (input.provider !== null) {
    exact(input.provider, ["sourceObservationId", "providerId", "publicKeyHex", "capabilities", "endpoint", "network", "token", "recipient", "expiresAt"])
    source(input.provider.sourceObservationId)
    id(input.provider.providerId); endpoint(input.provider.endpoint); id(input.provider.network)
    address(input.provider.token); address(input.provider.recipient); instant(input.provider.expiresAt)
    if (typeof input.provider.publicKeyHex !== "string" || !/^(02|03)[0-9a-f]{64}$/.test(input.provider.publicKeyHex)) fail("key", "A compressed lowercase SEC 1 secp256k1 public key is required.")
    list(input.provider.capabilities, 32); input.provider.capabilities.forEach(id)
    if (new Set(input.provider.capabilities).size !== input.provider.capabilities.length) fail("capability", "Duplicate provider capability.")
  }
  if (input.offer !== null) {
    exact(input.offer, ["sourceObservationId", "payload", "signatureHex"])
    source(input.offer.sourceObservationId)
    exact(input.offer.payload, ["contract", "tenantId", "bookingId", "nonce", ...TERMS, "amountAtomic", "issuedAt", "expiresAt"])
    if (input.offer.payload.contract !== "orphic.provider-booking-intent.v1") fail("contract", "Unsupported signed intent contract.")
    if (input.offer.payload.tenantId !== input.tenantId) fail("tenant", "Provider intent tenant mismatch.")
    id(input.offer.payload.bookingId); id(input.offer.payload.nonce); validateTerms(input.offer.payload)
    atomic(input.offer.payload.amountAtomic); instant(input.offer.payload.issuedAt); instant(input.offer.payload.expiresAt)
    if (Date.parse(input.offer.payload.issuedAt) >= Date.parse(input.offer.payload.expiresAt)) fail("time", "Intent expiry must follow issue time.")
    if (typeof input.offer.signatureHex !== "string" || !/^[0-9a-f]{128}$/.test(input.offer.signatureHex)) fail("signature", "A lowercase 64-byte IEEE P1363 signature is required.")
  }
  list(input.consumedNonces, 1024)
  const seen = new Set<string>()
  for (const row of input.consumedNonces) {
    exact(row, ["sourceObservationId", "providerId", "nonce"])
    source(row.sourceObservationId); id(row.providerId); id(row.nonce)
    const key = `${row.providerId}/${row.nonce}`
    if (seen.has(key)) fail("nonce", "Duplicate observed nonce history.")
    seen.add(key)
  }
  if (used.size !== input.inputObservationIds.length || input.inputObservationIds.some((value) => !used.has(value))) fail("lineage", "Input lineage must be the exact union of nested source observation identities.")
  if (Buffer.byteLength(canonical(input)) > 60 * 1024) fail("bounds", "Booking handoff input exceeds 60 KiB.")
}

function validateTerms(row: BookingHandoffRequest["expected"] | BookingIntent): void {
  id(row.providerId); id(row.capability); endpoint(row.endpoint); id(row.network); address(row.token); address(row.recipient)
  if (typeof row.scopeDigest !== "string" || !DIGEST.test(row.scopeDigest)) fail("scope", "Expected exact action scope SHA-256.")
}
function exact(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length
    || Reflect.ownKeys(value).length !== fields.length || fields.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
    || Object.values(Object.getOwnPropertyDescriptors(value)).some((descriptor) => !Object.prototype.hasOwnProperty.call(descriptor, "value"))) {
    fail("shape", "Expected exact plain data field set.")
  }
}
function list(value: unknown, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max || Object.keys(value).length !== value.length
    || Object.getOwnPropertySymbols(value).length || Object.entries(Object.getOwnPropertyDescriptors(value)).some(([key, descriptor]) => key !== "length" && (!Object.prototype.hasOwnProperty.call(descriptor, "value") || !/^(0|[1-9][0-9]*)$/.test(key)))) fail("bounds", "Expected a bounded dense data array.")
}
function id(value: unknown): void {
  if (typeof value !== "string" || !IDS.test(value)) fail("id", "Expected a bounded observation or domain identity.")
}
function instant(value: unknown): void {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("time", "Expected a canonical UTC ISO instant.")
}
function atomic(value: unknown): void {
  if (value !== null && (typeof value !== "string" || !ATOMIC.test(value))) fail("amount", "Expected nonnegative integer atomic money units or null.")
}
function address(value: unknown): void {
  if (typeof value !== "string" || !ADDRESS.test(value)) fail("address", "Expected a 20-byte payment token/recipient address.")
}
function endpoint(value: unknown): void {
  if (typeof value !== "string" || value.length > 2048) fail("endpoint", "Expected a bounded HTTPS endpoint.")
  let parsed: URL
  try { parsed = new URL(value) } catch { return fail("endpoint", "Expected an absolute HTTPS endpoint.") }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.href !== value) fail("endpoint", "Expected canonical HTTPS endpoint without credentials, query or fragment.")
}
function fail(code: string, message: string): never { throw new FoundationError(`booking-handoff-${code}`, message) }
