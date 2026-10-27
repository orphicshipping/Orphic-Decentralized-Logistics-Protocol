import { FoundationError, hashCanonical } from "../foundation/canonical"

/**
 * Small-angle Helmert on a declared synthetic frame.
 * National frames are refused: PROJ is not installed and no grid is pinned.
 * A caller-supplied parameter set is not applied to NAD83, WGS 84, or ITRF.
 */

const ARCSEC = Math.PI / (180 * 3600)

export type HelmertParameters = {
  sourceFrame: string
  targetFrame: string
  epoch: string
  translationMetres: readonly [number, number, number]
  rotationArcSeconds: readonly [number, number, number]
  scalePartsPerBillion: number
  citation: string
}

export function datumShift(
  position: readonly [number, number, number],
  parameters: HelmertParameters,
): {
  position: [number, number, number]
  parameterDigest: string
  proj: false
  grid: false
  verifiedNationalRealization: false
  accuracyImproved: false
  admission: "UNADMITTED"
} {
  if (!parameters.sourceFrame.startsWith("synthetic-frame:") || !parameters.targetFrame.startsWith("synthetic-frame:")) {
    throw new FoundationError(
      "grid-absent",
      "A national or registered datum shift needs PROJ and a pinned grid. Neither is present, so those frames are not shifted.",
    )
  }
  if (!parameters.epoch || !parameters.citation.trim()) {
    throw new FoundationError("datum-shift", "A datum shift needs an epoch and a citation for its parameters.")
  }
  const translation = parameters.translationMetres
  const rotation = parameters.rotationArcSeconds
  if (translation.some((value) => !Number.isFinite(value) || Math.abs(value) > 1000)) {
    throw new FoundationError("datum-shift", "Translation is missing or outside the small-shift bound of 1000 metres.")
  }
  if (rotation.some((value) => !Number.isFinite(value) || Math.abs(value) > 10)) {
    throw new FoundationError("datum-shift", "Rotation is missing or outside the small-angle bound of 10 arcseconds.")
  }
  if (!Number.isFinite(parameters.scalePartsPerBillion) || Math.abs(parameters.scalePartsPerBillion) > 1000) {
    throw new FoundationError("datum-shift", "Scale is missing or outside the bound of 1000 parts per billion.")
  }
  const [rx, ry, rz] = rotation.map((value) => value * ARCSEC) as [number, number, number]
  const scale = parameters.scalePartsPerBillion * 1e-9
  const [x, y, z] = position
  const factor = 1 + scale
  const shifted: [number, number, number] = [
    translation[0] + factor * (x - rz * y + ry * z),
    translation[1] + factor * (rz * x + y - rx * z),
    translation[2] + factor * (-ry * x + rx * y + z),
  ]
  return {
    position: shifted,
    parameterDigest: hashCanonical(parameters),
    proj: false,
    grid: false,
    verifiedNationalRealization: false,
    accuracyImproved: false,
    admission: "UNADMITTED",
  }
}
