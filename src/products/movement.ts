import { FoundationError } from "../foundation/canonical"
import { dataStamp, type DataStamp, type StampRole, type TimeScaleName } from "../platform/data-stamp"

/**
 * A consignment scope built from stated constraints.
 * Status changes only when an event brings its own time stamp.
 */

export type Mode = "land" | "air" | "sea"

export type MovementInput = {
  commodity: string
  stops: string[]
  modes: Mode[]
  constraints: string[]
  massKg: number | null
}

export type Leg = {
  index: number
  mode: Mode
  from: string
  to: string
  operator: null
  booked: false
}

export type Movement = {
  commodity: string
  stops: string[]
  modes: Mode[]
  constraints: string[]
  mass: { presence: "stated" | "unknown"; kilograms: number | null }
  legs: Leg[]
  handoffs: { afterLeg: number; place: string; operator: null }[]
  status: "refused" | "scope-drafted" | "observed"
  missing: string[]
  events: { status: string; stamp: DataStamp }[]
  price: null
  insuranceOffered: false
  customsOffered: false
}

const MODES = new Set<Mode>(["land", "air", "sea"])

export function draftMovement(input: MovementInput): Movement {
  const missing: string[] = []
  const commodity = input.commodity.trim()
  const stops = input.stops.map((stop) => stop.trim()).filter(Boolean)
  if (!commodity) missing.push("commodity")
  if (stops.length < 2) missing.push("origin-and-destination")
  if (input.modes.length === 0 || input.modes.some((mode) => !MODES.has(mode))) missing.push("mode")
  if (input.modes.length > 0 && stops.length !== input.modes.length + 1) missing.push("stops-do-not-match-legs")
  if (input.constraints.length === 0) missing.push("constraints")
  const legs: Leg[] = missing.length
    ? []
    : input.modes.map((mode, index) => ({
        index,
        mode,
        from: stops[index],
        to: stops[index + 1],
        operator: null,
        booked: false,
      }))
  return {
    commodity,
    stops,
    modes: input.modes,
    constraints: input.constraints,
    mass: input.massKg == null ? { presence: "unknown", kilograms: null } : { presence: "stated", kilograms: input.massKg },
    legs,
    handoffs: legs.slice(0, -1).map((leg, index) => ({ afterLeg: index, place: leg.to, operator: null })),
    status: missing.length ? "refused" : "scope-drafted",
    missing,
    events: [],
    price: null,
    insuranceOffered: false,
    customsOffered: false,
  }
}

export function recordMovementStatus(
  movement: Movement,
  input: { status: string; role: StampRole; value: string | null; scale: TimeScaleName | null },
): Movement {
  if (movement.status === "refused") {
    throw new FoundationError("movement", "A refused scope does not take a status.")
  }
  const stamps = dataStamp({
    phenomenon: input.role === "phenomenon" && input.value && input.scale ? { value: input.value, scale: input.scale } : null,
    result: input.role === "result" && input.value && input.scale ? { value: input.value, scale: input.scale } : null,
    publication: input.role === "publication" && input.value && input.scale ? { value: input.value, scale: input.scale } : null,
    receipt: input.role === "receipt" && input.value && input.scale ? { value: input.value, scale: input.scale } : null,
    ledger: input.role === "ledger" && input.value && input.scale ? { value: input.value, scale: input.scale } : null,
  })
  const stamp = stamps.find((item) => item.role === input.role)
  if (!stamp || stamp.presence !== "present") {
    throw new FoundationError("movement", "A status needs its own time stamp. A predicted now is not an observation.")
  }
  return {
    ...movement,
    status: "observed",
    events: [...movement.events, { status: input.status, stamp }],
  }
}

export const WORKED_LAND_MOVEMENT: MovementInput = {
  commodity: "diesel",
  stops: ["US Gulf Coast", "Chicago"],
  modes: ["land"],
  constraints: ["on-highway"],
  massKg: null,
}

export const WORKED_MULTIMODAL: MovementInput = {
  commodity: "copper",
  stops: ["mine gate", "load port", "discharge port", "plant"],
  modes: ["land", "sea", "land"],
  constraints: ["named ports required before booking"],
  massKg: null,
}
