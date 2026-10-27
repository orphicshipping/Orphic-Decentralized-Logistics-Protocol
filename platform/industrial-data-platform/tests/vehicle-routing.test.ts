import assert from "node:assert/strict"
import test from "node:test"
import { evaluateVehicleRouting, type VehicleRoutingRequest } from "../src/logistics/vehicle-routing"

function fixture(action: "VERIFY" | "SEARCH" = "SEARCH"): VehicleRoutingRequest {
  const locationIds = ["depot", "a", "b", "c"]
  const values = [[0, 1, 10, 10], [10, 0, 1, 10], [10, 10, 0, 1], [1, 10, 10, 0]]
  return {
    contract: "routing.vehicle-routing.request.v1", tenantId: "tenant-a", operationId: "vrp-1", action, inputObservationIds: ["obs-matrix", "obs-vehicle", "obs-jobs"], measurementSupportEstablished: false,
    timeBasis: { originUTC: "2026-10-27T08:00:00.000Z", unit: "s", windows: "service-start-inclusive" },
    matrix: { id: "matrix-1", locationIds, travelSeconds: values.map(row => row.map(value => ({ lower: value, upper: value }))), access: values.map(row => row.map(() => "open" as const)), partial: false, sourceObservationIds: ["obs-matrix"] },
    vehicles: [{ id: "truck-1", startLocationId: "depot", endLocationId: "depot", departureSeconds: 0, latestReturnSeconds: 100, capacity: { massG: 3, volumeCm3: 0 }, initialLoad: { massG: 3, volumeCm3: 0 }, capabilities: [], sourceObservationIds: ["obs-vehicle"] }],
    jobs: ["a", "b", "c"].map(id => ({ id, locationId: id, serviceSeconds: 1, timeWindow: { start: 0, end: 100 }, loadChange: { massG: -1, volumeCm3: 0 }, requiredCapabilities: [], sourceObservationIds: ["obs-jobs"] })),
    shipments: [], evidence: { partial: false, conflictsWith: [] }, budget: { maxSearchNodes: 50_000 },
    candidate: action === "SEARCH" ? null : { producer: { name: "external-candidate", version: null, artifactDigest: null }, routes: [{ vehicleId: "truck-1", jobIds: ["a", "b", "c"] }], unassignedJobIds: [] },
  }
}

test("exact small search independently finds four-second route, preserving service and depot return", () => {
  const request = fixture(), before = structuredClone(request), result = evaluateVehicleRouting(request)
  assert.deepEqual(request, before)
  assert.equal(result.status, "CANDIDATE_FEASIBLE"); assert.equal(result.optimalityEstablished, true)
  assert.deepEqual(result.candidate!.routes, [{ vehicleId: "truck-1", jobIds: ["a", "b", "c"] }])
  assert.equal(result.assessment!.worstCaseTravelSeconds, 4)
  assert.deepEqual(result.assessment!.routes[0]!.completionSeconds, { lower: 7, upper: 7 })
  assert.deepEqual(result.assessment!.routes[0]!.schedule.map(stop => stop.completionSeconds), [{ lower: 2, upper: 2 }, { lower: 4, upper: 4 }, { lower: 6, upper: 6 }])
  assert.equal(result.measurementSupportEstablished, false); assert.equal(result.executionAuthorized, false); assert.equal(result.authoritative, false)
  assert.equal(result.monetaryCost, null); assert.equal(result.commercialMargin, null)
  assert.deepEqual(result.sourceObservationIds, ["obs-jobs", "obs-matrix", "obs-vehicle"])
  assert.deepEqual(evaluateVehicleRouting(request), result)
})

test("multi-vehicle model finds a fleet plan when one vehicle's load cannot supply all deliveries", () => {
  const request = fixture()
  request.vehicles[0]!.capacity.massG = 2; request.vehicles[0]!.initialLoad.massG = 2
  request.vehicles.push({ ...structuredClone(request.vehicles[0]!), id: "truck-2" })
  const result = evaluateVehicleRouting(request)
  assert.equal(result.status, "CANDIDATE_FEASIBLE"); assert.equal(result.assessment!.usedVehicles, 2)
  assert.equal(result.assessment!.worstCaseTravelSeconds, 23)
  assert.deepEqual(result.candidate!.routes.flatMap(route => route.jobIds).sort(), ["a", "b", "c"])
  assert.equal(result.optimalityEstablished, true)
})

test("candidate checking recomputes feasible schedules without conferring solver optimality", () => {
  const request = fixture("VERIFY"), result = evaluateVehicleRouting(request)
  assert.equal(result.status, "CANDIDATE_FEASIBLE"); assert.equal(result.assessment!.worstCaseTravelSeconds, 4)
  assert.equal(result.optimalityEstablished, false); assert.equal(result.search.complete, null); assert.equal(result.search.expandedNodes, 0)
  const bad = fixture("VERIFY"); bad.candidate!.routes[0]!.jobIds = ["c", "b", "a"]
  const recomputed = evaluateVehicleRouting(bad)
  assert.equal(recomputed.assessment!.worstCaseTravelSeconds, 40)
  assert.equal(recomputed.status, "CANDIDATE_FEASIBLE")
  ;(bad.candidate as unknown as Record<string, unknown>).cost = 0
  assert.throws(() => evaluateVehicleRouting(bad), /Unexpected or missing/)
})

test("pickup delivery must use the same vehicle and strict route order even with zero travel/time", () => {
  const request = fixture("VERIFY"); request.jobs = request.jobs.slice(0, 2); request.jobs[0]!.loadChange.massG = 2; request.jobs[1]!.loadChange.massG = -2
  request.vehicles[0]!.initialLoad.massG = 0; request.vehicles[0]!.capacity.massG = 2
  request.matrix.travelSeconds = request.matrix.travelSeconds.map(row => row.map(() => ({ lower: 0, upper: 0 })))
  request.jobs.forEach(job => { job.serviceSeconds = 0 }); request.shipments = [{ pickupJobId: "a", deliveryJobId: "b", sourceObservationIds: ["obs-jobs"] }]
  request.candidate!.routes[0]!.jobIds = ["b", "a"]
  const reversed = evaluateVehicleRouting(request)
  assert.equal(reversed.status, "CANDIDATE_INFEASIBLE"); assert.ok(reversed.assessment!.violations.includes("PICKUP_NOT_BEFORE_DELIVERY:a"))
  request.vehicles.push({ ...structuredClone(request.vehicles[0]!), id: "truck-2", initialLoad: { massG: 2, volumeCm3: 0 } })
  request.candidate!.routes = [{ vehicleId: "truck-1", jobIds: ["a"] }, { vehicleId: "truck-2", jobIds: ["b"] }]
  assert.ok(evaluateVehicleRouting(request).assessment!.violations.includes("SHIPMENT_VEHICLE_MISMATCH:a"))
  request.action = "SEARCH"; request.candidate = null
  const searched = evaluateVehicleRouting(request)
  assert.equal(searched.status, "CANDIDATE_FEASIBLE"); assert.equal(searched.assessment!.usedVehicles, 1)
  assert.deepEqual(searched.candidate!.routes.find(route => route.jobIds.length)!.jobIds, ["a", "b"])
})

test("unknown middle travel, loads and service stay absent without fabricated downstream times", () => {
  const request = fixture("VERIFY"); request.matrix.travelSeconds[1]![2] = null; request.jobs[1]!.loadChange.massG = null
  request.vehicles[0]!.capacity.volumeCm3 = null; request.jobs[1]!.serviceSeconds = null
  const result = evaluateVehicleRouting(request), route = result.assessment!.routes[0]!
  assert.equal(result.status, "INCOMPLETE"); assert.equal(result.partial, true)
  assert.deepEqual(route.schedule[0]!.completionSeconds, { lower: 2, upper: 2 })
  assert.equal(route.schedule[1]!.arrivalSeconds, null); assert.equal(route.schedule[2]!.completionSeconds, null)
  assert.equal(route.schedule[2]!.loadAfter.massG, null); assert.equal(route.schedule[2]!.loadAfter.volumeCm3, 0)
  assert.equal(route.travelSeconds, null); assert.equal(result.assessment!.worstCaseTravelSeconds, null)
  assert.equal(result.optimalityEstablished, false)
})

test("worst-case service-start and final return constraints include waiting and service", () => {
  const request = fixture("VERIFY"); request.matrix.travelSeconds[0]![1] = { lower: 1, upper: 5 }; request.jobs[0]!.timeWindow = { start: 0, end: 4 }
  const late = evaluateVehicleRouting(request)
  assert.equal(late.status, "CANDIDATE_INFEASIBLE"); assert.ok(late.assessment!.violations.some(reason => reason.endsWith("SERVICE_START_WINDOW_EXCEEDED:a")))
  request.jobs[0]!.timeWindow = { start: 10, end: 10 }; request.vehicles[0]!.latestReturnSeconds = 15
  const returned = evaluateVehicleRouting(request)
  assert.deepEqual(returned.assessment!.routes[0]!.schedule[0]!.serviceStartSeconds, { lower: 10, upper: 10 })
  assert.deepEqual(returned.assessment!.routes[0]!.completionSeconds, { lower: 16, upper: 16 })
  assert.ok(returned.assessment!.violations.some(reason => reason.endsWith("RETURN_WINDOW_EXCEEDED")))
})

test("unassigned and duplicate jobs remain visible rather than silently dropped", () => {
  const partial = fixture("VERIFY"); partial.candidate!.routes[0]!.jobIds = ["a"]; partial.candidate!.unassignedJobIds = ["b", "c"]
  const result = evaluateVehicleRouting(partial)
  assert.equal(result.status, "INCOMPLETE"); assert.deepEqual(result.assessment!.unassignedJobIds, ["b", "c"])
  partial.candidate!.unassignedJobIds = []
  assert.ok(evaluateVehicleRouting(partial).assessment!.violations.includes("UNASSIGNED_DECLARATION_MISMATCH"))
  const duplicate = fixture("VERIFY"); duplicate.candidate!.routes[0]!.jobIds.push("a")
  assert.ok(evaluateVehicleRouting(duplicate).assessment!.violations.includes("DUPLICATE_JOB:a"))
})

test("no feasible solution, incomplete support and exhausted budgets remain distinct", () => {
  const impossible = fixture(); impossible.vehicles[0]!.initialLoad.massG = 2
  const noPlan = evaluateVehicleRouting(impossible); assert.equal(noPlan.status, "NO_FEASIBLE_SOLUTION"); assert.equal(noPlan.search.complete, true); assert.equal(noPlan.partial, false)
  impossible.matrix.access[0]![1] = "unknown"
  assert.equal(evaluateVehicleRouting(impossible).status, "INCOMPLETE")
  const limited = fixture(); limited.budget.maxSearchNodes = 1
  const exhausted = evaluateVehicleRouting(limited); assert.equal(exhausted.status, "BUDGET_EXHAUSTED"); assert.equal(exhausted.search.expandedNodes, 1); assert.equal(exhausted.candidate, null)
  limited.budget.maxSearchNodes = 15
  const incumbent = evaluateVehicleRouting(limited); assert.equal(incumbent.status, "BUDGET_EXHAUSTED"); assert.ok(incumbent.candidate); assert.equal(incumbent.optimalityEstablished, false)
})

test("partial/conflicting evidence prevents promotion despite a numerically supported candidate", () => {
  const request = fixture(); request.evidence.partial = true; request.evidence.conflictsWith = ["obs-conflicting"]
  const result = evaluateVehicleRouting(request)
  assert.equal(result.status, "INCOMPLETE"); assert.equal(result.assessment!.modelFeasible, true); assert.equal(result.optimalityEstablished, false)
  assert.deepEqual(result.supportGaps, ["PARTIAL_SOURCE_COVERAGE", "UNRESOLVED_SOURCE_CONFLICTS"])
})

test("search never prunes a prefix on a nonmetric or unavailable direct depot return", () => {
  const request = fixture(); request.jobs = request.jobs.slice(0, 2); request.jobs.forEach(job => { job.loadChange.massG = -1; job.serviceSeconds = 0 })
  request.vehicles[0]!.initialLoad.massG = 2; request.vehicles[0]!.latestReturnSeconds = 4
  request.matrix.travelSeconds[1]![0] = { lower: 100, upper: 100 }; request.matrix.travelSeconds[2]![0] = { lower: 1, upper: 1 }
  const result = evaluateVehicleRouting(request)
  assert.equal(result.status, "CANDIDATE_FEASIBLE"); assert.deepEqual(result.candidate!.routes[0]!.jobIds, ["a", "b"])
  assert.equal(result.assessment!.worstCaseTravelSeconds, 3)
  request.matrix.access[1]![0] = "closed"; request.matrix.travelSeconds[1]![0] = null
  assert.equal(evaluateVehicleRouting(request).status, "CANDIDATE_FEASIBLE")
})

test("unused vehicles do not create phantom relocation but active routes require explicit end legs", () => {
  const request = fixture("VERIFY"); request.vehicles.push({ ...structuredClone(request.vehicles[0]!), id: "unused", endLocationId: "a" }); request.candidate!.routes.push({ vehicleId: "unused", jobIds: [] })
  const result = evaluateVehicleRouting(request)
  assert.equal(result.status, "CANDIDATE_FEASIBLE"); assert.deepEqual(result.assessment!.routes[1]!.travelSeconds, { lower: 0, upper: 0 }); assert.equal(result.assessment!.routes[1]!.completionSeconds, null)
  request.matrix.access[3]![0] = "closed"
  assert.equal(evaluateVehicleRouting(request).status, "CANDIDATE_INFEASIBLE")
})

test("strict units, integer ranges, exact lineage, chronology and array/record guards reject malformed requests", () => {
  for (const mutate of [
    (r: VehicleRoutingRequest) => { r.inputObservationIds.push("unreferenced") },
    (r: VehicleRoutingRequest) => { r.jobs[0]!.loadChange.massG = -0.25 },
    (r: VehicleRoutingRequest) => { r.timeBasis.originUTC = "2026-02-30T00:00:00.000Z" },
    (r: VehicleRoutingRequest) => { r.timeBasis.unit = "ms" as "s" },
    (r: VehicleRoutingRequest) => { r.jobs[0]!.timeWindow = { start: 10, end: 0 } },
    (r: VehicleRoutingRequest) => { r.budget.maxSearchNodes = 50_001 },
    (r: VehicleRoutingRequest) => { r.matrix.travelSeconds[0]![1] = { lower: 2, upper: 1 } },
    (r: VehicleRoutingRequest) => { delete r.matrix.access[0]![1] },
  ]) { const request = fixture(); mutate(request); assert.throws(() => evaluateVehicleRouting(request)) }
  const getter = fixture(); let reads = 0; Object.defineProperty(getter.jobs[0], "serviceSeconds", { enumerable: true, get() { reads++; return 0 } }); assert.throws(() => evaluateVehicleRouting(getter), /Accessors/); assert.equal(reads, 0)
  const hidden = fixture(); Object.defineProperty(hidden, "secret", { value: 1 }); assert.throws(() => evaluateVehicleRouting(hidden), /hidden/)
  const symbol = fixture(); Object.defineProperty(symbol, Symbol("hidden"), { value: 1 }); assert.throws(() => evaluateVehicleRouting(symbol), /Symbols/)
  const disguisedHole = fixture("VERIFY"); delete disguisedHole.candidate!.routes[0]!.jobIds[1]
  Object.defineProperty(disguisedHole.candidate!.routes[0]!.jobIds, "extra", { value: "b", enumerable: true })
  assert.throws(() => evaluateVehicleRouting(disguisedHole), /dense array/)
})
