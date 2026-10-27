import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

/** Original bounded, advisory point-domain geometry. No ROS, equipment or navigation control is used. */
export const VESSEL_DOMAIN_TRANSFORMATIONS = {
  "maritime.ship-domain": { version: "maritime.ship-domain.v1", entrypoint: "src/logistics/vessel-domain.ts", inputSchema: "maritime.ship-domain.request.v1", outputSchema: "maritime.ship-domain.receipt.v1" },
  "maritime.domain-encounters": { version: "maritime.domain-encounters.v1", entrypoint: "src/logistics/vessel-domain.ts", inputSchema: "maritime.domain-encounters.request.v1", outputSchema: "maritime.domain-encounters.receipt.v1" },
} as const

type Vec = [number, number]
type Row = Record<string, unknown>
type Evidence = { sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean }
type Waypoint = Evidence & { offsetSeconds: number; positionM: Vec | null }
export type VesselDomainRequest = {
  contract: "maritime.ship-domain.request.v1" | "maritime.domain-encounters.request.v1"; tenantId: string; operationId: string; asOf: string; inputObservationIds: string[]
  frame: { id: string; unit: "m"; semantics: "LOCAL_EAST_NORTH"; headingConvention: "CLOCKWISE_FROM_NORTH_RADIANS" }
  ownVessel: Evidence & { id: string; observedAt: string | null; positionM: Vec | null; velocityMps: Vec | null; headingRad: number | null; lengthM: number | null; beamM: number | null }
  domainPolicy: { forwardLengthFactor: number; aftLengthFactor: number; starboardBeamFactor: number; portBeamFactor: number; forwardLookaheadSeconds: number; bufferM: number; boundaryRelativeTolerance: number }
  targets: (Evidence & { id: string; waypoints: Waypoint[] })[]
  policy: { horizonSeconds: number; maxOwnStateAgeSeconds: number }
}
type Axes = { forward: number; aft: number; starboard: number; port: number }
type Domain = { axesM: Axes; ownPositionAtAsOfM: Vec; ownVelocityMps: Vec; headingRad: number; speedMps: number }
type Window = { startSeconds: number; endSeconds: number }
type Assessment = { targetId: string; status: string; partial: boolean; reasons: string[]; normalizedSquaredDistance: number | null; minimumNormalizedSquaredDistance: number | null; contactWindows: Window[]; assessedSegments: number; heldSegments: number; sourceObservationIds: string[] }
export type VesselDomainReceipt = { contract: string; tenantId: string; operationId: string; asOf: string; frame: unknown; inputDigest: string; sourceObservationIds: string[]; partial: boolean; domain: Domain | null; domainPolicy: unknown; assessments: Assessment[]; standing: "UNADMITTED"; authoritative: false; sourceLinkage: "DECLARED_REFERENCES"; measurementSupportEstablished: false; executionAuthorized: false; commandsEmitted: false; sourceAuthenticityEstablished: false; targetCoverageEstablished: false; limitations: string[]; contentDigest: string }

export function executeVesselDomain(id: string, payload: unknown): VesselDomainReceipt {
  if (!Object.hasOwn(VESSEL_DOMAIN_TRANSFORMATIONS, id)) fail("contract", "Unsupported vessel-domain operation.")
  inspect(payload)
  if (Buffer.byteLength(canonical(payload)) > 58 * 1024) fail("bounds", "Request exceeds the 58 KiB bounded profile.")
  const r = row(payload); exact(r, ["contract", "tenantId", "operationId", "asOf", "inputObservationIds", "frame", "ownVessel", "domainPolicy", "targets", "policy"])
  const spec = VESSEL_DOMAIN_TRANSFORMATIONS[id as keyof typeof VESSEL_DOMAIN_TRANSFORMATIONS]
  if (r.contract !== spec.inputSchema) fail("contract", "Use the exact versioned request contract.")
  const tenantId = identity(r.tenantId), operationId = identity(r.operationId), asOf = utc(r.asOf), inputIds = names(r.inputObservationIds, 1, 256)
  const frame = row(r.frame); exact(frame, ["id", "unit", "semantics", "headingConvention"]); identity(frame.id)
  if (frame.unit !== "m" || frame.semantics !== "LOCAL_EAST_NORTH" || frame.headingConvention !== "CLOCKWISE_FROM_NORTH_RADIANS") fail("frame", "Declare a metre-valued local east/north frame with clockwise-from-north radians.")
  const p = row(r.policy); exact(p, ["horizonSeconds", "maxOwnStateAgeSeconds"])
  const horizon = finite(p.horizonSeconds, 1e-3, 3600), maxAge = finite(p.maxOwnStateAgeSeconds, 0, 3600)
  const dp = row(r.domainPolicy); exact(dp, ["forwardLengthFactor", "aftLengthFactor", "starboardBeamFactor", "portBeamFactor", "forwardLookaheadSeconds", "bufferM", "boundaryRelativeTolerance"])
  const foreFactor = finite(dp.forwardLengthFactor, 1e-6, 100), aftFactor = finite(dp.aftLengthFactor, 1e-6, 100), starboardFactor = finite(dp.starboardBeamFactor, 1e-6, 100), portFactor = finite(dp.portBeamFactor, 1e-6, 100)
  const lookahead = finite(dp.forwardLookaheadSeconds, 0, 3600), buffer = finite(dp.bufferM, 0, 1e5), tolerance = finite(dp.boundaryRelativeTolerance, 1e-12, 1e-4)
  const sources = new Set<string>(), own = row(r.ownVessel); exact(own, ["id", "observedAt", "positionM", "velocityMps", "headingRad", "lengthM", "beamM", "sourceObservationIds", "conflictsWith", "partial"])
  const ownId = identity(own.id), ownEvidence = evidence(own, sources), observedAt = own.observedAt === null ? null : utc(own.observedAt)
  const position = nullableVec(own.positionM, 1e7), velocity = nullableVec(own.velocityMps, 100), heading = nullable(own.headingRad, 0, 2 * Math.PI), length = nullable(own.lengthM, 1e-3, 5000), beam = nullable(own.beamM, 1e-3, 1000)
  const targets = list(r.targets, 0, 8).map((value) => {
    const target = row(value); exact(target, ["id", "sourceObservationIds", "conflictsWith", "partial", "waypoints"])
    const targetId = identity(target.id), ev = evidence(target, sources)
    if (targetId === ownId) fail("identity", "Own and target vessel identities must differ.")
    const waypoints = list(target.waypoints, 1, 16).map((value) => { const wp = row(value); exact(wp, ["offsetSeconds", "positionM", "sourceObservationIds", "conflictsWith", "partial"]); return { ...evidence(wp, sources), offsetSeconds: finite(wp.offsetSeconds, 0, horizon), positionM: nullableVec(wp.positionM, 1e7) } })
    if (waypoints.some((wp, i) => i > 0 && wp.offsetSeconds <= waypoints[i - 1].offsetSeconds)) fail("time", "Waypoint offsets must be strictly increasing; no sorting or truncation is inferred.")
    return { id: targetId, evidence: ev, waypoints }
  }).sort((a, b) => compare(a.id, b.id))
  unique(targets.map((target) => target.id))
  const sourceIds = [...sources].sort()
  if (canonical([...inputIds].sort()) !== canonical(sourceIds)) fail("lineage", "Input lineage must exactly include every source and conflict reference, including unused and held waypoints.")
  const conflicted = new Set([...ownEvidence.conflictsWith, ...targets.flatMap((target) => [...target.evidence.conflictsWith, ...target.waypoints.flatMap((wp) => wp.conflictsWith)])])
  const ownReasons = reasons(ownEvidence, conflicted)
  if (observedAt === null) ownReasons.push("OWN_TIME_UNKNOWN")
  else if (observedAt > asOf) ownReasons.push("OWN_STATE_AFTER_AS_OF")
  else if ((asOf - observedAt) / 1000 > maxAge) ownReasons.push("OWN_STATE_STALE")
  for (const [key, value] of Object.entries({ POSITION: position, VELOCITY: velocity, HEADING: heading, LENGTH: length, BEAM: beam })) if (value === null) ownReasons.push(`OWN_${key}_UNKNOWN`)
  let domain: Domain | null = null
  if (position !== null && velocity !== null && heading !== null && length !== null && beam !== null && observedAt !== null && observedAt <= asOf && (asOf - observedAt) / 1000 <= maxAge) {
    const speed = Math.hypot(...velocity), age = (asOf - observedAt) / 1000
    domain = { axesM: { forward: calc(product(length, foreFactor) + product(speed, lookahead) + buffer), aft: calc(product(length, aftFactor) + buffer), starboard: calc(product(beam, starboardFactor) + buffer), port: calc(product(beam, portFactor) + buffer) },
      ownPositionAtAsOfM: [calc(position[0] + product(velocity[0], age)), calc(position[1] + product(velocity[1], age))], ownVelocityMps: velocity, headingRad: heading, speedMps: speed }
  }
  const assessments = targets.map((target): Assessment => {
    const holds = [...ownReasons, ...reasons(target.evidence, conflicted)], refs = union(ownEvidence, target.evidence, ...target.waypoints), base = { targetId: target.id, sourceObservationIds: refs }
    if (id === "maritime.ship-domain") {
      const point = target.waypoints.find((wp) => wp.offsetSeconds === 0)
      if (!point) holds.push("INITIAL_TARGET_POSITION_NOT_SUPPLIED")
      else { holds.push(...reasons(point, conflicted)); if (point.positionM === null) holds.push("INITIAL_TARGET_POSITION_UNKNOWN") }
      const q = domain !== null && point?.positionM ? normalizedSquared(bodyPoint(point.positionM, 0, domain), domain.axesM) : null
      const boundary = q !== null && q >= 1 - tolerance && q <= 1 + tolerance
      if (boundary) holds.push("NUMERICAL_BOUNDARY_BAND")
      return { ...base, status: holds.length || q === null ? "PARTIAL" : q < 1 ? "MODEL_INSIDE" : "MODEL_OUTSIDE", partial: holds.length > 0 || q === null, reasons: [...new Set(holds)], normalizedSquaredDistance: q, minimumNormalizedSquaredDistance: null, contactWindows: [], assessedSegments: 0, heldSegments: 0 }
    }
    if (target.waypoints[0].offsetSeconds !== 0 || target.waypoints.at(-1)!.offsetSeconds !== horizon) holds.push("TRAJECTORY_DOES_NOT_COVER_HORIZON")
    if (target.waypoints.length < 2) holds.push("TOO_FEW_WAYPOINTS")
    const windows: Window[] = []; let minimum: number | null = null, assessed = 0, held = 0
    for (let i = 1; i < target.waypoints.length; i++) {
      const a = target.waypoints[i - 1], b = target.waypoints[i]
      holds.push(...reasons(a, conflicted), ...reasons(b, conflicted))
      if (domain === null || a.positionM === null || b.positionM === null) { held++; holds.push("SEGMENT_POSITION_OR_DOMAIN_UNKNOWN"); continue }
      assessed++
      const result = intersect(bodyPoint(a.positionM, a.offsetSeconds, domain), bodyPoint(b.positionM, b.offsetSeconds, domain), a.offsetSeconds, b.offsetSeconds, domain.axesM, tolerance)
      windows.push(...result.windows); minimum = minimum === null ? result.minimum : Math.min(minimum, result.minimum)
    }
    const merged: Window[] = []
    for (const window of windows) { const last = merged.at(-1); if (last && window.startSeconds <= last.endSeconds) last.endSeconds = Math.max(last.endSeconds, window.endSeconds); else merged.push({ ...window }) }
    return { ...base, status: holds.length || assessed === 0 ? "PARTIAL" : merged.length ? "MODEL_CONTACT" : "MODEL_NO_CONTACT", partial: holds.length > 0 || assessed === 0, reasons: [...new Set(holds)], normalizedSquaredDistance: null, minimumNormalizedSquaredDistance: minimum, contactWindows: merged, assessedSegments: assessed, heldSegments: held }
  })
  const body = { contract: spec.outputSchema, tenantId, operationId, asOf: r.asOf as string, frame: structuredClone(frame), inputDigest: digest(r), sourceObservationIds: sourceIds, partial: ownReasons.length > 0 || assessments.some((a) => a.partial), domain, domainPolicy: structuredClone(dp), assessments,
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const, commandsEmitted: false as const, sourceAuthenticityEstablished: false as const, targetCoverageEstablished: false as const,
    limitations: ["Advisory point-domain geometry only: no ROS, autopilot, equipment command, collision-avoidance approval, COLREG compliance, source authenticity or accepted physical state is established.", "The caller declares a flat east/north frame. Heading is clockwise from north. Own velocity is constant, heading/domain shape frozen, and target positions are supplied piecewise-linear model waypoints relative to asOf, not newly observed future positions.", "Four quadrant ellipse axes use length/beam factors, an explicit forward speed-lookahead term and buffer. They are an operator-selected point domain, not vessel hulls, a Minkowski safety envelope or a physically calibrated exclusion boundary.", "Missing waypoints, partial/conflicting sources, unknown own state, staleness and incomplete horizon coverage remain explicit. Known segments may yield conditional intervals while unmodelled gaps remain held. Only supplied targets are assessed; an empty list establishes neither empty water nor complete sensing coverage.", "Binary64 arithmetic is not interval-certified. The explicit relative boundary band expands encounter level to 1+tolerance; contact windows are model intervals and do not establish an observed event or operational timestamp."] }
  inspect(body)
  if (Buffer.byteLength(canonical(body)) > 256 * 1024) fail("bounds", "Receipt exceeds its bounded profile; no intervals are truncated.")
  return { ...body, contentDigest: digest(body) }
}

function bodyPoint(position: Vec, t: number, d: Domain): Vec { const x = calc(position[0] - d.ownPositionAtAsOfM[0] - product(d.ownVelocityMps[0], t)), y = calc(position[1] - d.ownPositionAtAsOfM[1] - product(d.ownVelocityMps[1], t)); const s = Math.sin(d.headingRad), c = Math.cos(d.headingRad); return [calc(product(x, s) + product(y, c)), calc(product(x, c) - product(y, s))] }
function normalizedSquared(p: Vec, axes: Axes): number { const a = p[0] >= 0 ? axes.forward : axes.aft, b = p[1] >= 0 ? axes.starboard : axes.port; const x = quotient(p[0], a), y = quotient(p[1], b); return calc(product(x, x) + product(y, y)) }
function intersect(a: Vec, b: Vec, from: number, to: number, axes: Axes, tolerance: number) {
  const cuts = [0, 1], delta: Vec = [calc(b[0] - a[0]), calc(b[1] - a[1])]
  for (let j = 0; j < 2; j++) if (delta[j] !== 0) { const u = quotient(-a[j], delta[j]); if (u > 0 && u < 1) cuts.push(u) }
  const split = [...new Set(cuts)].sort((x, y) => x - y), windows: Window[] = []; let minimum = Number.MAX_VALUE
  for (let i = 1; i < split.length; i++) {
    const u0 = split[i - 1], u1 = split[i], mid: Vec = [mix(a[0], b[0], (u0 + u1) / 2), mix(a[1], b[1], (u0 + u1) / 2)], ax = mid[0] >= 0 ? axes.forward : axes.aft, ay = mid[1] >= 0 ? axes.starboard : axes.port
    const p: Vec = [quotient(mix(a[0], b[0], u0), ax), quotient(mix(a[1], b[1], u0), ay)], q: Vec = [quotient(mix(a[0], b[0], u1), ax), quotient(mix(a[1], b[1], u1), ay)], v: Vec = [calc(q[0] - p[0]), calc(q[1] - p[1])]
    const vv = calc(product(v[0], v[0]) + product(v[1], v[1])), pp = calc(product(p[0], p[0]) + product(p[1], p[1])); let lo = 0, hi = 1
    if (vv === 0) { minimum = Math.min(minimum, pp); if (pp > 1 + tolerance) continue }
    else {
      const center = quotient(-calc(product(p[0], v[0]) + product(p[1], v[1])), vv), closest = Math.max(0, Math.min(1, center)), cp: Vec = [mix(p[0], q[0], closest), mix(p[1], q[1], closest)]
      minimum = Math.min(minimum, calc(product(cp[0], cp[0]) + product(cp[1], cp[1])))
      const cross = calc(product(p[0], v[1]) - product(p[1], v[0])), distance = quotient(cross, Math.sqrt(vv)), lineSquared = product(distance, distance)
      if (lineSquared > 1 + tolerance) continue
      const radius = quotient(Math.sqrt(Math.max(0, 1 + tolerance - lineSquared)), Math.sqrt(vv))
      lo = Math.max(0, center - radius); hi = Math.min(1, center + radius); if (lo > hi) continue
    }
    windows.push({ startSeconds: mix(from, to, mix(u0, u1, lo)), endSeconds: mix(from, to, mix(u0, u1, hi)) })
  }
  return { windows, minimum }
}
function mix(a: number, b: number, u: number): number { return u === 0 ? a : u === 1 ? b : calc(a + product(calc(b - a), u)) }
function product(a: number, b: number): number { const v = a * b; if (!Number.isFinite(v) || v === 0 && a !== 0 && b !== 0) fail("numeric", "Arithmetic overflow/underflow is outside this profile."); return v }
function quotient(a: number, b: number): number { const v = a / b; if (!Number.isFinite(v) || v === 0 && a !== 0) fail("numeric", "Arithmetic overflow/underflow is outside this profile."); return v }
function calc(v: number): number { if (!Number.isFinite(v)) fail("numeric", "Nonfinite derived geometry is unavailable."); return v }
function evidence(r: Row, sources: Set<string>): Evidence { const sourceObservationIds = names(r.sourceObservationIds, 1, 128), conflictsWith = names(r.conflictsWith, 0, 128); if (typeof r.partial !== "boolean") fail("evidence", "Explicit partial coverage is required."); for (const id of [...sourceObservationIds, ...conflictsWith]) sources.add(id); return { sourceObservationIds, conflictsWith, partial: r.partial } }
function union(...e: Evidence[]): string[] { return [...new Set(e.flatMap((v) => [...v.sourceObservationIds, ...v.conflictsWith]))].sort() }
function reasons(e: Evidence, conflicted: Set<string>): string[] { const result: string[] = []; if (e.partial) result.push("SOURCE_PARTIAL"); if (e.conflictsWith.length || e.sourceObservationIds.some((id) => conflicted.has(id))) result.push("SOURCE_CONFLICTS"); return result }
function row(v: unknown): Row { if (v === null || typeof v !== "object" || Array.isArray(v)) fail("shape", "Expected a plain JSON object."); return v as Row }
function exact(r: Row, keys: string[]): void { if (Object.keys(r).length !== keys.length || keys.some((key) => !Object.hasOwn(r, key))) fail("shape", "Unexpected or absent field in the closed vessel-domain profile.") }
function list(v: unknown, min: number, max: number): unknown[] { if (!Array.isArray(v) || v.length < min || v.length > max) fail("bounds", "Collection outside bounded profile."); return v }
function identity(v: unknown): string { if (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v)) fail("identity", "Expected a bounded identity."); return v }
function names(v: unknown, min: number, max: number): string[] { const ids = list(v, min, max).map(identity); unique(ids); return ids }
function unique(v: string[]): void { if (new Set(v).size !== v.length) fail("identity", "Duplicate identities are unavailable.") }
function finite(v: unknown, min: number, max: number): number { if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail("number", "Number is nonfinite or outside the bounded profile."); return v }
function nullable(v: unknown, min: number, max: number): number | null { return v === null ? null : finite(v, min, max) }
function nullableVec(v: unknown, max: number): Vec | null { return v === null ? null : list(v, 2, 2).map((x) => finite(x, -max, max)) as Vec }
function utc(v: unknown): number { if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) fail("time", "Expected an exact UTC millisecond instant."); const t = Date.parse(v); if (!Number.isFinite(t) || new Date(t).toISOString() !== v || v.startsWith("0000")) fail("time", "Invalid UTC calendar instant."); return t }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function digest(v: unknown): string { return `sha256:${hashCanonical(v)}` }
function fail(code: string, message: string): never { throw new FoundationError(`vessel-domain-${code}`, message) }
function inspect(v: unknown): void {
  const active = new Set<object>(); let count = 0
  function visit(x: unknown, depth: number): void {
    if (++count > 20000 || depth > 20) fail("json", "JSON structure bound exhausted.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "string") { if (x.length > 4096 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x)) fail("json", "Invalid Unicode string."); return }
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("json", "Nonfinite JSON number."); return }
    if (typeof x !== "object" || active.has(x)) fail("json", "Only acyclic plain JSON is accepted.")
    const array = Array.isArray(x), proto = Object.getPrototypeOf(x)
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail("json", "Custom object or array prototype.")
    active.add(x); const desc = Object.getOwnPropertyDescriptors(x), keys = Reflect.ownKeys(desc)
    if (keys.length > 4096 || keys.some((key) => typeof key !== "string")) fail("json", "JSON width or symbol key violation.")
    const length = array ? Number(desc.length!.value) : 0
    if (array && keys.length !== length + 1) fail("json", "Sparse/decorated arrays are unavailable.")
    for (const key of array ? Array.from({ length }, (_, i) => String(i)) : keys as string[]) {
      const d = desc[key]; if (!d || !d.enumerable || !("value" in d) || ["__proto__", "prototype", "constructor", "toJSON"].includes(key)) fail("json", "Hidden/accessor/structural keys are unavailable.")
      visit(d.value, depth + 1)
    }
    active.delete(x)
  }
  visit(v, 0)
}
