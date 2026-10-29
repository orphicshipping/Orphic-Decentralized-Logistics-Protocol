import assert from "node:assert/strict"
import test from "node:test"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { POST as submit, GET as inspect } from "../src/app/api/pilot/compute/route"
import { GET as catalog } from "../src/app/api/pilot/instruments/route"
import { createOperationsRequestObservation, computeResultObjectKey, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { PilotObjectStore } from "../src/pilot/object-store"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { moldingReadinessFixture } from "../src/pilot/molding-readiness-rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { withProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = process.env.ORPHIC_MOLDING_INTEGRATION_TEST === "true" && !!database && !!endpoint

test("linked molding scenario: OIDC intake → exact retained request → PostgreSQL worker → encrypted result → governed read and completion outbox", { skip: !enabled, timeout: 120_000 }, async () => {
  await withProductFixture(database!, endpoint!, async f => {
    const token = await f.sign("molding-analyst", ["pilot:observation-retain", "pilot:compute", "pilot:compute-read"])
    const reader = await f.sign("molding-read-only", ["pilot:compute-read"])
    const foreign = await f.sign("foreign-molding-analyst", ["pilot:compute-read"], "tenant-b")
    const request = (route: string, body?: unknown, auth = token, purpose = "compute-result-inspection", tenant = "tenant-a") => new Request(`http://local.test/api/pilot/${route}`, {
      method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${auth}`, "x-tenant-id": tenant, "x-read-purpose": purpose, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const retain = async (observation: Record<string, unknown>) => {
      const response = await f.invoke(retainObservation, request("observations", { observation }))
      assert.ok([200, 201].includes(response.status), await response.clone().text())
      return await response.json() as RetainedObservationReceipt
    }
    const payload = moldingReadinessFixture("tenant-a")
    const references = []
    for (const id of payload.inputObservationIds) {
      const source = await retain({ id, tenantId: "tenant-a", synthetic: true, evidenceKind: "molding-fixture-declaration", note: "Synthetic source claim; no real route, stock, tooling, equipment or operating approval." })
      references.push({ observationId: source.observationId, observationDigest: source.observationDigest })
    }
    const retainedRequest = await retain(createOperationsRequestObservation("request-molding-assessment", "tenant-a", payload))
    const original = scalingTransformationCatalog(process.cwd()).find(item => item.id === "logistics.molding-readiness")!
    // Synthetic protocol identity only; the real local worker is a Node process.
    // This cannot be used as immutable-container or current-release qualification.
    const spec = (await f.owner.registerTransformation({ ...original, deployment: "immutable-image", imageDigest: `sha256:${"7".repeat(64)}` })).spec
    await f.owner.replaceWorkerContractBindings([spec])
    const registry = new TransformationRegistry(); registry.register(spec)
    const input = { contractId: spec.id, contractVersion: spec.version, idempotencyKey: "molding-assessment-one", payload,
      sourceEvidence: references, requestEvidence: { observationId: retainedRequest.observationId, observationDigest: retainedRequest.observationDigest } }
    const catalogResponse = await f.invoke(catalog, request("instruments", undefined, token, "instrumentation-catalog-inspection"))
    assert.equal(catalogResponse.status, 200)
    assert.ok((await catalogResponse.json()).transformations.some((item: { id: string }) => item.id === spec.id))
    const unauthorized = await f.invoke(submit, request("compute", input, reader))
    assert.equal(unauthorized.status, 403)
    const changed = structuredClone(input); changed.payload.data.case.requiredByAt = "2026-12-01T00:00:00.000Z"
    const mismatch = await f.invoke(submit, request("compute", changed))
    assert.equal(mismatch.status, 409, await mismatch.clone().text())
    const accepted = await f.invoke(submit, request("compute", input))
    assert.equal(accepted.status, 202, await accepted.clone().text())
    const enqueued = await accepted.json()
    const duplicate = await f.invoke(submit, request("compute", input))
    assert.equal(duplicate.status, 200)
    assert.equal((await duplicate.json()).job.id, enqueued.job.id)
    const workerId = "pilot-worker-node:molding-synthetic"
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
    assert.deepEqual(result.result.value.result.reviewOrder, ["air-and-earlier-tool", "earlier-tool"])
    assert.equal(result.result.value.executionAuthorized, false)
    assert.equal(result.result.value.result.materialSubstitutionAuthorized, false)
    const foreignRead = await f.invoke(inspect, request(`compute?jobId=${enqueued.job.id}&include=result`, undefined, foreign, "compute-result-inspection", "tenant-b"))
    assert.ok([403, 404].includes(foreignRead.status))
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
