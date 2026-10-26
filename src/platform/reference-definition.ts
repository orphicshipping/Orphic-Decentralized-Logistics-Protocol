import { FoundationError, hashCanonical } from "../foundation/canonical"
import { REGISTRY_REVISION } from "./spatial-registry"

export type ReferenceDefinition = {
  contract: "reference.definition.v1"
  registryRevision: typeof REGISTRY_REVISION
  identifier: string
  realization: string | null
  origin: string
  centralBody: string | null
  axisOrder: readonly string[]
  handedness: "right" | "left" | "unknown"
  units: readonly string[]
  dimension: number
  referenceEpoch: string | null
  validity: string
  digest: string
}

export function defineReference(input: Omit<ReferenceDefinition, "contract" | "registryRevision" | "digest">): ReferenceDefinition {
  if (!input.identifier || input.axisOrder.length === 0 || input.units.length === 0) {
    throw new FoundationError("reference", "A reference definition needs an identifier, axes, and units.")
  }
  if (input.identifier === "ECI" || input.identifier === "ECEF" || input.identifier === "J2000") {
    throw new FoundationError(
      "ambiguous-frame",
      `${input.identifier} does not name an origin, realization, and convention.`,
    )
  }
  const body = { ...input, contract: "reference.definition.v1" as const, registryRevision: REGISTRY_REVISION }
  return { ...body, digest: hashCanonical(body) }
}

export const CRS84 = defineReference({
  identifier: "OGC:CRS84",
  realization: null,
  origin: "geocenter",
  centralBody: "Earth",
  axisOrder: ["longitude", "latitude"],
  handedness: "right",
  units: ["degree", "degree"],
  dimension: 2,
  referenceEpoch: null,
  validity: "GeoJSON interchange. Not EPSG:4326 axis order.",
})

export const EPSG_4326 = defineReference({
  identifier: "EPSG:4326",
  realization: null,
  origin: "geocenter",
  centralBody: "Earth",
  axisOrder: ["latitude", "longitude"],
  handedness: "right",
  units: ["degree", "degree"],
  dimension: 2,
  referenceEpoch: null,
  validity: "Formal EPSG axis order is latitude, longitude.",
})
