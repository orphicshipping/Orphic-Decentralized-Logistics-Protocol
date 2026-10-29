import { hashCanonical } from "../../src/foundation/canonical"
import { computeResultObjectKey } from "../../src/pilot/governed-compute"
import { validateRestoredComputeIdentities, type ComputeResultRecovery } from "../../src/pilot/compute-result-recovery"

/** Unit contract fixture; never evidence of a real target read or restore. */
export function computeRecoveryFixture(identities: unknown, context: { checkpointDigest: string; objectManifestSha256: string; recoveryBucket: string }): ComputeResultRecovery {
  const sorted = validateRestoredComputeIdentities(identities)
  return { contract: "pilot.compute-result-recovery.v1", checkpointDigest: context.checkpointDigest, objectManifestSha256: context.objectManifestSha256, recoveryBucket: context.recoveryBucket,
    bindings: sorted.map(row => ({ ...row, contractId: "unit.synthetic", contractVersion: "1.0.0", payloadDigest: hashCanonical({}) })),
    objects: sorted.map(row => ({ ...row, objectKey: computeResultObjectKey(row.jobId, row.outputDigest), ciphertextSha256: "c".repeat(64), bytes: 256, authenticatedDecryption: true })),
    result: "passed" }
}
