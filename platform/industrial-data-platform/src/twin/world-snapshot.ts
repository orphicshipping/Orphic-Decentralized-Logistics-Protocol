import { FoundationError } from "../foundation/canonical"

type Row = Record<string, unknown>

const MAX_ITEMS = 10_000
const MAX_VALUES = 250_000
const MAX_TEXT = 4_096
const LIFECYCLE = ["active", "inactive", "planned", "degraded", "disrupted", "unknown"] as const
const MODES = ["road", "rail", "maritime", "air"] as const
const NODE_KINDS = [
  "port", "airport", "rail_terminal", "trucking_hub", "warehouse", "distribution_center", "border_crossing",
  "mine", "oil_field", "gas_field", "agricultural_region", "refinery", "smelter", "chemical_plant", "steel_mill",
  "processing_facility", "factory", "industrial_park", "manufacturing_cluster", "consumption_center", "city", "chokepoint",
] as const
const CONSTRAINTS = ["chokepoint", "border", "capacity", "draft_limit", "weather", "regulatory", "congestion"] as const

export type ValidatedTwinWorldSnapshot = {
  entityIds: ReadonlySet<string>
  spatialReference: Row
}

/**
 * Server-side copy of the public world-snapshot contract consumed by the twin.
 * A retained projection must be renderable before it is assigned an immutable
 * object key; the browser remains an independent second validator.
 */
export function validateTwinWorldSnapshot(input: unknown): ValidatedTwinWorldSnapshot {
  dataTree(input)
  const snapshot = row(structuredClone(input), "snapshot")
  const collections = ["nodes", "routes", "flows", "commodities", "events", "constraints", "assertions", "observations"] as const
  const allIds = new Set<string>()
  const records = Object.fromEntries(collections.map((name) => [name, list(snapshot[name], name).map((item) => {
    const record = base(item)
    const id = record.id as string
    if (allIds.has(id)) fail(`duplicate identity: ${id}`)
    allIds.add(id)
    return record
  })])) as Record<(typeof collections)[number], Row[]>

  const nodes = new Set(records.nodes.map((record) => record.id as string))
  const routes = new Map(records.routes.map((record) => [record.id as string, record]))
  const flows = new Set(records.flows.map((record) => record.id as string))
  const entities = new Set([...nodes, ...routes.keys(), ...flows])
  const commodities = new Set(records.commodities.map((record) => record.id as string))
  const reference = (value: unknown, allowed: Set<string> | Map<string, unknown>, field: string): void => {
    if (!allowed.has(identifier(value, field))) fail(`${field}: unresolved reference`)
  }

  for (const record of records.nodes) {
    entity(record)
    choice(record.kind, NODE_KINDS, "node.kind")
    const geometry = row(record.geometry, "node.geometry")
    if (geometry.type !== "Point") fail("node.geometry.type")
    lonLat(geometry.coordinates)
    optional(record, "capacity", quantity)
    optional(record, "operator", text)
    for (const field of ["inputs", "outputs"]) optional(record, field, (value) => ids(value, field).forEach((id) => reference(id, commodities, field)))
    optional(record, "connectedRouteIds", (value) => ids(value, "connectedRouteIds").forEach((id) => {
      reference(id, routes, "connectedRouteIds")
      const route = routes.get(id)!
      if (route.originId !== record.id && route.destinationId !== record.id) fail("connectedRouteIds: unrelated route")
    }))
    for (const field of ["connectedSupplierIds", "connectedCustomerIds"]) optional(record, field, (value) => ids(value, field).forEach((id) => reference(id, nodes, field)))
    for (const field of ["drafts", "cargoTonnesPerYear", "areaSqm"]) optional(record, field, nonnegative)
    optional(record, "berths", (value, field) => { nonnegative(value, field); if (!Number.isSafeInteger(value)) fail(field) })
    optional(record, "portType", (value, field) => choice(value, ["container", "bulk", "energy", "mixed"], field))
    optional(record, "iata", (value, field) => { if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) fail(field) })
    optional(record, "intermodal", bool)
  }

  const nestedIds = new Set(allIds)
  const uniqueNested = (value: unknown): void => {
    const id = identifier(value, "nested id")
    if (nestedIds.has(id)) fail(`duplicate identity: ${id}`)
    nestedIds.add(id)
  }
  for (const record of records.routes) {
    entity(record)
    if (record.kind !== "route") fail("route.kind")
    choice(record.mode, MODES, "route.mode")
    reference(record.originId, nodes, "originId")
    reference(record.destinationId, nodes, "destinationId")
    const geometry = row(record.geometry, "route.geometry")
    if (geometry.type !== "LineString") fail("route.geometry.type")
    list(geometry.coordinates, "route coordinates", 2).forEach(lonLat)
    nonnegative(record.distanceKm, "distanceKm")
    nonnegative(record.estimatedDurationHours, "estimatedDurationHours")
    quantity(record.capacity, "capacity")
    fraction(record.utilization, "utilization")
    list(record.constraints, "route.constraints").forEach((value) => uniqueNested(routeConstraint(value).id))
    let previous = Number.NEGATIVE_INFINITY
    list(record.historicalState, "historicalState").forEach((value) => {
      const sample = row(value, "sample")
      const at = instant(sample.t)
      if (at <= previous) fail("historicalState: order")
      previous = at
      fraction(sample.utilization, "utilization")
      fraction(sample.congestion, "congestion")
      choice(sample.status, LIFECYCLE, "status")
    })
    optional(record, "corridorId", identifier)
    optional(record, "bidirectional", bool)
    optional(record, "geometryBasis", (value, field) => choice(value, ["routed", "great_circle_estimate", "synthetic_corridor"], field))
  }

  for (const record of records.commodities) {
    text(record.name, "commodity.name")
    unit(record.unit, "commodity.unit")
    choice(record.category, ["metals", "energy", "agriculture", "chemicals", "consumer", "machinery", "automotive", "electronics"], "commodity.category")
  }

  for (const record of records.flows) {
    text(record.name, "flow.name")
    reference(record.commodityId, commodities, "commodityId")
    reference(record.originId, nodes, "flow.originId")
    reference(record.destinationId, nodes, "flow.destinationId")
    fraction(record.intensity, "intensity")
    choice(record.status, ["moving", "holding", "delayed", "delivered"], "flow.status")
    optional(record, "tags", (value, field) => list(value, field).forEach((tag) => text(tag, field)))
    let preceding = record.originId
    list(record.segments, "segments", 1).forEach((value, index) => {
      const segment = row(value, "segment")
      uniqueNested(segment.id)
      reference(segment.routeId, routes, "segment.routeId")
      reference(segment.fromNodeId, nodes, "fromNodeId")
      reference(segment.toNodeId, nodes, "toNodeId")
      const route = routes.get(segment.routeId as string)!
      choice(segment.mode, MODES, "segment.mode")
      if (segment.mode !== route.mode) fail("segment mode differs from route")
      if (segment.sequence !== index || segment.fromNodeId !== preceding) fail("segment sequence/continuity")
      preceding = segment.toNodeId
      optional(segment, "span", (spanValue) => {
        const span = list(spanValue, "span")
        if (span.length !== 2) fail("span")
        span.forEach((entry) => fraction(entry, "span"))
        if ((span[0] as number) >= (span[1] as number)) fail("span order")
      })
      const span = segment.span as number[] | undefined
      if (span === undefined || (span[0] === 0 && span[1] === 1)) {
        const forward = segment.fromNodeId === route.originId && segment.toNodeId === route.destinationId
        const reverse = route.bidirectional === true && segment.fromNodeId === route.destinationId && segment.toNodeId === route.originId
        if (!forward && !reverse) fail("whole segment endpoints differ from route")
      }
    })
    if (preceding !== record.destinationId) fail("flow destination differs from final segment")
  }

  for (const record of records.events) {
    text(record.name, "event.name")
    text(record.description, "event.description")
    ids(record.affects, "affects").forEach((id) => reference(id, entities, "affects"))
    fraction(record.severity, "severity")
    instant(record.start, "start")
    interval(record, "start", "end")
    choice(record.category, ["congestion", "closure", "weather", "strike", "demand_surge", "incident"], "event.category")
  }
  for (const record of records.constraints) {
    routeConstraint(record)
    reference(record.entityId, entities, "constraint.entityId")
    interval(record, "validFrom", "validTo")
  }
  for (const name of ["assertions", "observations"] as const) for (const record of records[name]) {
    reference(record.entityId, entities, `${name}.entityId`)
    identifier(record.metric, "metric")
    finite(record.value, "value")
    optional(record, "unit", unit)
    instant(record[name === "assertions" ? "assertedAt" : "t"], name)
  }

  list(snapshot.cityLights, "cityLights").forEach((value) => {
    const point = list(value, "cityLight")
    if (point.length !== 3) fail("cityLight")
    lonLat(point.slice(0, 2))
    fraction(point[2], "cityLight.intensity")
  })
  const range = row(snapshot.timeRange, "timeRange")
  const start = instant(range.start)
  const end = instant(range.end)
  const now = instant(range.now)
  if (!(start < end && start <= now && now <= end)) fail("timeRange order")
  const meta = row(snapshot.meta, "meta")
  text(meta.label, "meta.label")
  text(meta.disclaimer, "meta.disclaimer")
  instant(meta.generatedAt, "meta.generatedAt")
  const spatialReference = row(meta.spatialReference, "meta.spatialReference")
  if (spatialReference.horizontalCrs !== "OGC:CRS84"
    || spatialReference.coordinateOrder !== "longitude-latitude"
    || spatialReference.horizontalUnit !== "degree"
    || spatialReference.geometryDimensions !== 2
    || spatialReference.verticalDatum !== "NOT_APPLICABLE") {
    fail("meta.spatialReference: expected 2D OGC:CRS84 longitude-latitude degrees")
  }
  return { entityIds: entities, spatialReference }
}

function fail(field: string): never { throw new FoundationError("twin-snapshot", `Invalid twin snapshot: ${field}.`) }
function text(value: unknown, field: string, maximum = MAX_TEXT): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) fail(field)
  return value
}
function identifier(value: unknown, field: string): string {
  const result = text(value, field, 256)
  if (/\s/.test(result)) fail(field)
  return result
}
function finite(value: unknown, field: string, minimum = Number.NEGATIVE_INFINITY, maximum = Number.POSITIVE_INFINITY): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) fail(field)
  return value
}
function row(value: unknown, field: string): Row {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(field)
  return value as Row
}
function list(value: unknown, field: string, minimum = 0): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_ITEMS) fail(field)
  return value
}
function choice(value: unknown, allowed: readonly string[], field: string): void { if (typeof value !== "string" || !allowed.includes(value)) fail(field) }
function optional(record: Row, field: string, check: (value: unknown, field: string) => unknown): void { if (record[field] !== undefined) check(record[field], field) }
function bool(value: unknown, field: string): void { if (typeof value !== "boolean") fail(field) }
function nonnegative(value: unknown, field: string): void { finite(value, field, 0) }
function fraction(value: unknown, field: string): void { finite(value, field, 0, 1) }
function unit(value: unknown, field: string): void { const result = text(value, field, 128); if (result.trim() !== result) fail(field) }
function ids(value: unknown, field: string): string[] {
  const values = list(value, field).map((entry) => identifier(entry, field))
  if (new Set(values).size !== values.length) fail(`${field}: duplicate references`)
  return values
}
function instant(value: unknown, field = "time"): number {
  const instantValue = text(value, field, 24)
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(instantValue)
  if (!match) fail(field)
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number)
  const leap = year! % 4 === 0 && (year! % 100 !== 0 || year! % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month! < 1 || month! > 12 || day! < 1 || day! > days[month! - 1]! || hour! > 23 || minute! > 59 || second! > 59) fail(field)
  return Date.parse(instantValue)
}
function interval(record: Row, from: string, to: string): void {
  optional(record, from, instant)
  optional(record, to, instant)
  if (record[from] !== undefined && record[to] !== undefined && instant(record[to]) <= instant(record[from])) fail(`${from}/${to}: empty or reversed interval`)
}
function provenance(value: unknown): void {
  const record = row(value, "provenance")
  text(record.source, "provenance.source")
  instant(record.knownAt, "provenance.knownAt")
  interval(record, "validFrom", "validTo")
  optional(record, "evidence", (entry, field) => list(entry, field).forEach((item) => text(item, field)))
  optional(record, "confidence", fraction)
}
function lonLat(value: unknown): void {
  const point = list(value, "WGS84 position")
  if (point.length !== 2) fail("WGS84 lon/lat pair")
  finite(point[0], "longitude", -180, 180)
  finite(point[1], "latitude", -90, 90)
}
function quantity(value: unknown, field: string): void { const record = row(value, field); finite(record.value, `${field}.value`, 0); unit(record.unit, `${field}.unit`) }
function base(value: unknown): Row { const record = row(value, "record"); identifier(record.id, "id"); provenance(record.provenance); return record }
function entity(record: Row): void {
  text(record.name, "name")
  choice(record.status, LIFECYCLE, "status")
  fraction(record.importance, "importance")
  optional(record, "country", (value) => { if (typeof value !== "string" || !/^[A-Z]{2}$/.test(value)) fail("country") })
  optional(record, "tags", (value, field) => list(value, field).forEach((item) => text(item, field)))
}
function routeConstraint(value: unknown): Row {
  const record = row(value, "route constraint")
  identifier(record.id, "constraint.id")
  choice(record.type, CONSTRAINTS, "constraint.type")
  text(record.description, "description")
  fraction(record.severity, "severity")
  optional(record, "atFraction", fraction)
  return record
}
function dataTree(value: unknown): void {
  let count = 0
  const ancestors = new Set<object>()
  const visit = (item: unknown, depth: number, arrayEntry = false): void => {
    count += 1
    if (count > MAX_VALUES || depth > 32) fail("snapshot structural budget")
    if (item === undefined && !arrayEntry) return
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { finite(item, "number"); return }
    if (typeof item === "string") { if (item.length > MAX_TEXT) fail("text budget"); return }
    if (!item || typeof item !== "object") fail("expected plain data")
    if (ancestors.has(item)) fail("cyclic data")
    ancestors.add(item)
    const array = Array.isArray(item)
    if (array) list(item, "array"); else row(item, "object")
    if (Object.getOwnPropertySymbols(item).length) fail("symbol property")
    const properties = Object.getOwnPropertyDescriptors(item)
    if (array && Object.keys(properties).length !== item.length + 1) fail("sparse or extended array")
    if (array) for (let index = 0; index < item.length; index += 1) if (!Object.hasOwn(properties, index)) fail("sparse array")
    for (const [key, descriptor] of Object.entries(properties)) {
      if (array && key === "length") continue
      if (!("value" in descriptor) || !descriptor.enumerable || key.length > MAX_TEXT) fail("non-data property")
      visit(descriptor.value, depth + 1, array)
    }
    ancestors.delete(item)
  }
  visit(value, 0)
}
