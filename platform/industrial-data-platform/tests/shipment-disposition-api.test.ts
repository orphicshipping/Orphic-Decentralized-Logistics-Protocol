import assert from "node:assert/strict"
import test from "node:test"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { POST as submit, GET as inspect } from "../src/app/api/pilot/compute/route"
import { GET as catalog } from "../src/app/api/pilot/instruments/route"
import { createOperationsRequestObservation, createRetainedObservationEnvelope, computeResultObjectKey, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { hashCanonical } from "../src/foundation/canonical"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { PilotObjectStore } from "../src/pilot/object-store"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { shipmentExceptionFixture } from "../src/pilot/shipment-exception-rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { withProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = process.env.ORPHIC_DOCUMENTED_GAPS_TEST === "true" && !!database && !!endpoint

test("shipment exception and authenticated append-only disposition: actual retained API, worker and storage", { skip: !enabled, timeout: 120_000 }, async () => {
  await withProductFixture(database!, endpoint!, async f => {
    const token = await f.sign("shipment-analyst", ["pilot:observation-retain", "pilot:compute", "pilot:compute-read", "pilot:observation-read"])
    const reader = await f.sign("shipment-read-only", ["pilot:compute-read"])
    const foreign = await f.sign("foreign-shipment-analyst", ["pilot:compute-read"], "tenant-b")
    const request = (route: string, body?: unknown, auth = token, purpose = "compute-result-inspection", tenant = "tenant-a") => new Request(`http://local.test/api/pilot/${route}`, {
      method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${auth}`, "x-tenant-id": tenant, "x-read-purpose": purpose, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const retain = async (observation: Record<string, unknown>) => {
      const response = await f.invoke(retainObservation, request("observations", { observation }))
      assert.ok([200, 201].includes(response.status), await response.clone().text())
      return await response.json() as RetainedObservationReceipt
    }
    const payload = shipmentExceptionFixture("tenant-a")
    const references = []
    for (const id of payload.inputObservationIds) {
      const source = await retain({ id, tenantId: "tenant-a", synthetic: true, evidenceKind: "shipment-exception-fixture-declaration", note: "Synthetic source claim; no real route, stock, tooling, equipment or operating approval." })
      references.push({ observationId: source.observationId, observationDigest: source.observationDigest })
    }
    const retainedRequest = await retain(createOperationsRequestObservation("request-shipment-exception", "tenant-a", payload))
    const original = scalingTransformationCatalog(process.cwd()).find(item => item.id === "logistics.shipment-exception")!
    // Synthetic protocol identity only; the real local worker is a Node process.
    // This cannot be used as immutable-container or current-release qualification.
    const spec = (await f.owner.registerTransformation({ ...original, deployment: "immutable-image", imageDigest: `sha256:${"7".repeat(64)}` })).spec
    await f.owner.replaceWorkerContractBindings([spec])
    const registry = new TransformationRegistry(); registry.register(spec)
    const input = { contractId: spec.id, contractVersion: spec.version, idempotencyKey: "shipment-exception-one", payload,
      sourceEvidence: references, requestEvidence: { observationId: retainedRequest.observationId, observationDigest: retainedRequest.observationDigest } }
    const catalogResponse = await f.invoke(catalog, request("instruments", undefined, token, "instrumentation-catalog-inspection"))
    assert.equal(catalogResponse.status, 200)
    assert.ok((await catalogResponse.json()).transformations.some((item: { id: string }) => item.id === spec.id))
    const unauthorized = await f.invoke(submit, request("compute", input, reader))
    assert.equal(unauthorized.status, 403)
    const changed = structuredClone(input); changed.payload.data.rule.expectedByAt = "2026-12-01T00:00:00.000Z"
    const mismatch = await f.invoke(submit, request("compute", changed))
    assert.equal(mismatch.status, 409, await mismatch.clone().text())
    const accepted = await f.invoke(submit, request("compute", input))
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const enqueued = await accepted.json()
    const duplicate = await f.invoke(submit, request("compute", input))
    assert.equal(duplicate.status, 200)
    assert.equal((await duplicate.json()).job.id, enqueued.job.id)
    const workerId = "pilot-worker-node:shipment-synthetic"
    const worker = new ComputeWorker({
      lease: () => f.worker.lease(workerId, { runtime: "node", transformations: [spec], leaseMs: 30_000 }),
      heartbeat: (id, owner, leaseToken) => f.worker.heartbeat(id, owner, leaseToken, { leaseMs: 30_000 }),
      complete: (id, owner, leaseToken, output) => f.worker.completeWithAudit(id, owner, leaseToken, output, { serviceId: "pilot-worker-node", runtime: "node", resultKey: computeResultObjectKey(id, output.digest) }),
      fail: (id, owner, leaseToken, error) => f.worker.failWithAudit(id, owner, leaseToken, error, { serviceId: "pilot-worker-node", runtime: "node" }),
    }, registry, workerId)
    const objects = new PilotObjectStore(loadObjectStoreConfig())
    worker.register(spec.id, spec.version, async ({ job, spec, signal }) => {
      const output = validateTransformationResult(job, spec, await executeNodeTransformationIsolated(job, spec, signal))
      assert.deepEqual(output.observationIds, []); assert.equal(output.artifactIds.length, 1)
      const envelope = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope)
      const saved = await objects.putJson("tenant-a", computeResultObjectKey(job.id, digest), envelope)
      return { digest: saved.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    assert.equal((await worker.runOnce()).status, "succeeded")
    assert.equal((await worker.runOnce()).status, "idle")
    const read = await f.invoke(inspect, request(`compute?jobId=${enqueued.job.id}&include=result`))
    assert.equal(read.status, 200, await read.clone().text()); assert.ok(read.headers.get("x-read-receipt-hash"))
    const result = await read.json()
    assert.equal(result.job.state, "succeeded"); assert.equal(result.result.admission, "UNADMITTED")
    assert.equal(result.result.value.result.category, "OBSERVED_EXCEPTION")
    assert.equal(result.result.value.executionAuthorized, false)
    const foreignRead = await f.invoke(inspect, request(`compute?jobId=${enqueued.job.id}&include=result`, undefined, foreign, "compute-result-inspection", "tenant-b"))
    assert.ok([403, 404].includes(foreignRead.status))
    const disposition = { contract: "pilot.shipment-exception-disposition.request.v1", jobId: result.job.id, resultDigest: result.job.outputDigest,
      decision: "REQUEST_MORE_EVIDENCE", reason: "Retain independent operator opinion", priorDisposition: null as null | { observationId: string; observationDigest: string } }
    const save = async (body: unknown, auth = token, status = 201) => {
      const response = await f.invoke(retainObservation, request("observations", body, auth));
      assert.equal(response.status, status, await response.clone().text()); return response.json()
    }
    const first = await save(disposition)
    assert.equal((await save(disposition, token, 200)).observationDigest, first.observationDigest)
    const originalEnvelope = await objects.getJson("tenant-a", first.objectKey) as { observation: Record<string, unknown> }
    assert.deepEqual(originalEnvelope.observation.actor, { subject: "shipment-analyst", assurance: "oidc-verified" })
    assert.equal(originalEnvelope.observation.executionAuthorized, false)
    await save({ ...disposition, actor: "administrator" }, token, 409)
    await save({ observation: originalEnvelope.observation }, token, 403)
    await save(disposition, reader, 403)
    await save({ ...disposition, resultDigest: "f".repeat(64) }, token, 409)
    const correction = await save({ ...disposition, decision: "REJECT_ASSESSMENT", reason: "Appended correction", priorDisposition: { observationId: first.observationId, observationDigest: first.observationDigest } })
    assert.notEqual(correction.observationDigest, first.observationDigest)
    assert.deepEqual(await objects.getJson("tenant-a", first.objectKey), originalEnvelope, "Correction must preserve original retained bytes.")
    const correctedEnvelope = await objects.getJson("tenant-a", correction.objectKey) as { observation: Record<string, unknown> }
    assert.deepEqual(correctedEnvelope.observation.priorDisposition, { observationId: first.observationId, observationDigest: first.observationDigest })
    const { id: originalId, ...orphanBody } = structuredClone(originalEnvelope.observation); void originalId
    orphanBody.reason = "Synthetic retention audit interruption"
    const orphan = createRetainedObservationEnvelope("tenant-a", { id: `shipment-disposition-${hashCanonical(orphanBody)}`, ...orphanBody })
    await objects.putJson("tenant-a", orphan.objectKey, orphan)
    const orphanCorrection = { ...disposition, reason: "Correction after incomplete retention", priorDisposition: { observationId: orphan.observationId, observationDigest: orphan.observationDigest } }
    const beforeRepair = await f.invoke(retainObservation, request("observations", orphanCorrection))
    assert.equal(beforeRepair.ok, false, "An object without its successful retention audit cannot become correction history.")
    const repaired = await save({ ...disposition, reason: orphanBody.reason }, token, 200)
    assert.equal(repaired.observationDigest, orphan.observationDigest)
    await save(orphanCorrection)
    const noPriorRead = await f.sign("no-predecessor-read", ["pilot:observation-retain", "pilot:compute-read"])
    await save({ ...disposition, priorDisposition: { observationId: first.observationId, observationDigest: first.observationDigest } }, noPriorRead, 403)
    const foreignDisposition = await f.invoke(retainObservation, request("observations", disposition, foreign, "source-retention", "tenant-b"))
    assert.ok([403, 404].includes(foreignDisposition.status))
    const publisherUrl = new URL(process.env.PILOT_DATABASE_URL!); publisherUrl.username = "pilot_publisher"
    const publisher = new PostgresComputeStore(publisherUrl.href)
    try {
      const events = await publisher.leaseOutbox("pilot-outbox", { limit: 10 })
      assert.equal(events.length, 1); assert.equal(events[0].jobId, enqueued.job.id)
      assert.equal(events[0].topic, "compute.completed"); assert.equal(events[0].tenantId, "tenant-a")
      assert.equal(events[0].payload.admission, "UNADMITTED")
      assert.equal(events[0].payload.outputDigest, result.job.outputDigest)
    } finally { await publisher.close() }
  })
})
