import test from "node:test"
import assert from "node:assert/strict"
import { hashCanonical } from "../src/foundation/canonical"
import { allocateTerminalLoads, assessSatelliteActivity, assessTerminalReadiness, type SatelliteActivityRequest, type TerminalAllocationRequest, type TerminalReadinessRequest } from "../src/logistics/freight-portfolio"

const common = { tenantId: "tenant-a", assessmentId: "assessment-1", asOf: "2026-10-27T12:00:00.000Z", inputObservationIds: ["obs-1"], evidenceMode: "recorded" as const }
function satellite(): SatelliteActivityRequest {
  return {
    ...common, contract: "logistics.satellite-activity.request.v1", minimumClearRoadFraction: 0.8,
    observations: [{ id: "acquisition-1", sceneId: "scene-1", corridorId: "corridor-a", acquisition: { start: "2026-10-26T12:00:00.000Z", end: "2026-10-26T12:00:01.000Z" }, availableAt: "2026-10-27T00:00:00.000Z", status: "completed", roadPixels: 100, clearRoadPixels: 80, detectionCount: 0, sourceObservationIds: ["obs-1"] }],
  }
}
function readiness(): TerminalReadinessRequest {
  return {
    ...common, contract: "logistics.terminal-readiness.request.v1", planningCutoffAt: "2026-10-27T06:00:00.000Z",
    containers: [{ id: "container-a", destinationZone: "zone-a", verifiedGrossMassKg: 0, dataAvailableAt: "2026-10-27T06:00:00.000Z", ics2Approved: true, customsChannel: "GREEN", commercialRelease: true, sourceObservationIds: ["obs-1"] }],
  }
}
function allocation(): TerminalAllocationRequest {
  return {
    ...common, contract: "logistics.terminal-allocation.request.v1",
    containers: [
      { id: "container-a", zoneId: "zone-a", massKg: { lower: 80, upper: 100 }, slots: 1, sourceObservationIds: ["obs-1"] },
      { id: "container-b", zoneId: "zone-a", massKg: { lower: 0, upper: 0 }, slots: 1, sourceObservationIds: ["obs-1"] },
      { id: "container-c", zoneId: "zone-a", massKg: { lower: 1, upper: 1 }, slots: 1, sourceObservationIds: ["obs-1"] },
    ],
    units: [{ id: "wagon-1", allowedZoneIds: ["zone-a"], massCapacityKg: 100, slotCapacity: 2, sourceObservationIds: ["obs-1"] }],
  }
}

test("satellite evidence preserves true zero and excluded acquisitions as gaps without extrapolating throughput", () => {
  const input = satellite(), original = structuredClone(input)
  const row = input.observations[0]!
  input.observations.push({ ...row, id: "failed", sceneId: "failed-scene", status: "failed", detectionCount: null })
  input.observations.push({ ...row, id: "cloudy", sceneId: "cloudy-scene", clearRoadPixels: 79, detectionCount: 12 })
  const output = assessSatelliteActivity(input)
  assert.equal(output.rows.find((item) => item.id === "acquisition-1")?.eligibleDetectionCount, 0)
  assert.equal(output.rows.find((item) => item.id === "cloudy")?.reportedDetectionCount, 12)
  assert.equal(output.rows.find((item) => item.id === "cloudy")?.eligibleDetectionCount, null)
  assert.equal(output.rows.find((item) => item.id === "failed")?.status, "GAP")
  assert.equal(output.populationCount, null); assert.equal(output.throughputVehiclesPerHour, null)
  assert.equal(output.partial, true); assert.equal(output.executionAuthorized, false)
  assert.deepEqual(input.observations[0], original.observations[0])
  const { contentDigest, ...body } = output
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})

test("repeated satellite scenes coexist, while zero road support cannot authorize a zero-traffic inference", () => {
  const input = satellite(), row = input.observations[0]!
  input.observations.push({ ...row, id: "another-processing", detectionCount: 7 })
  const result = assessSatelliteActivity(input)
  assert.deepEqual(result.rows[0]?.overlappingSceneObservationIds, ["another-processing"])
  assert.deepEqual(result.rows[1]?.overlappingSceneObservationIds, ["acquisition-1"])
  row.roadPixels = row.clearRoadPixels = 0
  assert.equal(assessSatelliteActivity(input).rows[0]?.eligibleDetectionCount, null)
  row.clearRoadPixels = 1
  assert.throws(() => assessSatelliteActivity(input), /pixel-support/)
})

test("terminal cutoff uses exact known records, preserves zero mass and labels simulation separately", () => {
  const input = readiness()
  assert.equal(assessTerminalReadiness(input).containers[0]?.disposition, "PLANNING_CANDIDATE")
  input.evidenceMode = "simulated"
  const simulation = assessTerminalReadiness(input)
  assert.equal(simulation.containers[0]?.disposition, "SCENARIO_CANDIDATE")
  assert.equal(simulation.containers[0]?.physicalReleaseEstablished, false)
  input.containers[0]!.dataAvailableAt = "2026-10-27T06:00:00.001Z"
  assert.deepEqual(assessTerminalReadiness(input).containers[0]?.reasons, ["planning-cutoff-missed"])
})

test("missing or refused regulatory fields never inherit synthetic GREEN or commercial approval defaults", () => {
  const input = readiness(), row = input.containers[0]!
  Object.assign(row, { verifiedGrossMassKg: null, destinationZone: null, dataAvailableAt: null, ics2Approved: false, customsChannel: null, commercialRelease: false })
  const output = assessTerminalReadiness(input)
  assert.equal(output.containers[0]?.disposition, "HOLD")
  assert.deepEqual(output.containers[0]?.reasons, ["destination-unavailable", "verified-gross-mass-unavailable", "data-availability-time-unavailable", "ics2-not-approved", "commercial-release-not-claimed", "customs-channel-unavailable"])
  assert.equal(output.containers[0]?.verifiedGrossMassKg, null)
})

test("bounded terminal packing conserves every row, uses upper mass bound and retains overflow", () => {
  const input = allocation(), original = structuredClone(input)
  const result = allocateTerminalLoads(input)
  assert.deepEqual(result.assignedContainerIds, ["container-a", "container-b"])
  assert.deepEqual(result.unassignedContainerIds, ["container-c"])
  assert.equal(result.units[0]?.remainingMassKg, 0); assert.equal(result.units[0]?.remainingSlots, 0)
  assert.equal(result.dispositions.length, input.containers.length)
  assert.equal(new Set(result.dispositions.map((row) => row.containerId)).size, input.containers.length)
  assert.equal(result.stabilityEstablished, false); assert.equal(result.authoritative, false)
  assert.deepEqual(input, original)
  input.containers.reverse(); input.units.reverse()
  const reordered = allocateTerminalLoads(input)
  assert.deepEqual(reordered.dispositions, result.dispositions)
  assert.deepEqual(reordered.units, result.units)
})

test("unknown cargo dimensions and unknown unit capacity remain unassigned without dropping records", () => {
  const input = allocation()
  input.containers[0]!.massKg = null
  input.units[0]!.slotCapacity = null
  const result = allocateTerminalLoads(input)
  assert.deepEqual(result.assignedContainerIds, [])
  assert.deepEqual(result.unassignedContainerIds, ["container-a", "container-b", "container-c"])
  assert.equal(result.dispositions[0]?.reasons[0], "mass-unavailable")
  assert.equal(result.partial, true)
})

test("all portfolio contracts reject broken lineage, future knowledge, malformed JSON and unbounded inputs", () => {
  const missing = satellite(); missing.inputObservationIds = []
  assert.throws(() => assessSatelliteActivity(missing), /lineage/)
  const future = readiness(); future.containers[0]!.dataAvailableAt = "2026-10-28T00:00:00.000Z"
  assert.throws(() => assessTerminalReadiness(future), /information-horizon/)
  const acquisition = satellite(); acquisition.observations[0]!.acquisition.start = "2026-10-27T12:00:00.000Z"
  assert.throws(() => assessSatelliteActivity(acquisition), /information-horizon/)
  const nan = allocation(); nan.containers[0]!.massKg!.upper = NaN
  assert.throws(() => allocateTerminalLoads(nan), /number/)
  const duplicate = allocation(); duplicate.containers.push(duplicate.containers[0]!)
  assert.throws(() => allocateTerminalLoads(duplicate), /duplicate-row/)
  const hidden = readiness(); Object.defineProperty(hidden.containers[0], "extra", { value: true })
  assert.throws(() => assessTerminalReadiness(hidden), /fields/)
  const accessor = satellite(); let reads = 0
  Object.defineProperty(accessor.observations[0], "sceneId", { get: () => { reads++; return "scene-1" }, enumerable: true })
  assert.throws(() => assessSatelliteActivity(accessor), /fields/); assert.equal(reads, 0)
  const sparse = allocation(); delete sparse.units[0]
  assert.throws(() => allocateTerminalLoads(sparse), /array/)
  const oversized = satellite(); oversized.observations = Array.from({ length: 513 }, () => oversized.observations[0]!)
  assert.throws(() => assessSatelliteActivity(oversized), /array/)
})
