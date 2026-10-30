import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3"
import { canonical, sha256 } from "../src/foundation/canonical"
import { PilotObjectStore } from "../src/pilot/object-store"
import { createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { validateAlertRecoveryProof } from "../src/pilot/alert-recovery"
import { verifyRestoredAlertEvidence } from "../scripts/pilot-alert-evidence"
import { restoreMetadata } from "../scripts/pilot-object-snapshot"
import { alertRecoveryFixture } from "./fixtures/alert-recovery"

class Objects {
  values = new Map<string, { body: Buffer; metadata: Record<string, string>; contentType: string }>()
  reads = 0
  async send(command: unknown) {
    if (command instanceof PutObjectCommand) { this.values.set(command.input.Key!, { body: Buffer.from(command.input.Body as Uint8Array), metadata: command.input.Metadata!, contentType: command.input.ContentType! }); return {} }
    if (command instanceof GetObjectCommand || command instanceof HeadObjectCommand) {
      const item = this.values.get(command.input.Key!)
      if (!item) throw Object.assign(new Error("missing"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
      if (command instanceof GetObjectCommand) this.reads++
      return { ContentLength: item.body.length, Metadata: item.metadata, ContentType: item.contentType, Body: { async *[Symbol.asyncIterator]() { yield item.body } } }
    }
    throw new Error("Unexpected object command")
  }
}
async function fixture() {
  const f = alertRecoveryFixture(), transport = new Objects(), config = { provider: "minio" as const, endpoint: "http://127.0.0.1:9999", region: "us-east-1", bucket: f.recoveryBucket, accessKeyId: "fixture", secretAccessKey: "fixture", forcePathStyle: true, encryptionKey: randomBytes(32), kmsKeyId: null, retentionMode: "bucket-lock" as const, retentionPolicyId: "fixture", retentionDays: 1 }
  const store = new PilotObjectStore(config, transport as unknown as S3Client)
  for (const envelope of f.envelopes) await store.putJson(envelope.tenantId, envelope.objectKey, envelope)
  const manifest = () => ({ contract: "pilot.object-snapshot.v1", generatedAt: "2026-10-29T00:00:00.000Z", source: { provider: "minio", endpoint: config.endpoint, bucket: "source-bucket", retentionMode: "bucket-lock", retentionPolicyId: "fixture" }, objects: [...transport.values].map(([key, value]) => ({ key, file: `${sha256(key)}.bin`, bytes: value.body.length, ciphertextSha256: sha256(value.body), etag: null, lastModified: null, contentType: "application/octet-stream", metadata: { ...value.metadata } })) })
  const input = { checkpoint: f.checkpoint, checkpointDigest: f.checkpointDigest, restored: f.restored, references: f.references, objectManifest: manifest(), objectManifestSha256: f.objectManifestSha256, config }
  for (const entry of input.objectManifest.objects) transport.values.get(entry.key)!.metadata = restoreMetadata(entry, config)
  const verify = () => verifyRestoredAlertEvidence(input, transport as unknown as S3Client)
  return { f, transport, store, manifest, input, verify }
}

test("alert target evidence reopens/decrypts every unique tenant reference and preserves repeated declaration rows", async () => {
  const f = await fixture(), report = await f.verify()
  assert.equal(report.references.length, 4); assert.equal(report.objects.length, 3); assert.equal(f.transport.reads, 3)
  for (const object of report.objects) {
    assert.notEqual(object.envelopeSha256, object.observationDigest.slice(7), "Envelope and inner observation digests have different meanings.")
    const envelope = f.f.envelopes.find(value => value.observationDigest === object.observationDigest)!
    assert.equal(object.envelopeSha256, sha256(`${canonical(envelope)}\n`))
  }
  assert.deepEqual(validateAlertRecoveryProof({ ...f.f.alertRecovery, evidence: report }, f.f.checkpointDigest, f.f.objectManifestSha256, f.f.recoveryBucket).evidence, report)
})

test("missing target bytes, altered metadata/ciphertext, wrong keys and foreign retained envelopes refuse", async () => {
  for (const attack of ["missing", "metadata", "retention", "content-type", "ciphertext", "key", "foreign-envelope", "wrong-observation"] as const) {
    const f = await fixture(), first = f.f.envelopes[0], key = `tenants/${first.tenantId}/${first.objectKey}`
    if (attack === "missing") f.transport.values.delete(key)
    if (attack === "metadata") f.transport.values.get(key)!.metadata.tenant = "tenant-b"
    if (attack === "retention") f.transport.values.get(key)!.metadata["retain-until"] = "2000-01-01T00:00:00.000Z"
    if (attack === "content-type") f.transport.values.get(key)!.contentType = "text/plain"
    if (attack === "ciphertext") f.transport.values.get(key)!.body[70] ^= 1
    if (attack === "key") f.input.config.encryptionKey = randomBytes(32)
    if (attack === "foreign-envelope" || attack === "wrong-observation") {
      const tenantId = attack === "foreign-envelope" ? "tenant-b" : first.tenantId
      const altered = createRetainedObservationEnvelope(tenantId, { id: first.observationId, tenantId, synthetic: "changed" })
      await f.store.putJson(first.tenantId, first.objectKey, altered)
      f.input.objectManifest = f.manifest() // Authenticated, manifest-matching wrong evidence still must fail.
      for (const entry of f.input.objectManifest.objects) f.transport.values.get(entry.key)!.metadata = restoreMetadata(entry, f.input.config)
    }
    await assert.rejects(f.verify, `Recovery must refuse ${attack}`)
  }
})

test("reference omission/substitution and incomplete object reports cannot acquire recovery custody", async () => {
  const f = await fixture(), report = await f.verify()
  for (const mutate of [
    (value: typeof f.input) => { value.references.pop() },
    (value: typeof f.input) => { value.references[0].tenantId = "tenant-b" },
    (value: typeof f.input) => { value.references[0].reference.observationDigest = `sha256:${"f".repeat(64)}` },
    (value: typeof f.input) => { value.objectManifest.objects.pop() },
  ]) { const input = structuredClone(f.input); mutate(input); await assert.rejects(verifyRestoredAlertEvidence(input, f.transport as unknown as S3Client)) }
  for (const mutate of [
    (value: typeof report) => { value.objects.pop() }, (value: typeof report) => { value.references.pop() },
    (value: typeof report) => { value.objects[0].tenantId = "tenant-b" },
    (value: typeof report) => { value.objectManifestSha256 = "f".repeat(64) },
    (value: typeof report) => { value.recoveryBucket = "foreign-target" },
  ]) { const value = structuredClone(report); mutate(value); assert.throws(() => validateAlertRecoveryProof({ ...f.f.alertRecovery, evidence: value }, f.f.checkpointDigest, f.f.objectManifestSha256, f.f.recoveryBucket)) }
})
