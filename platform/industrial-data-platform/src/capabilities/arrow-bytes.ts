import { FoundationError, sha256 } from "../foundation/canonical"

const MAGIC = Buffer.from("ARROW1")
const SCHEMA = Buffer.from("orphic-f64-one")

/** One pinned little-endian float64 copy. This does not adopt an Arrow runtime, a warm worker, or jlrs. */
export function inspectPinnedArrowFile(input: {
  bytes: Buffer
  mediaType: string
  byteLength: number
  contentDigest: string
  requestWarmWorker: boolean
  requestJlrs: boolean
}) {
  if (!Buffer.isBuffer(input.bytes) || input.bytes.length !== input.byteLength || input.byteLength < MAGIC.length * 2 + SCHEMA.length + 8 || input.byteLength > 1_048_576) {
    fail("Arrow inspection requires the declared bytes inside the inspection bound.")
  }
  if (input.mediaType !== "application/vnd.apache.arrow.file" || input.contentDigest !== `sha256:${sha256(input.bytes)}`) {
    fail("Arrow inspection requires the arrow-file media type and the exact content digest.")
  }
  const pinned = input.bytes.subarray(0, MAGIC.length).equals(MAGIC)
    && input.bytes.subarray(input.bytes.length - MAGIC.length).equals(MAGIC)
    && input.bytes.subarray(MAGIC.length, MAGIC.length + SCHEMA.length).equals(SCHEMA)
    && input.bytes.length === MAGIC.length + SCHEMA.length + 8 + MAGIC.length
  const value = pinned ? input.bytes.readDoubleLE(MAGIC.length + SCHEMA.length) : null
  return {
    contract: "capability.arrow-pinned-schema.v1" as const,
    decoded: pinned && value !== null && Number.isFinite(value),
    values: pinned && value !== null && Number.isFinite(value) ? [value] : [],
    valuesAreCopy: true as const,
    sourceBytesRetained: false as const,
    apacheArrowIpcFullyDecoded: false as const,
    warmWorkerAdopted: false as const,
    jlrsAdopted: false as const,
    runtimeDecoderAdopted: false as const,
    catalogInterchangeChanged: false as const,
    reason: !pinned ? "UNSUPPORTED_ARROW_SCHEMA" as const : !Number.isFinite(value) ? "NON_FINITE_VALUE" as const : input.requestWarmWorker || input.requestJlrs ? "ADOPTION_REFUSED_PINNED_COPY_ONLY" as const : "PINNED_SCHEMA_COPY_ONLY" as const,
  }
}

function fail(message: string): never { throw new FoundationError("arrow-bytes", message, 409) }
