import { createHash } from "node:crypto"
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { hashCanonical } from "../src/foundation/canonical"
import { type PilotConfig } from "../src/pilot/config"
import { PilotObjectStore, tenantKey, DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES } from "../src/pilot/object-store"
import { computeResultObjectKey, validateRetainedComputeResult } from "../src/pilot/governed-compute"
import { MAX_COMPUTE_RECOVERY_BYTES, validateComputeRecoverySources, validateComputeResultRecovery, type RecoveredComputeObject } from "../src/pilot/compute-result-recovery"
import { assertRestoredHead, restoreMetadata, validateSnapshotManifest } from "./pilot-object-snapshot"

/** Verify the restored target, not just the archive metadata. A single bounded
 * remote response supplies ciphertext custody and the existing AES-GCM reader. */
export async function verifyRestoredComputeResults(input: {
  bindings: unknown; succeededJobs: number; checkpointDigest: string
  objectManifest: unknown; objectManifestSha256: string; config: PilotConfig["objectStore"]
}, client?: S3Client) {
  const sourceBindings = validateComputeRecoverySources(input.bindings), manifest = validateSnapshotManifest(input.objectManifest)
  const bindings = sourceBindings.map(({ payload, ...binding }) => ({ ...binding, payloadDigest: hashCanonical(payload) }))
  if (bindings.length !== input.succeededJobs) throw new Error("Restored compute-result population differs from the backup checkpoint.")
  if (input.config.bucket === manifest.source.bucket && input.config.endpoint.replace(/\/$/, "") === manifest.source.endpoint.replace(/\/$/, "")) throw new Error("Compute-result evidence must use an isolated restore target.")
  const transport = client ?? new S3Client({ endpoint: input.config.endpoint, region: input.config.region, forcePathStyle: input.config.forcePathStyle,
    credentials: { accessKeyId: input.config.accessKeyId, secretAccessKey: input.config.secretAccessKey }, maxAttempts: 2 })
  const byKey = new Map(manifest.objects.map(entry => [entry.key, entry])), objects: RecoveredComputeObject[] = []
  let totalBytes = 0
  try {
    for (const binding of sourceBindings) {
      const currentKey = computeResultObjectKey(binding.jobId, binding.outputDigest), legacyKey = `compute/${binding.jobId}/result.json`
      // A retained current key always wins. Missing/corrupt target bytes must
      // not silently downgrade to another legacy result.
      const objectKey = byKey.has(tenantKey(binding.tenantId, currentKey)) ? currentKey : legacyKey
      const key = tenantKey(binding.tenantId, objectKey), entry = byKey.get(key)
      if (!entry || entry.metadata.tenant !== binding.tenantId || entry.metadata.sha256 !== binding.outputDigest || entry.metadata.encryption !== "aes-256-gcm") throw new Error("A restored compute-result binding is absent or digest-mismatched in its tenant-bound snapshot.")
      if (entry.bytes > DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES + 68 || totalBytes + entry.bytes > MAX_COMPUTE_RECOVERY_BYTES) throw new Error("Compute-result recovery exceeds its bounded read budget.")
      const signal = AbortSignal.timeout(30_000)
      if (objectKey === legacyKey) {
        let currentMissing = false
        try { await transport.send(new HeadObjectCommand({ Bucket: input.config.bucket, Key: tenantKey(binding.tenantId, currentKey) }), { abortSignal: signal }) }
        catch (error) {
          const response = error as { name?: string; code?: string; Code?: string; $metadata?: { httpStatusCode?: number } }
          if (response?.$metadata?.httpStatusCode !== 404 || ![response.name, response.code, response.Code].some(code => code === "NotFound" || code === "NoSuchKey")) throw error
          currentMissing = true
        }
        if (!currentMissing) throw new Error("An unretained current compute-result object shadows the legacy snapshot result.")
      }
      const response = await transport.send(new GetObjectCommand({ Bucket: input.config.bucket, Key: key }), { abortSignal: signal })
      if (!response.Body || response.ContentLength !== entry.bytes) throw new Error("Restored compute-result object size differs from its snapshot.")
      assertRestoredHead(response, entry, input.config, entry.contentType ?? "application/octet-stream", restoreMetadata(entry, input.config))
      const hash = createHash("sha256"), chunks: Buffer[] = []; let bytes = 0
      for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
        const value = Buffer.from(chunk); bytes += value.length; totalBytes += value.length
        if (bytes > entry.bytes || totalBytes > MAX_COMPUTE_RECOVERY_BYTES) throw new Error("Compute-result recovery exceeds its bounded read budget.")
        hash.update(value); chunks.push(value)
      }
      const ciphertextSha256 = hash.digest("hex")
      if (bytes !== entry.bytes || ciphertextSha256 !== entry.ciphertextSha256) throw new Error("Restored compute-result ciphertext differs from its snapshot.")
      const body = Buffer.concat(chunks, bytes)
      const fetched = { send: async (command: unknown) => {
        if (!(command instanceof GetObjectCommand) || command.input.Key !== key || command.input.Bucket !== input.config.bucket) throw new Error("Unexpected compute-result recovery object read.")
        return { ...response, Body: { async *[Symbol.asyncIterator]() { yield body } } }
      } } as unknown as S3Client
      const value = await new PilotObjectStore(input.config, fetched).getJson<unknown>(binding.tenantId, objectKey, signal)
      validateRetainedComputeResult(value, { id: binding.jobId, contractId: binding.contractId, contractVersion: binding.contractVersion, outputDigest: binding.outputDigest, payload: binding.payload })
      objects.push({ tenantId: binding.tenantId, jobId: binding.jobId, outputDigest: binding.outputDigest, objectKey, ciphertextSha256, bytes, authenticatedDecryption: true })
    }
    const proof = validateComputeResultRecovery({ contract: "pilot.compute-result-recovery.v1", checkpointDigest: input.checkpointDigest,
      objectManifestSha256: input.objectManifestSha256, recoveryBucket: input.config.bucket, bindings, objects, result: "passed" }, {
      identities: bindings.map(({ tenantId, jobId, outputDigest }) => ({ tenantId, jobId, outputDigest })), checkpointDigest: input.checkpointDigest,
      objectManifestSha256: input.objectManifestSha256, recoveryBucket: input.config.bucket, succeededJobs: input.succeededJobs,
    })
    return proof
  } finally { if (!client) transport.destroy() }
}
