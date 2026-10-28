import assert from "node:assert/strict"
import { createCipheriv, createHash } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import test from "node:test"
import { canonical } from "../src/foundation/canonical"
import { createRetainedObservationEnvelope, validateRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { parseStrictJson } from "../src/pilot/strict-json"
import { decryptObject, inspectObservation, journalPublication, parseSelectors, readBoundedFile, readObjectBody } from "../../../scripts/local-stack-rehearsal/inspect-storage.mjs"

const tenantId = "pilot-huron-south"
const contracts = { canonical, validateRetainedObservationEnvelope, parseStrictJson }
const key = Buffer.from("00".repeat(31) + "01", "hex")
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")
function encrypt(bytes: Buffer, objectKey: string) {
  const iv = Buffer.from("000102030405060708090a0b", "hex")
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(Buffer.from(objectKey))
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]), tag = cipher.getAuthTag(), digest = sha(bytes)
  return { encrypted: Buffer.concat([Buffer.from("IDPOBJ01"), iv, tag, Buffer.from(digest, "hex"), ciphertext]), metadata: { tenant: tenantId, encryption: "aes-256-gcm", iv: iv.toString("base64"), tag: tag.toString("base64"), sha256: digest } }
}
function fixture() {
  const envelope = createRetainedObservationEnvelope(tenantId, { id: "source.synthetic:1", tenantId, value: 0, missing: null, partial: true })
  const selector = { observationId: envelope.observationId, observationDigest: envelope.observationDigest, objectKey: envelope.objectKey }
  const physical = `tenants/${tenantId}/${selector.objectKey}`, plaintext = Buffer.from(`${canonical(envelope)}\n`)
  return { envelope, selector, physical, plaintext, ...encrypt(plaintext, physical) }
}

test("inspector imports in plain Node without /app dependencies, fixture env, TypeScript hooks or side effects", () => {
  const file = path.resolve("../../scripts/local-stack-rehearsal/inspect-storage.mjs")
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(file).href)}); process.stdout.write('imported')`], { encoding: "utf8", timeout: 10_000 })
  assert.equal(output, "imported")
  assert.deepEqual(parseSelectors(undefined), [])
})

test("bounded selectors bind the exact logical observation key and reject ambiguous or expanding requests", () => {
  const { selector } = fixture()
  assert.deepEqual(parseSelectors(JSON.stringify([selector]), parseStrictJson), [selector])
  assert.deepEqual(parseSelectors("[]", parseStrictJson), [])
  const maximum = Array.from({ length: 16 }, (_, index) => {
    const envelope = createRetainedObservationEnvelope(tenantId, { id: `maximum-${index}`, tenantId, value: null })
    return { observationId: envelope.observationId, observationDigest: envelope.observationDigest, objectKey: envelope.objectKey }
  })
  assert.deepEqual(parseSelectors(JSON.stringify(maximum), parseStrictJson), maximum)
  for (const value of [null, {}, [selector, selector], Array(17).fill(selector), [{ ...selector, tenantId: "foreign" }], [{ ...selector, objectKey: `tenants/${tenantId}/${selector.objectKey}` }], [{ ...selector, objectKey: "../outside" }], [{ ...selector, observationId: "../source" }], [{ ...selector, observationDigest: `sha256:${"f".repeat(64)}` }]]) assert.throws(() => parseSelectors(JSON.stringify(value), parseStrictJson))
  assert.throws(() => parseSelectors(`[${JSON.stringify(selector).replace('{', '{"observationId":"shadow",')}]`, parseStrictJson))
  assert.throws(() => parseSelectors(" ".repeat(16_385), parseStrictJson))
})

test("CLI refusal emits only its generic failure, without echoing selectors, credentials or /app errors", () => {
  const file = path.resolve("../../scripts/local-stack-rehearsal/inspect-storage.mjs"), privateValue = "synthetic-private-selector-must-not-leak"
  const output = spawnSync(process.execPath, [file, `../${privateValue}`], { env: { ...process.env, ORPHIC_LOCAL_FIXTURE: "synthetic-only", CLOSURE_PG_URL: privateValue }, encoding: "utf8", timeout: 10_000 })
  assert.equal(output.status, 1); assert.equal(output.stdout, "")
  assert.equal(output.stderr, "Local storage inspection failed; no storage proof was produced.\n")
  assert.equal(output.stderr.includes(privateValue), false)
})

test("real AES-GCM plus production canonical/envelope checks prove both distinct digest commitments without plaintext output", () => {
  const f = fixture(), proof = inspectObservation(f.encrypted, key, f.selector, f.metadata, contracts)
  assert.deepEqual(proof, { ...f.selector, encryptedMagic: "IDPOBJ01", authenticatedDecryption: true, plaintextSha256: sha(f.plaintext) })
  assert.notEqual(proof.plaintextSha256, f.selector.observationDigest.slice(7))
  assert.deepEqual(decryptObject(f.encrypted, key, f.physical, f.metadata).plaintext, f.plaintext)
  assert.equal(JSON.stringify(proof).includes("missing"), false)
  assert.equal(JSON.stringify(proof).includes(key.toString("base64")), false)
})

test("ciphertext, tag, IV, magic, embedded digest, wrong key, AAD replay and contradictory metadata all refuse", () => {
  const f = fixture()
  for (const offset of [0, 8, 20, 36, 68, f.encrypted.length - 1]) {
    const bytes = Buffer.from(f.encrypted); bytes[offset] ^= 1
    assert.throws(() => inspectObservation(bytes, key, f.selector, f.metadata, contracts))
  }
  // The unauthenticated digest header cannot be repaired by changing the S3 label.
  const falseHeader = Buffer.from(f.encrypted); falseHeader.fill(0, 36, 68)
  assert.throws(() => inspectObservation(falseHeader, key, f.selector, { ...f.metadata, sha256: "0".repeat(64) }, contracts))
  // A forged tag with a matching metadata label must still fail actual GCM.
  const falseTag = Buffer.from(f.encrypted); falseTag[20] ^= 1
  assert.throws(() => inspectObservation(falseTag, key, f.selector, { ...f.metadata, tag: falseTag.subarray(20, 36).toString("base64") }, contracts))
  assert.throws(() => inspectObservation(f.encrypted, Buffer.alloc(32, 7), f.selector, f.metadata, contracts))
  assert.throws(() => decryptObject(f.encrypted, key, `tenants/${tenantId}/compute/other-job/results/${sha(f.plaintext)}.json`, f.metadata))
  assert.throws(() => decryptObject(f.encrypted, key, f.physical.replace(tenantId, "foreign-tenant"), f.metadata))
  assert.throws(() => decryptObject(f.encrypted, key, f.physical, f.metadata, "f".repeat(64)))
  for (const change of [{ tenant: "foreign" }, { encryption: "none" }, { iv: "other" }, { tag: "other" }, { sha256: "f".repeat(64) }]) assert.throws(() => inspectObservation(f.encrypted, key, f.selector, { ...f.metadata, ...change }, contracts))
  for (const length of [0, 67, 8 * 1024 * 1024 + 69]) assert.throws(() => inspectObservation(Buffer.alloc(length), key, f.selector, f.metadata, contracts))
})

test("authenticated JSON still needs exact canonical bytes and the actual tenant/id/digest/authority envelope validator", () => {
  const f = fixture()
  for (const mutate of [
    (e: typeof f.envelope) => { e.tenantId = "foreign" },
    (e: typeof f.envelope) => { e.observation.id = "different-source" },
    (e: typeof f.envelope) => { e.observationDigest = `sha256:${"f".repeat(64)}` },
    (e: typeof f.envelope) => { e.objectKey = "observations/by-digest/" + "f".repeat(64) + ".json" },
    (e: typeof f.envelope) => { e.authoritative = true as false },
  ]) {
    const envelope = structuredClone(f.envelope); mutate(envelope)
    const changed = encrypt(Buffer.from(`${canonical(envelope)}\n`), f.physical)
    assert.throws(() => inspectObservation(changed.encrypted, key, f.selector, changed.metadata, contracts))
  }
  for (const plaintext of [Buffer.from(JSON.stringify(f.envelope, null, 2) + "\n"), Buffer.from(canonical(f.envelope)), Buffer.from([0xff]), Buffer.from('{"contract":1,"contract":2}')]) {
    const changed = encrypt(plaintext, f.physical)
    assert.throws(() => inspectObservation(changed.encrypted, key, f.selector, changed.metadata, contracts))
  }
})

test("object streaming stops at its byte limit and checks declared size, without transformToByteArray", async () => {
  const f = fixture()
  async function* chunks() { yield f.encrypted.subarray(0, 23); yield f.encrypted.subarray(23) }
  assert.deepEqual(await readObjectBody(chunks(), f.encrypted.length), f.encrypted)
  let entered = false
  async function* neverRead() { entered = true; yield Buffer.from("x") }
  await assert.rejects(readObjectBody(neverRead(), 8 * 1024 * 1024 + 69)); assert.equal(entered, false)
  await assert.rejects(readObjectBody(chunks(), f.encrypted.length - 1))
  let closed = false
  async function* tooLarge() { try { yield Buffer.alloc(8 * 1024 * 1024 + 68); yield Buffer.from("x") } finally { closed = true } }
  await assert.rejects(readObjectBody(tooLarge())); assert.equal(closed, true)
  await assert.rejects(readObjectBody({ transformToByteArray() { throw Error("Must not call unbounded SDK conversion") } }))
  // The production writer permits exactly8MiB plaintext, plus its68-byte frame.
  const plaintext = Buffer.alloc(8 * 1024 * 1024, 0x61), physical = `tenants/${tenantId}/compute/maximum-job/results/${sha(plaintext)}.json`
  const maximum = encrypt(plaintext, physical)
  assert.equal(maximum.encrypted.length, 8 * 1024 * 1024 + 68)
  async function* maximumChunks() { for (let offset = 0; offset < maximum.encrypted.length; offset += 65536) yield maximum.encrypted.subarray(offset, offset + 65536) }
  const stored = await readObjectBody(maximumChunks(), maximum.encrypted.length)
  assert.deepEqual(decryptObject(stored, key, physical, maximum.metadata, sha(plaintext)).plaintext, plaintext)
})

test("journal publication proves actual outbox/event identity and fixed tenant; duplicates or contradictory records cannot pass", () => {
  const job = "synthetic-job", event = "outbox.synthetic:1"
  const entry = { type: "compute.result.unadmitted", body: { tenantId, jobId: job, eventId: event, admission: "UNADMITTED" } }
  const bytes = (value: unknown) => Buffer.from(`${JSON.stringify(value)}\n`)
  assert.deepEqual(journalPublication(bytes(entry), job, event, parseStrictJson), { journalEventId: event, journalPublications: 1 })
  for (const body of [{ ...entry.body, eventId: "different-event" }, { ...entry.body, tenantId: "foreign" }, { ...entry.body, admission: "ADMITTED" }]) assert.throws(() => journalPublication(bytes({ ...entry, body }), job, event, parseStrictJson))
  assert.throws(() => journalPublication(Buffer.concat([bytes(entry), bytes(entry)]), job, event, parseStrictJson))
  assert.throws(() => journalPublication(Buffer.from([0xff]), job, event, parseStrictJson))
  assert.throws(() => journalPublication(Buffer.alloc(16 * 1024 * 1024 + 1), job, event, parseStrictJson))
})

test("journal file reads enforce ordinary nonlinked files and16MiB before allocating their contents", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "storage-inspector-file-")), file = path.join(directory, "journal")
  try {
    fs.writeFileSync(file, "bounded journal")
    assert.equal(readBoundedFile(file, 16 * 1024 * 1024).toString(), "bounded journal")
    fs.symlinkSync(file, path.join(directory, "link")); assert.throws(() => readBoundedFile(path.join(directory, "link"), 16 * 1024 * 1024))
    fs.truncateSync(file, 16 * 1024 * 1024 + 1); assert.throws(() => readBoundedFile(file, 16 * 1024 * 1024))
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})
