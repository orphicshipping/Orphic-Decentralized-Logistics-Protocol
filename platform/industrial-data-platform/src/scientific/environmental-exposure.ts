import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type EnvironmentalCell = {
  mask: "valid" | "dry" | "land" | "missing"
  range: { lower: number; upper: number } | null
  sourceObservationIds: string[]
}

/** Normalized frozen export, not an in-process Julia model or a live forecast connector. */
export type FrozenEnvironmentalGrid = {
  contract: "environmental.frozen-grid.v1"
  modelId: string
  producer: "Oceananigans" | "ClimateTools" | "DynamicGrids"
  producerVersion: string
  codeDigest: string
  configDigest: string
  artifactDigest: string
  frame: string
  coordinateUnit: "m" | "degree"
  valueUnit: string
  calendar: "proleptic-gregorian"
  support: "declared-cell-interval-bounds"
  xEdges: number[]
  yEdges: number[]
  timeEdges: string[]
  sourceObservationIds: string[]
  /** Zero-based linear cell index = x + nx * (y + ny * time); x varies fastest. */
  members: { id: string; cells: EnvironmentalCell[] }[]
}

export type EnvironmentalExposureRequest = {
  contract: "environmental.corridor-exposure.request.v1"
  tenantId: string
  assessmentId: string
  inputObservationIds: string[]
  grid: FrozenEnvironmentalGrid
  samples: { id: string; frame: string; x: number; y: number; startAt: string; endAt: string; sourceObservationIds: string[] }[]
  bounds: { unit: string; minimum: number | null; maximum: number | null }
}

export type EnvironmentalThresholdStatus = "WITHIN_DECLARED_BOUNDS" | "BREACH_IN_MODEL_MEMBER" | "THRESHOLD_UNCERTAIN" | "UNKNOWN"
export type EnvironmentalExposureReceipt = {
  contract: "environmental.corridor-exposure.receipt.v1"
  tenantId: string
  assessmentId: string
  inputDigest: string
  model: Pick<FrozenEnvironmentalGrid, "modelId" | "producer" | "producerVersion" | "codeDigest" | "configDigest" | "artifactDigest" | "frame" | "coordinateUnit" | "valueUnit" | "calendar" | "support">
  bounds: EnvironmentalExposureRequest["bounds"]
  samples: {
    id: string
    startAt: string
    endAt: string
    durationSeconds: number
    status: EnvironmentalThresholdStatus
    supportedMemberEnvelope: { lower: number; upper: number } | null
    availableMemberCount: number
    expectedMemberCount: number
    partial: boolean
    reasons: string[]
    members: { memberId: string; mask: EnvironmentalCell["mask"] | "out-of-support"; range: EnvironmentalCell["range"]; status: EnvironmentalThresholdStatus; sourceObservationIds: string[] }[]
    sourceObservationIds: string[]
  }[]
  coverage: { basis: "requested-stationary-sample-duration"; requestedSeconds: number; allMemberSupportedSeconds: number; supportedFraction: number; isPartial: boolean; wholeCorridorCoverageEstablished: false }
  sourceObservationIds: string[]
  limitations: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  contentDigest: string
}

/** Exact containment and interval comparisons only: never interpolate, clamp or wrap. */
export function assessEnvironmentalExposure(request: EnvironmentalExposureRequest): EnvironmentalExposureReceipt {
  validate(request)
  const { grid } = request
  const nx = grid.xEdges.length - 1
  const ny = grid.yEdges.length - 1
  const timeEdges = grid.timeEdges.map((value) => Date.parse(value))
  const samples = request.samples.map((sample): EnvironmentalExposureReceipt["samples"][number] => {
    const x = intervalIndex(grid.xEdges, sample.x)
    const y = intervalIndex(grid.yEdges, sample.y)
    const start = Date.parse(sample.startAt)
    const end = Date.parse(sample.endAt)
    const time = intervalIndex(timeEdges, start)
    const reasons: string[] = []
    if (x < 0 || y < 0) reasons.push("outside-spatial-support")
    if (time < 0) reasons.push("outside-temporal-support")
    else if (end > timeEdges[time + 1]) reasons.push("time-span-crosses-cell")
    const inSupport = reasons.length === 0
    const members = grid.members.map((member): EnvironmentalExposureReceipt["samples"][number]["members"][number] => {
      const cell = inSupport ? member.cells[x + nx * (y + ny * time)]! : null
      const sources = sortedSources([...grid.sourceObservationIds, ...sample.sourceObservationIds, ...(cell?.sourceObservationIds ?? [])])
      return {
        memberId: member.id,
        mask: cell?.mask ?? "out-of-support",
        range: cell?.range ? { ...cell.range } : null,
        status: cell?.mask === "valid" ? threshold(cell.range!, request.bounds) : "UNKNOWN",
        sourceObservationIds: sources,
      }
    })
    const available = members.filter((member) => member.mask === "valid")
    const partial = available.length !== grid.members.length
    for (const member of members) if (member.mask !== "valid") reasons.push(`${member.memberId}:${member.mask}`)
    const status: EnvironmentalThresholdStatus = available.some((member) => member.status === "BREACH_IN_MODEL_MEMBER")
      ? "BREACH_IN_MODEL_MEMBER"
      : partial ? "UNKNOWN"
        : available.some((member) => member.status === "THRESHOLD_UNCERTAIN") ? "THRESHOLD_UNCERTAIN" : "WITHIN_DECLARED_BOUNDS"
    return {
      id: sample.id, startAt: sample.startAt, endAt: sample.endAt, durationSeconds: (end - start) / 1000,
      status, supportedMemberEnvelope: available.length ? {
        lower: Math.min(...available.map((member) => member.range!.lower)), upper: Math.max(...available.map((member) => member.range!.upper)),
      } : null,
      availableMemberCount: available.length, expectedMemberCount: grid.members.length, partial, reasons, members,
      sourceObservationIds: sortedSources(members.flatMap((member) => member.sourceObservationIds)),
    }
  })
  const requestedSeconds = samples.reduce((sum, sample) => sum + sample.durationSeconds, 0)
  const allMemberSupportedSeconds = samples.reduce((sum, sample) => sum + (sample.partial ? 0 : sample.durationSeconds), 0)
  const { modelId, producer, producerVersion, codeDigest, configDigest, artifactDigest, frame, coordinateUnit, valueUnit, calendar, support } = grid
  const body: Omit<EnvironmentalExposureReceipt, "contentDigest"> = {
    contract: "environmental.corridor-exposure.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId,
    inputDigest: `sha256:${hashCanonical(request)}`,
    model: { modelId, producer, producerVersion, codeDigest, configDigest, artifactDigest, frame, coordinateUnit, valueUnit, calendar, support },
    bounds: { ...request.bounds }, samples,
    coverage: { basis: "requested-stationary-sample-duration", requestedSeconds, allMemberSupportedSeconds, supportedFraction: allMemberSupportedSeconds / requestedSeconds, isPartial: allMemberSupportedSeconds < requestedSeconds, wholeCorridorCoverageEstablished: false },
    sourceObservationIds: sortedSources(request.inputObservationIds),
    limitations: [
      "Frozen producer output is model-derived, not a direct observation or a live forecast. Producer/digest labels are retained claims; artifacts are not loaded by this kernel.",
      "Cell intervals, masks and temporal bounds are supplied by a qualified exporter. Snapshot values and time averages must not be relabeled as interval bounds without a separate model contract.",
      "Only explicit axis-aligned rectilinear cells and proleptic-Gregorian UTC intervals are supported. Coordinates are not reprojected; calendars, periodic wrapping, datelines, halos, staggered velocities and depth slices require explicit upstream normalization.",
      "No spatial or temporal interpolation, extrapolation, nearest-cell fill, ocean solver, climate correction or cellular propagation was executed.",
      "Duration coverage applies only to requested stationary samples with declared interval support. It does not establish conditions between stations or along a moving vessel trajectory.",
      "Available-member envelopes retain partial support. Ensemble counts are not calibrated event probabilities, and within-bounds model output is not route clearance or navigation authority.",
    ],
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function threshold(range: NonNullable<EnvironmentalCell["range"]>, bounds: EnvironmentalExposureRequest["bounds"]): EnvironmentalThresholdStatus {
  if ((bounds.minimum !== null && range.upper < bounds.minimum) || (bounds.maximum !== null && range.lower > bounds.maximum)) return "BREACH_IN_MODEL_MEMBER"
  if ((bounds.minimum !== null && range.lower < bounds.minimum) || (bounds.maximum !== null && range.upper > bounds.maximum)) return "THRESHOLD_UNCERTAIN"
  return "WITHIN_DECLARED_BOUNDS"
}

function validate(value: unknown): asserts value is EnvironmentalExposureRequest {
  jsonData(value)
  const request = exact(value, ["contract", "tenantId", "assessmentId", "inputObservationIds", "grid", "samples", "bounds"], "request")
  if (request.contract !== "environmental.corridor-exposure.request.v1") fail("Unsupported environmental request contract.")
  if (typeof request.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(request.tenantId)) fail("Invalid tenant.")
  id(request.assessmentId); sources(request.inputObservationIds, false)
  const grid = exact(request.grid, ["contract", "modelId", "producer", "producerVersion", "codeDigest", "configDigest", "artifactDigest", "frame", "coordinateUnit", "valueUnit", "calendar", "support", "xEdges", "yEdges", "timeEdges", "sourceObservationIds", "members"], "grid")
  if (grid.contract !== "environmental.frozen-grid.v1" || typeof grid.producer !== "string" || !["Oceananigans", "ClimateTools", "DynamicGrids"].includes(grid.producer)
    || grid.calendar !== "proleptic-gregorian" || grid.support !== "declared-cell-interval-bounds" || typeof grid.coordinateUnit !== "string" || !["m", "degree"].includes(grid.coordinateUnit)) fail("Unsupported frozen grid, producer, calendar or support semantics.")
  id(grid.modelId); label(grid.producerVersion); label(grid.frame); label(grid.valueUnit)
  for (const digest of [grid.codeDigest, grid.configDigest, grid.artifactDigest]) if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(digest)) fail("Model provenance requires SHA-256 digests.")
  sources(grid.sourceObservationIds, false)
  numericEdges(grid.xEdges); numericEdges(grid.yEdges)
  array(grid.timeEdges, 2, 65)
  const times = (grid.timeEdges as unknown[]).map(instant)
  if (times.some((time, index) => index > 0 && time <= times[index - 1])) fail("Time edges must strictly increase.")
  const cellCount = ((grid.xEdges as number[]).length - 1) * ((grid.yEdges as number[]).length - 1) * (times.length - 1)
  array(grid.members, 1, 16)
  if (cellCount * (grid.members as unknown[]).length > 1024) fail("Grid exceeds the 1,024 member-cell bound.")
  const used = new Set(grid.sourceObservationIds as string[])
  const memberIds = new Set<string>()
  for (const raw of grid.members as unknown[]) {
    const member = exact(raw, ["id", "cells"], "member")
    id(member.id)
    if (memberIds.has(member.id as string)) fail("Duplicate ensemble member.")
    memberIds.add(member.id as string)
    array(member.cells, cellCount, cellCount)
    for (const rawCell of member.cells as unknown[]) {
      const cell = exact(rawCell, ["mask", "range", "sourceObservationIds"], "cell")
      if (typeof cell.mask !== "string" || !["valid", "dry", "land", "missing"].includes(cell.mask)) fail("Unknown cell mask.")
      sources(cell.sourceObservationIds, cell.mask !== "valid")
      for (const source of cell.sourceObservationIds as string[]) used.add(source)
      if (cell.mask === "valid") {
        const range = exact(cell.range, ["lower", "upper"], "cell range")
        number(range.lower); number(range.upper)
        if ((range.lower as number) > (range.upper as number)) fail("Inverted cell range.")
      } else if (cell.range !== null) fail("Masked cells must retain null range, never zero-filled model values.")
    }
  }
  const bounds = exact(request.bounds, ["unit", "minimum", "maximum"], "bounds")
  if (bounds.unit !== grid.valueUnit || bounds.minimum === null && bounds.maximum === null) fail("Threshold unit must match grid and have at least one bound.")
  if (bounds.minimum !== null) number(bounds.minimum)
  if (bounds.maximum !== null) number(bounds.maximum)
  if (bounds.minimum !== null && bounds.maximum !== null && (bounds.minimum as number) > (bounds.maximum as number)) fail("Inverted policy bounds.")
  array(request.samples, 1, 128)
  let previousEnd = -Infinity
  const sampleIds = new Set<string>()
  for (const raw of request.samples as unknown[]) {
    const sample = exact(raw, ["id", "frame", "x", "y", "startAt", "endAt", "sourceObservationIds"], "sample")
    id(sample.id)
    if (sampleIds.has(sample.id as string)) fail("Duplicate sample.")
    sampleIds.add(sample.id as string)
    if (sample.frame !== grid.frame) fail("Sample frame differs from frozen grid.")
    number(sample.x); number(sample.y)
    const start = instant(sample.startAt); const end = instant(sample.endAt)
    if (end <= start || end - start > 86_400_000 || start < previousEnd) fail("Sample intervals must be positive, at most one day, ordered and non-overlapping.")
    previousEnd = end
    sources(sample.sourceObservationIds, false)
    for (const source of sample.sourceObservationIds as string[]) used.add(source)
  }
  if (canonical(sortedSources([...used])) !== canonical(sortedSources(request.inputObservationIds as string[]))) fail("Input lineage must exactly exhaust model, cell and sample references.")
  if (Buffer.byteLength(canonical(request)) > 52 * 1024) fail("Environmental request exceeds 52 KiB; export a bounded subset.")
}

function intervalIndex(edges: readonly number[], value: number): number {
  if (value < edges[0] || value >= edges[edges.length - 1]) return -1
  for (let index = 0; index < edges.length - 1; index += 1) if (value >= edges[index] && value < edges[index + 1]) return index
  return -1
}
function sortedSources(values: readonly string[]): string[] { return [...new Set(values)].sort() }
function numericEdges(value: unknown): void {
  array(value, 2, 65)
  const edges = value as number[]
  edges.forEach(number)
  if (edges.some((edge, index) => index > 0 && edge <= edges[index - 1])) fail("Coordinate edges must strictly increase.")
}
function sources(value: unknown, mayBeEmpty: boolean): void {
  array(value, mayBeEmpty ? 0 : 1, 256)
  ;(value as unknown[]).forEach(id)
  if (new Set(value as string[]).size !== (value as string[]).length) fail("Source references must be unique.")
}
function id(value: unknown): void { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity.") }
function label(value: unknown): void { if (typeof value !== "string" || value.length < 1 || value.length > 128 || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) fail("Invalid unit, version or frame label.") }
function number(value: unknown): void { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12) fail("Grid and policy numbers must be finite with magnitude at most 1e12.") }
function instant(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("Expected an explicit UTC timestamp.")
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) fail("Invalid UTC calendar instant.")
  return time
}
function exact(value: unknown, keys: readonly string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${name} must be a plain object.`)
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))) fail(`${name} has unknown or missing fields.`)
  return record
}
function array(value: unknown, minimum: number, maximum: number): void {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) fail("Array shape exceeds the bounded contract.")
}
function jsonData(value: unknown, depth = 0, budget = { count: 0 }): void {
  if (++budget.count > 20_000 || depth > 16) fail("Request structural complexity exceeds the bound.")
  if (value === null || typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") { if (!Number.isFinite(value)) fail("Non-finite JSON number."); return }
  if (!value || typeof value !== "object" || Object.getOwnPropertySymbols(value).length) fail("Only plain JSON data is supported.")
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) fail("Sparse, extended or nonplain arrays are not supported.")
  } else if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Nonplain object.")
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === "length") continue
    if (!("value" in descriptor) || !descriptor.enumerable) fail("Accessors and hidden fields are forbidden.")
    jsonData(descriptor.value, depth + 1, budget)
  }
}
function fail(message: string): never { throw new FoundationError("environmental-exposure-invalid", message) }
