import assert from "node:assert/strict"
import test from "node:test"
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3"
import { hashCanonical, sha256 } from "../src/foundation/canonical"
import { type PilotConfig } from "../src/pilot/config"
import { PilotObjectStore } from "../src/pilot/object-store"
import { computeResultObjectKey, retainedComputeResultDigest } from "../src/pilot/governed-compute"
import { validateComputeResultRecovery, validateComputeRecoveryBindings } from "../src/pilot/compute-result-recovery"
import { restoreMetadata, type SnapshotEntry } from "../scripts/pilot-object-snapshot"
import { verifyRestoredComputeResults } from "../scripts/pilot-compute-result-evidence"

async function fixture(options: { legacy?: boolean; result?: Record<string, unknown>; contractId?: string; payload?: unknown } = {}) {
  const config: PilotConfig["objectStore"] = { provider: "r2", endpoint: "http://127.0.0.1:8333", region: "auto", bucket: "restored-bucket", forcePathStyle: true,
    accessKeyId: "unit-access", secretAccessKey: "unit-secret", encryptionKey: Buffer.alloc(32, 7), retentionMode: "bucket-lock", retentionPolicyId: "unit-retention", retentionDays: 1, kmsKeyId: null }
  const tenantId = "tenant-a", jobId = "job-1", contractId = options.contractId ?? "unit.synthetic", contractVersion = "1.0.0"
  const value = options.result ?? { jobId, contractId, contractVersion, imageDigest: null, admission: "UNADMITTED", value: { partial: true } }
  const outputDigest = retainedComputeResultDigest(value), objectKey = options.legacy ? `compute/${jobId}/result.json` : computeResultObjectKey(jobId, outputDigest)
  let stored: { body: Buffer; metadata: Record<string, string> } | undefined
  const writer = { send: async (command: PutObjectCommand) => { assert.ok(command instanceof PutObjectCommand); stored = { body: Buffer.from(command.input.Body as Uint8Array), metadata: command.input.Metadata! }; return {} } } as unknown as S3Client
  await new PilotObjectStore(config, writer).putJson(tenantId, objectKey, value)
  const entry: SnapshotEntry = { key: `tenants/${tenantId}/${objectKey}`, file: `${sha256(`tenants/${tenantId}/${objectKey}`)}.bin`, bytes: stored!.body.length, ciphertextSha256: sha256(stored!.body), contentType: "application/octet-stream", metadata: stored!.metadata, etag: null, lastModified: null }
  const calls: string[] = [], target = { body: stored!.body, metadata: restoreMetadata(entry, config), missing: false, unexpectedCurrent: false }
  const client = { send: async (command: GetObjectCommand | HeadObjectCommand) => {
    if (command instanceof HeadObjectCommand) {
      assert.equal(command.input.Key, `tenants/${tenantId}/${computeResultObjectKey(jobId, outputDigest)}`)
      if (target.unexpectedCurrent) return {}
      throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
    }
    assert.ok(command instanceof GetObjectCommand); assert.equal(command.input.Bucket, config.bucket); calls.push(command.input.Key!)
    if (target.missing) throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })
    assert.equal(command.input.Key, entry.key)
    return { ContentLength: target.body.length, ContentType: entry.contentType, Metadata: target.metadata, Body: { async *[Symbol.asyncIterator]() { yield target.body } } }
  } } as unknown as S3Client
  const binding = { tenantId, jobId, contractId, contractVersion, outputDigest, payload: options.payload ?? {} }
  const input = { bindings: [binding], succeededJobs: 1, checkpointDigest: "a".repeat(64), objectManifestSha256: "b".repeat(64), config,
    objectManifest: { contract: "pilot.object-snapshot.v1", generatedAt: "2026-10-29T12:00:00.000Z", source: { provider: "r2", endpoint: config.endpoint, bucket: "source-bucket", retentionMode: "bucket-lock", retentionPolicyId: "unit-retention" }, objects: [entry] } }
  const expected = { identities: [{ tenantId, jobId, outputDigest }], succeededJobs: 1, checkpointDigest: input.checkpointDigest, objectManifestSha256: input.objectManifestSha256, recoveryBucket: config.bucket }
  return { input, client, target, entry, calls, expected }
}

test("restored result readback uses actual AES-GCM authentication and canonical-newline digest for current and retained legacy keys", async () => {
  for (const legacy of [false, true]) {
    const f = await fixture({ legacy }), proof = await verifyRestoredComputeResults(f.input, f.client)
    assert.deepEqual(validateComputeResultRecovery(proof, f.expected), proof)
    assert.equal(proof.objects[0].authenticatedDecryption, true); assert.equal(proof.objects[0].outputDigest, f.expected.identities[0].outputDigest)
    assert.deepEqual(f.calls, [f.entry.key])
  }
})
test("wrong object encryption key refuses even with zero alert references and intact ciphertext metadata", async () => {
  const f = await fixture()
  await assert.rejects(verifyRestoredComputeResults({ ...f.input, config: { ...f.input.config, encryptionKey: Buffer.alloc(32, 8) } }, f.client), /authenticated decryption/)
})
test("missing and corrupted current target objects never fall back to a retained legacy object", async () => {
  for (const missing of [true, false]) {
    const f = await fixture(), legacyKey = `tenants/tenant-a/compute/job-1/result.json`
    f.input.objectManifest.objects.push({ ...f.entry, key: legacyKey, file: `${sha256(legacyKey)}.bin` })
    if (missing) f.target.missing = true
    else { f.target.body = Buffer.from(f.target.body); f.target.body[f.target.body.length - 1] ^= 1 }
    await assert.rejects(verifyRestoredComputeResults(f.input, f.client), missing ? /NoSuchKey/ : /ciphertext differs/)
    assert.deepEqual(f.calls, [f.entry.key])
  }
  const legacy = await fixture({ legacy: true }); legacy.target.unexpectedCurrent = true
  await assert.rejects(verifyRestoredComputeResults(legacy.input, legacy.client), /shadows the legacy/)
  assert.equal(legacy.calls.length, 0)
})
test("Julia recovery retains existing kernel output and capability implementation binding checks", async () => {
  const contractId = "uncertainty.covariance-propagate.julia", specDigest = "d".repeat(64), kernelOutput = { matrix: [[1]] }
  const payload = { _capability: { contract: "capability.job-binding.v1", requestDigest: "e".repeat(64), request: { implementation: { specDigest } } } }
  const result = { jobId: "job-1", contractId, contractVersion: "1.0.0", imageDigest: null, admission: "UNADMITTED", value: {},
    implementationEvidence: { contract: "capability.covariance-implementation-evidence.v1", kernelOutput, kernelOutputCanonicalDigest: hashCanonical(kernelOutput), implementationSpecDigest: specDigest } }
  const valid = await fixture({ contractId, payload, result }); await verifyRestoredComputeResults(valid.input, valid.client)
  for (const evidence of [{ ...result.implementationEvidence, kernelOutputCanonicalDigest: "a".repeat(64) }, { ...result.implementationEvidence, implementationSpecDigest: "b".repeat(64) }, undefined]) {
    const invalid = await fixture({ contractId, payload, result: { ...result, implementationEvidence: evidence } })
    await assert.rejects(verifyRestoredComputeResults(invalid.input, invalid.client), /Julia covariance|implementation evidence/)
  }
})
test("self-consistent re-encryption does not substitute a foreign job, contract, version or authority", async () => {
  const original = { jobId: "job-1", contractId: "unit.synthetic", contractVersion: "1.0.0", imageDigest: null, admission: "UNADMITTED", value: {} }
  for (const change of [{ jobId: "job-2" }, { contractId: "foreign.contract" }, { contractVersion: "2.0.0" }, { admission: "ADMITTED" }, { imageDigest: "unpinned" }]) {
    const f = await fixture({ result: { ...original, ...change } })
    await assert.rejects(verifyRestoredComputeResults(f.input, f.client), /retained compute result/)
  }
})
test("foreign tenant metadata, changed snapshot digest, omitted results and overlarge objects refuse", async () => {
  const metadata = await fixture(); metadata.target.metadata.tenant = "tenant-b"
  await assert.rejects(verifyRestoredComputeResults(metadata.input, metadata.client), /metadata/)
  const digest = await fixture(); digest.entry.ciphertextSha256 = "f".repeat(64); digest.target.metadata = restoreMetadata(digest.entry, digest.input.config)
  await assert.rejects(verifyRestoredComputeResults(digest.input, digest.client), /ciphertext differs/)
  const missing = await fixture(); missing.input.bindings = []
  await assert.rejects(verifyRestoredComputeResults(missing.input, missing.client), /population/); assert.equal(missing.calls.length, 0)
  const huge = await fixture(); huge.entry.bytes = 8 * 1024 * 1024 + 69
  await assert.rejects(verifyRestoredComputeResults(huge.input, huge.client), /bounded read budget/); assert.equal(huge.calls.length, 0)
})
test("strict compute witness refuses absent, duplicate, forged and widened evidence", async () => {
  const f = await fixture(), proof = await verifyRestoredComputeResults(f.input, f.client)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Deliberately corrupt nested protocol fields.
  const attacks: Array<(row: Record<string, any>) => void> = [
    row => { delete row.objects }, row => { row.objects = [] }, row => { row.bindings = [] },
    row => { row.objects[0].authenticatedDecryption = false }, row => { delete row.objects[0].authenticatedDecryption },
    row => { row.objects[0].outputDigest = "f".repeat(64) }, row => { row.objects[0].tenantId = "tenant-b" },
    row => { row.objects[0].objectKey = "compute/foreign/result.json" }, row => { row.objects[0].bytes = 0 },
    row => { row.objects[0].extra = true }, row => { row.extra = true }, row => { row.result = "failed" },
    row => { row.bindings.push(row.bindings[0]); row.objects.push(row.objects[0]) }, row => { row.bindings[0].contractId = "" },
    row => { row.checkpointDigest = "f".repeat(64) }, row => { row.objectManifestSha256 = "f".repeat(64) }, row => { row.recoveryBucket = "foreign" },
  ]
  assert.throws(() => validateComputeResultRecovery(undefined, f.expected))
  for (const attack of attacks) { const altered = structuredClone(proof); attack(altered); assert.throws(() => validateComputeResultRecovery(altered, f.expected)) }
  assert.throws(() => validateComputeRecoveryBindings([{ ...f.input.bindings[0], extra: "uncontracted" }]))
})
