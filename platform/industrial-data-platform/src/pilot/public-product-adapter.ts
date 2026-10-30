import { createHash } from "node:crypto"
import { FoundationError } from "../foundation/canonical"

/** Replay-only support check for the pinned anonymous SWPC product. It does not fetch, schedule, or admit the source. */
export const PINNED_PUBLIC_PRODUCT = {
  adapterId: "public.noaa-swpc-planetary-kp.v1",
  adapterVersion: "1",
  endpoint: "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
  maxBytes: 60 * 1024,
  maxRecords: 128,
} as const

export function replayPinnedPublicProduct(input: {
  tenantId: string
  originalUtf8: string
  retrievedAt: string
  support: { unit: "dimensionless-planetary-k" | null; geometry: null; timeBasis: "RAW_SOURCE_LABELS_ONLY" }
}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(input.tenantId)) fail("An explicit bounded tenant is required.")
  if (input.support.geometry !== null || input.support.timeBasis !== "RAW_SOURCE_LABELS_ONLY") fail("This product has no geometry, and its time labels stay raw.")
  if (input.support.unit !== "dimensionless-planetary-k" && input.support.unit !== null) fail("Planetary K requires its declared dimensionless unit or explicit unknown support.")
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.retrievedAt) || new Date(input.retrievedAt).toISOString() !== input.retrievedAt) fail("Retrieval time must be a canonical UTC instant.")
  const bytes = Buffer.from(input.originalUtf8, "utf8")
  if (bytes.length < 1 || bytes.length > PINNED_PUBLIC_PRODUCT.maxBytes || bytes.toString("utf8") !== input.originalUtf8) fail("Original product bytes exceed the pinned budget or are not UTF-8.")
  const parsed = JSON.parse(input.originalUtf8) as unknown
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > PINNED_PUBLIC_PRODUCT.maxRecords || parsed.some(row => !row || typeof row !== "object" || Array.isArray(row))) fail("The pinned product replay accepts one bounded array of object rows.")
  const rows = parsed.map(row => {
    const record = row as Record<string, unknown>
    if (Object.keys(record).some(key => /password|secret|token|apikey|api_key|credential/i.test(key))) fail("A public product replay cannot carry a key or credential.")
    if (typeof record.time_tag !== "string" || record.time_tag.length < 1 || record.time_tag.length > 128) fail("Each row needs its raw time label.")
    const kp = Object.hasOwn(record, "Kp") ? record.Kp : null
    if (kp !== null && (typeof kp !== "number" || !Number.isFinite(kp) || typeof record.Kp === "boolean")) fail("A missing planetary K stays unknown; a present value must be finite.")
    return { timeTag: record.time_tag, kp, kpSupport: kp === null || input.support.unit === null ? "UNKNOWN" as const : "DECLARED_UNIT" as const }
  })
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`
  return {
    contract: "pilot.public-product-replay.v1" as const,
    adapterId: PINNED_PUBLIC_PRODUCT.adapterId,
    adapterVersion: PINNED_PUBLIC_PRODUCT.adapterVersion,
    endpoint: PINNED_PUBLIC_PRODUCT.endpoint,
    tenantId: input.tenantId,
    originalUtf8Digest: digest,
    retrievedAt: input.retrievedAt,
    rows,
    liveFetchPerformed: false as const,
    scheduledAcquisitionEnabled: false as const,
    sourceAdmitted: false as const,
    measurementSupportEstablished: false as const,
    geometryEstablished: false as const,
  }
}

function fail(message: string): never { throw new FoundationError("public-product", message, 409) }
