import { FoundationError } from "../foundation/canonical"

/**
 * A place is context for a decision. Coordinates without a frame are refused.
 * A frame and an uncertainty still do not make a survey certificate.
 */

export function placeContext(input: {
  name: string
  lon: number | null
  lat: number | null
  frame: string | null
  uncertainty: string | null
  freshness: string | null
}) {
  const hasCoordinate = input.lon != null || input.lat != null
  if (hasCoordinate && !input.frame) {
    throw new FoundationError("frame", "A coordinate without a frame is not a location.")
  }
  return {
    name: input.name,
    frame: input.frame,
    uncertainty: input.uncertainty,
    freshness: input.freshness,
    coordinates: hasCoordinate ? { lon: input.lon, lat: input.lat } : null,
    geodeticCertificate: false as const,
    navigational: false as const,
  }
}
