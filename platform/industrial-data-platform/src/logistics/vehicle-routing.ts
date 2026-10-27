import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const VEHICLE_ROUTING_TRANSFORMATIONS = {
  "routing.vehicle-routing": { version: "routing.vehicle-routing.v1", entrypoint: "src/logistics/vehicle-routing.ts", inputSchema: "routing.vehicle-routing.request.v1", outputSchema: "routing.vehicle-routing.receipt.v1" },
} as const

type Interval = { lower: number; upper: number }
type Load = { massG: number | null; volumeCm3: number | null }
type Sourced = { sourceObservationIds: string[] }
type Vehicle = Sourced & {
  id: string; startLocationId: string; endLocationId: string
  departureSeconds: number | null; latestReturnSeconds: number | null
  capacity: Load; initialLoad: Load; capabilities: string[] | null
}
type Job = Sourced & { id: string; locationId: string; serviceSeconds: number | null; timeWindow: { start: number; end: number } | null; loadChange: Load; requiredCapabilities: string[] }
type Candidate = {
  producer: { name: string; version: string | null; artifactDigest: string | null }
  routes: { vehicleId: string; jobIds: string[] }[]
  unassignedJobIds: string[]
}
export type VehicleRoutingRequest = {
  contract: "routing.vehicle-routing.request.v1"; tenantId: string; operationId: string
  action: "VERIFY" | "SEARCH"; inputObservationIds: string[]; measurementSupportEstablished: false
  timeBasis: { originUTC: string; unit: "s"; windows: "service-start-inclusive" }
  matrix: Sourced & { id: string; locationIds: string[]; travelSeconds: (Interval | null)[][]; access: ("open" | "closed" | "unknown")[][]; partial: boolean }
  vehicles: Vehicle[]; jobs: Job[]
  shipments: (Sourced & { pickupJobId: string; deliveryJobId: string })[]
  evidence: { partial: boolean; conflictsWith: string[] }
  candidate: Candidate | null; budget: { maxSearchNodes: number }
}
type Stop = { jobId: string; arrivalSeconds: Interval | null; serviceStartSeconds: Interval | null; completionSeconds: Interval | null; loadAfter: Load }
type RouteAssessment = {
  vehicleId: string; jobIds: string[]; status: "MODEL_FEASIBLE" | "MODEL_INFEASIBLE" | "INCOMPLETE" | "UNUSED"
  violations: string[]; missing: string[]; schedule: Stop[]; travelSeconds: Interval | null; completionSeconds: Interval | null
}
type Assessment = { routes: RouteAssessment[]; violations: string[]; missing: string[]; unassignedJobIds: string[]; allJobsAssigned: boolean; modelFeasible: boolean; worstCaseTravelSeconds: number | null; usedVehicles: number }

/** Original bounded static-VRP model. It neither invokes nor claims equivalence to VROOM, PyVRP or OR-Tools. */
export function evaluateVehicleRouting(input: unknown) {
  validate(input)
  const r = input as VehicleRoutingRequest, jobs = new Map(r.jobs.map(job => [job.id, job])), locations = new Map(r.matrix.locationIds.map((id, index) => [id, index]))
  const gaps = supportGaps(r)
  let candidate = r.candidate, assessment: Assessment | null = null, expandedNodes = 0, complete = true
  if (r.action === "VERIFY") assessment = assess(r, candidate!, jobs, locations)
  else {
    const vehicles = [...r.vehicles].sort(byId), jobIds = [...jobs.keys()].sort()
    let bestKey: string | null = null
    const tick = () => { if (expandedNodes >= r.budget.maxSearchNodes) { complete = false; return false } expandedNodes++; return true }
    const assigned: Candidate["routes"] = []
    const consider = () => {
      const next: Candidate = { producer: { name: "orphic-bounded-exact", version: "v1", artifactDigest: null }, routes: structuredClone(assigned), unassignedJobIds: [] }
      const result = assess(r, next, jobs, locations)
      if (!result.modelFeasible || result.worstCaseTravelSeconds === null) return
      const key = canonical(next.routes)
      if (assessment === null || result.worstCaseTravelSeconds < assessment.worstCaseTravelSeconds!
        || (result.worstCaseTravelSeconds === assessment.worstCaseTravelSeconds && (result.usedVehicles < assessment.usedVehicles || (result.usedVehicles === assessment.usedVehicles && key < bestKey!)))) {
        candidate = next; assessment = result; bestKey = key
      }
    }
    const partition = (vehicleIndex: number, remaining: string[]): void => {
      if (!tick()) return
      if (vehicleIndex === vehicles.length) { if (remaining.length === 0) consider(); return }
      const vehicle = vehicles[vehicleIndex]!, route: string[] = []
      const extend = (unvisited: string[]): void => {
        if (!tick()) return
        const paired = r.shipments.every(pair => route.includes(pair.pickupJobId) === route.includes(pair.deliveryJobId))
        // A missing direct return arc or an excessive current return time is not
        // prefix-infeasibility: a later stop may create a supported, faster return.
        if (paired) {
          const result = assessRoute(r, vehicle, route, jobs, locations, true)
          if (result.status === "MODEL_FEASIBLE" || result.status === "UNUSED") {
            assigned.push({ vehicleId: vehicle.id, jobIds: [...route] }); partition(vehicleIndex + 1, unvisited); assigned.pop()
          }
        }
        if (!complete) return
        for (const id of unvisited) {
          if (r.shipments.some(pair => pair.deliveryJobId === id && !route.includes(pair.pickupJobId))) continue
          route.push(id)
          const prefix = assessRoute(r, vehicle, route, jobs, locations, false)
          if (prefix.status === "MODEL_FEASIBLE") extend(unvisited.filter(value => value !== id))
          route.pop(); if (!complete) return
        }
      }
      extend(remaining)
    }
    partition(0, jobIds)
  }
  const held = gaps.length > 0 || (assessment !== null && (!assessment.allJobsAssigned || assessment.missing.length > 0))
  const status = !complete ? "BUDGET_EXHAUSTED" : assessment?.violations.length ? "CANDIDATE_INFEASIBLE" : held ? "INCOMPLETE"
    : assessment?.modelFeasible ? "CANDIDATE_FEASIBLE" : r.action === "SEARCH" ? "NO_FEASIBLE_SOLUTION" : "INCOMPLETE"
  const optimalityEstablished = r.action === "SEARCH" && complete && !held && assessment?.modelFeasible === true
  const body = {
    contract: "routing.vehicle-routing.receipt.v1", tenantId: r.tenantId, operationId: r.operationId, inputDigest: `sha256:${hashCanonical(r)}`,
    action: r.action, status, candidate, assessment, timeBasis: structuredClone(r.timeBasis),
    search: { algorithm: r.action === "SEARCH" ? "original-exhaustive-ordered-vehicle-partitions" : "independent-candidate-recomputation", expandedNodes,
      maxSearchNodes: r.action === "SEARCH" ? r.budget.maxSearchNodes : null, complete: r.action === "SEARCH" ? complete : null },
    optimalityEstablished, optimalityScope: optimalityEstablished ? "declared-static-integer-worst-case-travel-model" : "none",
    partial: held || !complete, supportGaps: gaps, sourceObservationIds: [...r.inputObservationIds].sort(), sourceLinkage: "DECLARED_REFERENCES",
    monetaryCost: null, commercialMargin: null, measurementSupportEstablished: false, standing: "UNADMITTED", authoritative: false, executionAuthorized: false,
    limitations: [
      "Original bounded exact small-instance search and independent candidate checking; no VROOM, PyVRP or OR-Tools provider was executed.",
      "Only the supplied static directed duration intervals, service-start windows, integer gram/cm3 loads, capabilities and same-vehicle pickup-before-delivery pairs are modeled.",
      "Waiting, service and return are included in schedule feasibility; objective is worst-case travel seconds, then used vehicles, then route identity. No monetary cost is inferred.",
      "Unused vehicles incur no modeled travel; an empty route does not assert relocation between distinct start/end locations.",
      "Unknown open-arc durations, access, input facts or declared coverage prevent whole-model feasibility/optimality claims. Complete subset schedules remain visible.",
      "No time-dependent traffic, breaks, legal duty rules, split loads, reloading, charging, multiple time windows, stochastic probability model, capacity reservation or physical dispatch is implemented.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function assess(r: VehicleRoutingRequest, candidate: Candidate, jobs: Map<string, Job>, locations: Map<string, number>): Assessment {
  const vehicles = new Map(r.vehicles.map(vehicle => [vehicle.id, vehicle])), seen = new Map<string, { vehicle: string; position: number }>(), vehicleIds = new Set<string>()
  const violations: string[] = [], routes: RouteAssessment[] = []
  for (const route of candidate.routes) {
    if (vehicleIds.has(route.vehicleId)) violations.push(`DUPLICATE_VEHICLE:${route.vehicleId}`)
    vehicleIds.add(route.vehicleId)
    for (const [position, jobId] of route.jobIds.entries()) {
      if (!jobs.has(jobId)) violations.push(`UNKNOWN_JOB:${jobId}`)
      if (seen.has(jobId)) violations.push(`DUPLICATE_JOB:${jobId}`)
      else seen.set(jobId, { vehicle: route.vehicleId, position })
    }
    const vehicle = vehicles.get(route.vehicleId)
    if (!vehicle) { violations.push(`UNKNOWN_VEHICLE:${route.vehicleId}`); continue }
    routes.push(assessRoute(r, vehicle, route.jobIds, jobs, locations, true))
  }
  for (const pair of r.shipments) {
    const pickup = seen.get(pair.pickupJobId), delivery = seen.get(pair.deliveryJobId)
    if (pickup && delivery && pickup.vehicle !== delivery.vehicle) violations.push(`SHIPMENT_VEHICLE_MISMATCH:${pair.pickupJobId}`)
    if (pickup && delivery && pickup.vehicle === delivery.vehicle && pickup.position >= delivery.position) violations.push(`PICKUP_NOT_BEFORE_DELIVERY:${pair.pickupJobId}`)
  }
  const unassigned = [...jobs.keys()].filter(id => !seen.has(id)).sort()
  if (canonical([...candidate.unassignedJobIds].sort()) !== canonical(unassigned)) violations.push("UNASSIGNED_DECLARATION_MISMATCH")
  violations.push(...routes.flatMap(route => route.violations.map(reason => `${route.vehicleId}:${reason}`)))
  const missing = unique(routes.flatMap(route => route.missing.map(reason => `${route.vehicleId}:${reason}`)))
  let score: number | null = 0
  for (const route of routes) score = score === null || route.travelSeconds === null ? null : add(score, route.travelSeconds.upper)
  const allJobsAssigned = unassigned.length === 0
  return { routes, violations: unique(violations), missing, unassignedJobIds: unassigned, allJobsAssigned,
    modelFeasible: violations.length === 0 && missing.length === 0 && allJobsAssigned, worstCaseTravelSeconds: score, usedVehicles: routes.filter(route => route.jobIds.length > 0).length }
}

function assessRoute(r: VehicleRoutingRequest, vehicle: Vehicle, jobIds: string[], jobs: Map<string, Job>, locations: Map<string, number>, includeReturn: boolean): RouteAssessment {
  if (jobIds.length === 0) return { vehicleId: vehicle.id, jobIds: [], status: "UNUSED", violations: [], missing: [], schedule: [], travelSeconds: { lower: 0, upper: 0 }, completionSeconds: null }
  const violations: string[] = [], missing: string[] = [], schedule: Stop[] = []
  let clock: Interval | null = vehicle.departureSeconds === null ? null : { lower: vehicle.departureSeconds, upper: vehicle.departureSeconds }
  let travel: Interval | null = { lower: 0, upper: 0 }, location = vehicle.startLocationId
  const load = structuredClone(vehicle.initialLoad)
  if (clock === null) missing.push("departureSeconds")
  if (vehicle.capabilities === null) missing.push("capabilities")
  const checkLoad = (at: string) => {
    for (const key of ["massG", "volumeCm3"] as const) {
      if (load[key] === null) missing.push(`load.${key}:${at}`)
      else if (load[key]! < 0) violations.push(`NEGATIVE_LOAD:${key}:${at}`)
      if (vehicle.capacity[key] === null) missing.push(`capacity.${key}`)
      else if (load[key] !== null && load[key]! > vehicle.capacity[key]!) violations.push(`CAPACITY_EXCEEDED:${key}:${at}`)
    }
  }
  checkLoad("start")
  const leg = (to: string) => {
    const i = locations.get(location)!, j = locations.get(to)!, access = r.matrix.access[i]![j]!, duration = r.matrix.travelSeconds[i]![j]!
    if (access === "closed") violations.push(`CLOSED_ARC:${location}:${to}`)
    if (access === "unknown") missing.push(`access:${location}:${to}`)
    if (duration === null || access !== "open") {
      if (duration === null && access !== "closed") missing.push(`travelSeconds:${location}:${to}`)
      clock = null; travel = null
    } else { clock = plus(clock, duration); travel = plus(travel, duration) }
    location = to
  }
  for (const jobId of jobIds) {
    const job = jobs.get(jobId)
    if (!job) { violations.push(`UNKNOWN_JOB:${jobId}`); clock = null; travel = null; load.massG = load.volumeCm3 = null; continue }
    leg(job.locationId)
    const arrival = clock === null ? null : { ...clock }
    if (job.timeWindow === null) { missing.push(`timeWindow:${job.id}`); clock = null }
    else if (clock !== null) {
      clock = { lower: Math.max(clock.lower, job.timeWindow.start), upper: Math.max(clock.upper, job.timeWindow.start) }
      if (clock.upper > job.timeWindow.end) violations.push(`SERVICE_START_WINDOW_EXCEEDED:${job.id}`)
    }
    const start = clock === null ? null : { ...clock }
    if (job.serviceSeconds === null) { missing.push(`serviceSeconds:${job.id}`); clock = null }
    else if (clock !== null) clock = plus(clock, { lower: job.serviceSeconds, upper: job.serviceSeconds })
    for (const key of ["massG", "volumeCm3"] as const) load[key] = load[key] === null || job.loadChange[key] === null ? null : add(load[key]!, job.loadChange[key]!)
    checkLoad(job.id)
    if (vehicle.capabilities !== null) for (const name of job.requiredCapabilities) if (!vehicle.capabilities.includes(name)) violations.push(`CAPABILITY_MISSING:${name}:${job.id}`)
    schedule.push({ jobId: job.id, arrivalSeconds: arrival, serviceStartSeconds: start, completionSeconds: clock === null ? null : { ...clock }, loadAfter: { ...load } })
  }
  if (includeReturn) {
    leg(vehicle.endLocationId)
    if (vehicle.latestReturnSeconds === null) missing.push("latestReturnSeconds")
    else if (clock !== null && clock.upper > vehicle.latestReturnSeconds) violations.push("RETURN_WINDOW_EXCEEDED")
  }
  return { vehicleId: vehicle.id, jobIds: [...jobIds], status: violations.length ? "MODEL_INFEASIBLE" : missing.length ? "INCOMPLETE" : "MODEL_FEASIBLE",
    violations: unique(violations), missing: unique(missing), schedule, travelSeconds: travel, completionSeconds: clock }
}

function supportGaps(r: VehicleRoutingRequest): string[] {
  const gaps: string[] = []
  if (r.evidence.partial || r.matrix.partial) gaps.push("PARTIAL_SOURCE_COVERAGE")
  if (r.evidence.conflictsWith.length) gaps.push("UNRESOLVED_SOURCE_CONFLICTS")
  r.matrix.locationIds.forEach((from, i) => r.matrix.locationIds.forEach((to, j) => {
    if (r.matrix.access[i]![j] === "unknown") gaps.push(`UNKNOWN_ACCESS:${from}:${to}`)
    if (r.matrix.access[i]![j] !== "closed" && r.matrix.travelSeconds[i]![j] === null) gaps.push(`UNKNOWN_TRAVEL:${from}:${to}`)
  }))
  for (const vehicle of r.vehicles) {
    for (const key of ["departureSeconds", "latestReturnSeconds", "capabilities"] as const) if (vehicle[key] === null) gaps.push(`UNKNOWN_VEHICLE:${vehicle.id}:${key}`)
    for (const key of ["massG", "volumeCm3"] as const) if (vehicle.capacity[key] === null || vehicle.initialLoad[key] === null) gaps.push(`UNKNOWN_VEHICLE_LOAD:${vehicle.id}:${key}`)
  }
  for (const job of r.jobs) {
    for (const key of ["timeWindow", "serviceSeconds"] as const) if (job[key] === null) gaps.push(`UNKNOWN_JOB:${job.id}:${key}`)
    for (const key of ["massG", "volumeCm3"] as const) if (job.loadChange[key] === null) gaps.push(`UNKNOWN_JOB_LOAD:${job.id}:${key}`)
  }
  return unique(gaps)
}

function validate(input: unknown): void {
  json(input); exact(input, ["contract", "tenantId", "operationId", "action", "inputObservationIds", "measurementSupportEstablished", "timeBasis", "matrix", "vehicles", "jobs", "shipments", "evidence", "candidate", "budget"])
  const r = input as VehicleRoutingRequest
  if (r.contract !== "routing.vehicle-routing.request.v1" || !["VERIFY", "SEARCH"].includes(r.action) || r.measurementSupportEstablished !== false) fail("Invalid operation identity or measurement standing.")
  id(r.tenantId); id(r.operationId); names(r.inputObservationIds, 1, 128)
  exact(r.timeBasis, ["originUTC", "unit", "windows"])
  if (r.timeBasis.unit !== "s" || r.timeBasis.windows !== "service-start-inclusive" || typeof r.timeBasis.originUTC !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.timeBasis.originUTC)
    || !Number.isFinite(Date.parse(r.timeBasis.originUTC)) || new Date(r.timeBasis.originUTC).toISOString() !== r.timeBasis.originUTC) fail("Declare a valid exact UTC origin, seconds and service-start window convention.")
  exact(r.matrix, ["id", "locationIds", "travelSeconds", "access", "partial", "sourceObservationIds"]); id(r.matrix.id); names(r.matrix.locationIds, 1, 16); sources(r.matrix)
  if (typeof r.matrix.partial !== "boolean") fail("Matrix partiality must be explicit.")
  const size = r.matrix.locationIds.length, locations = new Set(r.matrix.locationIds)
  list(r.matrix.travelSeconds, size, size); list(r.matrix.access, size, size)
  for (let i = 0; i < size; i++) {
    list(r.matrix.travelSeconds[i], size, size); list(r.matrix.access[i], size, size)
    for (let j = 0; j < size; j++) {
      const duration = r.matrix.travelSeconds[i]![j]
      if (duration !== null) { exact(duration, ["lower", "upper"]); integer(duration!.lower, 0, 1e9); integer(duration!.upper, duration!.lower, 1e9) }
      if (!["open", "closed", "unknown"].includes(r.matrix.access[i]![j]!)) fail("Unknown access enum.")
    }
  }
  const lineage = new Set(r.matrix.sourceObservationIds)
  list(r.vehicles, 1, r.action === "SEARCH" ? 4 : 8); list(r.jobs, 1, r.action === "SEARCH" ? 8 : 32); list(r.shipments, 0, 16)
  uniqueIds(r.vehicles); uniqueIds(r.jobs)
  for (const vehicle of r.vehicles) {
    exact(vehicle, ["id", "startLocationId", "endLocationId", "departureSeconds", "latestReturnSeconds", "capacity", "initialLoad", "capabilities", "sourceObservationIds"])
    id(vehicle.id); if (!locations.has(vehicle.startLocationId) || !locations.has(vehicle.endLocationId)) fail("Vehicle depot is absent from the matrix.")
    nullableInteger(vehicle.departureSeconds, 0, 1e9); nullableInteger(vehicle.latestReturnSeconds, 0, 1e9)
    if (vehicle.departureSeconds !== null && vehicle.latestReturnSeconds !== null && vehicle.departureSeconds > vehicle.latestReturnSeconds) fail("Inverted vehicle availability window.")
    load(vehicle.capacity, false); load(vehicle.initialLoad, false); if (vehicle.capabilities !== null) names(vehicle.capabilities, 0, 32)
    sources(vehicle); vehicle.sourceObservationIds.forEach(value => lineage.add(value))
  }
  const jobs = new Map(r.jobs.map(job => [job.id, job]))
  for (const job of r.jobs) {
    exact(job, ["id", "locationId", "serviceSeconds", "timeWindow", "loadChange", "requiredCapabilities", "sourceObservationIds"]); id(job.id)
    if (!locations.has(job.locationId)) fail("Job location is absent from the matrix.")
    nullableInteger(job.serviceSeconds, 0, 1e9); load(job.loadChange, true); names(job.requiredCapabilities, 0, 32); sources(job)
    if (job.timeWindow !== null) { exact(job.timeWindow, ["start", "end"]); integer(job.timeWindow.start, 0, 1e9); integer(job.timeWindow.end, job.timeWindow.start, 1e9) }
    job.sourceObservationIds.forEach(value => lineage.add(value))
  }
  const paired = new Set<string>()
  for (const pair of r.shipments) {
    exact(pair, ["pickupJobId", "deliveryJobId", "sourceObservationIds"]); sources(pair)
    const pickup = jobs.get(pair.pickupJobId), delivery = jobs.get(pair.deliveryJobId)
    if (!pickup || !delivery || pickup === delivery || paired.has(pair.pickupJobId) || paired.has(pair.deliveryJobId)) fail("Shipments require unique distinct existing pickup/delivery jobs.")
    paired.add(pair.pickupJobId); paired.add(pair.deliveryJobId)
    for (const key of ["massG", "volumeCm3"] as const) {
      const p = pickup.loadChange[key], d = delivery.loadChange[key]
      if ((p !== null && p < 0) || (d !== null && d > 0) || (p !== null && d !== null && add(p, d) !== 0)) fail("Shipment load changes must be paired, with nonnegative pickup and matching nonpositive delivery.")
    }
    pair.sourceObservationIds.forEach(value => lineage.add(value))
  }
  exact(r.evidence, ["partial", "conflictsWith"]); if (typeof r.evidence.partial !== "boolean") fail("Evidence partiality is required."); names(r.evidence.conflictsWith, 0, 128)
  exact(r.budget, ["maxSearchNodes"]); integer(r.budget.maxSearchNodes, 1, 50_000)
  if (r.action === "SEARCH") { if (r.candidate !== null) fail("Search cannot accept an unverified candidate as an incumbent.") }
  else {
    exact(r.candidate, ["producer", "routes", "unassignedJobIds"])
    const candidate = r.candidate!; exact(candidate.producer, ["name", "version", "artifactDigest"]); id(candidate.producer.name)
    if (candidate.producer.version !== null) id(candidate.producer.version)
    if (candidate.producer.artifactDigest !== null && (typeof candidate.producer.artifactDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(candidate.producer.artifactDigest))) fail("Invalid candidate artifact digest.")
    list(candidate.routes, 0, 16); names(candidate.unassignedJobIds, 0, 32)
    for (const route of candidate.routes) { exact(route, ["vehicleId", "jobIds"]); id(route.vehicleId); list(route.jobIds, 0, 64); route.jobIds.forEach(id) }
  }
  if (canonical([...lineage].sort()) !== canonical([...r.inputObservationIds].sort())) fail("Input observations must exactly equal all matrix, vehicle, job and shipment source references.")
  if (Buffer.byteLength(canonical(r)) > 60 * 1024) fail("Vehicle-routing request exceeds 60KiB.")
}

function plus(a: Interval | null, b: Interval): Interval | null { return a === null ? null : { lower: add(a.lower, b.lower), upper: add(a.upper, b.upper) } }
function add(a: number, b: number): number { const value = a + b; if (!Number.isSafeInteger(value)) fail("Integer planning arithmetic exceeds exact safe range."); return value }
function byId(a: { id: string }, b: { id: string }): number { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0 }
function unique(values: string[]): string[] { return [...new Set(values)].sort() }
function uniqueIds(values: { id: string }[]): void { if (new Set(values.map(value => value.id)).size !== values.length) fail("Duplicate job or vehicle identity.") }
function load(value: Load, signed: boolean): void { exact(value, ["massG", "volumeCm3"]); for (const key of ["massG", "volumeCm3"] as const) nullableInteger(value[key], signed ? -1e12 : 0, 1e12) }
function nullableInteger(value: unknown, min: number, max: number): void { if (value !== null) integer(value, min, max) }
function integer(value: unknown, min: number, max: number): void { if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < min || value > max) fail("Expected a bounded exact integer in declared seconds/grams/cm3.") }
function id(value: unknown): void { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity.") }
function names(value: unknown, min: number, max: number): void { list(value, min, max); const values = value as unknown[]; values.forEach(id); if (new Set(values).size !== values.length) fail("Duplicate identity in set-valued input.") }
function sources(value: Sourced): void { names(value.sourceObservationIds, 1, 128) }
function list(value: unknown, min: number, max: number): void {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail("Expected a bounded dense array.")
  const keys = Object.keys(value)
  if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) fail("Expected a bounded dense array.")
}
function object(value: unknown): Record<string, unknown> { if (value === null || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected a plain data object."); return value as Record<string, unknown> }
function exact(value: unknown, keys: readonly string[]): void { const actual = Object.keys(object(value)); if (actual.length !== keys.length || actual.some(key => !keys.includes(key))) fail("Unexpected or missing vehicle-routing fields.") }
function json(value: unknown): void {
  let nodes = 0; const active = new WeakSet<object>()
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 20_000 || depth > 24) fail("Request complexity exceeds the bounded profile.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON number."); return }
    if (typeof item === "string") { if (item.length > 4096) fail("Oversized JSON text."); return }
    if (typeof item !== "object" || active.has(item)) fail("Expected acyclic JSON data.")
    active.add(item); if (Array.isArray(item)) list(item, 0, 4096); else object(item)
    if (Object.getOwnPropertySymbols(item).length) fail("Symbols are not data fields.")
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(item))) {
      if (Array.isArray(item) && key === "length") continue
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, "value")) fail("Accessors or hidden fields are not accepted.")
      visit(descriptor.value, depth + 1)
    }
    active.delete(item)
  }; visit(value, 0)
}
function fail(message: string): never { throw new FoundationError("vehicle-routing-invalid", message) }
