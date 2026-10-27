import { FoundationError, sha256 } from "../foundation/canonical"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "./governed-compute"

export const ACQUISITION_FORMATS = {
  USGS_GEOJSON: { id: "acquisition.extract-usgs", version: "acquisition.extract-usgs.v1" },
  NOAA_WATER_LEVEL: { id: "acquisition.extract-noaa", version: "acquisition.extract-noaa.v1" },
  DOT_SAFER_HTML: { id: "carrier.safer-extract", version: "carrier.safer-extract.v1" },
} as const
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

/** Prepare both immutable claims before any writes. Raw source bytes are represented by exact UTF-8 text. */
export function prepareAcquisitionCapture(tenantId: string, input: Record<string, unknown>) {
  const required = ["format", "sourceId", "documentJson", "requestId", "idempotencyKey", "sourceReference"]
  if (Object.keys(input).some((key) => ![...required, "requestContext", "expectedUsdot"].includes(key)) || required.some((key) => !Object.hasOwn(input, key))) fail("Unknown or missing acquisition field.")
  if (typeof input.format !== "string" || !Object.hasOwn(ACQUISITION_FORMATS, input.format)) fail("Choose a registered acquisition format.")
  const format = input.format as keyof typeof ACQUISITION_FORMATS
  for (const key of ["sourceId", "requestId", "idempotencyKey"]) if (typeof input[key] !== "string" || !ID.test(input[key])) fail("Acquisition identities must use the bounded identifier grammar.")
  const sourceId = input.sourceId as string, requestId = input.requestId as string
  if (sourceId === requestId) fail("Source and extraction-request observations require distinct identities.")
  if (typeof input.documentJson !== "string" || input.documentJson.length < 1 || Buffer.byteLength(input.documentJson, "utf8") > 40 * 1024) fail("Source text must contain one to 40 KiB of UTF-8 document text.", 413)
  assertUnicode(input.documentJson)
  if (input.sourceReference !== null && (typeof input.sourceReference !== "string" || input.sourceReference.trim().length === 0 || input.sourceReference.length > 2048 || /[\r\n]/.test(input.sourceReference))) fail("Source reference must be null or bounded nonempty single-line declared text.")
  if (format !== "NOAA_WATER_LEVEL" && input.requestContext !== undefined) fail("NOAA context requires a NOAA document.")
  if (format !== "DOT_SAFER_HTML" && Object.hasOwn(input, "expectedUsdot")) fail("USDOT identity binding requires a SAFER HTML document.")
  const expectedUsdot = input.expectedUsdot ?? null
  if (expectedUsdot !== null && (typeof expectedUsdot !== "string" || !/^[1-9][0-9]{0,8}$/.test(expectedUsdot))) fail("Expected USDOT must be null or a positive canonical one-to-nine digit identifier.")
  const context = format === "NOAA_WATER_LEVEL" ? noaaContext(input.requestContext) : null
  const rawDigest = `sha256:${sha256(Buffer.from(input.documentJson, "utf8"))}`
  const sourceObservation: Record<string, unknown> = {
    id: sourceId, tenantId, contract: "pilot.acquired-document.v1", format,
    sourceReference: input.sourceReference, rawUtf8Digest: rawDigest,
    ...(format === "DOT_SAFER_HTML" ? { rawDocumentHtml: input.documentJson, expectedUsdot } : { rawDocumentJson: input.documentJson }),
    requestContext: context, coverage: "PARTIAL_OR_UNKNOWN", sourceAuthenticityEstablished: false,
  }
  const spec = ACQUISITION_FORMATS[format]
  const payload: Record<string, unknown> = {
    contract: `${spec.id}.request.v1`, tenantId,
    ...(format === "DOT_SAFER_HTML" ? { operationId: requestId } : { extractionId: requestId }),
    inputObservationIds: [sourceId], sourceObservationIds: [sourceId], conflictsWith: [], partial: true,
    documentLocator: input.sourceReference, retrievedAt: null,
    ...(format === "DOT_SAFER_HTML" ? { rawDocumentHtml: input.documentJson, expectedUsdot } : { rawDocumentJson: input.documentJson }),
    ...(format === "NOAA_WATER_LEVEL" ? { requestContext: context } : {}),
  }
  const requestObservation = createOperationsRequestObservation(requestId, tenantId, payload)
  // The unchanged 60 KiB retained-claim limit includes JSON escaping. A 40 KiB
  // raw document can exceed it; refuse before partially retaining either claim.
  createRetainedObservationEnvelope(tenantId, sourceObservation)
  createRetainedObservationEnvelope(tenantId, requestObservation)
  return { format, sourceId, requestId, idempotencyKey: input.idempotencyKey as string, spec, payload,
    sourceObservation, requestObservation, rawDigest }
}

function noaaContext(value: unknown): Record<string, unknown> {
  const empty = { stationId: null, datum: null, units: null, timeZone: null, product: null, window: null }
  if (value === undefined || value === null) return empty
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("NOAA context must be a declared object or absent.")
  const context = value as Record<string, unknown>
  if (Object.keys(context).length !== Object.keys(empty).length || Object.keys(empty).some((key) => !Object.hasOwn(context, key))) fail("NOAA context requires every explicit nullable field.")
  for (const key of ["stationId", "datum"]) if (context[key] !== null && (typeof context[key] !== "string" || !ID.test(context[key]))) fail("NOAA station/datum must be bounded identifiers or unknown.")
  for (const [key, allowed] of [["units", ["metric", "english"]], ["timeZone", ["gmt", "lst", "lst_ldt"]], ["product", ["water_level"]]] as const) {
    if (context[key] !== null && !(allowed as readonly unknown[]).includes(context[key])) fail("NOAA context contains an unsupported declared convention.")
  }
  if (context.window !== null) {
    if (!context.window || typeof context.window !== "object" || Array.isArray(context.window)) fail("NOAA window requires explicit calendar labels.")
    const window = context.window as Record<string, unknown>
    if (Object.keys(window).length !== 2 || !Object.hasOwn(window, "start") || !Object.hasOwn(window, "end")) fail("NOAA window needs exactly start and end.")
    for (const value of [window.start, window.end]) if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) fail("NOAA window uses raw YYYY-MM-DD HH:mm calendar labels, without timezone conversion.")
  }
  return structuredClone(context)
}
function assertUnicode(value: string): void {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = value.charCodeAt(++index)
      if (!(low >= 0xdc00 && low <= 0xdfff)) fail("Source text contains an unpaired Unicode surrogate.")
    } else if (code >= 0xdc00 && code <= 0xdfff) fail("Source text contains an unpaired Unicode surrogate.")
  }
}
function fail(message: string, http = 400): never { throw new FoundationError("acquisition-capture", message, http) }
