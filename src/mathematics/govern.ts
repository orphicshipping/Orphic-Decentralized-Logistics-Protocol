import { FoundationError } from "../foundation/canonical"
import { boundaryMismatch, type Arrow, type TypeObject } from "./contract"

/**
 * A specification may choose an arrow and supply parameters.
 * It may not change what that arrow preserves, refuses, or authorizes.
 */

export type SpecificationRequest = {
  id: string
  arrowId: string
  admit?: boolean
  scientificAuthority?: boolean
  missingAsZero?: boolean
  mergeOnName?: boolean
  preserveDistance?: boolean
  fetchWhenBlocked?: boolean
  composeWith?: TypeObject | null
}

export function governSpecification<In, Out>(arrow: Arrow<In, Out>, spec: SpecificationRequest): Arrow<In, Out> {
  if (spec.arrowId !== arrow.id) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} names ${spec.arrowId}. The declared arrow is ${arrow.id}.`,
    )
  }
  if (spec.admit || spec.scientificAuthority) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} would admit or authorize a result. ${arrow.id} does not grant that.`,
    )
  }
  if (spec.missingAsZero) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} would record a missing value as zero. ${arrow.id} keeps it missing.`,
    )
  }
  if (spec.mergeOnName) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} would merge on a name. Identity stays unresolved.`,
    )
  }
  if (spec.fetchWhenBlocked) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} would fetch a blocked source. The acquisition law does not.`,
    )
  }
  if (spec.preserveDistance && !arrow.obligationIds.includes("obligation.ground-distance.v1")) {
    throw new FoundationError(
      "specification-superseded",
      `${spec.id} would preserve ground distance. ${arrow.id} has no checked distance obligation.`,
    )
  }
  if (spec.composeWith) {
    const mismatch = boundaryMismatch(arrow.codomain, spec.composeWith)
    if (mismatch) {
      throw new FoundationError(
        "specification-superseded",
        `${spec.id} would compose past ${arrow.id}. ${mismatch}`,
      )
    }
  }
  return arrow
}

export function governObservation(observation: {
  standing: string
  scientificAuthority: boolean
  canonicalId: string | null
  contentDigest: string
  artifactHash: string
  spatial: { geometry: null; presence: string }
  native: Record<string, { presence: string; typed: string | number | null }>
}): void {
  if (observation.standing !== "UNADMITTED" || observation.canonicalId !== null || observation.scientificAuthority) {
    throw new FoundationError(
      "specification-superseded",
      "A parser specification cannot admit, identify, or authorize an observation.",
    )
  }
  if (observation.spatial.geometry !== null || observation.spatial.presence !== "UNAVAILABLE") {
    throw new FoundationError(
      "specification-superseded",
      "A source specification cannot invent coordinates.",
    )
  }
  if (observation.contentDigest !== `sha256:${observation.artifactHash}`) {
    throw new FoundationError(
      "specification-superseded",
      "A specification cannot replace the retained digest.",
    )
  }
  for (const [name, field] of Object.entries(observation.native)) {
    if (field.presence === "MISSING_MARKER" && (field.typed === 0 || field.typed === "0")) {
      throw new FoundationError(
        "specification-superseded",
        `${name} is missing. A specification cannot record it as zero.`,
      )
    }
  }
}
