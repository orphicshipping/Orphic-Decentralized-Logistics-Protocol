import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { ADMISSION_OWNER, SYNTHETIC_ADMISSION_POLICY } from "../src/architecture/admission"
import { FoundationError, sha256 } from "../src/foundation/canonical"
import type { Right, Session } from "../src/foundation/types"
import { foundation } from "./support"

const workspace = "ws-admission"
const token = "local.admission"

function session(): Session {
  return {
    token,
    principalId: "principal.admission",
    principalName: "Admission clerk",
    workspaceId: workspace,
    issuedAt: "2026-02-01T00:00:00.000Z",
    expiresAt: "2027-12-31T00:00:00.000Z",
    assurance: "local-development",
  }
}

function right(action: string): Right {
  return {
    id: `right.admission.${action}`,
    principalId: "principal.admission",
    workspaceId: workspace,
    action,
    policyGeneration: 3,
    grantedAt: "2026-02-01T00:00:00.000Z",
    expiresAt: "2027-12-31T00:00:00.000Z",
  }
}

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-admit-"))
  const fx = foundation(root)
  fx.provisionScope({
    workspace: { id: workspace, name: "Admission conformance" },
    principal: {
      id: "principal.admission",
      name: "Admission clerk",
      kind: "service",
      workspaceIds: [workspace],
    },
    session: session(),
    rights: [right("capture"), right("corpus-admit")],
    permits: [{ id: "permit.demo", workspaceId: workspace, title: "Synthetic demonstration bytes" }],
  })
  const bytes = Buffer.from("synthetic demonstration survey bytes", "utf8")
  const intake = fx.intake({
    token,
    title: "Synthetic demonstration survey",
    bytes,
    mediaType: "text/plain",
    acquisitionId: "acq-synthetic-survey",
    permitId: "permit.demo",
  })
  assert.equal(intake.hash, sha256(bytes))
  return { fx, artifactHash: intake.hash }
}

function request(fx: ReturnType<typeof foundation>, artifactHash: string, patch: Record<string, unknown> = {}) {
  return {
    candidateId: "fixture-candidate-1",
    candidateDigest: sha256("fixture-candidate-1"),
    idempotencyKey: "idem-fixture-1",
    policyId: SYNTHETIC_ADMISSION_POLICY,
    policyAllowsAdmission: true,
    audience: "INTERNAL" as const,
    sourceId: "synthetic-demonstration",
    identityStatus: "ISSUED" as const,
    entityId: "entity_fixture_asset_a",
    validTime: "2026-04-01",
    observedTime: "2026-04-01",
    acquiredTime: "2026-04-02T00:00:00.000Z",
    synthetic: true,
    sourceTruthClaimed: false,
    expectedHead: fx.head().hash,
    artifactHash,
    ...patch,
  }
}

test("the ledger owns the receipt and a synthetic demonstration can be admitted without release", () => {
  assert.equal(ADMISSION_OWNER.writer, "ledger")
  assert.equal(ADMISSION_OWNER.contractFabric, "state")
  assert.ok(ADMISSION_OWNER.notWriters.includes("projection"))
  const { fx, artifactHash } = setup()
  const committed = fx.commitCorpusAdmission(token, request(fx, artifactHash))
  assert.equal(committed.duplicate, false)
  assert.equal(committed.decision.disposition, "ADMITTED")
  assert.equal(committed.decision.standing, "DEMONSTRATION")
  assert.equal(committed.decision.releaseEligible, false)
  assert.equal(committed.decision.sourceTruthClaimed, false)
  assert.equal(committed.decision.verificationLevel, "PROVENANCE")
  assert.equal(committed.decision.notationReplacesReference, false)
  assert.equal(committed.decision.outboxType, "admission.outbox")
  const reference = committed.decision.reference as { type: string }
  assert.equal(reference.type, "AdmissionDecision")
  assert.equal(fx.fold().assertions.size, 0)
  const replay = fx.commitCorpusAdmission(token, request(fx, artifactHash, { expectedHead: fx.head().hash }))
  assert.equal(replay.duplicate, true)
  assert.equal(fx.fold().corpusAdmissions.size, 1)
})

test("the admission contract refuses the cases the baseline names", () => {
  const { fx, artifactHash } = setup()
  const stale = fx.commitCorpusAdmission(token, request(fx, artifactHash, { expectedHead: "stale", idempotencyKey: "idem-stale" }))
  assert.equal(stale.decision.code, "STALE_REVISION")
  const missing = fx.commitCorpusAdmission(token, request(fx, "f".repeat(64), { idempotencyKey: "idem-bytes" }))
  assert.equal(missing.decision.code, "BYTE_UNVERIFIED")
  const clocks = fx.commitCorpusAdmission(token, request(fx, artifactHash, { validTime: null, idempotencyKey: "idem-clocks" }))
  assert.equal(clocks.decision.code, "CLOCKS_INCOMPLETE")
  const identity = fx.commitCorpusAdmission(token, request(fx, artifactHash, { identityStatus: "UNRESOLVED", entityId: null, idempotencyKey: "idem-identity" }))
  assert.equal(identity.decision.code, "IDENTITY_UNRESOLVED")
  const hashAsId = fx.commitCorpusAdmission(token, request(fx, artifactHash, { entityId: artifactHash, idempotencyKey: "idem-hash-id" }))
  assert.equal(hashAsId.decision.code, "IDENTITY_NOT_OPAQUE")
  const policy = fx.commitCorpusAdmission(token, request(fx, artifactHash, { policyId: "internal-source-qualification", synthetic: false, idempotencyKey: "idem-policy" }))
  assert.equal(policy.decision.code, "POLICY")
  const truth = fx.commitCorpusAdmission(token, request(fx, artifactHash, { sourceTruthClaimed: true, idempotencyKey: "idem-truth" }))
  assert.equal(truth.decision.code, "TRUTH_CLAIM")
  const customer = fx.commitCorpusAdmission(token, request(fx, artifactHash, { audience: "CUSTOMER", idempotencyKey: "idem-customer" }))
  assert.equal(customer.decision.code, "CUSTOMER_AUDIENCE")
  fx.commitCorpusAdmission(token, request(fx, artifactHash, { idempotencyKey: "idem-conflict" }))
  assert.throws(
    () => fx.commitCorpusAdmission(token, request(fx, artifactHash, { idempotencyKey: "idem-conflict", entityId: "entity_other" })),
    (error: unknown) => error instanceof FoundationError && error.code === "IDEMPOTENCY_CONFLICT",
  )
})
