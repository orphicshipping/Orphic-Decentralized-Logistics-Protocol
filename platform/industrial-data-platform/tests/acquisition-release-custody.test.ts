import assert from "node:assert/strict"
import test from "node:test"
import { validateAcquisitionReleaseCustody } from "../src/pilot/acquisition-release-custody"
import { acquisitionReleaseFixture } from "./fixtures/acquisition-release"

const policy = { sourceCommit: "a".repeat(40), tenantId: "unit-tenant", image: `sha256:${"b".repeat(64)}`, sourceDigest: "c".repeat(64), applicationModules: { "/unit/acquisition-control.ts": "d".repeat(64), "/unit/acquisition-plans.ts": "e".repeat(64) } }
test("acquisition document custody binds two real producer child identities without granting source rights", () => {
  validateAcquisitionReleaseCustody(acquisitionReleaseFixture(policy), policy)
})
test("unbound acquisition checkpoints, encrypted observations, attempts, exports and authority claims are refused", () => {
  // Deliberately malformed unit-document mutations only.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const attacks: Array<(row: any) => void> = [
    r => { r.sourceCommit = "f".repeat(40) }, r => { r.tenantId = "foreign" }, r => { r.revision = 1 }, r => { r.checkpointReference.runId = "wrong" },
    r => { r.controllerImageBinding = `sha256:${"f".repeat(64)}` }, r => { r.applicationModuleSha256 = {} }, r => { r.sourceRightsEstablished = true }, r => { r.corridorInputsDerived = true }, r => { r.physicalActionAuthorized = true },
    r => { r.children.pop() }, r => { r.children[1].jobId = r.children[0].jobId }, r => { r.children[0].method.sourceDigest = "f".repeat(64) }, r => { r.children[0].attemptHistory.events.pop() }, r => { r.children[0].attemptHistory.unrecordedThroughGeneration = 1 },
    r => { r.children[0].attemptHistory.events[1].attemptId = "00000000-0000-0000-0000-000000000001" }, r => { r.children[0].attemptHistory.events[1].outcome = "failed" }, r => { r.children[0].attemptHistory.events[0].selection.resources.gpuCount = 1 },
    r => { r.children[0].storage.tenantId = "foreign" }, r => { r.children[0].storage.journalEventId = "wrong" }, r => { r.children[0].storage.encryptedObservations.pop() }, r => { r.children[0].storage.encryptedObservations[0].authenticatedDecryption = false }, r => { r.children[0].storage.encryptedObservations[0].objectKey = "observations/other.json" },
    r => { r.children[0].export.resultDigest = "f".repeat(64) }, r => { r.children[0].request = r.children[0].source },
    r => { r.observationReads[0].observationDigest = `sha256:${"f".repeat(64)}` }, r => { r.parentExport.sourceReadReceiptHash = r.parentExport.readReceiptHash }, r => { r.parentExport.downloadedCanonicalDigest = "f".repeat(64) },
  ]
  for (const attack of attacks) { const row = acquisitionReleaseFixture(structuredClone(policy)); attack(row); assert.throws(() => validateAcquisitionReleaseCustody(row, policy)) }
})
