import assert from "node:assert/strict"
import test from "node:test"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-image-map"
import { assessReleaseRecoveryCorrelation } from "../src/pilot/release-recovery-correlation"

const physical = (role: string) => `${role.length.toString(16).padStart(2, "0")}${"123456789abcdef0".repeat(4)}`.slice(0, 64)

test("stand-in image identities and a current-looking bundle still do not qualify the host", () => {
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, "a".repeat(64)])) as Record<typeof RELEASE_IMAGE_NAMES[number], string>
  const scans = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, null])) as Record<typeof RELEASE_IMAGE_NAMES[number], string | null>
  const standIn = assessReleaseRecoveryCorrelation({ images, schemaVersion: "0014", workerImageDigest: images.node, checkpointContract: "pilot.backup-checkpoint.v5", scannerReceiptDigests: scans, composedBrowserReceiptDigest: null, ciphertextDigest: null })
  assert.equal(standIn.declaredBundleConsistent, false)
  assert.ok(standIn.reasons.some(reason => reason.startsWith("IMAGE_DIGEST_NOT_PHYSICAL")))
  assert.equal(standIn.physicalQualificationEstablished, false)
  assert.equal(standIn.productionAuthorized, false)

  const completeImages = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, physical(role)])) as Record<typeof RELEASE_IMAGE_NAMES[number], string>
  const completeScans = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, physical(`scan-${role}`)])) as Record<typeof RELEASE_IMAGE_NAMES[number], string>
  const consistent = assessReleaseRecoveryCorrelation({ images: completeImages, schemaVersion: "0014", workerImageDigest: completeImages.node, checkpointContract: "pilot.backup-checkpoint.v5", scannerReceiptDigests: completeScans, composedBrowserReceiptDigest: physical("browser"), ciphertextDigest: physical("cipher") })
  assert.equal(consistent.declaredBundleConsistent, true)
  assert.equal(consistent.hostReexecuted, false)
  assert.equal(consistent.physicalQualificationEstablished, false)
  assert.equal(consistent.productionAuthorized, false)
})
