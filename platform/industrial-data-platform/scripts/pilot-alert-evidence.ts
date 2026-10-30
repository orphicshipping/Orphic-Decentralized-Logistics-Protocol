import { createHash } from "node:crypto"
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { canonical, sha256 } from "../src/foundation/canonical"
import { type PilotConfig } from "../src/pilot/config"
import { PilotObjectStore, tenantKey } from "../src/pilot/object-store"
import { MAX_RETAINED_OBSERVATION_BYTES, validateRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { assertAlertRecoveryRows } from "../src/pilot/alert-recovery"
import { validateAlertEvidenceRecovery, validateAlertReferenceRows, type AlertEvidenceObject } from "../src/pilot/alert-evidence-recovery"
import { assertRestoredHead, restoreMetadata, validateSnapshotManifest } from "./pilot-object-snapshot"

/** Reopen target bytes after import. The existing object store authenticates
 * the fetched envelope; no parallel decryption implementation is introduced. */
export async function verifyRestoredAlertEvidence(input: {
  checkpoint: unknown; restored: unknown; checkpointDigest: string; references: unknown
  objectManifest: unknown; objectManifestSha256: string; config: PilotConfig["objectStore"]
}, client?: S3Client) {
  const inventory = assertAlertRecoveryRows(input.checkpoint, input.restored, input.checkpointDigest)
  const references = validateAlertReferenceRows(input.references, inventory), manifest = validateSnapshotManifest(input.objectManifest)
  if (input.config.bucket === manifest.source.bucket && input.config.endpoint.replace(/\/$/, "") === manifest.source.endpoint.replace(/\/$/, "")) throw new Error("Alert evidence must be verified in an isolated restore target.")
  const transport = client ?? new S3Client({ endpoint: input.config.endpoint, region: input.config.region, forcePathStyle: input.config.forcePathStyle,
    credentials: { accessKeyId: input.config.accessKeyId, secretAccessKey: input.config.secretAccessKey }, maxAttempts: 2 })
  const byKey = new Map(manifest.objects.map(entry => [entry.key, entry])), objects: AlertEvidenceObject[] = []
  let totalBytes = 0
  try {
    for (const reference of references.unique) {
      const key = tenantKey(reference.tenantId, reference.objectKey), entry = byKey.get(key)
      if (!entry || entry.metadata.tenant !== reference.tenantId || !/^[a-f0-9]{64}$/.test(entry.metadata.sha256 ?? "") || entry.metadata.encryption !== "aes-256-gcm") throw new Error("A restored alert reference is absent from its tenant-bound encrypted snapshot.")
      const signal = AbortSignal.timeout(30_000), response = await transport.send(new GetObjectCommand({ Bucket: input.config.bucket, Key: key }), { abortSignal: signal })
      if (!response.Body || entry.bytes > MAX_RETAINED_OBSERVATION_BYTES + 68 || response.ContentLength !== entry.bytes) throw new Error("Restored alert object size differs from its snapshot.")
      assertRestoredHead(response, entry, input.config, entry.contentType ?? "application/octet-stream", restoreMetadata(entry, input.config))
      const hash = createHash("sha256"), chunks: Buffer[] = []; let bytes = 0
      for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
        const value = Buffer.from(chunk); bytes += value.length; totalBytes += value.length
        if (bytes > entry.bytes || totalBytes > 512 * 1024 * 1024) throw new Error("Alert evidence restore exceeds its bounded read budget.")
        hash.update(value); chunks.push(value)
      }
      const ciphertextSha256 = hash.digest("hex")
      if (bytes !== entry.bytes || ciphertextSha256 !== entry.ciphertextSha256) throw new Error("Restored alert ciphertext differs from its retained snapshot.")
      const body = Buffer.concat(chunks, bytes)
      // A single bounded remote response supplies both the ciphertext witness
      // and PilotObjectStore's tenant/AAD/metadata/authenticated-decrypt checks.
      const fetched = { send: async (command: unknown) => {
        if (!(command instanceof GetObjectCommand) || command.input.Key !== key || command.input.Bucket !== input.config.bucket) throw new Error("Unexpected alert recovery object read.")
        return { ...response, Body: { async *[Symbol.asyncIterator]() { yield body } } }
      } } as unknown as S3Client
      const store = new PilotObjectStore(input.config, fetched)
      const envelope = validateRetainedObservationEnvelope(await store.getJson(reference.tenantId, reference.objectKey, signal, MAX_RETAINED_OBSERVATION_BYTES), reference.tenantId, reference)
      const envelopeSha256 = sha256(`${canonical(envelope)}\n`)
      if (envelopeSha256 !== entry.metadata.sha256) throw new Error("Restored alert envelope digest differs from snapshot metadata.")
      objects.push({ ...reference, envelopeSha256, ciphertextSha256, bytes })
    }
    return validateAlertEvidenceRecovery({ contract: "pilot.alert-evidence-recovery.v1", checkpointDigest: input.checkpointDigest,
      alertStateDigest: inventory.alertStateDigest, alertReferenceDigest: inventory.alertReferenceDigest, objectManifestSha256: input.objectManifestSha256,
      recoveryBucket: input.config.bucket, references: references.references, objects, result: "passed" }, inventory, input.checkpointDigest, input.objectManifestSha256)
  } finally { if (!client) transport.destroy() }
}
