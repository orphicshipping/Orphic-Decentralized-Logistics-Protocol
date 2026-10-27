import assert from "node:assert/strict"
import test from "node:test"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { GET as readPackages, POST as mutatePackages } from "../src/app/api/pilot/packages/route"
import { POST as reviewAction } from "../src/app/api/pilot/review/route"
import { POST as appendState } from "../src/app/api/pilot/state/route"
import { POST as submitCompute } from "../src/app/api/pilot/compute/route"
import { hashCanonical } from "../src/foundation/canonical"
import { PILOT_APPROVALS } from "../src/pilot/approval"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, createOperationsRequestObservation, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore } from "../src/pilot/object-store"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import type { DeliveryPackage, DeliveryReceipt } from "../src/products/delivery"
import { withProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
test("OIDC package workflow retains observation/result/claim membership, requires independent reviews and preserves correction-specific recipient custody", { skip: !database || !endpoint, timeout: 120_000 }, async () => {
  await withProductFixture(database!, endpoint!, async (fixture) => {
    const writerRoles = ["pilot:observation-retain", "pilot:state-write", "pilot:package-write", "pilot:package-govern", "pilot:compute"]
    const writer = await fixture.sign("custodian", writerRoles), recipient = await fixture.sign("customer-1", ["pilot:package-read", "pilot:package-ack"])
    const reviewer = await fixture.sign("independent-reviewer", ["pilot:review"]), foreign = await fixture.sign("customer-1", ["pilot:package-read"], "tenant-b")
    const request = (route: string, token: string, body?: unknown, purpose = "package-management", tenant = "tenant-a") => new Request(`http://local.test/api/pilot/${route}`, {
      method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "x-read-purpose": purpose, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const retain = async (observation: Record<string, unknown>) => {
      const response = await fixture.invoke(retainObservation, request("observations", writer, { observation }))
      const body = await response.json() as RetainedObservationReceipt
      assert.ok(response.status === 201 || response.status === 200, JSON.stringify(body))
      return body
    }
    const item = operationsRehearsalCases().find((entry) => entry.transformationId === "acquisition.extract-usgs")!
    const payload: Record<string, unknown> = { ...(item.payload as Record<string, unknown>), tenantId: "tenant-a" }
    const inputs = payload.inputObservationIds as string[]
    const source = await retain({ id: inputs[0], synthetic: true, partial: true, amount: null, rawDocumentJson: payload.rawDocumentJson })
    const rights = await retain({ id: "rights-record", synthetic: true, declaredScope: "Local synthetic test only", sourceAuthenticityEstablished: false })
    const references = [{ observationId: source.observationId, observationDigest: source.observationDigest }]
    const objects = new PilotObjectStore(loadObjectStoreConfig())
    const original = scalingTransformationCatalog(process.cwd()).find((entry) => entry.id === item.transformationId)!
    // Protocol-test image identity only; no physical container qualification.
    const spec = (await fixture.owner.registerTransformation({ ...original, deployment: "immutable-image", imageDigest: `sha256:${"8".repeat(64)}` })).spec
    await fixture.owner.replaceWorkerContractBindings([spec])
    const registry = new TransformationRegistry(); registry.register(spec)
    const retainedRequest = await retain(createOperationsRequestObservation("request-product-compute", "tenant-a", payload))
    const submitted = await fixture.invoke(submitCompute, request("compute", writer, { contractId: spec.id, contractVersion: spec.version, idempotencyKey: "product-source-job", payload,
      sourceEvidence: references, requestEvidence: { observationId: retainedRequest.observationId, observationDigest: retainedRequest.observationDigest } }))
    const enqueued = await submitted.json() as { job: { id: string } }
    assert.equal(submitted.status, 202, JSON.stringify(enqueued))
    const workerId = "pilot-worker-node:product-custody"
    const worker = new ComputeWorker({
      lease: () => fixture.worker.lease(workerId, { runtime: "node", transformations: [spec], leaseMs: 30_000 }),
      heartbeat: (id, owner, token) => fixture.worker.heartbeat(id, owner, token, { leaseMs: 30_000 }),
      complete: (id, owner, token, output) => fixture.worker.completeWithAudit(id, owner, token, output, { serviceId: "pilot-worker-node", runtime: "node", resultKey: computeResultObjectKey(id, output.digest) }),
      fail: (id, owner, token, error) => fixture.worker.failWithAudit(id, owner, token, error, { serviceId: "pilot-worker-node", runtime: "node" }),
    }, registry, workerId)
    worker.register(spec.id, spec.version, async ({ job, spec, signal }) => {
      const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
      const envelope = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope), retained = await objects.putJson("tenant-a", computeResultObjectKey(job.id, digest), envelope)
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    assert.equal((await worker.runOnce()).status, "succeeded")
    const job = await fixture.owner.tenantJob("tenant-a", enqueued.job.id); assert.ok(job.outputDigest)
    const stateResponse = await fixture.invoke(appendState, request("state", writer, { id: "claim-eta", entityId: "shipment-1", predicate: "eta", value: { partial: true, eta: null },
      valid: { from: "2026-10-26T00:00:00.000Z", to: null }, sourceEvidence: references, corrects: null, status: "ASSERTED" }))
    const state = await stateResponse.json(); assert.equal(stateResponse.status, 201, JSON.stringify(state))
    const draft = { id: "dossier", version: "1", members: [
      { id: "evidence", dependsOn: [], source: { kind: "observation", observationId: source.observationId, observationDigest: source.observationDigest } },
      { id: "estimate", dependsOn: ["evidence"], source: { kind: "compute-result", jobId: job.id, outputDigest: job.outputDigest } },
      { id: "claim", dependsOn: ["evidence"], source: { kind: "temporal-claim", entityId: "shipment-1", claimId: state.claim.id, claimDigest: state.claim.digest } },
    ] }
    const created = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "create", draft }))
    const createdBody = await created.json() as { package: DeliveryPackage }
    assert.equal(created.status, 201, JSON.stringify(createdBody)); assert.equal(createdBody.package.members.length, 3)
    assert.equal((await fixture.invoke(mutatePackages, request("packages", writer, { operation: "create", draft }))).status, 200)
    const malformed = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "create", draft: { ...draft, id: "missing-source", members: [{ ...draft.members[0], source: { kind: "observation", observationId: "missing", observationDigest: `sha256:${"0".repeat(64)}` } }] } }))
    assert.equal(malformed.status, 404, JSON.stringify(await malformed.json()))
    // A colliding purpose label must not confer the internal metadata role.
    const grantDraft = { id: "grant-1", packageId: draft.id, version: draft.version, recipientId: "customer-1", purpose: "package-management", expiresAt: new Date(Date.now() + 600_000).toISOString(), evidence: { observationId: rights.observationId, observationDigest: rights.observationDigest } }
    const proposed = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "propose-grant", draft: grantDraft }))
    const proposal = await proposed.json(); assert.equal(proposed.status, 201, JSON.stringify(proposal)); assert.equal(proposal.deliveryAuthorized, false)
    const deliveryRoute = "packages?mode=delivery&grantId=grant-1&deliveryId=release-1"
    assert.equal((await fixture.invoke(readPackages, request(deliveryRoute, recipient, undefined, grantDraft.purpose))).status, 403)
    assert.equal((await fixture.invoke(readPackages, request("packages?mode=manifest&packageId=dossier&version=1", recipient, undefined, "package-management"))).status, 403)
    // A package custodian cannot approve its own proposal through the reviewer API.
    const reviewBody = { actionDigest: proposal.action.actionDigest, kind: "source-rights", decision: "APPROVED", evidenceDigest: rights.observationDigest.slice(7), expiresAt: new Date(Date.now() + 300_000).toISOString() }
    assert.equal((await fixture.invoke(reviewAction, request("review", writer, reviewBody), true)).status, 403)
    for (const kind of PILOT_APPROVALS) {
      const response = await fixture.invoke(reviewAction, request("review", reviewer, { ...reviewBody, kind }), true)
      assert.equal(response.status, 201, JSON.stringify(await response.json()))
    }
    assert.equal((await fixture.invoke(readPackages, request(deliveryRoute, recipient, undefined, "wrong-purpose"))).status, 403)
    const released = await fixture.invoke(readPackages, request(deliveryRoute, recipient, undefined, grantDraft.purpose))
    const delivery = await released.json() as { bundle: { artifacts: { memberId: string; value: Record<string, unknown> }[] }; receipt: DeliveryReceipt }
    assert.equal(released.status, 200, JSON.stringify(delivery)); assert.equal(released.headers.get("x-result-digest"), hashCanonical(delivery.bundle))
    assert.match(released.headers.get("x-read-receipt-hash")!, /^[a-f0-9]{64}$/)
    assert.equal((delivery.bundle.artifacts.find((entry) => entry.memberId === "evidence")!.value.observation as Record<string, unknown>).amount, null)
    assert.equal(delivery.bundle.artifacts.find((entry) => entry.memberId === "estimate")!.value.admission, "UNADMITTED")
    const receiptDigest = delivery.receipt.digest
    assert.equal((await fixture.invoke(mutatePackages, request("packages", recipient, { operation: "acknowledge-delivery", deliveryId: "release-1", receiptDigest }))).status, 201)
    assert.equal((await fixture.invoke(readPackages, request(deliveryRoute, foreign, undefined, grantDraft.purpose, "tenant-b"))).status, 404)
    const revoked = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "revoke-grant", grantId: "grant-1", reason: "Synthetic permission revoked." }))
    assert.equal(revoked.status, 201, JSON.stringify(await revoked.json()))
    assert.equal((await fixture.invoke(readPackages, request(deliveryRoute, recipient, undefined, grantDraft.purpose))).status, 403)
    const replacement = await retain({ id: "replacement-observation", synthetic: true, partial: true, amount: null, note: "Proposed correction; no revised calculation asserted." })
    const v2 = { id: "dossier", version: "2", members: [{ id: "evidence", dependsOn: [], source: { kind: "observation", observationId: replacement.observationId, observationDigest: replacement.observationDigest } }] }
    assert.equal((await fixture.invoke(mutatePackages, request("packages", writer, { operation: "create", draft: v2 }))).status, 201)
    const correctionDraft = { id: "case-1", packageId: "dossier", version: "1", correctedMemberIds: ["evidence"], replacementPackage: { packageId: "dossier", version: "2" }, evidence: { observationId: replacement.observationId, observationDigest: replacement.observationDigest } }
    const correction = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "correct", draft: correctionDraft }))
    assert.equal(correction.status, 201, JSON.stringify(await correction.json()))
    const inspectRoute = "packages?mode=correction&correctionId=case-1"
    const open = await fixture.invoke(readPackages, request(inspectRoute, writer, undefined, "package-correction-inspection"))
    const openBody = await open.json(); assert.equal(open.status, 200, JSON.stringify(openBody)); assert.equal(openBody.notificationClosure.closed, false)
    assert.deepEqual(openBody.notificationClosure.affectedMemberIds, ["claim", "estimate", "evidence"])
    // Revocation denies content, while a prior recipient can inspect/acknowledge
    // its correction metadata without receiving a replacement payload.
    const noticeRoute = "packages?mode=notice&correctionId=case-1&deliveryId=release-1"
    const noticeResponse = await fixture.invoke(readPackages, request(noticeRoute, recipient, undefined, "package-correction-notice"))
    const notice = await noticeResponse.json(); assert.equal(noticeResponse.status, 200, JSON.stringify(notice)); assert.equal(notice.bundle, undefined)
    const ack = { operation: "acknowledge-correction", correctionId: "case-1", deliveryId: "release-1", noticeDigest: notice.notice.digest }
    const noAck = await fixture.sign("customer-1", ["pilot:package-read"])
    assert.equal((await fixture.invoke(mutatePackages, request("packages", noAck, ack))).status, 403)
    assert.equal((await fixture.invoke(mutatePackages, request("packages", recipient, { ...ack, noticeDigest: "0".repeat(64) }))).status, 409)
    const acknowledged = await fixture.invoke(mutatePackages, request("packages", recipient, ack))
    assert.equal(acknowledged.status, 201, JSON.stringify(await acknowledged.json()))
    assert.equal((await fixture.invoke(mutatePackages, request("packages", recipient, ack))).status, 200)
    const closed = await fixture.invoke(readPackages, request(inspectRoute, writer, undefined, "package-correction-inspection"))
    const closedBody = await closed.json(); assert.equal(closed.status, 200, JSON.stringify(closedBody)); assert.equal(closedBody.notificationClosure.closed, true)
    const nextGrant = await fixture.invoke(mutatePackages, request("packages", writer, { operation: "propose-grant", draft: { ...grantDraft, id: "replacement-grant", version: "2" } }))
    assert.equal(nextGrant.status, 201)
    assert.equal((await fixture.invoke(readPackages, request("packages?mode=delivery&grantId=replacement-grant&deliveryId=unreviewed-replacement", recipient, undefined, grantDraft.purpose))).status, 403)
    assert.equal((await fixture.owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.product_package")).rows[0].count, 2)
    assert.equal((await fixture.owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.product_delivery")).rows[0].count, 1)
  })
})
