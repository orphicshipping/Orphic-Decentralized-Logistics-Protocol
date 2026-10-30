import { RELEASE_IMAGE_NAMES, type ReleaseImageName } from "./release-image-map"
import { SCALE_SCHEMA_VERSION } from "../scaling/postgres"

const SHA = /^[a-f0-9]{64}$/
const STAND_IN = /^(.)\1{63}$/

export type ReleaseRecoveryClaim = {
  images: Record<ReleaseImageName, string>
  schemaVersion: string
  workerImageDigest: string
  checkpointContract: string
  scannerReceiptDigests: Record<ReleaseImageName, string | null>
  composedBrowserReceiptDigest: string | null
  ciphertextDigest: string | null
}

/** Compare a declared eleven-role lock with a recovery checkpoint. This call does not build, scan, or restore anything. */
export function assessReleaseRecoveryCorrelation(claim: ReleaseRecoveryClaim) {
  const reasons: string[] = []
  const roles = Object.keys(claim.images)
  if (roles.length !== RELEASE_IMAGE_NAMES.length || RELEASE_IMAGE_NAMES.some(role => !Object.hasOwn(claim.images, role))) reasons.push("IMAGE_ROLES_INCOMPLETE")
  for (const role of RELEASE_IMAGE_NAMES) {
    const digest = claim.images[role]
    if (typeof digest !== "string" || !SHA.test(digest) || STAND_IN.test(digest)) reasons.push(`IMAGE_DIGEST_NOT_PHYSICAL:${role}`)
    const scan = claim.scannerReceiptDigests?.[role]
    if (typeof scan !== "string" || !SHA.test(scan)) reasons.push(`SCANNER_RECEIPT_MISSING:${role}`)
  }
  if (claim.schemaVersion !== SCALE_SCHEMA_VERSION || claim.checkpointContract !== "pilot.backup-checkpoint.v5") reasons.push("RECOVERY_CHECKPOINT_NOT_CURRENT")
  if (!SHA.test(claim.workerImageDigest) || claim.workerImageDigest !== claim.images.node) reasons.push("WORKER_IMAGE_NOT_BOUND")
  if (typeof claim.composedBrowserReceiptDigest !== "string" || !SHA.test(claim.composedBrowserReceiptDigest)) reasons.push("COMPOSED_BROWSER_RECEIPT_MISSING")
  if (typeof claim.ciphertextDigest !== "string" || !SHA.test(claim.ciphertextDigest)) reasons.push("CIPHERTEXT_INTEGRITY_MISSING")
  return {
    contract: "pilot.release-recovery-correlation.v1" as const,
    imageRoles: [...RELEASE_IMAGE_NAMES],
    schemaVersion: SCALE_SCHEMA_VERSION,
    declaredBundleConsistent: reasons.length === 0,
    hostReexecuted: false as const,
    physicalQualificationEstablished: false as const,
    productionAuthorized: false as const,
    reasons: [...new Set(reasons)].sort(),
  }
}
