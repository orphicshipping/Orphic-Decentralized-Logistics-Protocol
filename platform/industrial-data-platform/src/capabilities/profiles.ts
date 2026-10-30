import { canonical, FoundationError } from "../foundation/canonical"
import { prepareCatalogInput } from "../pilot/catalog-request-profile"
import { documentedCapabilityProfile, parseDocumentedSemantics, type DocumentedCapabilitySemantics } from "./documented-profiles"
import { legacyCapabilityProfile, parseLegacySemantics, type LegacyCapabilitySemantics } from "./legacy-profiles"

export type CovarianceSemantics = {
  scope: "ABSTRACT_LINEAR_ALGEBRA"
  inputUnits: string[]; outputUnits: string[]
  inputFrame: string; inputBasis: string; outputFrame: string; outputBasis: string
  time: "NOT_APPLICABLE_STATIC_JACOBIAN"
}
type UnqualifiedGeography = { datum: "UNKNOWN"; height: "UNKNOWN"; epoch: "UNKNOWN" }
export type StacMetadataSemantics = UnqualifiedGeography & {
  scope: "STAC_METADATA_RETENTION"
  units: "NO_MEASUREMENT_UNIT"
  coordinates: "SOURCE_METADATA_ONLY"
  axes: "UNKNOWN"
  time: "RETAIN_DECLARED_UTC_METADATA"
}
export type AbstractAabbSemantics = UnqualifiedGeography & {
  scope: "ABSTRACT_2D_AABB"
  axisUnits: ["abstract-coordinate", "abstract-coordinate"]
  axes: ["x", "y"]
  frame: string
  time: "NOT_APPLICABLE_STATIC_BOUNDS"
  universeCoverage: "UNKNOWN"
}
export type SampledCorridorSemantics = UnqualifiedGeography & {
  scope: "SAMPLED_CORRIDOR_1D"
  positionUnit: "abstract-corridor-coordinate"
  utilizationUnit: "1"
  uncertaintyUnit: "1"
  delayUnit: "h"
  frame: string
  axes: "ONE_DECLARED_LINEAR_REFERENCE"
  time: "STATIC_SCENARIO_NO_EPOCH"
  support: "INTERPOLATE_ONLY_WITHIN_OBSERVED_SUPPORT"
}
export type EconomicSemantics = {
  scope: "DECLARED_FINITE_GAME" | "DECLARED_POLICY_REPLAY" | "LINKED_MOLDING_GAME"
  costUnit: "abstract-cost" | "CAD-cent" | "USD-cent"
  objective: "MINIMIZE_DECLARED_COST"
  actorOrder: string[]
  time: "FROZEN_SCENARIO_NO_FORECAST_QUALIFICATION"
}
export type OperationalClaimSemantics = {
  scope: "DECLARED_SHIPMENT_EVENTS" | "DECLARED_FINANCIAL_CLAIMS"
  unit: "UTC-ISO8601-ms" | "CAD-cent" | "USD-cent"
  time: "CANONICAL_UTC_AS_OF_CLAIMS"
}
export type CapabilitySemantics = CovarianceSemantics | StacMetadataSemantics | AbstractAabbSemantics | SampledCorridorSemantics | EconomicSemantics | OperationalClaimSemantics | DocumentedCapabilitySemantics | LegacyCapabilitySemantics

export const NATIVE_TRANSFORMATION_IDS = ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia"] as const
export type NativeTransformationId = typeof NATIVE_TRANSFORMATION_IDS[number]
const NATIVE_CORE = {
  "adapter.stac.pydantic": {
    id: "acquisition.stac-normalize", version: "1.0.0", bundle: "acquisition",
    inputSchema: "stac.feature.v1", outputSchema: "decision.observation.v2", acceptsPartial: true,
    preserves: ["source-digest", "partial-coverage", "quality-flags", "time-interval", "lineage"],
    invalidWhen: ["invalid-stac-feature", "invalid-source-digest", "invalid-bbox", "metadata-time-malformed", "physical-geography-claimed"],
  },
  "spatial.rtree": {
    id: "spatial.aabb-query", version: "1.0.0", bundle: "spatial-foundation",
    inputSchema: "spatial.rtree.request.v1", outputSchema: "spatial.rtree.v1", acceptsPartial: false,
    preserves: ["source-lineage", "declared-abstract-frame", "declared-item-set", "bounded-view"],
    invalidWhen: ["invalid-bounds", "mixed-frame", "lineage-missing", "physical-geography-claimed", "missing-axis", "unsupported-axis-count"],
  },
  "projection.corridor-delay.julia": {
    id: "projection.corridor-delay", version: "1.0.0", bundle: "simulation-design",
    inputSchema: "corridor-delay.request.v1", outputSchema: "decision.observation.v2", acceptsPartial: true,
    preserves: ["source-lineage", "partiality", "declared-abstract-linear-frame", "uncertainty-ensemble"],
    invalidWhen: ["insufficient-observed-support", "duplicate-position", "frame-missing", "lineage-missing", "uncertainty-missing", "physical-geography-claimed"],
  },
} as const

export function nativeCapabilityCore(transformationId: string) {
  return Object.hasOwn(NATIVE_CORE, transformationId) ? NATIVE_CORE[transformationId as NativeTransformationId] : null
}
export function capabilityCore(transformationId: string) {
  if (transformationId === "uncertainty.covariance-propagate" || transformationId === "uncertainty.covariance-propagate.julia") return {
    id: "uncertainty.covariance-propagate", version: "uncertainty.covariance-propagate.v1", bundle: "analysis",
    inputSchema: "governed-covariance-propagation.request.v1", outputSchema: "governed-covariance-propagation.receipt.v1", acceptsPartial: true,
    preserves: ["ordered-quantities", "units", "frame", "basis", "source-lineage", "partial-coverage", "full-cross-covariance"].sort(),
    invalidWhen: ["covariance-not-symmetric", "covariance-not-positive-semidefinite", "jacobian-shape-invalid", "model-digest-missing", "lineage-invalid"].sort(),
  } as const
  return nativeCapabilityCore(transformationId)
}
export function nativeTransformationForCapability(capabilityId: string): NativeTransformationId | null {
  return NATIVE_TRANSFORMATION_IDS.find(id => NATIVE_CORE[id].id === capabilityId) ?? null
}
export function isNativeCapability(id: string): boolean { return nativeTransformationForCapability(id) !== null }

export function capabilityProfile(id: string) {
  const documented = documentedCapabilityProfile(id)
  if (documented) return documented
  if (id === "logistics.shipment-state" || id === "logistics.financial-reconciliation") return {
    submission: "RETAINED_OPERATIONAL_CLAIMS_ONLY",
    semantics: { status: "EXPLICIT_RETAINED_CLAIM_PROFILE", units: "Canonical UTC millisecond strings for shipment events; integer CAD/USD cents and thousandths of explicitly matching quantity/rate units for financial claims.", coordinates: "Ordered declared stops or invoice lines; no geographic coordinates, transformations or authority.", time: "Retain event occurrence and receipt separately; cutoff is canonical UTC as-of. No clock or physical delivery certification." },
    limits: ["2..32 stops and at most 256 immutable event claims; delivery requires arrival and handoff support for all stops.", "1..128 financial lines; money bounded to 1e12 minor units and quantity to 1e9 thousandths, with exact intermediate arithmetic and half-away-from-zero rounding. Unknown or mismatched units cannot produce a computed total."],
    uncertainty: "Conflicting and partial claims remain explicit; reconciliation is a comparison and never rewrites the submitted quantity, price or total.",
  } as const
  if (id === "simulation.finite-game" || id === "simulation.policy-replay" || id === "logistics.economic-scenario") return {
    submission: "DECLARED_ECONOMIC_SCENARIO_ONLY",
    semantics: { status: "EXPLICIT_BOUNDED_SCENARIO_PROFILE", units: "Declared minimized abstract costs or integer CAD/USD minor-unit input claims; no realized monetary settlement.", coordinates: "Ordered named actors/actions and row-major cost tensors, not physical coordinates.", time: "Canonical UTC evidence cutoff and explicit validity; discrete synthetic replay rounds are not physical durations." },
    limits: ["Finite games: 2..4 actors, 2..4 actions each, at most 256 joint cells; absolute input cost at most 1e6 declared units, with explicit floor and arithmetic tolerance.", "Policy replay: 2..16 distinct actors, 1..32 rounds, at most 512 events; fixed local seed and declared views only."],
    uncertainty: "Partial support and missing costs remain explicit; unknown/conflicted/expired support holds. No empirical behavior, causal or forecast qualification.",
  } as const
  if (id === "uncertainty.covariance-propagate.julia") id = "uncertainty.covariance-propagate"
  id = nativeCapabilityCore(id)?.id ?? id
  if (id === "uncertainty.covariance-propagate") return {
    submission: "ABSTRACT_NUMERICAL_ONLY",
    semantics: { status: "EXPLICIT_ABSTRACT_NUMERICAL_PROFILE", units: "Ordered input/output units are required and retained verbatim; dimensional correctness is not established.", coordinates: "Explicit input/output frame and basis; abstract vector spaces only. No datum, CRS or physical transform is inferred.", time: "NOT_APPLICABLE: static supplied-Jacobian pushforward; no clock, epoch or time integration." },
    limits: ["Existing covariance dimension limit 256 and finite binary64 arithmetic checks apply.", "Supplied model/Jacobian validity and physical uncertainty remain unqualified."],
    uncertainty: "Full supplied cross-covariance; first-order local pushforward; missing contributions stay unknown.",
  } as const
  if (id === "acquisition.stac-normalize") return {
    submission: "STAC_METADATA_RETENTION_ONLY",
    semantics: { status: "EXPLICIT_METADATA_RETENTION_PROFILE", units: "No measurement unit is inferred; values remain source metadata.", coordinates: "Source-declared metadata boxes/geometry only; axes, datum, height and epoch remain UNKNOWN. Legacy CRS84 labels are descriptive source-contract metadata, not geographic qualification.", time: "Retain source-declared canonical UTC metadata with exactly three millisecond digits or missing values; no clock, epoch, observation or acquisition-time certification." },
    limits: ["Existing bounded retained document and 2D finite ordered bbox only; no asset retrieval, reprojection, network or domain admission.", "Source digests/URLs identify retained claims; asset existence, provider rights and geographic accuracy remain unresolved."],
    uncertainty: "Source quality metadata is retained verbatim; missing geometry/time/assets stay partial. No measurement uncertainty is manufactured.",
  } as const
  if (id === "spatial.aabb-query") return {
    submission: "ABSTRACT_2D_AABB_ONLY",
    semantics: { status: "EXPLICIT_ABSTRACT_2D_PROFILE", units: "Two explicit abstract-coordinate axes; no SI, degree or physical conversion.", coordinates: "ABSTRACT-2D frame and x/y axis order only. Datum, height and epoch UNKNOWN; a CRS identifier cannot select this profile.", time: "NOT_APPLICABLE: static 2D axis-aligned bounds; no timestamp or motion integration." },
    limits: ["At most 4096 complete declared items; finite ordered 2D bounds bounded by 1e12; one exact abstract frame and complete declared lineage.", "Result completeness concerns only the declared item set; universe/source coverage remains UNKNOWN. No geodetic or field qualification."],
    uncertainty: "Exact declared finite bounds are queried without invented uncertainty. Missing bounds reject; incomplete inventory remains unknown.",
  } as const
  if (id === "projection.corridor-delay") return {
    submission: "DECLARED_SAMPLED_CORRIDOR_ONLY",
    semantics: { status: "EXPLICIT_SAMPLED_1D_PROFILE", units: "Abstract corridor position; dimensionless utilization/uncertainty; declared delay hours(h). No physical coordinate conversion.", coordinates: "One LINEAR-REFERENCE:ABSTRACT frame. Datum, height and epoch UNKNOWN; no geographic route or field-accuracy claim.", time: "Static sampled scenario with declared hour-valued model output; no observation epoch, clock alignment or dynamic forecast qualification." },
    limits: ["2..256 represented samples, 1..256 targets and 10..4096 seeded ensemble members; interpolation only within at least 2 present distinct observed positions.", "Missing sample values remain missing and outside-support targets remain missing. At least one target must lie within present support."],
    uncertainty: "Explicit dimensionless sample uncertainty drives the existing seeded ensemble; unknown uncertainty cannot become zero. Model calibration and field accuracy remain unresolved.",
  } as const
  return legacyCapabilityProfile(id)
}

export function parseCapabilitySemantics(value: unknown): CapabilitySemantics {
  const semantics = record(value)
  const legacy = parseLegacySemantics(semantics)
  if (legacy) return legacy
  const documented = parseDocumentedSemantics(semantics)
  if (documented) return documented
  if (semantics.scope === "DECLARED_SHIPMENT_EVENTS" || semantics.scope === "DECLARED_FINANCIAL_CLAIMS") {
    exact(semantics, ["scope", "unit", "time"])
    if (semantics.time !== "CANONICAL_UTC_AS_OF_CLAIMS" || (semantics.scope === "DECLARED_SHIPMENT_EVENTS" ? semantics.unit !== "UTC-ISO8601-ms" : !["CAD-cent", "USD-cent"].includes(String(semantics.unit)))) fail("Explicit retained operational claim units and time required.")
  } else if (semantics.scope === "DECLARED_FINITE_GAME" || semantics.scope === "DECLARED_POLICY_REPLAY" || semantics.scope === "LINKED_MOLDING_GAME") {
    exact(semantics, ["scope", "costUnit", "objective", "actorOrder", "time"])
    if (!["abstract-cost", "CAD-cent", "USD-cent"].includes(String(semantics.costUnit)) || semantics.objective !== "MINIMIZE_DECLARED_COST"
      || semantics.time !== "FROZEN_SCENARIO_NO_FORECAST_QUALIFICATION" || !Array.isArray(semantics.actorOrder) || semantics.actorOrder.length < 2 || semantics.actorOrder.length > 16) fail("Explicit bounded economic scenario semantics required.")
    const actorOrder = semantics.actorOrder as unknown[]
    for (const actor of actorOrder) if (typeof actor !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(actor)) fail("Explicit actor order required.")
    if (new Set(actorOrder).size !== actorOrder.length) fail("Duplicate actor axes.")
  } else if (semantics.scope === "ABSTRACT_LINEAR_ALGEBRA") {
    exact(semantics, ["scope", "inputUnits", "outputUnits", "inputFrame", "inputBasis", "outputFrame", "outputBasis", "time"])
    if (semantics.time !== "NOT_APPLICABLE_STATIC_JACOBIAN") fail("Only an explicit static abstract-vector profile is supported; physical time needs separate qualification.")
    for (const key of ["inputUnits", "outputUnits"]) {
      if (!Array.isArray(semantics[key]) || semantics[key].length < 1 || semantics[key].length > 256) fail("Ordered units must be explicit and bounded.")
      for (const unit of semantics[key]) declared(unit)
    }
    for (const key of ["inputFrame", "inputBasis", "outputFrame", "outputBasis"]) declared(semantics[key])
  } else if (semantics.scope === "STAC_METADATA_RETENTION") {
    exact(semantics, ["scope", "units", "coordinates", "axes", "datum", "height", "epoch", "time"])
    unknownGeography(semantics)
    if (semantics.units !== "NO_MEASUREMENT_UNIT" || semantics.coordinates !== "SOURCE_METADATA_ONLY" || semantics.axes !== "UNKNOWN"
      || semantics.time !== "RETAIN_DECLARED_UTC_METADATA") fail("STAC capability retains source metadata only; geographic units, axes and time qualification cannot be inferred.")
  } else if (semantics.scope === "ABSTRACT_2D_AABB") {
    exact(semantics, ["scope", "axisUnits", "axes", "frame", "datum", "height", "epoch", "time", "universeCoverage"])
    unknownGeography(semantics)
    if (canonical(semantics.axisUnits) !== canonical(["abstract-coordinate", "abstract-coordinate"]) || canonical(semantics.axes) !== canonical(["x", "y"])
      || semantics.time !== "NOT_APPLICABLE_STATIC_BOUNDS" || semantics.universeCoverage !== "UNKNOWN") fail("AABB requires explicit abstract 2D axes and static bounds; physical units/coverage are unqualified.")
    abstractFrame(semantics.frame, "ABSTRACT-2D:")
  } else if (semantics.scope === "SAMPLED_CORRIDOR_1D") {
    exact(semantics, ["scope", "positionUnit", "utilizationUnit", "uncertaintyUnit", "delayUnit", "frame", "axes", "datum", "height", "epoch", "time", "support"])
    unknownGeography(semantics)
    if (semantics.positionUnit !== "abstract-corridor-coordinate" || semantics.utilizationUnit !== "1" || semantics.uncertaintyUnit !== "1" || semantics.delayUnit !== "h"
      || semantics.axes !== "ONE_DECLARED_LINEAR_REFERENCE" || semantics.time !== "STATIC_SCENARIO_NO_EPOCH" || semantics.support !== "INTERPOLATE_ONLY_WITHIN_OBSERVED_SUPPORT") fail("Corridor semantics must declare abstract sampled support, dimensionless inputs, hour output and no epoch or field claim.")
    abstractFrame(semantics.frame, "LINEAR-REFERENCE:ABSTRACT:")
  } else fail("Capability semantics are unsupported or unresolved; physical geography cannot be inferred from labels.")
  return structuredClone(semantics) as CapabilitySemantics
}

/** Existing native catalog envelopes remain unchanged; this narrows support without replacing runtime validators. */
export function validateNativeCapabilitySemantics(id: NativeTransformationId, semantics: CapabilitySemantics, payload: Record<string, unknown>, tenantId: string): void {
  const prepared = prepareCatalogInput(id, payload, tenantId), input = record(prepared.input)
  if (id === "adapter.stac.pydantic") {
    if (semantics.scope !== "STAC_METADATA_RETENTION") fail("Selected STAC capability requires the metadata-only profile.")
    allowed(input, ["acquisitionId", "receivedAt", "sourceDigest", "sourceUrl", "feature"], ["conflictsWith"])
    declared(input.acquisitionId); utc(input.receivedAt)
    if (typeof input.sourceDigest !== "string" || !/^[a-f0-9]{64}$/i.test(input.sourceDigest)) fail("STAC document claim requires its explicit digest.")
    declared(input.sourceUrl)
    const feature = record(input.feature)
    if (feature.type !== "Feature" || typeof feature.stac_version !== "string" || !feature.stac_version.trim()) fail("The retained document must declare the existing STAC feature schema.")
    declared(feature.id)
    if (feature.bbox != null) {
      if (!Array.isArray(feature.bbox) || feature.bbox.length !== 4 || !feature.bbox.every(finite)
        || feature.bbox[0] > feature.bbox[2] || feature.bbox[1] > feature.bbox[3]) fail("STAC metadata bbox must remain a finite ordered 2D declaration; height is UNKNOWN.")
    }
    if (feature.geometry != null) record(feature.geometry)
    if (feature.assets !== undefined) record(feature.assets)
    const properties = record(feature.properties)
    for (const key of ["datetime", "start_datetime", "end_datetime"]) if (properties[key] != null) utc(properties[key])
    if (typeof properties.start_datetime === "string" && typeof properties.end_datetime === "string"
      && Date.parse(properties.start_datetime) > Date.parse(properties.end_datetime)) fail("STAC metadata interval must be ordered without inferring unknown clocks.")
  } else if (id === "spatial.rtree") {
    if (semantics.scope !== "ABSTRACT_2D_AABB") fail("Selected spatial capability requires the abstract 2D profile.")
    exact(input, ["frame", "items", "query"])
    if (input.frame !== semantics.frame) fail("The abstract frame must match the retained request exactly.")
    const query = record(input.query)
    exact(query, ["frame", "bounds"])
    if (query.frame !== semantics.frame) fail("The query cannot change the explicit abstract frame.")
    bounds(query.bounds)
    const items = rows(input.items, 1, 4096), ids = new Set<string>()
    for (const item of items) {
      exact(item, ["id", "frame", "bounds", "sourceIds"])
      declared(item.id)
      if (ids.has(String(item.id)) || item.frame !== semantics.frame) fail("Declared items need unique identities and one abstract frame.")
      ids.add(String(item.id)); bounds(item.bounds)
    }
  } else {
    if (semantics.scope !== "SAMPLED_CORRIDOR_1D") fail("Selected Julia capability requires the sampled 1D profile.")
    exact(input, ["id", "corridor", "frame", "sourceIds", "observations", "targets", "parameters"])
    declared(input.id); declared(input.corridor)
    if (input.frame !== semantics.frame) fail("Corridor frame must match its exact declared abstract linear reference.")
    const observations = rows(input.observations, 2, 256), present: number[] = []
    for (const row of observations) {
      exact(row, ["sourceId", "position", "utilization", "uncertainty"])
      if (!finite(row.position) || Math.abs(row.position) > 1e12 || row.utilization !== null && (!finite(row.utilization) || row.utilization < 0 || row.utilization > 2)
        || row.uncertainty !== null && (!finite(row.uncertainty) || row.uncertainty < 0 || row.uncertainty > 2)
        || row.utilization !== null && row.uncertainty === null) fail("Corridor sample support must be finite, explicitly missing or accompanied by explicit dimensionless uncertainty.")
      if (row.utilization !== null) present.push(row.position)
    }
    if (present.length < 2 || new Set(present).size !== present.length) fail("At least2 present distinct sample positions are required; missing observations are not zero.")
    const targets = input.targets
    if (!Array.isArray(targets) || targets.length < 1 || targets.length > 256 || !targets.every(t => finite(t) && Math.abs(t) <= 1e12)
      || new Set(targets).size !== targets.length || !targets.some(t => t >= Math.min(...present) && t <= Math.max(...present))) fail("Targets require a bounded distinct set with at least one value inside present observed support.")
    const parameters = record(input.parameters)
    exact(parameters, ["threshold", "feedback", "exponent", "baseDelayHours", "ensembleSize", "randomSeed"])
    if (!finite(parameters.threshold) || parameters.threshold <= 0 || parameters.threshold > 2 || !finite(parameters.feedback) || parameters.feedback < 0 || parameters.feedback > 1e6
      || !finite(parameters.exponent) || parameters.exponent < 1 || parameters.exponent > 16 || !finite(parameters.baseDelayHours) || parameters.baseDelayHours < 0 || parameters.baseDelayHours > 1e6
      || !Number.isSafeInteger(parameters.ensembleSize) || Number(parameters.ensembleSize) < 10 || Number(parameters.ensembleSize) > 4096
      || !Number.isSafeInteger(parameters.randomSeed) || Number(parameters.randomSeed) < 0 || Number(parameters.randomSeed) > 0x7fffffff) fail("Corridor model parameters exceed the bounded declared sampled-scenario profile.")
    const maximumDelay = parameters.baseDelayHours * (1 + parameters.feedback * Math.max(2 / parameters.threshold - 1, 0) ** parameters.exponent)
    if (!Number.isFinite(maximumDelay)) fail("The declared corridor model has nonfinite analytic delay bounds.")
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Capability semantic fields must be explicit JSON records.")
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: string[]) { allowed(value, keys, []) }
function allowed(value: Record<string, unknown>, required: string[], optional: string[]) {
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail("The semantic profile accepts only its exact supported fields.")
}
function declared(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /^(?:unknown|unset|unresolved|null|undefined|\?|n\/a)$/i.test(value.trim())) fail("Unknown units, coordinates, time or identity cannot be inferred from labels.")
}
function unknownGeography(value: Record<string, unknown>) {
  if (value.datum !== "UNKNOWN" || value.height !== "UNKNOWN" || value.epoch !== "UNKNOWN") fail("Datum, height and epoch remain UNKNOWN; this profile does not qualify physical geography.")
}
function abstractFrame(value: unknown, prefix: string) {
  declared(value)
  if (!value.startsWith(prefix) || !/^[a-z0-9_.:-]{1,256}$/i.test(value) || value.length === prefix.length) fail("A qualified physical/geographic frame cannot be selected through an abstract native profile.")
}
function bounds(value: unknown) {
  const row = record(value)
  exact(row, ["minX", "minY", "maxX", "maxY"])
  if (![row.minX, row.minY, row.maxX, row.maxY].every(v => finite(v) && Math.abs(v) <= 1e12)
    || Number(row.minX) > Number(row.maxX) || Number(row.minY) > Number(row.maxY)) fail("Abstract AABB needs complete finite ordered 2D bounds; unknown coordinates cannot be filled.")
}
function rows(value: unknown, min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail("Native semantic support exceeds its bounded collection profile.")
  return value.map(record)
}
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) }
function utc(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString() !== value) fail("Source-declared time must match the existing canonical UTC millisecond timestamp contract exactly; missing times stay unknown and source claims are never normalized.")
}
function fail(message: string): never { throw new FoundationError("capability-semantics", message, 409) }
