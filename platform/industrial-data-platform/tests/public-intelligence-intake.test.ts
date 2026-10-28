import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import test from "node:test"
import { POST as retain, GET as inspectObservation } from "../src/app/api/pilot/observations/route"
import { GET as inspectCatalog } from "../src/app/api/pilot/instruments/route"
import { sha256 } from "../src/foundation/canonical"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { withProductFixture } from "./product-test-fixture"

const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = process.env.ORPHIC_PUBLIC_SOURCE_INTEGRATION_TEST === "true" && !!database && !!endpoint

test("public-source draft uses authenticated encrypted retention and governed reads without granting source authority", { skip: !enabled }, async () => {
  const draft = process.env.ORPHIC_PUBLIC_SOURCE_DRAFT
    ? JSON.parse(fs.readFileSync(process.env.ORPHIC_PUBLIC_SOURCE_DRAFT, "utf8"))
    : JSON.parse(execFileSync("python3", ["-c", "from python.public_source_capture import prepare_capture; import json; print(json.dumps(prepare_capture('tenant-a',b'[[\"time_tag\",\"Kp\",\"a_running\",\"station_count\"],[\"2026-10-28T00:00:00\",0,null,0]]','2026-10-28T12:00:00.000Z')))"], { encoding: "utf8" }))
  assert.equal(draft.sourceId, "noaa.swpc.planetary-kp")
  const observation = draft.retentionRequest.observation
  assert.equal(observation.tenantId, "tenant-a")
  assert.equal(observation.rawUtf8Digest, `sha256:${sha256(Buffer.from(observation.rawDocumentJson, "utf8"))}`)
  await withProductFixture(database!, endpoint!, async f => {
    const token = await f.sign("source-operator", ["pilot:observation-retain", "pilot:observation-read", "pilot:compute-read"])
    const headers = { authorization: `Bearer ${token}`, "x-tenant-id": "tenant-a", "content-type": "application/json" }
    const response = await f.invoke(retain, new Request("http://local.test/api/pilot/observations", { method: "POST", headers, body: JSON.stringify(draft.retentionRequest) }))
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()))
    const receipt = await response.json()
    assert.equal(receipt.standing, "UNADMITTED")
    assert.equal(receipt.authoritative, false)
    assert.match(receipt.auditEventHash, /^[a-f0-9]{64}$/)
    const duplicate = await f.invoke(retain, new Request("http://local.test/api/pilot/observations", { method: "POST", headers, body: JSON.stringify(draft.retentionRequest) }))
    assert.equal(duplicate.status, 200)
    assert.equal((await duplicate.json()).observationDigest, receipt.observationDigest)
    const query = new URLSearchParams({ observationId: receipt.observationId, observationDigest: receipt.observationDigest })
    const read = await f.invoke(inspectObservation, new Request(`http://local.test/api/pilot/observations?${query}`, { headers: { ...headers, "x-read-purpose": "observation-inspection" } }))
    assert.equal(read.status, 200)
    assert.ok(read.headers.get("x-read-receipt-hash"))
    assert.deepEqual((await read.json()).observation, observation)
    const foreign = await f.sign("foreign-source-reader", ["pilot:observation-read"], "tenant-b")
    const deniedRead = await f.invoke(inspectObservation, new Request(`http://local.test/api/pilot/observations?${query}`, { headers: { authorization: `Bearer ${foreign}`, "x-tenant-id": "tenant-b", "x-read-purpose": "observation-inspection" } }))
    assert.ok([403, 404].includes(deniedRead.status))
    const reader = await f.sign("read-only-source-operator", ["pilot:compute-read"])
    const deniedWrite = await f.invoke(retain, new Request("http://local.test/api/pilot/observations", { method: "POST", headers: { ...headers, authorization: `Bearer ${reader}` }, body: JSON.stringify(draft.retentionRequest) }))
    assert.equal(deniedWrite.status, 403)
    const catalog = await f.invoke(inspectCatalog, new Request("http://local.test/api/pilot/instruments", { headers: { ...headers, "x-read-purpose": "instrumentation-catalog-inspection" } }))
    assert.equal(catalog.status, 200)
    const body = await catalog.json()
    assert.equal(body.transformations.length, scalingTransformationCatalog(process.cwd()).length)
    assert.ok(body.transformations.some((t: { id: string }) => t.id === "evidence.source-corroboration"))
    assert.equal(body.publicIntelligenceSources.sources.length, 26)
    assert.equal(body.publicIntelligenceSources.accountCreationAuthorized, false)
    assert.ok(catalog.headers.get("x-read-receipt-hash"))
  })
})
