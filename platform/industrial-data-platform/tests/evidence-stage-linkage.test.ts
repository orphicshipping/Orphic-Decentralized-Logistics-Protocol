import assert from "node:assert/strict"
import test from "node:test"
import { linkEvidenceStages } from "../src/capabilities/gates"

const sha = "a".repeat(64)
const at = "2026-10-29T12:00:00.000Z"
const stage = (name: "INTAKE" | "VALIDATION" | "REVIEW", role: "intake" | "validation" | "review") => ({ stage: name, ownerRole: role, ownerId: `${role}-owner`, sourceObservationId: `obs-${role}`, artifactDigest: sha, at, scopeId: "resin-case" })

test("a named workflow can bind its three owners without approving or relabeling history", () => {
  const partial = linkEvidenceStages({ workflowId: "resin-review", bindingDigest: sha, stages: [stage("INTAKE", "intake")], historicalReceiptDigest: sha })
  assert.deepEqual(partial.unresolvedStages, ["VALIDATION", "REVIEW"])
  assert.equal(partial.linkageComplete, false)
  assert.equal(partial.admission, "UNADMITTED")
  assert.equal(partial.approvalAuthority, false)
  assert.equal(partial.historicalReceiptRelabeled, false)
  const complete = linkEvidenceStages({ workflowId: "resin-review", bindingDigest: sha, stages: [stage("REVIEW", "review"), stage("INTAKE", "intake"), stage("VALIDATION", "validation")], historicalReceiptDigest: null })
  assert.equal(complete.linkageComplete, true)
  assert.equal(complete.approvalAuthority, false)
  assert.throws(() => linkEvidenceStages({ workflowId: "resin-review", bindingDigest: sha, stages: [{ ...stage("INTAKE", "intake"), ownerRole: "review" }], historicalReceiptDigest: null }), /owner/)
})
