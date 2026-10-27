import { FoundationError } from "../foundation/canonical"
import type { TimeStamp } from "./time-scale"

export type NavigationObservation = {
  contract: "navigation.observation.v1"
  id: string
  workspaceId: string
  kind: "observable"
  constellation: "GPS" | "Galileo" | "unknown"
  signal: string
  encoding: string
  time: TimeStamp
  retainedDigest: string
  admission: "UNADMITTED"
}

export type NavigationSolution = {
  contract: "navigation.solution.v1"
  id: string
  workspaceId: string
  kind: "solution"
  source: "receiver" | "post-processed"
  constellation: "GPS" | "Galileo" | "unknown"
  mode: "3d-fix" | "invalid" | "unknown"
  corrections: { product: string | null; ageSeconds: string | null; stale: boolean }
  antenna: { reference: string; offsetMetres: readonly string[] }
  integrity: { indicator: string | null; meaning: string; verifiedPositionError: false }
  dop: string | null
  positionErrorBound: null
  frame: string
  time: TimeStamp
  retainedDigest: string
  admission: "UNADMITTED"
}

export function decodeNavigationFixture(bytes: Buffer, workspaceId: string): {
  observation: NavigationObservation
  solution: NavigationSolution
} {
  const text = bytes.toString("utf8")
  const parsed = JSON.parse(text) as {
    id: string
    constellation: "GPS" | "Galileo" | "unknown"
    signal: string
    time: TimeStamp
    mode: NavigationSolution["mode"]
    dop: string | null
    integrity: string | null
    correctionAge: string | null
    stale: boolean
    frame: string
  }
  if (parsed.constellation === "Galileo" && parsed.frame === "WGS 84") {
    throw new FoundationError(
      "navigation-frame",
      "Galileo maintains its own terrestrial frame. A Galileo solution is not relabeled WGS 84.",
    )
  }
  if (parsed.dop != null && parsed.integrity == null) {
    // DOP is retained. It is not copied into a position-error bound.
  }
  return {
    observation: {
      contract: "navigation.observation.v1",
      id: `${parsed.id}-observable`,
      workspaceId,
      kind: "observable",
      constellation: parsed.constellation,
      signal: parsed.signal,
      encoding: text,
      time: parsed.time,
      retainedDigest: "",
      admission: "UNADMITTED",
    },
    solution: {
      contract: "navigation.solution.v1",
      id: `${parsed.id}-solution`,
      workspaceId,
      kind: "solution",
      source: "receiver",
      constellation: parsed.constellation,
      mode: parsed.mode,
      corrections: { product: parsed.stale ? "stale" : parsed.correctionAge, ageSeconds: parsed.correctionAge, stale: parsed.stale },
      antenna: { reference: "ARP", offsetMetres: ["0.000"] },
      integrity: {
        indicator: parsed.integrity,
        meaning: parsed.integrity == null ? "Integrity was not supplied." : "Indicator retained with its source meaning.",
        verifiedPositionError: false,
      },
      dop: parsed.dop,
      positionErrorBound: null,
      frame: parsed.frame,
      time: parsed.time,
      retainedDigest: "",
      admission: "UNADMITTED",
    },
  }
}

export function navigationMayTransform(solution: NavigationSolution): { allowed: boolean; reason: string } {
  if (solution.mode === "invalid") return { allowed: false, reason: "An invalid fix is retained and is not transformed." }
  if (solution.corrections.stale) return { allowed: false, reason: "Stale corrections block the transform." }
  if (solution.integrity.indicator == null) return { allowed: false, reason: "Unknown integrity blocks the transform. DOP is not a position-error bound." }
  if (solution.time.coverage !== "in-coverage") return { allowed: false, reason: "The solution time is unresolved or out of coverage." }
  if (solution.dop != null && solution.positionErrorBound !== null) {
    return { allowed: false, reason: "DOP was treated as a verified error bound." }
  }
  return { allowed: true, reason: "Metadata is explicit. The solution stays unadmitted." }
}

export function acquireLiveReceiver(): {
  status: "refused"
  reason: string
  device: null
  positionErrorBound: null
} {
  return {
    status: "refused",
    reason: "No GNSS receiver is attached and no live capture is authorized.",
    device: null,
    positionErrorBound: null,
  }
}

/** RMS of a supplied residual set. DOP is not an input. A shared digest is not an independent calibration. */
export function residualErrorBound(input: {
  solutionDigest: string
  calibrationDigest: string
  residualsMetres: readonly number[]
  independentOfSolution: boolean
}): {
  metres: number | null
  verified: boolean
  surveyAuthority: false
  method: "rms-of-supplied-residuals" | null
  reason: string
} {
  if (input.residualsMetres.length === 0 || input.residualsMetres.some((value) => !Number.isFinite(value))) {
    throw new FoundationError("navigation", "Residuals must be finite metres. An empty set is not zero error.")
  }
  const independent = input.independentOfSolution
    && input.calibrationDigest !== input.solutionDigest
    && input.calibrationDigest.length > 0
    && input.residualsMetres.length >= 3
  if (!independent) {
    return {
      metres: null,
      verified: false,
      surveyAuthority: false,
      method: null,
      reason: "DOP is not a position-error bound, and a residual set that is not independent of the solution is not a verified bound.",
    }
  }
  const meanSquare = input.residualsMetres.reduce((sum, value) => sum + value * value, 0) / input.residualsMetres.length
  return {
    metres: Math.sqrt(meanSquare),
    verified: true,
    surveyAuthority: false,
    method: "rms-of-supplied-residuals",
    reason: "RMS of a supplied residual set that is independent of the solution digest. Not a receiver specification and not a certified accuracy.",
  }
}
