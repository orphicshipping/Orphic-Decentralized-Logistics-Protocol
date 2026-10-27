import { FoundationError, canonical, hashCanonical, sha256 } from "../foundation/canonical"
import { parseStrictJson } from "../pilot/strict-json"

export const ACQUISITION_EXTRACTOR_TRANSFORMATIONS = {
  "acquisition.extract-usgs": { version: "acquisition.extract-usgs.v1", entrypoint: "src/scientific/acquisition-extractors.ts", inputSchema: "acquisition.extract-usgs.request.v1", outputSchema: "acquisition.extract-usgs.receipt.v1" },
  "acquisition.extract-noaa": { version: "acquisition.extract-noaa.v1", entrypoint: "src/scientific/acquisition-extractors.ts", inputSchema: "acquisition.extract-noaa.request.v1", outputSchema: "acquisition.extract-noaa.receipt.v1" },
} as const

type Value = Record<string, unknown>
type Base = { tenantId: string; extractionId: string; inputObservationIds: string[]; sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean; documentLocator: string | null; retrievedAt: string | null; rawDocumentJson: string }
export type UsgsExtractionRequest = Base & { contract: "acquisition.extract-usgs.request.v1" }
export type NoaaExtractionRequest = Base & { contract: "acquisition.extract-noaa.request.v1"; requestContext: { stationId: string | null; datum: string | null; units: "metric" | "english" | null; timeZone: "gmt" | "lst" | "lst_ldt" | null; product: "water_level" | null; window: { start: string; end: string } | null } }
export type AcquisitionExtractorRequest = UsgsExtractionRequest | NoaaExtractionRequest
export type ExtractionAbsence = { field: string; sourcePath: string | null; reason: "ABSENT" | "NULL" | "EMPTY" | "INVALID" | "UNKNOWN_REQUEST_CONTEXT" }
export type AcquisitionExtractedRecord = {
  id: string; recordPath: string; recordDigest: string; kind: "USGS_EARTHQUAKE" | "NOAA_WATER_LEVEL"; status: "EXTRACTED" | "HELD"; partial: boolean; reasons: string[]; absences: ExtractionAbsence[]; fields: Value; fieldBindings: { field: string; sourcePath: string | null; basis: "RAW_DOCUMENT" | "CALLER_DECLARED_REQUEST" }[]; sourceObservationIds: string[]; relatedRecordIds: string[]; conflictsWithRecordIds: string[]
}
export type AcquisitionExtractorReceipt = {
  contract: string; tenantId: string; extractionId: string; methodVersion: string; inputDigest: string; rawUtf8Digest: string; rawByteCount: number
  document: { locator: string | null; retrievedAt: string | null; shape: string; partial: boolean }; records: AcquisitionExtractedRecord[]
  status: "EXTRACTED" | "HELD" | "EMPTY"; reasons: string[]; coverage: { suppliedRecordCount: number; extractedRecordCount: number; heldRecordCount: number; truncated: false; completenessEstablished: false; basis: "SUPPLIED_DOCUMENT_ONLY" }
  requestContext: NoaaExtractionRequest["requestContext"] | null
  sourceObservationIds: string[]; standing: "UNADMITTED"; authoritative: false; sourceLinkage: "DECLARED_REFERENCES"; measurementSupportEstablished: false; executionAuthorized: false; limitations: string[]; contentDigest: string
}
const BASE_KEYS = ["contract", "tenantId", "extractionId", "inputObservationIds", "sourceObservationIds", "conflictsWith", "partial", "documentLocator", "retrievedAt", "rawDocumentJson"]
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

/** Original strict extraction of supplied JSON only. It performs no fetch, source admission or measurement inference. */
export function executeAcquisitionExtractor(id: string, payload: unknown): AcquisitionExtractorReceipt {
  inspect(payload)
  if (!Object.hasOwn(ACQUISITION_EXTRACTOR_TRANSFORMATIONS, id)) fail("Unsupported acquisition extractor.")
  const request = object(structuredClone(payload)), noaa = id === "acquisition.extract-noaa", spec = ACQUISITION_EXTRACTOR_TRANSFORMATIONS[id as keyof typeof ACQUISITION_EXTRACTOR_TRANSFORMATIONS]
  exact(request, [...BASE_KEYS, ...(noaa ? ["requestContext"] : [])])
  if (request.contract !== spec.inputSchema) fail("Exact versioned extraction contract required.")
  identifier(request.extractionId)
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant identity.")
  const sources = ids(request.sourceObservationIds), conflicts = ids(request.conflictsWith, true), inputs = ids(request.inputObservationIds), refs = [...new Set([...sources, ...conflicts])].sort()
  if (canonical(inputs) !== canonical(refs)) fail("Input observation IDs must exactly equal the source/conflict union.")
  if (typeof request.partial !== "boolean") fail("Document partiality must be explicit.")
  if (request.documentLocator !== null) text(request.documentLocator, 2048)
  if (request.retrievedAt !== null) utc(request.retrievedAt)
  if (typeof request.rawDocumentJson !== "string" || request.rawDocumentJson.length > 40 * 1024 || Buffer.byteLength(request.rawDocumentJson) > 40 * 1024) fail("Raw document exceeds 40KiB or is not text.")
  if (Buffer.from(request.rawDocumentJson).toString("utf8") !== request.rawDocumentJson) fail("Raw document contains an unpaired Unicode surrogate.")
  preflight(request.rawDocumentJson)
  let decoded: unknown
  try { decoded = parseStrictJson(request.rawDocumentJson) } catch (error) { fail(`Raw document is not unambiguous finite JSON: ${error instanceof Error ? error.message : "parse failure"}`) }
  inspect(decoded, true)
  const document = object(decoded), rawDigest = `sha256:${sha256(request.rawDocumentJson)}`, commonReasons = [...(request.partial ? ["source-document-declared-partial"] : []), ...(conflicts.length ? ["source-document-declared-conflicts"] : [])]
  let rows: unknown[], prefix: string, shape: string
  if (noaa) {
    if (Object.hasOwn(document, "error")) fail("NOAA error envelope is not a water-level data document.")
    if (!Array.isArray(document.data)) fail("NOAA document requires a data array; missing records are not a zero-length result.")
    rows = document.data; prefix = "/data"; shape = "NOAA_COOPS_WATER_LEVEL_WINDOW"
  } else if (document.type === "FeatureCollection") {
    if (!Array.isArray(document.features)) fail("USGS FeatureCollection requires a features array.")
    rows = document.features; prefix = "/features"; shape = "USGS_GEOJSON_FEATURE_COLLECTION"
  } else if (document.type === "Feature") { rows = [document]; prefix = ""; shape = "USGS_GEOJSON_EVENT_FEATURE" }
  else return fail("USGS extractor supports only event Feature or FeatureCollection GeoJSON.")
  if (rows.length > 50) fail("At most 50 source records; no silent truncation is performed.")
  const context = noaa ? noaaContext(request.requestContext) : null
  const records = rows.map((raw, index) => {
    const path = prefix ? `${prefix}/${index}` : "", record: AcquisitionExtractedRecord = { id: `extracted:${hashCanonical({ rawDigest, path }).slice(0, 32)}`, recordPath: path, recordDigest: `sha256:${hashCanonical(raw)}`, kind: noaa ? "NOAA_WATER_LEVEL" : "USGS_EARTHQUAKE", status: "EXTRACTED", partial: false, reasons: [...commonReasons], absences: [], fields: {}, fieldBindings: [], sourceObservationIds: refs, relatedRecordIds: [], conflictsWithRecordIds: [] }
    if (noaa) extractNoaa(raw, document, context!, record)
    else extractUsgs(raw, record)
    if (record.absences.length) record.reasons.push("source-fields-missing-or-invalid")
    record.reasons = [...new Set(record.reasons)]
    record.partial = record.reasons.length > 0
    record.status = record.partial ? "HELD" : "EXTRACTED"
    return record
  })
  relate(records, noaa)
  const reasons = [...commonReasons]
  if (records.some((record) => record.status === "HELD")) reasons.push("one-or-more-records-held")
  const body = { contract: spec.outputSchema, tenantId: request.tenantId as string, extractionId: request.extractionId as string, methodVersion: spec.version, inputDigest: `sha256:${hashCanonical(request)}`, rawUtf8Digest: rawDigest, rawByteCount: Buffer.byteLength(request.rawDocumentJson), document: { locator: request.documentLocator as string | null, retrievedAt: request.retrievedAt as string | null, shape, partial: request.partial as boolean }, records, status: (reasons.length ? "HELD" : records.length ? "EXTRACTED" : "EMPTY") as "HELD" | "EXTRACTED" | "EMPTY", reasons, coverage: { suppliedRecordCount: rows.length, extractedRecordCount: records.filter((record) => record.status === "EXTRACTED").length, heldRecordCount: records.filter((record) => record.status === "HELD").length, truncated: false as const, completenessEstablished: false as const, basis: "SUPPLIED_DOCUMENT_ONLY" as const }, requestContext: context, sourceObservationIds: refs, standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const,
    limitations: ["Only supplied retained JSON is parsed. No provider endpoint, document URL, sensor driver, acquisition checkpoint or network request is executed.", "Source references and request context are declarations, not authenticated provenance, commercial rights, calibration evidence or independent verification.", "Coverage is bounded to the supplied document. Pagination, continuous coverage, station uptime and completeness of the external catalog/window are not established.", "NOAA s is retained as source-reported within-product sample dispersion, not standard uncertainty of the reported mean. Sample count, covariance, sensor/method identity and independence remain unknown.", "NOAA request datum, units, product and time-zone must be supplied explicitly when absent from the response. Local standard/daylight wall times are retained without UTC conversion.", "USGS magnitude is logarithmic/dimensionless with its reported magnitude type. Depth remains USGS-reported km with no vertical datum or altitude conversion; reviewed/preliminary/verified labels remain source claims.", "Duplicate/revision/conflict links compare only records inside this one document under known matching contexts. No cross-document identity reconciliation, ontology, causal hazard severity or operational action is inferred."] }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function extractUsgs(raw: unknown, row: AcquisitionExtractedRecord): void {
  const feature = maybeObject(raw), properties = maybeObject(feature?.properties), geometry = maybeObject(feature?.geometry), base = row.recordPath
  if (!feature || feature.type !== "Feature") row.reasons.push("record-is-not-a-GeoJSON-Feature")
  if (geometry?.type !== "Point") row.reasons.push("geometry-is-not-a-reported-Point")
  const coordinate = Array.isArray(geometry?.coordinates) ? geometry.coordinates : []
  if (coordinate.length > 3) row.reasons.push("unsupported-extra-position-coordinates")
  const get = (value: unknown, field: string, path: string, mode: "number" | "text", min = -Infinity, max = Infinity) => fieldValue(row, value, field, path, mode, min, max)
  const eventId = get(feature?.id, "eventId", `${base}/id`, "text"), magnitude = get(properties?.mag, "magnitude", `${base}/properties/mag`, "number"), method = get(properties?.magType, "magnitudeType", `${base}/properties/magType`, "text")
  const origin = epoch(get(properties?.time, "originTime", `${base}/properties/time`, "number"), row, "originTime", `${base}/properties/time`), updated = epoch(get(properties?.updated, "updatedTime", `${base}/properties/updated`, "number"), row, "updatedTime", `${base}/properties/updated`)
  const lon = get(coordinate[0], "longitude", `${base}/geometry/coordinates/0`, "number", -180, 180), lat = get(coordinate[1], "latitude", `${base}/geometry/coordinates/1`, "number", -90, 90), depth = get(coordinate[2], "depth", `${base}/geometry/coordinates/2`, "number")
  if (origin && updated && updated.epochMilliseconds < origin.epochMilliseconds) row.reasons.push("source-update-precedes-origin-time")
  row.fields = { eventId, magnitude: { value: magnitude, unit: "1", scale: method, logarithmic: true, uncertainty: null, uncertaintyStatus: "NOT_REPORTED_IN_SUPPORTED_FIELDS" }, originTime: origin, updatedTime: updated, place: optionalText(properties?.place), revisionStatus: optionalText(properties?.status), location: { longitudeDeg: geometry?.type === "Point" ? lon : null, latitudeDeg: geometry?.type === "Point" ? lat : null, horizontalFrame: "OGC:CRS84", frameBasis: "USGS_GEOJSON_CONVENTION_UNVERIFIED_PHYSICAL_REALIZATION", depthKm: geometry?.type === "Point" ? depth : null, depthConvention: "USGS_REPORTED_DEPTH_KM_NO_VERTICAL_TRANSFORM", verticalReference: null }, sensorId: null, physicalValidityEstablished: false }
}
function noaaContext(raw: unknown): NoaaExtractionRequest["requestContext"] {
  const c = object(raw); exact(c, ["stationId", "datum", "units", "timeZone", "product", "window"])
  for (const field of ["stationId", "datum"]) if (c[field] !== null) text(c[field], 128)
  if (c.units !== null && !["metric", "english"].includes(String(c.units))) fail("NOAA units must be metric, english or null.")
  if (c.timeZone !== null && !["gmt", "lst", "lst_ldt"].includes(String(c.timeZone))) fail("NOAA timeZone must be gmt, lst, lst_ldt or null.")
  if (c.product !== null && c.product !== "water_level") fail("Only NOAA water_level product is supported.")
  if (c.window !== null) { const w = object(c.window); exact(w, ["start", "end"]); wallTime(w.start); wallTime(w.end); if ((w.start as string) > (w.end as string)) fail("NOAA declared window is reversed.") }
  return c as NoaaExtractionRequest["requestContext"]
}
function extractNoaa(raw: unknown, document: Value, context: NoaaExtractionRequest["requestContext"], row: AcquisitionExtractedRecord): void {
  const reading = maybeObject(raw), metadata = maybeObject(document.metadata), base = row.recordPath
  if (!reading) row.reasons.push("record-is-not-a-reading-object")
  const reportedStation = fieldValue(row, metadata?.id, "stationId", "/metadata/id", "text")
  const value = noaaNumber(reading?.v, "value", `${base}/v`, row), sigma = noaaNumber(reading?.s, "sampleDispersion", `${base}/s`, row)
  if (sigma !== null && sigma < 0) { row.reasons.push("negative-source-dispersion"); row.absences.push({ field: "sampleDispersion", sourcePath: `${base}/s`, reason: "INVALID" }) }
  const time = fieldValue(row, reading?.t, "measurementTime", `${base}/t`, "text"), flags = fieldValue(row, reading?.f, "flags", `${base}/f`, "text"), quality = fieldValue(row, reading?.q, "quality", `${base}/q`, "text")
  let stamp: string | null = null
  if (typeof time === "string") { try { stamp = wallTime(time) } catch { row.absences.push({ field: "measurementTime", sourcePath: `${base}/t`, reason: "INVALID" }) } }
  const unknown = (field: string, value: unknown): void => { const outputField = field === "stationId" ? "declaredStationId" : field === "units" ? "unit" : field; row.fieldBindings.push({ field: outputField, sourcePath: `/requestContext/${field}`, basis: "CALLER_DECLARED_REQUEST" }); if (value === null) row.absences.push({ field: outputField, sourcePath: `/requestContext/${field}`, reason: "UNKNOWN_REQUEST_CONTEXT" }) }
  for (const field of ["stationId", "datum", "units", "timeZone", "product"] as const) unknown(field, context[field])
  if (reportedStation !== null && context.stationId !== null && reportedStation !== context.stationId) row.reasons.push("reported-and-declared-station-mismatch")
  const flagParts = typeof flags === "string" && /^\d+(?:,\d+){3}$/.test(flags) ? flags.split(",") : null
  if (flags !== null && flagParts === null) row.reasons.push("unrecognized-source-flag-vector")
  if (flagParts?.some((flag) => !/^0+$/.test(flag))) row.reasons.push("source-quality-flags-nonzero")
  if (quality !== null && quality !== "p" && quality !== "v") row.reasons.push("unrecognized-source-quality-code")
  if (stamp && context.window && (stamp < context.window.start || stamp > context.window.end)) row.reasons.push("reading-outside-declared-window")
  const unit = context.units === "metric" ? "m" : context.units === "english" ? "ft" : null
  row.fields = { property: "water_level", value, unit, datum: context.datum, stationId: reportedStation, declaredStationId: context.stationId, stationName: optionalText(metadata?.name), stationLocation: { latitudeDeg: contextNumber(metadata?.lat, -90, 90), longitudeDeg: contextNumber(metadata?.lon, -180, 180), horizontalFrame: "OGC:CRS84", frameBasis: "NOAA_STATION_METADATA_CONVENTION_UNVERIFIED" }, time: { reported: typeof time === "string" ? time : null, validatedWallTime: stamp, timeZone: context.timeZone, utcInstant: stamp && context.timeZone === "gmt" ? `${stamp.replace(" ", "T")}:00.000Z` : null, supportInterval: null }, sourceReading: { v: scalar(reading?.v), s: scalar(reading?.s), f: scalar(reading?.f), q: scalar(reading?.q) }, quality: { reportedCode: quality, interpretation: quality === "v" ? "SOURCE_REPORTED_VERIFIED" : quality === "p" ? "SOURCE_REPORTED_PRELIMINARY" : "UNKNOWN", flags: flagParts, independentlyVerified: false }, dispersion: { value: sigma !== null && sigma >= 0 ? sigma : null, unit, kind: sigma === null || sigma < 0 ? "UNKNOWN" : "SOURCE_REPORTED_WITHIN_PRODUCT_SAMPLE_DISPERSION", uncertaintyOfReportedMean: null, underlyingSampleCount: null, temporalCovariance: null }, method: null, sensorId: null, calibrationId: null, measurementSupportGaps: ["instrument-method-not-reported", "sensor-identity-not-reported", "calibration-not-reported", "uncertainty-of-reported-mean-not-reported", "independence-not-established"], independenceEstablished: false }
}

function fieldValue(row: AcquisitionExtractedRecord, value: unknown, field: string, sourcePath: string, mode: "text" | "number", min = -Infinity, max = Infinity): string | number | null {
  row.fieldBindings.push({ field, sourcePath, basis: "RAW_DOCUMENT" })
  let reason: ExtractionAbsence["reason"] | null = value === undefined ? "ABSENT" : value === null ? "NULL" : value === "" ? "EMPTY" : null
  if (!reason && (mode === "text" ? typeof value !== "string" || value.length > 512 || !value.trim() : typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)) reason = "INVALID"
  if (reason) { row.absences.push({ field, sourcePath, reason }); return null }
  return typeof value === "number" && value === 0 ? 0 : value as string | number
}
function noaaNumber(raw: unknown, field: string, path: string, row: AcquisitionExtractedRecord): number | null {
  row.fieldBindings.push({ field, sourcePath: path, basis: "RAW_DOCUMENT" })
  if (raw === undefined || raw === null || raw === "") { row.absences.push({ field, sourcePath: path, reason: raw === undefined ? "ABSENT" : raw === null ? "NULL" : "EMPTY" }); return null }
  if (typeof raw !== "number" && typeof raw !== "string") { row.absences.push({ field, sourcePath: path, reason: "INVALID" }); return null }
  const token = typeof raw === "string" ? raw.trim() : String(raw)
  if (!NUMBER.test(token)) fail(`NOAA ${field} is not a supported finite numeric literal.`)
  return numericToken(token)
}
function contextNumber(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  if (typeof raw !== "number" && typeof raw !== "string") return null
  const token = String(raw).trim(); if (!NUMBER.test(token)) return null
  const number = numericToken(token); return number < min || number > max ? null : number
}
function epoch(value: unknown, row: AcquisitionExtractedRecord, field: string, path: string): { epochMilliseconds: number; utcInstant: string; unit: "ms"; clockBasis: "UNIX_UTC" } | null {
  if (value === null) return null
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < -62167219200000 || value > 253402300799999) { row.absences.push({ field, sourcePath: path, reason: "INVALID" }); return null }
  return { epochMilliseconds: value, utcInstant: new Date(value).toISOString(), unit: "ms", clockBasis: "UNIX_UTC" }
}
function relate(rows: AcquisitionExtractedRecord[], noaa: boolean): void {
  const key = (row: AcquisitionExtractedRecord): string | null => {
    if (!noaa) return typeof row.fields.eventId === "string" ? row.fields.eventId : null
    const time = object(row.fields.time)
    return row.fields.stationId !== null && row.fields.datum !== null && row.fields.unit !== null && time.validatedWallTime !== null && time.timeZone !== null ? canonical([row.fields.stationId, row.fields.datum, row.fields.unit, time.validatedWallTime, time.timeZone]) : null
  }
  for (let i = 0; i < rows.length; i++) for (let j = 0; j < i; j++) if (key(rows[i]) !== null && key(rows[i]) === key(rows[j])) {
    rows[i].relatedRecordIds.push(rows[j].id); rows[j].relatedRecordIds.push(rows[i].id)
    const leftMagnitude = noaa ? null : object(rows[i].fields.magnitude), rightMagnitude = noaa ? null : object(rows[j].fields.magnitude)
    const comparable = noaa ? [rows[i].fields.value, rows[j].fields.value] : [leftMagnitude!.value, rightMagnitude!.value]
    const sameScale = noaa || (leftMagnitude!.scale !== null && leftMagnitude!.scale === rightMagnitude!.scale)
    if (sameScale && comparable.every((value) => value !== null) && comparable[0] !== comparable[1]) for (const [left, right] of [[rows[i], rows[j]], [rows[j], rows[i]]]) { left.conflictsWithRecordIds.push(right.id); left.reasons.push("same-context-conflicting-reported-value"); left.status = "HELD"; left.partial = true }
  }
}
function scalar(value: unknown): string | number | boolean | null { return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null }
function optionalText(value: unknown): string | null { return typeof value === "string" && value.length <= 512 ? value : null }
function wallTime(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) fail("NOAA wall time must be YYYY-MM-DD HH:mm."); const iso = `${value.replace(" ", "T")}:00.000Z`; if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString() !== iso) fail("NOAA wall time is not a valid calendar minute."); return value }
function utc(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("UTC metadata must be an exact millisecond calendar instant."); return value }
function numericToken(token: string): number {
  const value = Number(token)
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER || (value === 0 && /[1-9]/.test(token.split(/[eE]/)[0]))) fail("Nonfinite, unsafe integer-range or nonzero-underflow numeric literal rejected.")
  return value === 0 ? 0 : value
}
function preflight(source: string): void {
  let position = 0, depth = 0, tokens = 0
  while (position < source.length) {
    const c = source[position]
    if (/\s/.test(c)) { position++; continue }
    if (++tokens > 4096) fail("Raw JSON exceeds token/node budget before parsing.")
    if (c === '"') { position++; let closed = false; while (position < source.length) { if (source[position] === "\\") position += 2; else if (source[position++] === '"') { closed = true; break } } if (!closed) fail("Unterminated raw JSON string."); continue }
    if (c === "{" || c === "[") { if (++depth > 32) fail("Raw JSON exceeds depth32 before parsing."); position++; continue }
    if (c === "}" || c === "]") { depth--; position++; continue }
    if (c === ":" || c === ",") { position++; continue }
    if (c === "-" || /\d/.test(c)) { const match = source.slice(position).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/); if (!match) fail("Invalid numeric token."); numericToken(match[0]); position += match[0].length; continue }
    const literal = ["true", "false", "null"].find((word) => source.startsWith(word, position))
    if (!literal) fail("Unsupported raw JSON token."); position += literal.length
  }
}
function object(value: unknown): Value { if (!value || typeof value !== "object" || Array.isArray(value)) fail("JSON object required."); return value as Value }
function maybeObject(value: unknown): Value | null { return value && typeof value === "object" && !Array.isArray(value) ? value as Value : null }
function exact(value: Value, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing extraction request field.") }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("Bounded extraction identity required."); return value }
function ids(value: unknown, empty = false): string[] { if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > 32) fail("Source references must contain1..32 unique IDs."); const items = value.map(identifier); if (new Set(items).size !== items.length) fail("Duplicate source reference."); return [...items].sort() }
function text(value: unknown, max: number): string { if (typeof value !== "string" || !value.trim() || value.length > max) fail("Bounded nonempty declaration text required."); return value }
function fail(message: string): never { throw new FoundationError("acquisition-extractor", message) }
function inspect(value: unknown, parsed = false): void {
  let count = 0, bytes = 0
  const seen = new Set<object>(), rootTenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (item: unknown, depth: number): void => {
    if (++count > 4096 || depth > 32) fail("JSON structural bounds exceeded.")
    if (item === null || typeof item === "boolean") { bytes += 5; return }
    if (typeof item === "string") { if (item.length > 40 * 1024) fail("Raw document exceeds 40KiB or is not text."); bytes += Buffer.byteLength(item) + 2; if (bytes > 58 * 1024) fail("Extraction request exceeds retained byte budget."); return }
    if (typeof item === "number") { if (!Number.isFinite(item) || Math.abs(item) > Number.MAX_SAFE_INTEGER) fail("Nonfinite/unsafe numeric JSON value."); return }
    if (!item || typeof item !== "object" || seen.has(item)) fail("Plain acyclic JSON required.")
    const proto = Object.getPrototypeOf(item)
    if (proto !== (Array.isArray(item) ? Array.prototype : Object.prototype) && proto !== null) fail("Custom prototypes forbidden.")
    if (Array.isArray(item) && item.length > 4096) fail("JSON array exceeds budget.")
    const keys = Reflect.ownKeys(item)
    if (keys.length > 4097 || keys.some((key) => typeof key !== "string")) fail("Non-JSON or excess object keys.")
    if (Array.isArray(item) && (keys.length !== item.length + 1 || Array.from({ length: item.length }, (_, i) => i).some((i) => !Object.hasOwn(item, i)))) fail("Sparse/decorated arrays forbidden.")
    seen.add(item)
    for (const key of keys) {
      if (Array.isArray(item) && key === "length") continue
      bytes += String(key).length + 3
      if (bytes > 58 * 1024) fail("JSON exceeds retained byte budget.")
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!
      if (!descriptor.enumerable || !("value" in descriptor)) fail("Accessors/hidden fields forbidden.")
      if (["__proto__", "prototype", "constructor"].includes(String(key))) fail("Unsafe JSON key.")
      if (!parsed && key === "tenantId" && descriptor.value !== rootTenant) fail("Nested tenant mismatch.")
      if (!parsed && ["standing", "admission"].includes(String(key)) && descriptor.value !== "UNADMITTED") fail("Authority escalation forbidden.")
      if (!parsed && ["authoritative", "executionAuthorized", "measurementSupportEstablished"].includes(String(key)) && descriptor.value !== false) fail("Authority escalation forbidden.")
      visit(descriptor.value, depth + 1)
    }
    seen.delete(item)
  }
  visit(value, 0)
  if (!parsed && Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Extraction request exceeds retained byte budget.")
}
