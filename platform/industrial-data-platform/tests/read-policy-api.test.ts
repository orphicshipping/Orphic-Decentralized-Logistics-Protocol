import assert from "node:assert/strict"
import test from "node:test"
import { GET as compute } from "../src/app/api/pilot/compute/route"
import { GET as instruments } from "../src/app/api/pilot/instruments/route"
import { GET as twin } from "../src/app/api/pilot/twin/route"
import { GET as review } from "../src/app/api/pilot/review/route"
import { POST as shadow } from "../src/app/api/pilot/shadow/route"
import { hashCanonical } from "../src/foundation/canonical"
import { withProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
test("actual OIDC reads refuse ambiguous scope/purpose before custody and reviewer headers bind the returned status", { skip: !database || !endpoint, timeout: 120_000 }, async () => {
  await withProductFixture(database!, endpoint!, async fixture => {
    const reader = await fixture.sign("reader", ["pilot:compute-read", "pilot:twin-read"]), reviewer = await fixture.sign("reviewer", ["pilot:review"])
    const request = (route: string, token: string, purpose?: string) => new Request(`http://local.test/api/pilot/${route}`, { headers: { authorization: `Bearer ${token}`, "x-tenant-id": "tenant-a", ...(purpose ? { "x-read-purpose": purpose } : {}) } })
    const before = Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt")).rows[0].n)
    for (const purpose of [undefined, "compute-status", "review-action-status:export"]) {
      const response = await fixture.invoke(review, request(`review?actionDigest=${"a".repeat(64)}`, reviewer, purpose), true)
      assert.equal(response.status, 403, JSON.stringify(await response.json()))
    }
    for (const [handler, route, token, purpose, reviewerRoute] of [
      [review, `review?actionDigest=${"a".repeat(64)}&actionDigest=${"b".repeat(64)}`, reviewer, "review-action-status", true],
      [review, `review?actionDigest=${"a".repeat(64)}&at=2030`, reviewer, "review-action-status", true],
      [compute, "compute?jobId=one&jobId=two", reader, "compute-status", false],
      [compute, "compute?jobId=one&include=status&include=result", reader, "compute-status", false],
      [twin, "twin?projectionId=one&projectionId=two", reader, "twin-inspection", false],
      [twin, "twin?projectionId=one&tenantId=tenant-b", reader, "twin-inspection", false],
      [instruments, "instruments?scope=other", reader, "instrumentation-catalog-inspection", false],
    ] as const) {
      const response = await fixture.invoke(handler, request(route, token, purpose), reviewerRoute)
      assert.equal(response.status, 400, JSON.stringify(await response.json()))
    }
    assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt")).rows[0].n), before)
    const digest = "9".repeat(64)
    await fixture.owner.recordActionProposal({ tenantId: "tenant-a", actionDigest: digest, actionType: "shadow.evaluate", resource: "shadow/read-scope", scope: "corridor:huron-south/commodity:PE-HD-4360", purpose: "evaluate-held-shadow-opportunity", inputDigest: "8".repeat(64), requestedBy: "operator", payload: { operationalDecision: "HELD" } })
    const response = await fixture.invoke(review, request(`review?actionDigest=${digest}`, reviewer, "review-action-status"), true)
    assert.equal(response.status, 200)
    const { readReceipt, ...status } = await response.json()
    assert.equal(response.headers.get("x-read-receipt-hash"), readReceipt.receiptHash)
    assert.equal(response.headers.get("x-result-digest"), hashCanonical(status))
    const vary = new Set(response.headers.get("vary")?.toLowerCase().split(",").map(value=>value.trim()))
    for (const field of ["authorization","x-tenant-id","x-read-purpose"]) assert.ok(vary.has(field))
    assert.equal(response.headers.get("cache-control"), "no-store")
    const operator = await fixture.sign("ordinary-operator", ["pilot:shadow"])
    const evaluated = await fixture.invoke(shadow, new Request("http://local.test/api/pilot/shadow", {
      method: "POST", headers: { authorization: `Bearer ${operator}`, "x-tenant-id": "tenant-a", "content-type": "application/json" },
      body: JSON.stringify({ runId: "read-boundary-shadow", sourceObservationIds: ["synthetic-partial"], candidateMarginUsd: null }),
    }))
    assert.equal(evaluated.status, 200, JSON.stringify(await evaluated.clone().json()))
    assert.equal((await evaluated.json()).operationalDecision, "HELD")
    const audit = await fixture.owner.pool.query("SELECT actor_id,service_id FROM scale_runtime.audit_log WHERE action='shadow.evaluate' AND resource='read-boundary-shadow'")
    assert.deepEqual(audit.rows, [{ actor_id: "ordinary-operator", service_id: "pilot-api" }], "The server identity belongs to the configured service; the signed user remains its actor.")
  })
})
