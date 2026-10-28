import assert from "node:assert/strict"
import { mkdtemp, chmod, writeFile, symlink, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createServer } from "node:http"
import { FoundationError } from "../src/foundation/canonical"
import test from "node:test"
import type { AcquisitionRunView } from "../src/pilot/acquisition-broker"
import type { AcquisitionPageInput } from "../src/pilot/acquisition-control"
import { acquisitionPlanBindingDigest } from "../src/pilot/acquisition-plans"
import { acquisitionControlDigest, acquisitionRetryDelay, prepareAcquisitionPage, requireAcquisitionController, validateAcquisitionControl, type AcquisitionPlanControl } from "../src/pilot/acquisition-control"
import { AcquisitionController, AcquisitionHttpError, fetchSyntheticAcquisitionPage, loadAcquisitionControllerConfig, readAcquisitionToken } from "../src/pilot/acquisition-controller"
import { startAcquisitionFixture } from "../src/pilot/acquisition-fixture"

export function localAcquisitionControl(enabled = false): AcquisitionPlanControl {
  return { contract: "pilot.acquisition-plan-control.v1", controllerServiceId: "acquisition-controller", bounds: { maxPages: 4, maxItems: 8, maxBytes: 65536, maxDurationMs: 120000, maxAttempts: 3 },
    plan: { planId: "synthetic-huron-usgs", enabled, sourceEnabled: true, mode: "incremental", intervalSeconds: 1,
      source: { sourceId: "synthetic-usgs", adapterId: "synthetic.usgs-pages.v1", adapterVersion: "1", configurationDigest: `sha256:${"a".repeat(64)}`, parameters: { portfolio: "synthetic-huron-usgs" } },
      cursorPolicy: { kind: "opaque", parameterName: "cursor", lookbackSeconds: 0 }, sourceObservationIds: ["synthetic-plan-evidence"] },
    sourceEvidence: [{ observationId: "synthetic-plan-evidence", observationDigest: `sha256:${"b".repeat(64)}` }] }
}
export const localPage = (index = 0, nextPageToken: string | null = null) => ({ index, requestToken: index ? "next" : null, nextPageToken, listingId: "listing-1", documentJson: '{\r\n"type":"FeatureCollection","features":[{"type":"Feature","id":"zero-null","properties":{"mag":0,"place":null},"geometry":null}]}', itemCount: 1, nextPosition: "opaque-position-2", positionRelation: "ADVANCE" as const })
const config = { api: "http://127.0.0.1:1/api/pilot/acquisition", tokenFile: "/tmp/unused", tenantId: "tenant-test", planId: "synthetic-huron-usgs", syntheticSource: "http://127.0.0.1:2/acquisition/pages", local: true, pollMs: 1000 }
function testRun(control=localAcquisitionControl(true)): AcquisitionRunView {
  const lease = { runId: "run-1", revision: 2, attempt: 1, leaseToken: "a".repeat(64) }
  return { claimed: true, bindingDigest: `sha256:${"a".repeat(64)}`, baseCheckpoint: null, control, lease,
    run: { ...lease, state: "leased", deadlineAt: "2026-10-28T00:00:00.000Z", previousPosition: null, baseSequence: 0, baseDigest: null }, pages: [] }
}
function pageRecord(control: AcquisitionPlanControl, page: AcquisitionPageInput) {
  return { manifest: prepareAcquisitionPage(config.tenantId,control,page).manifest,
    capture: { jobId: "job-1", source: { observationId: "source-1", observationDigest: `sha256:${"a".repeat(64)}` }, request: { observationId: "request-1", observationDigest: `sha256:${"b".repeat(64)}` } } }
}


test("control revisions include enablement and interval without changing the existing acquired stream", () => {
  const initial = localAcquisitionControl(), enabled = localAcquisitionControl(true)
  assert.equal(acquisitionPlanBindingDigest(initial.plan), acquisitionPlanBindingDigest(enabled.plan))
  assert.notEqual(acquisitionControlDigest(initial), acquisitionControlDigest(enabled))
  enabled.plan.intervalSeconds = 2
  assert.equal(acquisitionPlanBindingDigest(initial.plan), acquisitionPlanBindingDigest(enabled.plan))
  assert.notEqual(acquisitionControlDigest(initial), acquisitionControlDigest(enabled))
  assert.deepEqual(validateAcquisitionControl(initial), initial)
})
test("unsupported adapter, arbitrary URL parameters, over-budget controls and unmatched evidence refuse", () => {
  for (const mutate of [
    (v: AcquisitionPlanControl) => { v.plan.source.adapterId = "external-plugin" },
    (v: AcquisitionPlanControl) => { v.plan.source.parameters.portfolio = "uninstalled-portfolio" },
    (v: AcquisitionPlanControl) => { v.plan.source.parameters.url = "http://169.254.169.254" },
    (v: AcquisitionPlanControl) => { v.bounds.maxPages = 17 },
    (v: AcquisitionPlanControl) => { v.sourceEvidence[0]!.observationId = "foreign" },
  ]) { const v = localAcquisitionControl(); mutate(v); assert.throws(() => validateAcquisitionControl(v)) }
})
test("page custody preserves exact CRLF, zero and null and derives attempt-independent identities", () => {
  const v = localAcquisitionControl(), page = localPage()
  const first = prepareAcquisitionPage(config.tenantId, v, page), second = prepareAcquisitionPage(config.tenantId, v, structuredClone(page))
  assert.deepEqual(first, second); assert.equal(first.prepared.sourceObservation.rawDocumentJson, page.documentJson)
  assert.equal(JSON.parse(page.documentJson).features[0].properties.mag, 0); assert.equal(JSON.parse(page.documentJson).features[0].properties.place, null)
  assert.notEqual(prepareAcquisitionPage(config.tenantId, v, { ...page, documentJson: page.documentJson.replace('"mag":0', '"mag":1') }).manifest.capture.idempotencyKey, first.manifest.capture.idempotencyKey)
  assert.throws(() => prepareAcquisitionPage(config.tenantId, v, { ...page, itemCount: 2 }))
  assert.throws(() => prepareAcquisitionPage(config.tenantId, v, { ...page, requestToken: "same", nextPageToken: "same" }))
})
test("only matching signed controller plan scope can operate a lease", () => {
  const principal = { subject: "controller", tenantId: config.tenantId, roles: ["pilot:acquisition-run"], assurance: "oidc-verified" as const, serviceId: "acquisition-controller", acquisitionPlanId: config.planId }
  assert.equal(requireAcquisitionController(principal, config.planId), "acquisition-controller")
  assert.throws(() => requireAcquisitionController({ ...principal, acquisitionPlanId: "foreign" }, config.planId))
  assert.throws(() => requireAcquisitionController({ ...principal, serviceId: null }, config.planId))
})
test("controller configuration cannot enable external HTTP source URLs or inject endpoint query/path credentials", () => {
  const env = { NODE_ENV: "test" as const, PILOT_LOCAL_REHEARSAL: "true", PILOT_ACQUISITION_SYNTHETIC: "true", PILOT_ACQUISITION_API: config.api, PILOT_ACQUISITION_SYNTHETIC_URL: config.syntheticSource, PILOT_ACQUISITION_TOKEN_FILE: config.tokenFile, PILOT_ACQUISITION_PLAN_ID: config.planId, PILOT_TENANT_ID: config.tenantId }
  assert.deepEqual(loadAcquisitionControllerConfig(env), config)
  assert.equal(loadAcquisitionControllerConfig({...env,PILOT_ACQUISITION_API:"http://app:4317/api/pilot/acquisition"}).api,"http://app:4317/api/pilot/acquisition")
  for (const extra of [ { PILOT_LOCAL_REHEARSAL: "false" }, { PILOT_ACQUISITION_SYNTHETIC_URL: "http://169.254.169.254/acquisition/pages" }, { PILOT_ACQUISITION_API: config.api + "?url=foreign" }, { PILOT_ACQUISITION_API: "http://other:3000/api/pilot/acquisition" }, { PILOT_ACQUISITION_API: "http://app:3000/api/pilot/acquisition" }, { PILOT_ACQUISITION_API: "http://app:3001/api/pilot/acquisition" }, { PILOT_ACQUISITION_API: "https://user:pass@example.test/api/pilot/acquisition" } ]) assert.throws(() => loadAcquisitionControllerConfig({ ...env, ...extra }))
})
test("dedicated token file rotates, refuses links, unsafe modes and malformed/non-UTF8 bytes", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "orphic-acq-token-")), file = path.join(directory, "token")
  try {
    await writeFile(file, "aaa.bbb.ccc\n", { mode: 0o600 }); assert.equal(await readAcquisitionToken(file), "aaa.bbb.ccc")
    await writeFile(file, "ddd.eee.fff\n"); assert.equal(await readAcquisitionToken(file), "ddd.eee.fff")
    const link = path.join(directory, "link"); await symlink(file, link); await assert.rejects(readAcquisitionToken(link))
    await chmod(file, 0o666); await assert.rejects(readAcquisitionToken(file)); await chmod(file, 0o600)
    await writeFile(file, Buffer.from([0xff, 0x2e, 0x61, 0x2e, 0x62])); await assert.rejects(readAcquisitionToken(file))
  } finally { await rm(directory, { recursive: true, force: true }) }
})
test("controller resumes captured pages without refetch and completes after actual collaborator confirmation", async () => {
  const lease = { runId: "run-1", revision: 2, attempt: 1, leaseToken: "a".repeat(64) }
  const value = testRun(); value.lease = lease
  const calls: string[] = [], fetched: number[] = []; let pendingOnce = true
  const controller = new AcquisitionController(config, { sleep: async () => {}, fetchPage: async (_run, index) => { fetched.push(index); return index ? localPage(1, null) : localPage(0, "next") }, call: async request => {
    const op = String(request.operation); calls.push(op)
    if (op === "page") { const page = request.page as ReturnType<typeof localPage>; value.pages.push({ index: page.index, stage: "CAPTURED", body: pageRecord(value.control,page) }) }
    if (op === "confirm") { if (pendingOnce) { pendingOnce = false; return { pending: true } } const page = value.pages.find(p => p.index === request.index && p.stage === "CAPTURED"); assert.ok(page); value.pages.push({ ...page, stage: "VERIFIED" }) }
    if(op==="complete"){value.run.state="succeeded";value.lease=null}
    return structuredClone(value) as unknown as Record<string, unknown>
  } })
  assert.deepEqual(await controller.runOnce(new AbortController().signal), { state: "succeeded", runId: "run-1" })
  assert.deepEqual(fetched, [0, 1]); assert.equal(calls.filter(op => op === "page").length, 2); assert.equal(calls.filter(op => op === "complete").length, 1)
})
test("budget exhaustion preserves head by reporting PARTIAL, and rate limiting records bounded retry without refetch", async () => {
  for (const rateLimited of [false, true]) {
    const control = localAcquisitionControl(true); control.bounds.maxPages = 1
    const manifest = prepareAcquisitionPage(config.tenantId, control, localPage(0, "next")).manifest
    const run = testRun(control); run.pages = rateLimited ? [] : [{ index: 0, stage: "CAPTURED", body: { ...pageRecord(control,localPage(0,"next")),manifest } }, { index: 0, stage: "VERIFIED", body: { ...pageRecord(control,localPage(0,"next")),manifest } }]
    const failures: Record<string,unknown>[] = []; let fetches = 0
    const controller = new AcquisitionController(config, { call: async request => { if (request.operation === "fail") { failures.push(request); run.run.state=rateLimited?"retry":"partial";run.lease=null } return structuredClone(run) as unknown as Record<string,unknown> }, fetchPage: async () => { fetches++; throw new AcquisitionHttpError(429, "source-rate-limit", 99999) } })
    const result = await controller.runOnce(new AbortController().signal)
    assert.equal(result.state, rateLimited ? "retry" : "partial"); assert.equal(failures.length, 1); assert.equal(fetches, rateLimited ? 1 : 0)
    assert.equal(failures[0].retryable, rateLimited); assert.ok(Number(failures[0].delayMs) >= 1000 && Number(failures[0].delayMs) <= 30000)
  }
  assert.equal(acquisitionRetryDelay(5, 99999), 30000)
})
test("owned loopback source supplies deterministic bounded USGS pages through actual HTTP", async () => {
  const fixture = await startAcquisitionFixture(0)
  try {
    const first = await (await fetch(fixture.endpoint + "?portfolio=synthetic-huron-usgs&page=0")).json() as {page:AcquisitionPageInput}
    assert.equal(first.page.index, 0); assert.ok(first.page.documentJson.includes("\r\n")); assert.equal(first.page.nextPageToken, "synthetic-page-2")
    const second = await (await fetch(fixture.endpoint + "?portfolio=synthetic-huron-usgs&page=1&pageToken=synthetic-page-2")).json() as {page:AcquisitionPageInput}
    assert.equal(second.page.nextPageToken, null); assert.equal(first.page.listingId, second.page.listingId)
    assert.equal((await fetch(fixture.endpoint + "?portfolio=foreign&page=0")).status, 400)
  } finally { await fixture.close() }
})


test("actual HTTP retry classification keeps429/5xx transient even with HTML, but malformed successful UTF8/JSON is a permanent source rejection",async()=>{
  let status=500,contentType="text/html",body=Buffer.from("temporary upstream failure")
  const server=createServer((request,response)=>{assert.equal(request.headers.authorization,undefined);response.writeHead(status,{"content-type":contentType,"retry-after":"99999"}).end(body)})
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));const address=server.address();assert.ok(address&&typeof address!=="string")
  const cfg={...config,syntheticSource:`http://127.0.0.1:${address.port}/acquisition/pages`}
  try {
    for(const value of [429,500]){status=value;await assert.rejects(fetchSyntheticAcquisitionPage(cfg,testRun(),0,null,new AbortController().signal),(error:unknown)=>error instanceof AcquisitionHttpError&&error.status===value&&error.retryAfterSeconds===30)}
    status=200;contentType="application/json"
    for(const bytes of [Buffer.from([0xff]),Buffer.from("{"),Buffer.from("[]")]){body=bytes;await assert.rejects(fetchSyntheticAcquisitionPage(cfg,testRun(),0,null,new AbortController().signal),(error:unknown)=>error instanceof FoundationError&&error.http===409)}
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
})

test("controller reports the broker's terminal dead-letter state instead of claiming a further retry after its attempt budget",async()=>{
  const run=testRun();run.lease!.attempt=3;run.run.attempt=3
  const controller=new AcquisitionController(config,{fetchPage:async()=>{throw new AcquisitionHttpError(500,"source-unavailable",null)},call:async request=>{
    if(request.operation==="fail"){run.run.state="dead-letter";run.lease=null}
    return structuredClone(run) as unknown as Record<string,unknown>
  }})
  assert.equal((await controller.runOnce(new AbortController().signal)).state,"failed")
})


test("a successful HTTP completion reply cannot report success for the wrong run or a still-leased run",async()=>{
  for(const wrongId of [false,true]){
    const run=testRun(),manifest=prepareAcquisitionPage(config.tenantId,run.control,localPage()).manifest
    run.pages=[{index:0,stage:"CAPTURED",body:{...pageRecord(run.control,localPage()),manifest}},{index:0,stage:"VERIFIED",body:{...pageRecord(run.control,localPage()),manifest}}]
    const controller=new AcquisitionController(config,{call:async request=>{
      if(request.operation==="complete")return {run:{runId:wrongId?"foreign-run":"run-1",state:wrongId?"succeeded":"leased"}}
      if(request.operation==="fail"){run.run.state="dead-letter";run.lease=null}
      return structuredClone(run) as unknown as Record<string,unknown>
    }})
    const result=await controller.runOnce(new AbortController().signal);assert.equal(result.state,"failed");assert.equal(result.reason,"acquisition-run-contract")
  }
})
