import { propagate, twoline2satrec } from "satellite.js"

import { FoundationError, hashCanonical } from "../foundation/canonical"

export type Vector3 = readonly [number, number, number]

export type OrbitalElements = {
  contract: "orbital.elements.v1"
  id: string
  workspaceId: string
  source: "TLE"
  epochEncoding: string
  frame: "TEME"
  propagator: "SGP4"
  line1: string
  line2: string
  admission: "UNADMITTED"
  retainedDigest: string
}

export type OrbitalState = {
  contract: "orbital.state.v1"
  id: string
  workspaceId: string
  origin: string
  frame: string
  convention: string
  position: Vector3
  velocity: Vector3
  positionUnit: "metre" | "kilometre"
  velocityUnit: "metre-per-second" | "kilometre-per-second"
  epoch: string
  timeScale: string
  covariance: "UNKNOWN" | { values: readonly number[]; preservedCorrelation: true }
  status: "measured" | "interpolated" | "propagated"
  model: string | null
  validity: string | null
  admission: "UNADMITTED"
  retainedDigest: string
}

const AMBIGUOUS = new Set(["ECI", "ECEF", "J2000"])

export function retainElements(input: Omit<OrbitalElements, "contract" | "admission" | "frame" | "propagator" | "source"> & { frame: string; propagator: string }): OrbitalElements {
  if (input.frame !== "TEME" || input.propagator !== "SGP4") {
    throw new FoundationError("orbital-product", "These elements are a TLE/SGP4 product in TEME. They are not GCRS, ICRF, or J2000.")
  }
  return {
    contract: "orbital.elements.v1",
    source: "TLE",
    frame: "TEME",
    propagator: "SGP4",
    admission: "UNADMITTED",
    id: input.id,
    workspaceId: input.workspaceId,
    epochEncoding: input.epochEncoding,
    line1: input.line1,
    line2: input.line2,
    retainedDigest: input.retainedDigest,
  }
}

export function propagateElements(): { status: "refused"; reason: string } {
  return {
    status: "refused",
    reason: "SGP4 propagation needs a retained element set, an instant, and a validity window. Calling it with no arguments does not run it.",
  }
}

/** SGP4 via satellite.js. The state stays TEME. It is not ICRF, GCRS, J2000, or a ground track. */
export function propagateTo(
  elements: OrbitalElements,
  atUtc: string,
  validityHours: number,
): OrbitalState | { status: "refused"; reason: string } {
  if (!Number.isFinite(validityHours) || validityHours <= 0 || validityHours > 72) {
    return { status: "refused", reason: "Propagation needs a validity window of at most 72 hours. A longer run is not claimed." }
  }
  const epoch = tleEpochUtc(elements.epochEncoding)
  const at = Date.parse(atUtc)
  const epochMillis = Date.parse(epoch)
  if (Number.isNaN(at) || Number.isNaN(epochMillis)) {
    return { status: "refused", reason: "The propagation instant or the TLE epoch did not parse." }
  }
  if (Math.abs(at - epochMillis) > validityHours * 3_600_000) {
    return { status: "refused", reason: "The instant is outside the declared validity window. SGP4 was not run." }
  }
  const satrec = twoline2satrec(elements.line1, elements.line2)
  if (satrec.error !== 0) {
    return { status: "refused", reason: "The TLE was not accepted by SGP4." }
  }
  const propagated = propagate(satrec, new Date(at))
  if (typeof propagated.position !== "object" || typeof propagated.velocity !== "object") {
    return { status: "refused", reason: "SGP4 did not return a position and velocity. No state was invented." }
  }
  const position = propagated.position
  const velocity = propagated.velocity
  return {
    contract: "orbital.state.v1",
    id: `${elements.id}-prop`,
    workspaceId: elements.workspaceId,
    origin: "geocenter",
    frame: "TEME",
    convention: "TEME",
    position: [position.x * 1000, position.y * 1000, position.z * 1000],
    velocity: [velocity.x * 1000, velocity.y * 1000, velocity.z * 1000],
    positionUnit: "metre",
    velocityUnit: "metre-per-second",
    epoch: atUtc,
    timeScale: "UTC",
    covariance: "UNKNOWN",
    status: "propagated",
    model: "sgp4.satellite.js@5.0.0",
    validity: `${epoch}/${validityHours}h`,
    admission: "UNADMITTED",
    retainedDigest: `sha256:${hashCanonical({ elements: elements.retainedDigest, atUtc, validityHours })}`,
  }
}

export function tleEpochUtc(encoding: string): string {
  const match = /^(\d{2})(\d{3}(?:\.\d+)?)$/.exec(encoding)
  if (!match) throw new FoundationError("orbital-product", "The TLE epoch encoding was not read.")
  const year = Number(match[1])
  const fullYear = year >= 57 ? 1900 + year : 2000 + year
  const day = Number(match[2])
  const millis = Date.UTC(fullYear, 0, 1) + (day - 1) * 86_400_000
  return new Date(millis).toISOString()
}

export function interpolateStates(left: OrbitalState, right: OrbitalState, at: string): OrbitalState {
  if (left.frame !== right.frame || left.convention !== right.convention || left.origin !== right.origin) {
    throw new FoundationError("interpolation", "Interpolation stays inside one frame, origin, and convention.")
  }
  if (left.positionUnit !== right.positionUnit || left.velocityUnit !== right.velocityUnit) {
    throw new FoundationError("interpolation", "Interpolation does not change units.")
  }
  if (AMBIGUOUS.has(left.frame)) throw new FoundationError("ambiguous-frame", `${left.frame} is not interpolated.`)
  const start = Date.parse(left.epoch)
  const end = Date.parse(right.epoch)
  const instant = Date.parse(at)
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(instant) || end <= start) {
    throw new FoundationError("interpolation", "The state epochs do not form an interval.")
  }
  if (instant < start || instant > end) {
    throw new FoundationError("interpolation", "The instant is outside the supplied states. It is not extrapolated.")
  }
  const fraction = (instant - start) / (end - start)
  return {
    contract: "orbital.state.v1",
    id: `${left.id}-${right.id}-interp`,
    workspaceId: left.workspaceId,
    origin: left.origin,
    frame: left.frame,
    convention: left.convention,
    position: mix(left.position, right.position, fraction),
    velocity: mix(left.velocity, right.velocity, fraction),
    positionUnit: left.positionUnit,
    velocityUnit: left.velocityUnit,
    epoch: at,
    timeScale: left.timeScale,
    covariance: mixCovariance(left.covariance, right.covariance, fraction),
    status: "interpolated",
    model: "linear-interpolation.v1",
    validity: `${left.epoch}/${right.epoch}`,
    admission: "UNADMITTED",
    retainedDigest: `sha256:${hashCanonical({ left: left.id, right: right.id, at })}`,
  }
}

export function retainState(input: Omit<OrbitalState, "contract" | "admission" | "covariance"> & { covariance: OrbitalState["covariance"] | null | 0 }): OrbitalState {
  if (AMBIGUOUS.has(input.frame)) {
    throw new FoundationError("ambiguous-frame", `${input.frame} does not resolve origin and convention.`)
  }
  if (input.frame === "TEME" && (input.convention === "ICRF" || input.convention === "GCRS" || input.convention === "J2000")) {
    throw new FoundationError("orbital-product", "TEME is not relabeled ICRF, GCRS, or J2000.")
  }
  if (input.covariance == null || input.covariance === 0) {
    throw new FoundationError("covariance", "Unknown covariance stays unknown. It is not stored as zero uncertainty.")
  }
  return { ...input, contract: "orbital.state.v1", admission: "UNADMITTED", covariance: input.covariance }
}

export function iersTerrestrialToCelestial(input: { polarMotion: number | null; ut1MinusUtc: number | null; bulletin: "IERS-2010" | "working-update" | null }): { status: "refused"; reason: string } {
  if (input.bulletin === "working-update") {
    return { status: "refused", reason: "A working Earth-orientation update is not the approved IERS Conventions 2010 series." }
  }
  if (input.polarMotion == null || input.ut1MinusUtc == null || input.bulletin == null) {
    return { status: "refused", reason: "Polar motion and UT1 are missing. They are not set to zero." }
  }
  return {
    status: "refused",
    reason: "Polar motion and UT1 are present, but this call has no two-part TT and UT1 dates. The basic iauC2t06a profile is separate, and dX/dY are not applied here.",
  }
}

/** Common-origin rotating frame: v' = R v + ω × r. A position matrix applied to velocity alone is refused. */
export function transformState(input: {
  position: Vector3
  velocity: Vector3
  rotation: readonly [Vector3, Vector3, Vector3]
  omega: Vector3 | null
  originDisplacement: Vector3 | null
  originVelocity: Vector3 | null
}): { position: Vector3; velocity: Vector3 } {
  if (input.originDisplacement && !input.originVelocity) {
    throw new FoundationError("state-transform", "An origin change needs the origin velocity as well as the displacement.")
  }
  if (!input.omega) {
    throw new FoundationError(
      "state-transform",
      "A rotating frame needs the rotation-rate term. Rotating the velocity vector by itself is not the state transform.",
    )
  }
  assertOrthogonal(input.rotation)
  const rotatedPosition = apply(input.rotation, input.position)
  const rotatedVelocity = apply(input.rotation, input.velocity)
  const spin = cross(input.omega, input.position)
  return {
    position: rotatedPosition,
    velocity: [rotatedVelocity[0] + spin[0], rotatedVelocity[1] + spin[1], rotatedVelocity[2] + spin[2]],
  }
}

export function inertialVelocityOfFixedGround(position: Vector3, omega: Vector3): Vector3 {
  return cross(omega, position)
}

export function propagateCovariance(
  covariance: OrbitalState["covariance"],
  jacobian: readonly [Vector3, Vector3, Vector3],
): { values: number[]; preservedCorrelation: true } {
  if (covariance === "UNKNOWN") {
    throw new FoundationError("covariance", "Unknown covariance is not propagated and is not zero.")
  }
  const c = covariance.values
  if (c.length !== 9) throw new FoundationError("covariance", "A 3×3 covariance is required, including cross terms.")
  assertOrthogonal(jacobian)
  const rows = jacobian
  const matrix = [c.slice(0, 3), c.slice(3, 6), c.slice(6, 9)] as unknown as Vector3[]
  const rotated = rows.map((row) => {
    const rc = [
      dot(row, [matrix[0]![0], matrix[1]![0], matrix[2]![0]]),
      dot(row, [matrix[0]![1], matrix[1]![1], matrix[2]![1]]),
      dot(row, [matrix[0]![2], matrix[1]![2], matrix[2]![2]]),
    ] as Vector3
    return rc
  })
  const values = rotated.flatMap((row) => rows.map((col) => dot(row, col)))
  return { values, preservedCorrelation: true }
}

export function groundTrackDisplay(state: OrbitalState):
  | { status: "refused"; reason: string; navigational: false; longitude: null; latitude: null }
  | { status: "display"; reason: string; navigational: false; longitude: number; latitude: number; ellipsoid: "GRS80" } {
  if (state.covariance === "UNKNOWN" || !state.epoch) {
    return { status: "refused", reason: "A ground track needs an epoch and a covariance. Unknown uncertainty is not drawn as a precise line.", navigational: false, longitude: null, latitude: null }
  }
  if (!state.frame.startsWith("ITRF") || state.convention !== "GRS80" || state.positionUnit !== "metre") {
    return {
      status: "refused",
      reason: "A ground-track display is the closed-form GRS80 geodetic position of an ITRF state. TEME is not converted, and PROJ is not used.",
      navigational: false,
      longitude: null,
      latitude: null,
    }
  }
  const geodetic = geodeticGrs80(state.position)
  return {
    status: "display",
    reason: "Closed-form geodetic display on GRS80. Not a navigation solution and not a datum shift.",
    navigational: false,
    longitude: geodetic.longitude,
    latitude: geodetic.latitude,
    ellipsoid: "GRS80",
  }
}

function apply(rotation: readonly [Vector3, Vector3, Vector3], vector: Vector3): Vector3 {
  return [
    dot(rotation[0], vector),
    dot(rotation[1], vector),
    dot(rotation[2], vector),
  ]
}

function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: Vector3, b: Vector3): Vector3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function mix(left: Vector3, right: Vector3, fraction: number): Vector3 {
  return [
    left[0] + (right[0] - left[0]) * fraction,
    left[1] + (right[1] - left[1]) * fraction,
    left[2] + (right[2] - left[2]) * fraction,
  ]
}

function mixCovariance(
  left: OrbitalState["covariance"],
  right: OrbitalState["covariance"],
  fraction: number,
): OrbitalState["covariance"] {
  if (left === "UNKNOWN" || right === "UNKNOWN" || left.values.length !== 9 || right.values.length !== 9) return "UNKNOWN"
  return {
    values: left.values.map((value, index) => value + ((right.values[index] ?? value) - value) * fraction),
    preservedCorrelation: true,
  }
}

function geodeticGrs80(position: Vector3): { longitude: number; latitude: number } {
  const a = 6_378_137
  const f = 1 / 298.257222101
  const b = a * (1 - f)
  const e2 = (a * a - b * b) / (a * a)
  const ep2 = (a * a - b * b) / (b * b)
  const [x, y, z] = position
  const p = Math.hypot(x, y)
  const theta = Math.atan2(z * a, p * b)
  const longitude = Math.atan2(y, x) * (180 / Math.PI)
  const latitude = Math.atan2(
    z + ep2 * b * Math.sin(theta) ** 3,
    p - e2 * a * Math.cos(theta) ** 3,
  ) * (180 / Math.PI)
  return { longitude, latitude }
}

function assertOrthogonal(rotation: readonly [Vector3, Vector3, Vector3]) {
  const rows = rotation
  for (const row of rows) {
    const norm = Math.hypot(row[0], row[1], row[2])
    if (Math.abs(norm - 1) > 1e-9) throw new FoundationError("rotation", "The rotation row is not a unit vector.")
  }
  if (Math.abs(dot(rows[0], rows[1])) > 1e-9 || Math.abs(dot(rows[0], rows[2])) > 1e-9 || Math.abs(dot(rows[1], rows[2])) > 1e-9) {
    throw new FoundationError("rotation", "The rotation is not orthogonal. This test is not applied to a map projection.")
  }
}
