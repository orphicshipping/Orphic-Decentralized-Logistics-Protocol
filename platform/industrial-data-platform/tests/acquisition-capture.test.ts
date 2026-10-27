import assert from "node:assert/strict"
import test from "node:test"
import { sha256 } from "../src/foundation/canonical"
import { prepareAcquisitionCapture } from "../src/pilot/acquisition-capture"
import { createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { parsePilotRequestBytes, readPilotRequest } from "../src/pilot/request-json"

const fixture = () => ({ format: "USGS_GEOJSON", sourceId: "obs-capture-source", requestId: "obs-capture-request",
  idempotencyKey: "capture-key", sourceReference: "https://source.example.test/declared-only",
  documentJson: '{\r\n"type":"FeatureCollection","features":[]\r\n}' })

test("acquisition prepares exact source bytes and exact request custody with no generated retry-varying time", () => {
  const input = fixture(), prior = structuredClone(input)
  const first = prepareAcquisitionCapture("tenant-a", input), second = prepareAcquisitionCapture("tenant-a", input)
  assert.deepEqual(first, second); assert.deepEqual(input, prior)
  assert.equal(first.sourceObservation.rawDocumentJson, input.documentJson)
  assert.equal(first.rawDigest, `sha256:${sha256(Buffer.from(input.documentJson, "utf8"))}`)
  assert.equal(first.payload.retrievedAt, null)
  assert.equal(first.payload.partial, true)
  assert.deepEqual(first.payload.inputObservationIds, [input.sourceId])
  assert.equal(first.requestObservation.id, input.requestId)
  assert.deepEqual(first.requestObservation.request, first.payload)
  createRetainedObservationEnvelope("tenant-a", first.sourceObservation)
  createRetainedObservationEnvelope("tenant-a", first.requestObservation)
})

test("NOAA capture retains explicitly unknown context without inventing UTC, datum or units", () => {
  const result = prepareAcquisitionCapture("tenant-a", { ...fixture(), format: "NOAA_WATER_LEVEL" })
  assert.deepEqual(result.payload.requestContext, { stationId: null, datum: null, units: null, timeZone: null, product: null, window: null })
  const context = { stationId: "station-001", datum: "MLLW", units: "english", timeZone: "lst_ldt", product: "water_level", window: { start: "2026-10-27 01:00", end: "2026-10-27 02:00" } }
  const declared = prepareAcquisitionCapture("tenant-a", { ...fixture(), format: "NOAA_WATER_LEVEL", requestContext: context })
  assert.deepEqual(declared.sourceObservation.requestContext, context)
  assert.deepEqual(declared.payload.requestContext, context)
})

test("capture rejects ambiguous source/request identity, foreign fields, metadata and malformed Unicode before retaining claims", () => {
  for (const fields of [
    { requestId: "obs-capture-source" }, { tenantId: "foreign-tenant" }, { format: "REMOTE_FETCH" },
    { documentJson: "\ud800" }, { documentJson: "\udc00" }, { sourceReference: "bad\nheader" },
    { requestContext: {} }, { documentJson: "x".repeat(40 * 1024 + 1) },
  ]) assert.throws(() => prepareAcquisitionCapture("tenant-a", { ...fixture(), ...fields }))
  assert.throws(() => prepareAcquisitionCapture("tenant-a", { ...fixture(), format: "NOAA_WATER_LEVEL", requestContext: { stationId: null, datum: null, units: "assume-metric", timeZone: null, product: null, window: null } }))
})

test("raw-size acceptance cannot bypass unchanged encoded retained-claim bounds", () => {
  const input = { ...fixture(), documentJson: JSON.stringify('"'.repeat(18_000)) }
  assert.ok(Buffer.byteLength(input.documentJson) < 40 * 1024)
  assert.throws(() => prepareAcquisitionCapture("tenant-a", input), /60|61440|size|byte/i)
})

test("only explicitly bounded server readers may accept up to128KiB; default64KiB and byte/UTF8 checks remain enforced", async () => {
  const bytes = Buffer.from(JSON.stringify({ documentJson: "x".repeat(70_000) }))
  assert.throws(() => parsePilotRequestBytes(bytes), /64 KiB/)
  assert.equal(parsePilotRequestBytes(bytes, 128 * 1024).documentJson, "x".repeat(70_000))
  assert.throws(() => parsePilotRequestBytes(bytes, 128 * 1024 + 1), /server request bound/)
  const request = () => new Request("http://localhost/api/pilot/acquire", { method: "POST", body: bytes })
  await assert.rejects(readPilotRequest(request()), /64 KiB/)
  assert.equal((await readPilotRequest(request(), 128 * 1024)).documentJson, "x".repeat(70_000))
})
