import { canonical, FoundationError } from "../foundation/canonical"

const FIXED = {
  "logistics.polymer-transfer": { scope: "DECLARED_POLYMER_TRANSFER", units: "exact-decimal-kg-and-declared-mass-ppm-basis", time: "EVENT_RECEIPT_VALIDITY_AND_KNOWN_AT" },
  "logistics.domain-freight-brokerage": { scope: "DECLARED_DOMAIN_FREIGHT_BROKERAGE", units: "exact-decimal-kg-m3-chargeable-kg-declared-currency-minor-units-and-utc-day-counts", time: "EVENT_RECEIPT_VALIDITY_AND_KNOWN_AT" },
  "logistics.oversize-dossier": { scope: "DECLARED_OVERSIZE_DOSSIER", units: "exact-decimal-kg-and-local-free-passage-metres", time: "MOVE_INTERVAL_RECEIPT_VALIDITY_AND_KNOWN_AT" },
  "logistics.physical-economy": { scope: "DECLARED_PHYSICAL_ECONOMY", units: "typed-kg-item-hour-km-and-declared-currency-minor-units", time: "UNIFORM_FLOW_WINDOWS_EVENT_RECEIPT_AND_KNOWN_AT" },
  "logistics.shipment-exception": { scope: "DECLARED_SHIPMENT_TIMING", units: "UTC-millisecond-intervals", time: "EVENT_INTERVAL_AND_RECEIPT_AS_OF" },
  "logistics.shipment-exception-evaluation": { scope: "DECLARED_EXCEPTION_LABELS", units: "counts-and-milliseconds", time: "LABEL_RECEIPT_AS_OF" },
  "logistics.material-genealogy": { scope: "DECLARED_MATERIAL_GENEALOGY", units: "exact-decimal-kg", time: "EVENT_AND_RECEIPT_AS_OF" },
  "logistics.supplier-dossier": { scope: "DECLARED_SUPPLIER_DOSSIER", units: "identities-and-UTC-milliseconds", time: "CYCLE_EVENT_RECEIPT_AND_EXPIRY" },
  "logistics.equipment-review": { scope: "DECLARED_EQUIPMENT_EPOCHS", units: "revision-identities-and-claimed-minor-currency-units", time: "EVENT_REVIEW_RECEIPT_AND_EXPIRY" },
  "logistics.action-reconciliation": { scope: "DECLARED_EXTERNAL_EFFECT_HISTORY", units: "identity-and-receipt-claims", time: "EVENT_AUTHORIZATION_EXPIRY_AND_KNOWN_AT" },
} as const
type FixedSemantics = (typeof FIXED)[keyof typeof FIXED] & { effects: "ADVISORY_NO_EXTERNAL_ACTION" }
export type CalibratedWindowSemantics = { scope: "DECLARED_STATIONARY_CALIBRATED_WINDOW"; inputUnit: string; outputUnit: string; frame: string; sourceClock: string; referenceClock: string; jointOrder: string[]; jointUnits: string[]; time: "RELATIVE_SECONDS_NOMINAL_GRID_STATIONARY_HOLD"; uncertainty: "FIRST_ORDER_FULL_JOINT_COVARIANCE"; effects: "ADVISORY_NO_EXTERNAL_ACTION" }
export type DocumentedCapabilitySemantics = FixedSemantics | CalibratedWindowSemantics

export function documentedCapabilitySemantics(id: string, payload?: Record<string, unknown>): DocumentedCapabilitySemantics | null {
  if (Object.hasOwn(FIXED, id)) return { ...FIXED[id as keyof typeof FIXED], effects: "ADVISORY_NO_EXTERNAL_ACTION" }
  if (id !== "measurement.calibrated-window") return null
  if (!payload) fail()
  const clock = record(payload.clock), joint = record(payload.joint)
  return { scope: "DECLARED_STATIONARY_CALIBRATED_WINDOW", inputUnit: declared(payload.inputUnit), outputUnit: declared(payload.outputUnit), frame: declared(payload.frame),
    sourceClock: declared(clock.sourceClock), referenceClock: declared(clock.referenceClock), jointOrder: ordered(joint.order), jointUnits: ordered(joint.units),
    time: "RELATIVE_SECONDS_NOMINAL_GRID_STATIONARY_HOLD", uncertainty: "FIRST_ORDER_FULL_JOINT_COVARIANCE", effects: "ADVISORY_NO_EXTERNAL_ACTION" }
}
export function parseDocumentedSemantics(value: Record<string, unknown>): DocumentedCapabilitySemantics | null {
  for (const [id, profile] of Object.entries(FIXED)) if (profile.scope === value.scope) {
    const expected = documentedCapabilitySemantics(id)!
    if (canonical(value) !== canonical(expected)) fail()
    return expected
  }
  if (value.scope !== "DECLARED_STATIONARY_CALIBRATED_WINDOW") return null
  const expected = documentedCapabilitySemantics("measurement.calibrated-window", { inputUnit: value.inputUnit, outputUnit: value.outputUnit, frame: value.frame,
    clock: { sourceClock: value.sourceClock, referenceClock: value.referenceClock }, joint: { order: value.jointOrder, units: value.jointUnits } })!
  if (canonical(value) !== canonical(expected)) fail()
  return expected
}
export function documentedCapabilityProfile(id: string) {
  if (!Object.hasOwn(FIXED, id) && id !== "measurement.calibrated-window") return null
  return { submission: "EXPLICIT_DOCUMENTED_CONTRACT_ONLY", semantics: { status: "EXPLICIT_BOUNDED_CONTRACT_PROFILE",
    units: id === "measurement.calibrated-window" ? "Ordered declared raw/calibrated units and joint parameter axes; no dimensional or physical qualification inferred." : FIXED[id as keyof typeof FIXED].units,
    coordinates: "Source-bound identities or declared measurement frame only; no surveyed geography, datum or physical accuracy inferred.",
    time: id === "measurement.calibrated-window" ? "Relative seconds, nominal stationary window and causal receipt bounds." : FIXED[id as keyof typeof FIXED].time },
    limits: ["The selected closed request contract enforces its own bounded events, samples, source union, units and partiality before admission.", "No runtime interchange, field qualification, external effect or product/equipment release is established."],
    uncertainty: id === "measurement.calibrated-window" ? "Full caller-declared raw joint covariance is pushed through the affine maps and supplied linear features; unknown dependence stays unknown and the nonlinear product is first-order only." : "Missing, conflicting, future-received or partial evidence remains explicit; classifications concern supplied claims only." } as const
}
export function validateDocumentedSemantics(id: string, value: unknown, payload: Record<string, unknown>, tenantId: string): boolean {
  const expected = documentedCapabilitySemantics(id, payload)
  if (!expected) return false
  if (canonical(value) !== canonical(expected) || payload.contract !== `${id}.request.v1` || payload.tenantId !== tenantId) fail()
  return true
}
function record(v: unknown): Record<string, unknown> { if (!v || typeof v !== "object" || Array.isArray(v)) fail(); return v as Record<string, unknown> }
function declared(v: unknown, maximum = 128): string { if (typeof v !== "string" || v.length < 1 || v.length > maximum || v.trim() !== v || /[\u0000-\u001f\u007f]/.test(v)) fail(); return v as string }
// Derived parameter units contain output/input tokens; each declared token can
// be128 characters and the separator adds one. Axis names also add a prefix.
function ordered(v: unknown): string[] { if (!Array.isArray(v) || v.length < 1 || v.length > 36) fail(); return (v as unknown[]).map(value => declared(value, 257)) }
function fail(): never { throw new FoundationError("capability-semantics", "The retained request must match its exact declared contract, units, time, frame and uncertainty profile.", 409) }
