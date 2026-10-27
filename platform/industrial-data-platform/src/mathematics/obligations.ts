import type { JobObligation, NormalizedObservation } from "../platform/contracts"
import { spatialApplicability } from "../platform/spatial-registry"

/**
 * Executable obligations. A name in `preserves` does not satisfy these.
 * Status "checked" means this execution's input and output were tested.
 * Nothing here is formally established.
 */

export function checkObservation(observation: NormalizedObservation): JobObligation[] {
  const digestHolds = observation.contentDigest === `sha256:${observation.artifactHash}`
  const unadmitted =
    observation.standing === "UNADMITTED" &&
    observation.canonicalId === null &&
    observation.scientificAuthority === false
  const missing = Object.entries(observation.native).filter(
    ([, field]) => field.presence === "MISSING_MARKER" && (field.typed === 0 || field.typed === "0"),
  )
  const coordinatesInvented = observation.spatial.geometry !== null || observation.spatial.presence !== "UNAVAILABLE"
  return [
    result(
      "obligation.content-digest.v1",
      digestHolds,
      digestHolds ? "The observation cites the retained bytes." : "The observation digest does not match the retained bytes.",
    ),
    result(
      "obligation.unadmitted.v1",
      unadmitted,
      unadmitted ? "The observation stays unadmitted." : "A parser result tried to admit, identify, or authorize itself.",
    ),
    result(
      "obligation.missing-marker.v1",
      missing.length === 0,
      missing.length === 0 ? "Missing markers were not recorded as zero." : `${missing.map(([name]) => name).join(", ")} is missing and was recorded as zero.`,
    ),
    result(
      "obligation.no-invented-coordinates.v1",
      !coordinatesInvented,
      coordinatesInvented ? "The source specification invented coordinates." : "No coordinates were invented for this slice.",
    ),
  ]
}

export function spatialApplicabilityObligation(sourceId: string): JobObligation {
  const applicability = spatialApplicability(sourceId)
  return {
    id: "obligation.spatial-applicability.v1",
    version: "v1",
    scope: "job",
    status: applicability === "not-applicable" ? "not-applicable" : "unverified",
    detail:
      applicability === "not-applicable"
        ? "This retained slice has no coordinates. Spatial checks are not applicable."
        : "This source would carry positions, but no capture is authorized. Spatial ingestion did not run.",
  }
}

export function obligationsRefuse(results: readonly JobObligation[]): boolean {
  return results.some((item) => item.status === "refused")
}

function result(id: string, holds: boolean, detail: string): JobObligation {
  return {
    id,
    version: "v1",
    scope: "observation",
    status: holds ? "checked" : "refused",
    detail,
  }
}
