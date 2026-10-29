import { canonical, hashCanonical } from "../foundation/canonical"
import { computeResultObjectKey } from "./governed-compute"
import { DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES } from "./object-store"

export type RestoredComputeIdentity = { tenantId: string; jobId: string; outputDigest: string }
export type RestoredComputeBinding = RestoredComputeIdentity & { contractId: string; contractVersion: string; payloadDigest: string }
export type RestoredComputeSourceBinding = Omit<RestoredComputeBinding, "payloadDigest"> & { payload: unknown }
export type RecoveredComputeObject = RestoredComputeIdentity & {
  objectKey: string; ciphertextSha256: string; bytes: number; authenticatedDecryption: true
}
export type ComputeResultRecovery = {
  contract: "pilot.compute-result-recovery.v1"
  checkpointDigest: string
  objectManifestSha256: string
  recoveryBucket: string
  bindings: RestoredComputeBinding[]
  objects: RecoveredComputeObject[]
  result: "passed"
}
export const MAX_COMPUTE_RECOVERY_BYTES = 512 * 1024 * 1024
const SHA = /^[a-f0-9]{64}$/
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) throw new Error("Missing compute-result recovery object.")
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, expected: string[]) {
  if (canonical(Object.keys(value).sort()) !== canonical([...expected].sort())) throw new Error("Malformed compute-result recovery shape.")
}
export function validateRestoredComputeIdentities(value: unknown): RestoredComputeIdentity[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("Restored result inventory exceeds its bound.")
  const seen = new Set<string>()
  const results = value.map(item => {
    const row = record(item); keys(row, ["jobId", "outputDigest", "tenantId"])
    if (typeof row.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(row.tenantId) || typeof row.jobId !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(row.jobId) || typeof row.outputDigest !== "string" || !SHA.test(row.outputDigest)) throw new Error("Malformed restored result identity.")
    const identity = `${row.tenantId}\0${row.jobId}`
    if (seen.has(identity)) throw new Error("Duplicate restored result identity.")
    seen.add(identity)
    return { tenantId: row.tenantId, jobId: row.jobId, outputDigest: row.outputDigest }
  })
  return results.sort((a, b) => a.tenantId.localeCompare(b.tenantId) || a.jobId.localeCompare(b.jobId))
}
export function validateComputeRecoveryBindings(value: unknown): RestoredComputeBinding[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("Restored compute-result bindings exceed their bound.")
  const bindings = value.map(item => {
    const row = record(item); keys(row, ["tenantId", "jobId", "outputDigest", "contractId", "contractVersion", "payloadDigest"])
    if (typeof row.payloadDigest !== "string" || !SHA.test(row.payloadDigest) || typeof row.contractId !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(row.contractId)
      || typeof row.contractVersion !== "string" || !/^[a-z0-9][a-z0-9_.:+-]{0,127}$/i.test(row.contractVersion)) throw new Error("Malformed restored compute-result contract binding.")
    const [identity] = validateRestoredComputeIdentities([{ tenantId: row.tenantId, jobId: row.jobId, outputDigest: row.outputDigest }])
    return { ...identity, contractId: row.contractId, contractVersion: row.contractVersion, payloadDigest: row.payloadDigest }
  })
  validateRestoredComputeIdentities(bindings.map(({ tenantId, jobId, outputDigest }) => ({ tenantId, jobId, outputDigest })))
  return bindings.sort((a, b) => a.tenantId.localeCompare(b.tenantId) || a.jobId.localeCompare(b.jobId))
}

/** Raw restored payloads stay in the private rehearsal directory. Only their
 * digests enter the durable witness after the existing result validator runs. */
export function validateComputeRecoverySources(value: unknown): RestoredComputeSourceBinding[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("Restored compute-result source bindings exceed their bound.")
  const source = value.map(item => {
    const row = record(item); keys(row, ["tenantId", "jobId", "outputDigest", "contractId", "contractVersion", "payload"])
    if (Buffer.byteLength(canonical(row.payload)) > DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES) throw new Error("Restored compute-result job payload exceeds its byte bound.")
    const [binding] = validateComputeRecoveryBindings([{ tenantId: row.tenantId, jobId: row.jobId, outputDigest: row.outputDigest, contractId: row.contractId, contractVersion: row.contractVersion, payloadDigest: hashCanonical(row.payload) }])
    return { tenantId: binding.tenantId, jobId: binding.jobId, outputDigest: binding.outputDigest, contractId: binding.contractId, contractVersion: binding.contractVersion, payload: row.payload }
  })
  validateRestoredComputeIdentities(source.map(({ tenantId, jobId, outputDigest }) => ({ tenantId, jobId, outputDigest })))
  return source.sort((a, b) => a.tenantId.localeCompare(b.tenantId) || a.jobId.localeCompare(b.jobId))
}

/** Structural custody validation is separate from the producer's authenticated
 * target read. Neither this witness nor successful decryption admits a result. */
export function validateComputeResultRecovery(value: unknown, expected: {
  identities: unknown; checkpointDigest: unknown; objectManifestSha256: unknown; recoveryBucket: unknown; succeededJobs: unknown
}): ComputeResultRecovery {
  const proof = record(value)
  keys(proof, ["contract", "checkpointDigest", "objectManifestSha256", "recoveryBucket", "bindings", "objects", "result"])
  const identities = validateRestoredComputeIdentities(expected.identities), bindings = validateComputeRecoveryBindings(proof.bindings)
  if (proof.contract !== "pilot.compute-result-recovery.v1" || proof.result !== "passed"
    || typeof expected.checkpointDigest !== "string" || !SHA.test(expected.checkpointDigest) || proof.checkpointDigest !== expected.checkpointDigest
    || typeof expected.objectManifestSha256 !== "string" || !SHA.test(expected.objectManifestSha256) || proof.objectManifestSha256 !== expected.objectManifestSha256
    || typeof expected.recoveryBucket !== "string" || expected.recoveryBucket.trim() !== expected.recoveryBucket || !expected.recoveryBucket || expected.recoveryBucket.length > 255 || proof.recoveryBucket !== expected.recoveryBucket
    || !Number.isSafeInteger(expected.succeededJobs) || expected.succeededJobs !== identities.length
    || canonical(bindings.map(({ tenantId, jobId, outputDigest }) => ({ tenantId, jobId, outputDigest }))) !== canonical(identities)
    || canonical(proof.bindings) !== canonical(bindings)
    || !Array.isArray(proof.objects) || proof.objects.length !== bindings.length) throw new Error("Compute-result recovery differs from its checkpoint, restored jobs, target or snapshot.")
  let totalBytes = 0
  for (let i = 0; i < bindings.length; i++) {
    const entry = record(proof.objects[i]), binding = bindings[i]
    keys(entry, ["tenantId", "jobId", "outputDigest", "objectKey", "ciphertextSha256", "bytes", "authenticatedDecryption"])
    if (entry.tenantId !== binding.tenantId || entry.jobId !== binding.jobId || entry.outputDigest !== binding.outputDigest
      || typeof entry.objectKey !== "string" || ![computeResultObjectKey(binding.jobId, binding.outputDigest), `compute/${binding.jobId}/result.json`].includes(entry.objectKey)
      || typeof entry.ciphertextSha256 !== "string" || !SHA.test(entry.ciphertextSha256) || entry.authenticatedDecryption !== true
      || !Number.isSafeInteger(entry.bytes) || Number(entry.bytes) < 68 || Number(entry.bytes) > DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES + 68) throw new Error("Compute-result recovery lacks an exact authenticated target object witness.")
    totalBytes += Number(entry.bytes)
    if (totalBytes > MAX_COMPUTE_RECOVERY_BYTES) throw new Error("Compute-result recovery exceeds its bounded read budget.")
  }
  return structuredClone(proof) as ComputeResultRecovery
}
