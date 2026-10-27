import { readSpatialBuild } from "./spatial-build"
import { PROJ_AVAILABLE } from "./spatial-registry"

/**
 * The pinned Canadian grids keep their v6 and v7 identities.
 * They are not a NAD83(CSRS) v8 chain. PROJ is not built from the pinned source.
 */

export const PINNED_GRIDS = [
  { file: "ca_nrc_CGG2013an83.tif", family: "v6", role: "geoid" },
  { file: "ca_nrc_HT2_2010v70.tif", family: "v7", role: "height" },
  { file: "ca_nrc_NAD83v70VG.tif", family: "v7", role: "velocity" },
  { file: "ca_nrc_HT2_2010v70_CGG2013a.tif", family: "v7", role: "height" },
] as const

export function planNationalGrid(input: { grids: readonly string[]; targetRealization: string; ballpark: boolean; repoRoot?: string }): {
  status: "refused"
  executed: false
  projInstalled: boolean
  code: "grid-incompatible" | "realization-not-supplied" | "ballpark-refused" | "proj-not-installed" | "operation-not-approved"
  reason: string
} {
  if (input.ballpark) {
    return refused("ballpark-refused", "A ballpark datum fallback is refused.")
  }
  if (input.targetRealization.includes("v8")) {
    return refused("realization-not-supplied", "The pinned grids are v6 and v7 products. They are not a current NAD83(CSRS) v8 chain.")
  }
  const selected = input.grids.map((file) => PINNED_GRIDS.find((grid) => grid.file === file) ?? null)
  if (selected.some((grid) => grid == null)) {
    return refused("realization-not-supplied", "An unpinned grid is not selected.")
  }
  const families = new Set(selected.map((grid) => grid?.family))
  const roles = new Set(selected.map((grid) => grid?.role))
  if (families.has("v6") && families.has("v7") && roles.has("geoid") && roles.has("velocity")) {
    return refused("grid-incompatible", "The v6 geoid is not chained with the v7 velocity grid.")
  }
  if (PROJ_AVAILABLE) {
    return refused("proj-not-installed", "PROJ reported itself available as a general datum engine, which this tree does not allow.", false)
  }
  const built = input.repoRoot ? readSpatialBuild(input.repoRoot) : null
  if (built?.proj.built) {
    return refused(
      "operation-not-approved",
      "PROJ 9.9.0 is built from the pinned source. This grid set is not an approved national operation, so it is not executed.",
      true,
    )
  }
  return refused("proj-not-installed", "PROJ 9.9.0 source is pinned and not built. No grid operation is executed.", false)
}

function refused(
  code: "grid-incompatible" | "realization-not-supplied" | "ballpark-refused" | "proj-not-installed" | "operation-not-approved",
  reason: string,
  projInstalled = false,
) {
  return { status: "refused" as const, executed: false as const, projInstalled, code, reason }
}
