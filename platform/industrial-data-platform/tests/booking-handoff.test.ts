import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import test from "node:test"

import { canonical } from "../src/foundation/canonical"
import { assessBookingHandoff, type BookingHandoffRequest } from "../src/logistics/booking-handoff"

const keys = generateKeyPairSync("ec", { namedCurve: "secp256k1" })
const jwk = keys.publicKey.export({ format: "jwk" })
const x = Buffer.from(jwk.x!, "base64url")
const y = Buffer.from(jwk.y!, "base64url")
const publicKeyHex = Buffer.concat([Buffer.from([2 + (y[y.length - 1] & 1)]), x]).toString("hex")
const fingerprint = createHash("sha256").update(Buffer.from(publicKeyHex, "hex")).digest("hex")

function input(): BookingHandoffRequest {
  const request: BookingHandoffRequest = {
    contract: "logistics.booking-handoff.request.v1",
    tenantId: "tenant-a",
    requestId: "handoff-17",
    asOf: "2026-10-27T10:00:00.000Z",
    inputObservationIds: ["source-action", "source-provider", "source-offer"],
    expected: {
      sourceObservationId: "source-action", providerId: "provider-17", capability: "book-pickup-slot",
      endpoint: "https://provider.example.test/booking", scopeDigest: "a".repeat(64),
      network: "test-network", token: "0x" + "1".repeat(40), recipient: "0x" + "2".repeat(40),
      keyFingerprint: fingerprint, maxAmountAtomic: "1000000",
    },
    provider: {
      sourceObservationId: "source-provider", providerId: "provider-17", publicKeyHex,
      capabilities: ["book-pickup-slot"], endpoint: "https://provider.example.test/booking",
      network: "test-network", token: "0x" + "1".repeat(40), recipient: "0x" + "2".repeat(40),
      expiresAt: "2026-10-28T10:00:00.000Z",
    },
    offer: {
      sourceObservationId: "source-offer", signatureHex: "",
      payload: {
        contract: "orphic.provider-booking-intent.v1", tenantId: "tenant-a", providerId: "provider-17",
        bookingId: "booking-17", nonce: "nonce-17", capability: "book-pickup-slot", endpoint: "https://provider.example.test/booking",
        scopeDigest: "a".repeat(64), network: "test-network", token: "0x" + "1".repeat(40), recipient: "0x" + "2".repeat(40),
        amountAtomic: "999999", issuedAt: "2026-10-27T09:59:00.000Z", expiresAt: "2026-10-27T10:10:00.000Z",
      },
    },
    consumedNonces: [],
  }
  return resign(request)
}

function resign(request: BookingHandoffRequest): BookingHandoffRequest {
  if (request.offer) request.offer.signatureHex = sign("sha256", Buffer.from(canonical(request.offer.payload)), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("hex")
  return request
}

test("a valid scoped quote remains a nonauthoritative dry-run with independent admission and execution holds", () => {
  const request = input()
  const before = canonical(request)
  const result = assessBookingHandoff(request)
  assert.equal(result.reviewable, true)
  assert.equal(result.signatureIntegrity, "VALID")
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.authoritative, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.bookingStatus, "dry-run")
  assert.deepEqual(result.holds, ["provider-admission-required", "payment-not-independently-verified", "execution-not-authorized"])
  assert.deepEqual(result.sourceObservationIds, request.inputObservationIds.toSorted())
  assert.equal(canonical(request), before)
  assert.deepEqual(assessBookingHandoff(request), result)
})

test("tampering with a signed amount fails integrity even while terms remain in budget", () => {
  const request = input()
  request.offer!.payload.amountAtomic = "2"
  const result = assessBookingHandoff(request)
  assert.equal(result.signatureIntegrity, "INVALID")
  assert.equal(result.reviewable, false)
  assert.ok(result.holds.includes("signature-invalid"))
})

test("exact integer budget comparison does not lose large atomic amounts or invent missing money", () => {
  const request = input()
  request.expected.maxAmountAtomic = "9007199254740992"
  request.offer!.payload.amountAtomic = "9007199254740993"
  const result = assessBookingHandoff(resign(request))
  assert.ok(result.holds.includes("amount-over-limit"))
  request.offer!.payload.amountAtomic = null
  request.expected.maxAmountAtomic = null
  const partial = assessBookingHandoff(resign(request))
  assert.equal(partial.amountAtomic, null)
  assert.ok(partial.holds.includes("amount-unobserved"))
  assert.ok(partial.holds.includes("budget-unobserved"))
  assert.equal(partial.partial, true)
})

test("provider identity, scope, payment target, key and endpoint must match exact expected terms", () => {
  for (const field of ["providerId", "capability", "endpoint", "scopeDigest", "network", "token", "recipient"] as const) {
    const request = input()
    const alternatives = { providerId: "other-provider", capability: "different", endpoint: "https://other.example.test/booking", scopeDigest: "b".repeat(64), network: "other-network", token: "0x" + "3".repeat(40), recipient: "0x" + "4".repeat(40) }
    request.offer!.payload[field] = alternatives[field]
    const result = assessBookingHandoff(resign(request))
    assert.equal(result.reviewable, false, field)
    assert.ok(result.holds.includes(`offer-${field}-mismatch`), field)
  }
  const key = input()
  key.expected.keyFingerprint = "f".repeat(64)
  assert.ok(assessBookingHandoff(key).holds.includes("provider-key-mismatch"))
})

test("expired and future evidence is held at the explicit deterministic asOf instant", () => {
  const request = input()
  request.asOf = request.offer!.payload.expiresAt
  assert.ok(assessBookingHandoff(request).holds.includes("offer-expired"))
  request.asOf = "2026-10-27T09:58:00.000Z"
  assert.ok(assessBookingHandoff(request).holds.includes("offer-not-yet-issued"))
  request.asOf = request.provider!.expiresAt
  assert.ok(assessBookingHandoff(request).holds.includes("provider-expired"))
})

test("observed nonce replay is held; absence in a snapshot is never a transactional replay grant", () => {
  const request = input()
  request.inputObservationIds.push("source-history")
  request.consumedNonces.push({ sourceObservationId: "source-history", providerId: "provider-17", nonce: "nonce-17" })
  const result = assessBookingHandoff(request)
  assert.ok(result.holds.includes("nonce-already-observed"))
  assert.equal(result.nonceCheck, "snapshot-only")
  assert.equal(result.executionAuthorized, false)
})

test("partial provider and offer evidence remains explicit and has no signature success", () => {
  const request = input()
  request.provider = null
  request.offer = null
  request.inputObservationIds = ["source-action"]
  const result = assessBookingHandoff(request)
  assert.equal(result.partial, true)
  assert.equal(result.signatureIntegrity, "MISSING")
  assert.equal(result.amountAtomic, null)
  assert.equal(result.reviewable, false)
  assert.ok(result.holds.includes("provider-unobserved"))
  assert.ok(result.holds.includes("offer-unobserved"))
})

test("unbound or duplicate lineage, cross-tenant payload, malformed data and authority injection are refused", () => {
  const missingSource = input()
  missingSource.inputObservationIds = ["source-action"]
  assert.throws(() => assessBookingHandoff(missingSource), /lineage/i)
  const extraSource = input()
  extraSource.inputObservationIds.push("not-used")
  assert.throws(() => assessBookingHandoff(extraSource), /lineage/i)
  const duplicate = input()
  duplicate.inputObservationIds.push("source-action")
  assert.throws(() => assessBookingHandoff(duplicate), /lineage/i)
  const foreign = input()
  foreign.offer!.payload.tenantId = "tenant-b"
  assert.throws(() => assessBookingHandoff(foreign), /tenant/i)
  const unsafe = input()
  unsafe.expected.endpoint = "http://127.0.0.1/payment"
  assert.throws(() => assessBookingHandoff(unsafe), /https/i)
  const shape = { ...input(), executionAuthorized: true }
  assert.throws(() => assessBookingHandoff(shape), /field/i)
  const amount = input()
  amount.offer!.payload.amountAtomic = "1e6"
  assert.throws(() => assessBookingHandoff(amount), /atomic/i)
})

test("receipt digest binds evaluation time, action terms, signed payload and all lineage", () => {
  const first = input()
  const result = assessBookingHandoff(first)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, createHash("sha256").update(canonical(body)).digest("hex"))
  first.asOf = "2026-10-27T10:00:01.000Z"
  assert.notEqual(assessBookingHandoff(first).contentDigest, contentDigest)
})
