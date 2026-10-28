import { FoundationError } from "../foundation/canonical"

export type CapabilityArrayArtifact = {
  contract: "capability.array-artifact.v1"
  tenantId: string
  objectKey: string
  contentDigest: string
  byteLength: number
  mediaType: "application/vnd.apache.arrow.file" | "application/vnd.apache.arrow.stream" | "application/vnd.orphic.typed-array"
  layout: { dtype: "float64" | "float32" | "int32" | "uint32" | "int16" | "uint16" | "int8" | "uint8"; endian: "little" | "big"; shape: number[]; order: "C"; byteOffset: number }
}

/** Descriptor validation only. Object custody and byte decoding remain separate owner checks; no universal zero-copy promise. */
export function validateCapabilityArrayArtifact(value: CapabilityArrayArtifact, tenantId: string): CapabilityArrayArtifact {
  if (!plain(value) || !exact(value, ["contract", "tenantId", "objectKey", "contentDigest", "byteLength", "mediaType", "layout"])
    || value.contract !== "capability.array-artifact.v1" || value.tenantId !== tenantId
    || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId) || !/^sha256:[a-f0-9]{64}$/.test(value.contentDigest)
    || value.objectKey !== `artifacts/by-digest/${value.contentDigest.slice(7)}`
    || !Number.isSafeInteger(value.byteLength) || value.byteLength < 1 || value.byteLength > 2 ** 40
    || !["application/vnd.apache.arrow.file", "application/vnd.apache.arrow.stream", "application/vnd.orphic.typed-array"].includes(value.mediaType)) fail()
  const layout = value.layout
  if (!plain(layout) || !exact(layout, ["dtype", "endian", "shape", "order", "byteOffset"])
    || !["little", "big"].includes(layout.endian) || layout.order !== "C" || !Array.isArray(layout.shape) || layout.shape.length < 1 || layout.shape.length > 8
    || layout.shape.some(d => !Number.isSafeInteger(d) || d < 1) || !Number.isSafeInteger(layout.byteOffset) || layout.byteOffset < 0) fail()
  const widths: Record<string, number> = { float64: 8, float32: 4, int32: 4, uint32: 4, int16: 2, uint16: 2, int8: 1, uint8: 1 }
  const width = widths[layout.dtype]
  if (!width) fail()
  const bytes = layout.shape.reduce((count, dimension) => count * BigInt(dimension), BigInt(width))
  if (bytes > BigInt(value.byteLength) || BigInt(layout.byteOffset) + bytes > BigInt(value.byteLength) || layout.byteOffset % width !== 0) fail()
  if (value.mediaType === "application/vnd.orphic.typed-array" && bytes + BigInt(layout.byteOffset) !== BigInt(value.byteLength)) fail()
  return structuredClone(value)
}

function plain(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) }
function exact(value: object, keys: string[]): boolean { return Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key)) }
function fail(): never { throw new FoundationError("capability-array-layout", "Array artifacts require exact tenant/content custody, bounded shape/length, dtype, endianness and contiguous layout. Arrow decoding and GPU transfer need separate validation.", 409) }
