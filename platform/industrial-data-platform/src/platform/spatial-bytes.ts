import { FoundationError, sha256 } from "../foundation/canonical"
import { PINNED_GRIDS } from "./grid-compatibility"

const FORMATS = ["COG", "LAS", "IFC", "GEOID"] as const
type SpatialFormat = typeof FORMATS[number]
const HEIGHTS = ["ELLIPSOIDAL", "ORTHOMETRIC", "NONE"] as const
const AXES = ["EAST_NORTH", "NORTH_EAST", "NONE"] as const

/** Header and declared-frame contract only. Bytes are digested, not retained, decompressed, or transformed. */
export function assessSpatialBytes(input: {
  format: SpatialFormat
  bytes: Buffer
  declaredByteLength: number
  crs: string
  heightReference: typeof HEIGHTS[number]
  axisOrder: typeof AXES[number]
  epoch: string | null
  compressed: boolean
  partial: boolean
  gridFile: string | null
  companionGrids: readonly string[]
}) {
  if (!FORMATS.includes(input.format) || !HEIGHTS.includes(input.heightReference) || !AXES.includes(input.axisOrder)) fail("The spatial format, height and axis must be one of the declared choices.")
  if (!Buffer.isBuffer(input.bytes) || !Number.isSafeInteger(input.declaredByteLength) || input.declaredByteLength !== input.bytes.length || input.bytes.length < 1 || input.bytes.length > 1_048_576) {
    fail("Spatial bytes must match their declared length inside the inspection bound.")
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_:./()-]{0,80}$/.test(input.crs)) fail("A spatial byte contract requires an explicit CRS label.")
  if (input.epoch !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(input.epoch) || Number.isNaN(Date.parse(`${input.epoch}T00:00:00.000Z`)))) fail("A spatial epoch must be an explicit UTC date or null.")
  const holds: string[] = []
  if (input.partial || input.bytes.length < minimum(input.format)) holds.push("TRUNCATED")
  if (input.compressed) holds.push("COMPRESSION_NOT_EXECUTED")
  if (!magic(input.format, input.bytes)) holds.push("MAGIC_MISMATCH")
  if (input.format === "IFC") {
    if (input.heightReference !== "NONE" || input.axisOrder !== "NONE") holds.push("IFC_FRAME_NOT_APPLICABLE")
  } else if (input.axisOrder === "NONE" || input.heightReference === "NONE" || input.epoch === null) holds.push("FRAME_INCOMPLETE")
  if (input.heightReference === "ORTHOMETRIC" && input.format !== "GEOID" && input.gridFile !== "ca_nrc_CGG2013an83.tif") holds.push("HEIGHT_GEOID_UNBOUND")
  if (input.format === "GEOID") {
    const grid = PINNED_GRIDS.find(item => item.file === input.gridFile)
    if (!grid || grid.role !== "geoid") holds.push("UNPINNED_GEOID")
    const companions = input.companionGrids.map(file => PINNED_GRIDS.find(item => item.file === file) ?? null)
    if (companions.some(item => item == null)) holds.push("UNPINNED_COMPANION")
    if (grid?.family === "v6" && companions.some(item => item?.family === "v7" && item.role === "velocity")) holds.push("GEOID_VELOCITY_CHAIN_REFUSED")
  } else if (input.gridFile !== null || input.companionGrids.length > 0) holds.push("GRID_NOT_APPLICABLE")
  return {
    contract: "platform.spatial-bytes.v1" as const,
    format: input.format,
    byteLength: input.bytes.length,
    contentDigest: sha256(input.bytes),
    bytesRetained: false as const,
    crs: input.crs,
    heightReference: input.heightReference,
    axisOrder: input.axisOrder,
    epoch: input.epoch,
    status: holds.length === 0 ? "REVIEWABLE_BYTE_CONTRACT" as const : "HELD" as const,
    holds,
    decompressionExecuted: false as const,
    gridTransformationExecuted: false as const,
    geodeticQualificationEstablished: false as const,
  }
}

function minimum(format: SpatialFormat) {
  return format === "COG" || format === "GEOID" ? 8 : format === "LAS" ? 4 : 16
}
function magic(format: SpatialFormat, bytes: Buffer) {
  if (format === "COG" || format === "GEOID") {
    return bytes.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || bytes.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))
  }
  if (format === "LAS") return bytes.subarray(0, 4).toString("ascii") === "LASF"
  return bytes.subarray(0, 13).toString("ascii") === "ISO-10303-21;"
}
function fail(message: string): never { throw new FoundationError("spatial-bytes", message, 409) }
