import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical, sha256 } from "../src/foundation/canonical"
import { executeAcquisitionExtractor, type AcquisitionExtractorRequest, type NoaaExtractionRequest, type UsgsExtractionRequest } from "../src/scientific/acquisition-extractors"
import { acquisitionExtractorRehearsalCases } from "../src/pilot/acquisition-extractors-rehearsal"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tests inspect heterogeneous source projections and malformed source JSON.
type Row = Record<string, any>
function usgs(): UsgsExtractionRequest { return acquisitionExtractorRehearsalCases()[0].payload as UsgsExtractionRequest }
function noaa(): NoaaExtractionRequest { return acquisitionExtractorRehearsalCases()[1].payload as NoaaExtractionRequest }
function run(input: AcquisitionExtractorRequest) { return executeAcquisitionExtractor(input.contract.replace(".request.v1", ""), input) }
function decoded(input: AcquisitionExtractorRequest): Row { return JSON.parse(input.rawDocumentJson) }
function replace(input: AcquisitionExtractorRequest, raw: unknown) { input.rawDocumentJson = JSON.stringify(raw); return input }

test("USGS event extraction binds exact UTF8 bytes, paths, reported method, geographic units and UTC epoch", () => {
  const input = usgs(); input.rawDocumentJson = ` \n${input.rawDocumentJson}\n`; const before = structuredClone(input), receipt = run(input), row = receipt.records[0], fields = row.fields as Row
  assert.equal(receipt.status, "EXTRACTED"); assert.equal(row.recordPath, "")
  assert.equal(receipt.rawUtf8Digest, `sha256:${sha256(input.rawDocumentJson)}`)
  assert.equal(receipt.rawByteCount, Buffer.byteLength(input.rawDocumentJson))
  assert.equal(fields.eventId, "synthetic-event-1"); assert.equal(fields.magnitude.value, 4.1)
  assert.equal(fields.magnitude.unit, "1"); assert.equal(fields.magnitude.scale, "mb"); assert.equal(fields.magnitude.logarithmic, true)
  assert.equal(fields.magnitude.uncertainty, null); assert.equal(fields.sensorId, null)
  assert.deepEqual(fields.location, { longitudeDeg: -100.0001, latitudeDeg: 10.0001, horizontalFrame: "OGC:CRS84", frameBasis: "USGS_GEOJSON_CONVENTION_UNVERIFIED_PHYSICAL_REALIZATION", depthKm: 12.3, depthConvention: "USGS_REPORTED_DEPTH_KM_NO_VERTICAL_TRANSFORM", verticalReference: null })
  assert.equal(fields.originTime.utcInstant, new Date(1793102400000).toISOString()); assert.equal(fields.originTime.unit, "ms")
  assert.ok(row.fieldBindings.some((field) => field.field === "magnitude" && field.sourcePath === "/properties/mag"))
  assert.deepEqual(input, before)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`); assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.executionAuthorized, false)
})

test("NOAA retains v/s/f/q, source quality and request context without converting dispersion into mean uncertainty", () => {
  const receipt = run(noaa()), first = receipt.records[0].fields as Row, second = receipt.records[1]
  assert.equal(first.value, 0.136); assert.equal(first.unit, "m"); assert.equal(first.datum, "MLLW")
  assert.deepEqual(first.sourceReading, { v: "0.136", s: "0.006", f: "0,0,0,0", q: "v" })
  assert.equal(first.dispersion.value, 0.006); assert.equal(first.dispersion.kind, "SOURCE_REPORTED_WITHIN_PRODUCT_SAMPLE_DISPERSION")
  assert.equal(first.dispersion.uncertaintyOfReportedMean, null); assert.equal(first.dispersion.underlyingSampleCount, null); assert.equal(first.dispersion.temporalCovariance, null)
  assert.equal(first.quality.interpretation, "SOURCE_REPORTED_VERIFIED"); assert.equal(first.quality.independentlyVerified, false)
  assert.equal(first.method, null); assert.equal(first.sensorId, null); assert.equal(first.calibrationId, null); assert.equal(first.independenceEstablished, false)
  assert.equal(first.time.utcInstant, "2026-10-27T12:00:00.000Z"); assert.equal(first.time.supportInterval, null)
  assert.equal(second.recordPath, "/data/1"); assert.equal(second.status, "HELD")
  assert.ok(second.absences.some((field) => field.field === "sampleDispersion" && field.reason === "EMPTY"))
  assert.equal((second.fields as Row).quality.interpretation, "SOURCE_REPORTED_PRELIMINARY")
  assert.equal(receipt.coverage.completenessEstablished, false); assert.equal(receipt.coverage.truncated, false)
})

test("missing station, datum, unit and timezone stay absent; declared station does not manufacture response identity", () => {
  const input = noaa(), raw = decoded(input); delete raw.metadata.id; replace(input, raw)
  input.requestContext.datum = null; input.requestContext.units = null; input.requestContext.timeZone = null
  const output = run(input), row = output.records[0], fields = row.fields as Row
  assert.equal(output.status, "HELD"); assert.equal(fields.stationId, null); assert.equal(fields.declaredStationId, "8454000")
  assert.equal(fields.datum, null); assert.equal(fields.unit, null); assert.equal(fields.time.timeZone, null); assert.equal(fields.time.utcInstant, null)
  assert.ok(row.absences.some((field) => field.field === "stationId" && field.reason === "ABSENT"))
  assert.ok(row.absences.some((field) => field.field === "datum" && field.reason === "UNKNOWN_REQUEST_CONTEXT"))
})

test("local wall time is never interpreted as UTC; English units remain feet without datum conversion", () => {
  const input = noaa(); input.requestContext.timeZone = "lst_ldt"; input.requestContext.units = "english"; input.requestContext.datum = "STND"
  const row = run(input).records[0].fields as Row
  assert.equal(row.time.reported, "2026-10-27 12:00"); assert.equal(row.time.utcInstant, null)
  assert.equal(row.value, 0.136); assert.equal(row.unit, "ft"); assert.equal(row.datum, "STND")
})

test("same timestamp revisions remain distinct with quality retained; changed values create symmetric conflict links", () => {
  const input = noaa(), source = decoded(input)
  source.data = [source.data[0], { ...source.data[0], q: "p" }, { ...source.data[0], v: "0.200" }]
  replace(input, source); const result = run(input)
  assert.equal(result.records.length, 3); assert.equal(new Set(result.records.map((row) => row.id)).size, 3)
  assert.equal(result.records[0].relatedRecordIds.length, 2)
  assert.deepEqual(result.records[0].conflictsWithRecordIds, [result.records[2].id])
  assert.ok(result.records[2].conflictsWithRecordIds.includes(result.records[0].id))
  assert.equal((result.records[1].fields as Row).sourceReading.q, "p")
})

test("USGS revisions preserve stable event reference while magnitude scales remain separate", () => {
  const input = usgs(), feature = decoded(input)
  replace(input, { type: "FeatureCollection", features: [feature, { ...feature, properties: { ...feature.properties, mag: 5 } }, { ...feature, properties: { ...feature.properties, mag: 6, magType: "mw" } }] })
  const result = run(input)
  assert.equal(result.records[1].recordPath, "/features/1")
  assert.deepEqual(result.records[0].conflictsWithRecordIds, [result.records[1].id])
  assert.deepEqual(result.records[2].conflictsWithRecordIds, [])
  assert.equal(result.records[2].relatedRecordIds.length, 2)
})

test("absent, null, empty and invalid fields stay distinct and no boolean/string coercion manufactures zero", () => {
  const input = usgs(), raw = decoded(input); delete raw.properties.magType; raw.properties.mag = null; raw.geometry.coordinates = [false, 95, null]; replace(input, raw)
  const row = run(input).records[0], fields = row.fields as Row
  assert.equal(fields.magnitude.value, null); assert.equal(fields.location.longitudeDeg, null); assert.equal(fields.location.latitudeDeg, null); assert.equal(fields.location.depthKm, null)
  assert.ok(row.absences.some((f) => f.field === "magnitudeType" && f.reason === "ABSENT"))
  assert.ok(row.absences.some((f) => f.field === "magnitude" && f.reason === "NULL"))
  assert.ok(row.absences.some((f) => f.field === "longitude" && f.reason === "INVALID"))
  const water = noaa(), sample = decoded(water); sample.data[0].v = false; sample.data[0].s = null; replace(water, sample)
  assert.equal((run(water).records[0].fields as Row).value, null)
})

test("duplicate keys, nonfinite numbers, unsafe integer ranges and nonzero underflow refuse before extraction", () => {
  for (const raw of ['{"type":"Feature","type":"Feature"}', '{"type":"Feature","x":NaN}', '{"type":"Feature","x":1e999}', '{"type":"Feature","x":9007199254740993}', '{"type":"Feature","x":1e-1000}', '{"type":"Feature","x":-1e-1000}']) {
    const input = usgs(); input.rawDocumentJson = raw
    assert.throws(() => run(input), /JSON|numeric|Nonfinite|finite/)
  }
  for (const token of ["NaN", "Infinity", "-Infinity", "1e-1000", "9007199254740993"]) {
    const input = noaa(), raw = decoded(input); raw.data[0].v = token; replace(input, raw)
    assert.throws(() => run(input), /finite|numeric/)
  }
  const zero = noaa(), source = decoded(zero); source.data[0].v = "0e-1000"; source.data[0].s = "-0.000"; replace(zero, source)
  const fields = run(zero).records[0].fields as Row
  assert.equal(fields.value, 0); assert.equal(fields.dispersion.value, 0); assert.equal(fields.sourceReading.s, "-0.000")
})

test("bad dates, station/window mismatch and source quality flags hold values without hiding the original claims", () => {
  const input = noaa(), raw = decoded(input); raw.data[0].t = "2026-02-30 12:00"; raw.data[0].f = "1,0,0,0"; replace(input, raw); input.requestContext.stationId = "other-station"
  const row = run(input).records[0], fields = row.fields as Row
  assert.equal(row.status, "HELD"); assert.equal(fields.value, 0.136); assert.equal(fields.time.utcInstant, null)
  assert.ok(row.reasons.includes("reported-and-declared-station-mismatch")); assert.ok(row.reasons.includes("source-quality-flags-nonzero"))
  assert.ok(row.absences.some((f) => f.field === "measurementTime" && f.reason === "INVALID"))
})

test("empty versus missing records and source errors are distinct; more than50records never truncates", () => {
  const input = usgs(); replace(input, { type: "FeatureCollection", features: [] }); const empty = run(input)
  assert.equal(empty.status, "EMPTY"); assert.equal(empty.coverage.suppliedRecordCount, 0); assert.equal(empty.coverage.completenessEstablished, false)
  const tooMany = usgs(), feature = decoded(tooMany); replace(tooMany, { type: "FeatureCollection", features: Array.from({ length: 51 }, () => feature) })
  assert.throws(() => run(tooMany), /50 source records/)
  const water = noaa(); replace(water, { metadata: {} }); assert.throws(() => run(water), /requires a data array/)
  replace(water, { error: { message: "Range Limit Exceeded" }, data: [] }); assert.throws(() => run(water), /error envelope/)
})

test("exact lineage includes conflicts and every declared source receipt stays unadmitted", () => {
  const input = usgs(); input.conflictsWith = ["obs-pilot-prior-usgs-document"]
  assert.throws(() => run(input), /source\/conflict union/)
  input.inputObservationIds.push("obs-pilot-prior-usgs-document"); input.partial = true
  const output = run(input)
  assert.deepEqual(output.sourceObservationIds, ["obs-pilot-prior-usgs-document", "obs-pilot-usgs-raw-document"])
  assert.deepEqual(output.records[0].sourceObservationIds, output.sourceObservationIds); assert.equal(output.status, "HELD")
  assert.equal(output.sourceLinkage, "DECLARED_REFERENCES")
})

test("request and raw parsers bound depth/bytes/nodes, deny accessors and retain max50records through the real envelope", () => {
  const deep = usgs(); deep.rawDocumentJson = '['.repeat(33) + '0' + ']'.repeat(33)
  assert.throws(() => run(deep), /depth32/)
  const large = usgs(); large.rawDocumentJson = ' '.repeat(41 * 1024)
  assert.throws(() => run(large), /40KiB/)
  const getter = Object.defineProperty({}, "contract", { enumerable: true, get() { throw Error("getter ran") } })
  assert.throws(() => executeAcquisitionExtractor("acquisition.extract-usgs", getter), /Accessors/)
  const input = noaa(), raw = decoded(input); raw.data = Array.from({ length: 50 }, (_, i) => ({ t: `2026-10-27 12:${String(i).padStart(2, "0")}`, v: "0.136", s: "0.006", f: "0,0,0,0", q: "v" })); input.requestContext.window!.end = "2026-10-27 12:59"; replace(input, raw)
  assert.equal(run(input).records.length, 50)
  const observation = createOperationsRequestObservation("obs-pilot-noaa-max-request", input.tenantId, input), envelope = createRetainedObservationEnvelope(input.tenantId, observation)
  assert.equal(envelope.standing, "UNADMITTED"); assert.ok(Buffer.byteLength(JSON.stringify(envelope)) < 60 * 1024)
})


test("document locator metadata supports bounded2048character references without fetching", () => {
  const input = usgs(); input.documentLocator = "https://example.invalid/" + "x".repeat(2000)
  assert.equal(run(input).document.locator, input.documentLocator)
  input.documentLocator = "x".repeat(2049)
  assert.throws(() => run(input), /Bounded nonempty/)
})
