import assert from "node:assert/strict"
import test from "node:test"
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { buildWorldSnapshot } from "../../../src/data/synthetic/world.ts"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { POST as readSurface } from "../src/app/api/pilot/read/route"
import { POST as reviewSurface } from "../src/app/api/pilot/review/read/route"
import { POST as mcp } from "../src/app/api/pilot/mcp/route"
import { POST as mutatePackages } from "../src/app/api/pilot/packages/route"
import { POST as reviewAction } from "../src/app/api/pilot/review/route"
import { POST as submitCompute } from "../src/app/api/pilot/compute/route"
import { POST as appendState } from "../src/app/api/pilot/state/route"
import { hashCanonical } from "../src/foundation/canonical"
import { PILOT_APPROVALS } from "../src/pilot/approval"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, createOperationsRequestObservation, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { PilotObjectStore, tenantKey } from "../src/pilot/object-store"
import { MCP_PROTOCOL_VERSION } from "../src/pilot/read-policy"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { createTwinProjection } from "../src/twin/projection"
import { withProductFixture, type ProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const pgDenied = (error: unknown) => !!error && typeof error === "object" && "code" in error && error.code === "42501"
const request = (route: string, token: string, body: unknown, purpose: string, tenant = "tenant-a", extra: Record<string, string> = {}) => new Request(`http://local.test/api/pilot/${route}`, {
  method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "x-read-purpose": purpose, "content-type": "application/json", ...extra }, body: JSON.stringify(body),
})
async function checked(response: Response, status = 200) {
  const body = await response.json()
  assert.equal(response.status, status, JSON.stringify(body))
  return body
}
async function retain(fixture: ProductFixture, writer: string, observation: Record<string, unknown>): Promise<RetainedObservationReceipt> {
  const response = await fixture.invoke(retainObservation, request("observations", writer, { observation }, "source-retention"))
  assert.ok(response.status === 201 || response.status === 200, JSON.stringify(await response.clone().json()))
  return response.json()
}
async function custody(fixture: ProductFixture, response: Response, surface: string, subject: string, sourcePurpose?: string) {
  const projectedHash = response.headers.get("x-read-receipt-hash"), baseHash = response.headers.get("x-source-read-receipt-hash")
  assert.match(projectedHash ?? "", /^[a-f0-9]{64}$/)
  assert.match(baseHash ?? "", /^[a-f0-9]{64}$/)
  assert.notEqual(projectedHash, baseHash)
  const { rows } = await fixture.owner.pool.query("SELECT * FROM scale_runtime.read_receipt WHERE tenant_id='tenant-a' AND receipt_hash=ANY($1::text[]) ORDER BY seq", [[baseHash, projectedHash]])
  assert.equal(rows.length, 2)
  const [base, projected] = rows
  assert.equal(base.receipt_hash, baseHash)
  assert.equal(base.surface, "api")
  assert.equal(projected.surface, surface)
  assert.equal(projected.purpose, `read-surface:${surface}`)
  assert.equal(projected.previous_hash, base.receipt_hash)
  for (const row of rows) { assert.equal(row.subject, subject); assert.equal(row.decision, "ALLOWED") }
  for (const key of ["tenant_id", "subject", "resource", "result_digest", "result_count"]) assert.equal(projected[key], base[key], key)
  assert.ok(projected.occurred_at >= base.occurred_at)
  assert.ok(projected.occurred_at.getTime() - base.occurred_at.getTime() < 10_000)
  assert.equal(response.headers.get("x-result-digest"), projected.result_digest)
  assert.equal(response.headers.get("x-read-surface"), surface)
  assert.equal(response.headers.get("x-read-purpose"), projected.purpose)
  assert.equal(response.headers.get("x-source-read-purpose"), base.purpose)
  if (sourcePurpose) assert.equal(base.purpose, sourcePurpose)
  assert.equal(response.headers.get("cache-control"), "no-store")
  const vary = new Set((response.headers.get("vary") ?? "").toLowerCase().split(",").map(field => field.trim()))
  for (const field of ["authorization", "x-tenant-id", "x-read-purpose"]) assert.ok(vary.has(field), `Missing Vary boundary: ${field}`)
  const audit = await fixture.owner.pool.query("SELECT * FROM scale_runtime.audit_log WHERE tenant_id='tenant-a' AND action='read.surface' AND detail->>'readReceiptHash'=$1", [projectedHash])
  assert.equal(audit.rows.length, 1)
  assert.equal(audit.rows[0].actor_id, subject)
  assert.equal(audit.rows[0].resource, projected.resource)
  assert.equal(audit.rows[0].outcome, "allowed")
  assert.deepEqual(audit.rows[0].detail, { readReceiptHash: projectedHash, sourceReadReceiptHash: baseHash, sourcePurpose: base.purpose, surface })
  return { base, projected }
}
async function denialCustody(fixture:ProductFixture,response:Response,surface:string,subject:string,status:number,route="read") {
  const hash=response.headers.get("x-denied-read-receipt-hash"),auditHash=response.headers.get("x-denied-read-audit-hash")
  assert.match(hash??"",/^[a-f0-9]{64}$/);assert.match(auditHash??"",/^[a-f0-9]{64}$/)
  assert.equal(response.headers.get("x-denied-read-scope"),route);assert.equal(response.headers.get("x-denied-read-surface"),surface)
  const receipt=(await fixture.owner.pool.query("SELECT * FROM scale_runtime.read_receipt WHERE receipt_hash=$1",[hash])).rows[0]
  assert.equal(receipt.subject,subject);assert.equal(receipt.tenant_id,"tenant-a");assert.equal(receipt.surface,surface);assert.equal(receipt.decision,"DENIED")
  assert.equal(receipt.result_digest,null);assert.equal(receipt.result_count,null)
  assert.equal(response.headers.get("x-read-receipt-hash"),null);assert.equal(response.headers.get("x-result-digest"),null)
  const audit=(await fixture.owner.pool.query("SELECT actor_id,resource,outcome,detail FROM scale_runtime.audit_log WHERE event_hash=$1",[auditHash])).rows[0]
  assert.equal(audit.actor_id,subject);assert.equal(audit.resource,receipt.resource);assert.equal(audit.outcome,"denied")
  assert.equal(audit.detail.readReceiptHash,hash);assert.equal(audit.detail.surface,surface);assert.equal(audit.detail.route,route);assert.equal(audit.detail.status,status)
  assert.deepEqual(Object.keys(audit.detail).sort(),["errorCode","readReceiptHash","requestDigest","route","status","surface"])
}

test("actual signed retained reads preserve their original authority and append fresh surface custody", { skip: !database || !endpoint, timeout: 240_000 }, async t => {
  await withProductFixture(database!, endpoint!, async fixture => {
    const reader = await fixture.sign("reader", ["pilot:compute-read", "pilot:export", "pilot:agent-read", "pilot:state-read"])
    const writer = await fixture.sign("custodian", ["pilot:observation-retain", "pilot:compute", "pilot:state-write", "pilot:package-write", "pilot:package-govern"])
    const api = new PostgresComputeStore(process.env.PILOT_DATABASE_URL!)
    const reviewerStore = new PostgresComputeStore(process.env.PILOT_REVIEWER_DATABASE_URL!)
    const objects = new PilotObjectStore(loadObjectStoreConfig())
    try {
      await t.test("catalog UI/export reopens the original read; role and exact-input denials do not create allowed custody", async () => {
        const input = { surface: "ui", source: { kind: "catalog" } }
        const response = await fixture.invoke(readSurface, request("read", reader, input, "read-surface:ui"))
        const body = await checked(response.clone())
        assert.equal(body.authority, "DESCRIPTIVE_MANIFEST")
        assert.equal(body.executionAuthorized, false)
        assert.equal(response.headers.get("x-response-canonical-digest"), hashCanonical(body))
        const witness = await custody(fixture, response, "ui", "reader", "instrumentation-catalog-inspection")
        const withoutExport = await fixture.sign("reader", ["pilot:compute-read"]), exportOnly = await fixture.sign("reader", ["pilot:export"])
        const before = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='ALLOWED'")).rows[0].n)
        const denialsBefore = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='DENIED'")).rows[0].n)
        for (const [token, selected, purpose, expected] of [
          [withoutExport, { ...input, surface: "export" }, "read-surface:export", 403],
          [exportOnly, { ...input, surface: "export" }, "read-surface:export", 403],
          [reader, input, "instrumentation-catalog-inspection", 403],
          [reader, { ...input, cachedResponse: { cached: true } }, "read-surface:ui", 400],
          [reader, { ...input, sourceReadReceiptHash: witness.base.receipt_hash }, "read-surface:ui", 400],
          [reader, { surface: "object", source: { kind: "object", key: "tenants/tenant-b/private.json" } }, "read-surface:object", 400],
        ] as const) {
          const refused=await fixture.invoke(readSurface,request("read",token,selected,purpose))
          await checked(refused.clone(),expected);await denialCustody(fixture,refused,selected.surface,"reader",expected)
        }
        const missing = request("read", reader, input, "read-surface:ui"); missing.headers.delete("authorization")
        await checked(await fixture.invoke(readSurface, missing), 401)
        await checked(await fixture.invoke(readSurface, request("read", reader, input, "read-surface:ui", "tenant-b")), 403)
        const duplicate = request("read", reader, input, "read-surface:ui")
        const duplicateRequest = new Request(duplicate.url, { method: "POST", headers: duplicate.headers, body: '{"surface":"ui","surface":"export","source":{"kind":"catalog"}}' })
        const duplicated=await fixture.invoke(readSurface,duplicateRequest)
        await checked(duplicated.clone(),400);await denialCustody(fixture,duplicated,"api","reader",400)
        const oversized = new Request(duplicate.url, { method: "POST", headers: duplicate.headers, body: JSON.stringify({ ...input, ignored: "x".repeat(17_000) }) })
        const tooLarge=await fixture.invoke(readSurface,oversized)
        await checked(tooLarge.clone(),413);await denialCustody(fixture,tooLarge,"api","reader",413)
        for (const suffix of ["?surface=export", "?tenantId=tenant-b", "?source=catalog&source=compute"]) {
          const refused=await fixture.invoke(readSurface,request(`read${suffix}`,reader,input,"read-surface:ui"))
          await checked(refused.clone(),400);await denialCustody(fixture,refused,"ui","reader",400)
        }
        assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='ALLOWED'")).rows[0].n), before)
        assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='DENIED'")).rows[0].n), denialsBefore+11, "Each verified public refusal records once; anonymous and mismatched-tenant requests record nothing.")
        const exported = await fixture.invoke(readSurface, request("read", reader, { ...input, surface: "export" }, "read-surface:export"))
        await checked(exported.clone())
        assert.match(exported.headers.get("content-disposition") ?? "", /^attachment;/)
        await custody(fixture, exported, "export", "reader")

        // Runtime roles cannot replace immutable receipts or manufacture a
        // surface receipt without the fresh original capability witness.
        for (const sql of ["UPDATE scale_runtime.read_receipt SET result_count=0", "DELETE FROM scale_runtime.read_receipt", "SELECT * FROM scale_runtime.read_receipt"]) await assert.rejects(api.pool.query(sql), pgDenied)
        await assert.rejects(api.recordReadReceipt({ tenantId: "tenant-a", subject: "reader", surface: "ui", purpose: "read-surface:ui", resource: witness.base.resource, decision: "ALLOWED", resultDigest: witness.base.result_digest, resultCount: witness.base.result_count }), pgDenied)
      })

      await t.test("PostgreSQL projection binds subject, tenant, fresh API witness and surface; worker identities gain no read powers", async () => {
        const response = await fixture.invoke(readSurface, request("read", reader, { surface: "ui", source: { kind: "catalog" } }, "read-surface:ui"))
        await checked(response.clone())
        const { base, projected } = await custody(fixture, response, "ui", "reader")
        const input = { tenantId: "tenant-a", subject: "reader", sourceReadReceiptHash: base.receipt_hash, surface: "ui" as const }
        for (const candidate of [{ ...input, subject: "another-reader" }, { ...input, tenantId: "tenant-b" }, { ...input, surface: "dossier" as const }, { ...input, surface: "graph" as const }, { ...input, sourceReadReceiptHash: projected.receipt_hash }]) await assert.rejects(api.projectReadReceipt(candidate), pgDenied)
        const stale = await fixture.owner.recordReadReceipt({ tenantId: "tenant-a", subject: "reader", surface: "api", purpose: base.purpose, resource: base.resource, decision: "ALLOWED", resultDigest: base.result_digest, resultCount: base.result_count, at: new Date(Date.now() - 20_000) })
        const future = await fixture.owner.recordReadReceipt({ tenantId: "tenant-a", subject: "reader", surface: "api", purpose: base.purpose, resource: base.resource, decision: "ALLOWED", resultDigest: base.result_digest, resultCount: base.result_count, at: new Date(Date.now() + 20_000) })
        for (const witness of [stale, future]) await assert.rejects(api.projectReadReceipt({ ...input, sourceReadReceiptHash: witness.receiptHash }), pgDenied)
        await assert.rejects(reviewerStore.projectReadReceipt(input), pgDenied)
        const roles = ["pilot_worker_node", "pilot_worker_python", "pilot_worker_rust", "pilot_worker_julia", "pilot_publisher", "pilot_metrics"]
        for (const role of roles) {
          const url = new URL(process.env.PILOT_DATABASE_URL!); url.username = role
          const store = new PostgresComputeStore(url.href)
          try {
            assert.equal((await store.pool.query("SELECT session_user AS role")).rows[0].role, role)
            await assert.rejects(store.projectReadReceipt(input), pgDenied)
            await assert.rejects(store.pool.query("SELECT * FROM scale_runtime.read_receipt"), pgDenied)
          } finally { await store.close() }
        }
        const runtime = await fixture.owner.pool.query("SELECT rolname,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[])", [[...roles, "pilot_api", "pilot_reviewer"]])
        assert.equal(runtime.rows.length, 8)
        for (const role of runtime.rows) for (const key of ["rolsuper", "rolcreaterole", "rolcreatedb", "rolinherit", "rolbypassrls"]) assert.equal(role[key], false, `${role.rolname}.${key}`)
      })

      await t.test("retained worker outputs support object/graph reads only through exact existing result authorization", async () => {
        const graphJob = await runCompute("graph.import-graphify", "graph")
        for (const surface of ["object", "graph", "ui", "export"]) {
          const response = await fixture.invoke(readSurface, request("read", reader, { surface, source: { kind: "compute", jobId: graphJob.id, include: "result" } }, `read-surface:${surface}`))
          const body = await checked(response.clone())
          assert.equal(body.job.id, graphJob.id)
          assert.equal(body.result.admission, "UNADMITTED")
          assert.equal(body.result.value.contract, "graphify.import.receipt.v1")
          assert.equal(response.headers.get("x-result-digest"), graphJob.outputDigest)
          assert.equal(response.headers.get("x-response-canonical-digest"), hashCanonical(body))
          await custody(fixture, response, surface, "reader", "compute-result-inspection")
        }
        const noCompute = await fixture.sign("reader", ["pilot:export"])
        await checked(await fixture.invoke(readSurface, request("read", noCompute, { surface: "object", source: { kind: "compute", jobId: graphJob.id, include: "result" } }, "read-surface:object")), 403)
        const foreign = await fixture.sign("reader", ["pilot:compute-read"], "tenant-b")
        await checked(await fixture.invoke(readSurface, request("read", foreign, { surface: "object", source: { kind: "compute", jobId: graphJob.id, include: "result" } }, "read-surface:object", "tenant-b")), 404)
        const regularJob = await runCompute("acquisition.extract-usgs", "extract")
        const objectResponse = await fixture.invoke(readSurface, request("read", reader, { surface: "object", source: { kind: "compute", jobId: regularJob.id, include: "result" } }, "read-surface:object"))
        await checked(objectResponse.clone()); await custody(fixture, objectResponse, "object", "reader")
        await checked(await fixture.invoke(readSurface, request("read", reader, { surface: "graph", source: { kind: "compute", jobId: regularJob.id, include: "result" } }, "read-surface:graph")), 403)
        const status = await fixture.invoke(readSurface, request("read", reader, { surface: "ui", source: { kind: "compute", jobId: graphJob.id, include: "status" } }, "read-surface:ui"))
        const statusBody = await checked(status.clone())
        assert.equal(statusBody.result, undefined)
        assert.equal(status.headers.get("x-result-digest"), hashCanonical(statusBody), "Status custody binds its view, not the completed artifact digest.")
        await custody(fixture, status, "ui", "reader", "compute-status")
      })

      await t.test("temporal and twin UI reads preserve retained partiality, exact time cuts and projection digest semantics", async () => {
        const evidence = await retain(fixture, writer, { id: "surface-state-source", synthetic: true, partial: true, amount: null })
        const claim = await checked(await fixture.invoke(appendState, request("state", writer, { id: "surface-claim", entityId: "surface-shipment", predicate: "capacity", value: { partial: true, capacity: null, confirmed: 0 },
          valid: { from: "2026-10-26T00:00:00.000Z", to: null }, sourceEvidence: [{ observationId: evidence.observationId, observationDigest: evidence.observationDigest }], corrects: null, status: "ASSERTED" }, "state-claim-retention")), 201)
        const source = { kind: "state", entityId: "surface-shipment", validAt: "2026-10-27T00:00:00.000Z", knownAt: claim.claim.recordedAt }
        const response = await fixture.invoke(readSurface, request("read", reader, { surface: "ui", source }, "read-surface:ui"))
        const body = await checked(response.clone())
        assert.deepEqual(body.state.claims[0].value, { partial: true, capacity: null, confirmed: 0 })
        assert.equal(body.state.knownAt, source.knownAt)
        assert.equal(body.state.validAt, source.validAt)
        assert.equal(body.authoritative, false)
        await custody(fixture, response, "ui", "reader", "temporal-state-inspection")
        const earlier = { ...source, knownAt: new Date(Date.parse(source.knownAt) - 1).toISOString() }
        const earlierBody = await checked(await fixture.invoke(readSurface, request("read", reader, { surface: "ui", source: earlier }, "read-surface:ui")))
        assert.equal(earlierBody.state.claims.length, 0)
        const noState = await fixture.sign("reader", ["pilot:compute-read"])
        await checked(await fixture.invoke(readSurface, request("read", noState, { surface: "ui", source }, "read-surface:ui")), 403)

        const snapshot = buildWorldSnapshot()
        const projection = createTwinProjection({ tenantId: "tenant-a", projectionId: "surface-twin", sourceDigest: hashCanonical({ observations: [evidence.observationDigest] }), generatedAt: "2026-10-27T12:00:00.000Z", authority: "UNADMITTED", stateMode: "held-constant", spatialReference: snapshot.meta.spatialReference, snapshot,
          stateRecords: [...snapshot.nodes.map(entity => ({ entityId: entity.id, utilization: 0.4, congestion: 0.2, status: entity.status })), ...snapshot.routes.map(entity => ({ entityId: entity.id, utilization: entity.utilization, congestion: 0.2, status: entity.status })), ...snapshot.flows.map(entity => ({ entityId: entity.id, utilization: entity.intensity, congestion: 0.2, status: "active" as const }))],
        })
        await objects.putJson("tenant-a", "twin/projections/surface-twin.json", projection)
        const twinReader = await fixture.sign("twin-reader", ["pilot:twin-read"])
        const selected = { surface: "ui", source: { kind: "twin", projectionId: "surface-twin" } }
        const twinResponse = await fixture.invoke(readSurface, request("read", twinReader, selected, "read-surface:ui"))
        const twinBody = await checked(twinResponse.clone())
        assert.equal(twinBody.projectionDigest, projection.projectionDigest)
        assert.equal(twinBody.authority, "UNADMITTED")
        assert.equal(twinResponse.headers.get("x-result-digest"), projection.projectionDigest)
        assert.equal(twinResponse.headers.get("x-response-canonical-digest"), hashCanonical(twinBody))
        await custody(fixture, twinResponse, "ui", "twin-reader", "twin-inspection")
        await checked(await fixture.invoke(readSurface, request("read", reader, selected, "read-surface:ui")), 403)
      })

      await t.test("dossier reads retain package roles, exact reviews and recipient grants; revoked cached content cannot authorize a fresh export", async () => {
        const evidence = await retain(fixture, writer, { id: "surface-partial-source", synthetic: true, partial: true, amount: null })
        const rights = await retain(fixture, writer, { id: "surface-rights", synthetic: true, rights: "Local synthetic test only", authenticityEstablished: false })
        const draft = { id: "surface-dossier", version: "1", members: [{ id: "evidence", dependsOn: [], source: { kind: "observation", observationId: evidence.observationId, observationDigest: evidence.observationDigest } }] }
        await checked(await fixture.invoke(mutatePackages, request("packages", writer, { operation: "create", draft }, "package-management")), 201)
        const manifestSource = { kind: "package", mode: "manifest", packageId: draft.id, version: draft.version }
        const manifest = await fixture.invoke(readSurface, request("read", writer, { surface: "dossier", source: manifestSource }, "read-surface:dossier"))
        await checked(manifest.clone()); await custody(fixture, manifest, "dossier", "custodian", "package-management")
        const recipient = await fixture.sign("customer-1", ["pilot:package-read", "pilot:export"]), recipientNoExport = await fixture.sign("customer-1", ["pilot:package-read"])
        await checked(await fixture.invoke(readSurface, request("read", recipient, { surface: "dossier", source: manifestSource }, "read-surface:dossier")), 403)
        const grant = { id: "surface-grant", packageId: draft.id, version: draft.version, recipientId: "customer-1", purpose: "package-management", expiresAt: new Date(Date.now() + 600_000).toISOString(), evidence: { observationId: rights.observationId, observationDigest: rights.observationDigest } }
        const proposal = await checked(await fixture.invoke(mutatePackages, request("packages", writer, { operation: "propose-grant", draft: grant }, "package-management")), 201)
        const source = { kind: "package", mode: "delivery", grantId: grant.id, deliveryId: "surface-release", purpose: grant.purpose }
        await checked(await fixture.invoke(readSurface, request("read", recipient, { surface: "dossier", source }, "read-surface:dossier")), 403)
        const reviewer = await fixture.sign("reviewer", ["pilot:review", "pilot:export"])
        for (const kind of PILOT_APPROVALS) await checked(await fixture.invoke(reviewAction, request("review", reviewer, { actionDigest: proposal.action.actionDigest, kind, decision: "APPROVED", evidenceDigest: rights.observationDigest.slice(7), expiresAt: new Date(Date.now() + 300_000).toISOString() }, "review-action-status"), true), 201)
        const reviewerSource = { kind: "review", actionDigest: proposal.action.actionDigest }
        await checked(await fixture.invoke(readSurface, request("read", reviewer, { surface: "ui", source: reviewerSource }, "read-surface:ui")), 403)
        for (const suffix of ["?surface=export", "?actionDigest=other&actionDigest=again"]) await checked(await fixture.invoke(reviewSurface, request(`review/read${suffix}`, reviewer, { surface: "ui", source: reviewerSource }, "read-surface:ui"), true), 400)
        const reviewResponse = await fixture.invoke(reviewSurface, request("review/read", reviewer, { surface: "ui", source: reviewerSource }, "read-surface:ui"), true)
        const reviewBody = await checked(reviewResponse.clone())
        assert.equal(reviewBody.ready, true)
        await custody(fixture, reviewResponse, "ui", "reviewer", "review-action-status")
        await checked(await fixture.invoke(reviewSurface, request("review/read", reviewer, { surface: "ui", source: { kind: "catalog" } }, "read-surface:ui"), true), 403)
        const released = await fixture.invoke(readSurface, request("read", recipientNoExport, { surface: "dossier", source }, "read-surface:dossier"))
        const cached = await checked(released.clone())
        assert.equal(cached.bundle.artifacts[0].value.observation.partial, true)
        assert.equal(cached.bundle.artifacts[0].value.observation.amount, null)
        await custody(fixture, released, "dossier", "customer-1", grant.purpose)
        await checked(await fixture.invoke(readSurface, request("read", recipientNoExport, { surface: "export", source }, "read-surface:export")), 403)
        const exported = await fixture.invoke(readSurface, request("read", recipient, { surface: "export", source }, "read-surface:export"))
        await checked(exported.clone()); const { base } = await custody(fixture, exported, "export", "customer-1", grant.purpose)
        const wrong = await fixture.sign("customer-2", ["pilot:package-read", "pilot:export"])
        await checked(await fixture.invoke(readSurface, request("read", wrong, { surface: "export", source }, "read-surface:export")), 403)
        await checked(await fixture.invoke(readSurface, request("read", recipient, { surface: "export", source: { ...source, purpose: "wrong-purpose" } }, "read-surface:export")), 403)
        await checked(await fixture.invoke(mutatePackages, request("packages", writer, { operation: "revoke-grant", grantId: grant.id, reason: "Synthetic permission revoked." }, "package-management")), 201)
        const count = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE surface='export' AND decision='ALLOWED'")).rows[0].n)
        const denied=await fixture.invoke(readSurface,request("read",recipient,{surface:"export",source},"read-surface:export"))
        await checked(denied.clone(),403);await denialCustody(fixture,denied,"export","customer-1",403)
        await checked(await fixture.invoke(readSurface, request("read", recipient, { surface: "export", source, cachedResponse: cached }, "read-surface:export")), 400)
        await checked(await fixture.invoke(readSurface, request("read", recipient, { surface: "export", source, sourceReadReceiptHash: base.receipt_hash }, "read-surface:export")), 400)
        assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE surface='export' AND decision='ALLOWED'")).rows[0].n), count)
        // The private database helper can still describe an already allowed
        // <10s historical delivery. That metadata is provenance, not a grant or
        // payload. Public callers cannot substitute it for the fresh GET above.
        const historical = await api.projectReadReceipt({ tenantId: "tenant-a", subject: "customer-1", sourceReadReceiptHash: base.receipt_hash, surface: "export" })
        assert.equal(historical.sourceReadReceiptHash, base.receipt_hash)
        assert.equal(historical.resource, base.resource)
        assert.equal(historical.resultDigest, base.result_digest)
        assert.equal("bundle" in historical, false)
        assert.equal("value" in historical, false)
        // This verifies actual local encrypted storage and declared retention
        // metadata. It does not claim externally enforced Cloudflare bucket lock.
        const config = loadObjectStoreConfig(), raw = new S3Client({ endpoint: config.endpoint, region: config.region, forcePathStyle: true, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } })
        try {
          const stored = await raw.send(new GetObjectCommand({ Bucket: fixture.bucket, Key: tenantKey("tenant-a", evidence.objectKey) }))
          assert.equal(stored.Metadata?.encryption, "aes-256-gcm")
          assert.equal(stored.Metadata?.["retention-mode"], "bucket-lock")
          assert.equal(stored.Metadata?.["retention-policy"], "synthetic-product-retention")
          assert.ok(Date.parse(stored.Metadata?.["retain-until"] ?? "") > Date.now())
          const ciphertext = Buffer.from(await stored.Body!.transformToByteArray())
          assert.equal(ciphertext.subarray(0, 8).toString(), "IDPOBJ01")
          assert.equal(ciphertext.includes(Buffer.from("surface-partial-source")), false)
          assert.equal((await objects.getJson<{ observation: { amount: null } }>("tenant-a", evidence.objectKey)).observation.amount, null)
          await assert.rejects(new PilotObjectStore({ ...config, encryptionKey: Buffer.alloc(32) }).getJson("tenant-a", evidence.objectKey), (error: unknown) => !!error && typeof error === "object" && "code" in error && error.code === "object-integrity")
        } finally { raw.destroy() }
      })

      await t.test("read-only MCP negotiates its fixed profile and uses the same resource roles and custody without execution or releases", async () => {
        const call = (token: string, body: unknown, purpose = "read-surface:mcp", version = MCP_PROTOCOL_VERSION) => fixture.invoke(mcp, request("mcp", token, body, purpose, "tenant-a", { "mcp-protocol-version": version }))
        const initialized = await checked(await call(reader, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "local-test", version: "1" } } }))
        assert.equal(initialized.result.protocolVersion, MCP_PROTOCOL_VERSION)
        const notification = await call(reader, { jsonrpc: "2.0", method: "notifications/initialized" })
        assert.equal(notification.status, 202)
        const readsBeforeNotifications = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt")).rows[0].n)
        for (const payload of [
          { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: "unknown", reason: "Synthetic cancellation" } },
          { jsonrpc: "2.0", method: "notifications/unknown", params: {} },
          { jsonrpc: "2.0", method: "tools/call", params: { name: "inspect_retained", arguments: { source: { kind: "catalog" } } } },
        ]) {
          const ignored = await call(reader, payload)
          assert.equal(ignored.status, 202)
          assert.equal(await ignored.text(), "")
          assert.equal(ignored.headers.get("x-read-receipt-hash"), null)
        }
        assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt")).rows[0].n), readsBeforeNotifications, "Notification messages never execute a read tool or append read custody.")
        const listed = await checked(await call(reader, { jsonrpc: "2.0", id: "list", method: "tools/list" }))
        assert.deepEqual(listed.result.tools.map((item: { name: string }) => item.name), ["inspect_retained"])
        assert.equal(listed.result.tools[0].annotations.readOnlyHint, true)
        const args = { jsonrpc: "2.0", id: "catalog", method: "tools/call", params: { name: "inspect_retained", arguments: { source: { kind: "catalog" } } } }
        for (const suffix of ["?tool=execute", "?tenantId=tenant-b", "?source=one&source=two"]) await checked(await fixture.invoke(mcp, request(`mcp${suffix}`, reader, args, "read-surface:mcp", "tenant-a", { "mcp-protocol-version": MCP_PROTOCOL_VERSION })), 400)
        for (const [wire, expected] of [["{", -32700], ["[]", -32600]] as const) {
          const original = request("mcp", reader, args, "read-surface:mcp", "tenant-a", { "mcp-protocol-version": MCP_PROTOCOL_VERSION })
          const malformed = new Request(original.url, { method: "POST", headers: original.headers, body: wire })
          const refused = await checked(await fixture.invoke(mcp, malformed), 400)
          assert.equal(refused.jsonrpc, "2.0")
          assert.equal(refused.id, null)
          assert.equal(refused.error.code, expected)
        }
        const invoked = await call(reader, args), inspection = await checked(invoked.clone())
        assert.equal(inspection.result.isError, false)
        assert.equal(inspection.result.structuredContent.authority, "DESCRIPTIVE_MANIFEST")
        assert.equal(invoked.headers.get("mcp-protocol-version"), MCP_PROTOCOL_VERSION)
        assert.equal(invoked.headers.get("x-response-canonical-digest"), hashCanonical(inspection))
        assert.equal(invoked.headers.get("content-disposition"), null)
        await custody(fixture, invoked, "mcp", "reader", "instrumentation-catalog-inspection")
        const noAgent = await fixture.sign("reader", ["pilot:compute-read"]), agentOnly = await fixture.sign("agent", ["pilot:agent-read"])
        await checked(await call(noAgent, args), 403)
        const resourceRefusal=await call(agentOnly,args),rejected=await checked(resourceRefusal.clone());assert.equal(rejected.result.isError,true)
        await denialCustody(fixture,resourceRefusal,"mcp","agent",403,"mcp")
        await checked(await call(reader, args, "instrumentation-catalog-inspection"), 403)
        await checked(await call(reader, args, "read-surface:mcp", "2024-11-05"), 400)
        const anonymous = request("mcp", reader, args, "read-surface:mcp"); anonymous.headers.delete("authorization")
        const noIdentity = await fixture.invoke(mcp, anonymous)
        await checked(noIdentity, 401); assert.match(noIdentity.headers.get("www-authenticate") ?? "", /^Bearer /)
        const before = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.compute_job")).rows[0].n)
        for (const payload of [
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "execute", arguments: { contractId: "anything" } } },
          { jsonrpc: "2.0", id: 3, method: "execute", params: {} },
          { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "inspect_retained", arguments: { source: { kind: "package", mode: "delivery", grantId: "surface-grant", deliveryId: "agent-release", purpose: "package-management" } } } },
        ]) assert.ok((await checked(await call(reader, payload))).error)
        const cursor = await checked(await call(reader, { jsonrpc: "2.0", id: 5, method: "tools/list", params: { cursor: "unbounded" } }), 400)
        assert.equal(cursor.error.code, -32602)
        assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.compute_job")).rows[0].n), before)
        assert.equal((await fixture.owner.pool.query("SELECT 1 FROM scale_runtime.product_delivery WHERE delivery_id='agent-release'")).rowCount, 0)
      })
    } finally { await api.close(); await reviewerStore.close() }

    async function runCompute(transformationId: string, suffix: string) {
      const item = operationsRehearsalCases().find(entry => entry.transformationId === transformationId)!
      assert.ok(item)
      const payload: Record<string, unknown> = { ...(item.payload as Record<string, unknown>), tenantId: "tenant-a" }
      const sources = []
      for (const id of payload.inputObservationIds as string[]) sources.push(await retain(fixture, writer, { id, synthetic: true, partial: true, amount: null, ...(payload.rawDocumentJson ? { rawDocumentJson: payload.rawDocumentJson } : {}) }))
      const original = scalingTransformationCatalog(process.cwd()).find(entry => entry.id === transformationId)!
      // Synthetic image identity exercises the lease/result protocol. This
      // isolated local Node run is not immutable-container qualification.
      const spec = (await fixture.owner.registerTransformation({ ...original, deployment: "immutable-image", imageDigest: `sha256:${"8".repeat(64)}` })).spec
      await fixture.owner.replaceWorkerContractBindings([spec])
      const registry = new TransformationRegistry(); registry.register(spec)
      const retainedRequest = await retain(fixture, writer, createOperationsRequestObservation(`surface-request-${suffix}`, "tenant-a", payload))
      const submitted = await checked(await fixture.invoke(submitCompute, request("compute", writer, { contractId: spec.id, contractVersion: spec.version, idempotencyKey: `surface-${suffix}`, payload,
        sourceEvidence: sources.map(source => ({ observationId: source.observationId, observationDigest: source.observationDigest })), requestEvidence: { observationId: retainedRequest.observationId, observationDigest: retainedRequest.observationDigest } }, "compute-submission")), 202)
      const workerId = `pilot-worker-node:surface-${suffix}`
      const worker = new ComputeWorker({ lease: () => fixture.worker.lease(workerId, { runtime: "node", transformations: [spec], leaseMs: 30_000 }),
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
      return fixture.owner.tenantJob("tenant-a", submitted.job.id)
    }
  })
})
