import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeClockAlignedHeading, executeTrajectoryPrefix, type ClockHeadingRequest } from "../src/scientific/inference-time-integration"

type Output = { status: string; partial: boolean; reasons: string[]; posteriorAngleRad: number | null; innovationRad: number | null; estimate: { result: { posteriorCovariance: number[][]; gain: number[][] } } | null; contentDigest: string; [key: string]: unknown }
function request(): ClockHeadingRequest {
  return {
    contract: "inference.clock-heading.request.v1", tenantId: "tenant-pilot", operationId: "heading-1", inputObservationIds: ["clock-evidence", "heading-evidence", "prior-evidence"],
    source: { sourceObservationIds: ["clock-evidence", "heading-evidence", "prior-evidence"], conflictsWith: [], partial: false },
    clock: { contract: "measurement.clock-affine.request.v1", tenantId: "tenant-pilot", operationId: "clock-1", inputObservationIds: ["clock-evidence"], source: { sourceObservationIds: ["clock-evidence"], conflictsWith: [], partial: false }, model: { sourceClock: "device-clock", referenceClock: "port-clock", deviceOriginS: 0, referenceOriginS: 100, validDeviceIntervalS: [0, 10] }, jointValues: [1, 1, 0], jointCovariance: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] },
    heading: { frame: "yard-heading", modelId: "heading-local-identity", priorTimeS: 100, priorAngleRad: 179 * Math.PI / 180, measuredAngleRad: -179 * Math.PI / 180, priorVarianceRad2: 0.01, measurementVarianceRad2: 0.01, processVarianceRad2: 0, applicability: "declared-local-concentrated", noisePolicy: "declared-independent" },
    arrivalTimeS: 101.1, decisionTimeS: 102,
  }
}
function run(input = request()): Output { return executeClockAlignedHeading(input) as Output }
function near(actual: number, expected: number, tolerance = 1e-12): void { assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`) }
function flow() {
  return { contract: "geometry.square-tile-flow.request.v1", tenantId: "tenant-pilot", operationId: "trajectory-1", frame: "declared-square", unit: "normalized_length", partial: false, inputObservationIds: ["gluing-evidence"], sourceObservationIds: ["gluing-evidence"], data: { right: [0], up: [0], start: { tile: 0, position: ["1/2", "1/2"] }, direction: ["1", "0"], duration: "1/2", maxEvents: 1 } }
}

test("clock-aligned heading uses shortest local innovation across the angle boundary and existing Joseph kernel", () => {
  const input = request(), original = structuredClone(input), result = run(input)
  assert.equal(result.status, "COMPUTED"); assert.equal(result.partial, false)
  near(result.innovationRad!, 2 * Math.PI / 180)
  near(Math.abs(result.posteriorAngleRad!), Math.PI)
  near(result.estimate!.result.gain[0][0], 0.5)
  near(result.estimate!.result.posteriorCovariance[0][0], 0.005)
  assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
  assert.deepEqual(input, original); assert.deepEqual(run(input), result)
})

test("uncertain timing, including zero first-order output variance, holds conditional heading inference", () => {
  const input = request()
  // J=[1,1,1]; this singular PSD matrix cancels first-order variance,
  // but uncertain device_time*skew retains a second-order term.
  input.clock.jointCovariance = [[1, -1, 0], [-1, 1, 0], [0, 0, 0]]
  const result = run(input)
  assert.equal(result.status, "HELD")
  assert.ok(result.reasons.includes("timing-uncertainty-not-propagated-into-heading"))
  assert.notEqual(result.estimate, null)
  input.clock.jointCovariance = null
  assert.equal(run(input).status, "HELD")
})

test("unknown angles/covariance stay absent, conflicts and partial coverage remain held", () => {
  const input = request(); input.heading.measuredAngleRad = null
  assert.equal(run(input).posteriorAngleRad, null); assert.equal(run(input).estimate, null)
  input.heading.measuredAngleRad = 0; input.heading.priorVarianceRad2 = null
  assert.equal(run(input).estimate, null)
  const partial = request(); partial.source.partial = true
  partial.source.conflictsWith = ["conflicting-heading"]; partial.inputObservationIds.push("conflicting-heading")
  const result = run(partial)
  assert.equal(result.status, "HELD"); assert.ok(result.reasons.includes("source-declared-conflicts"))
  assert.notEqual(result.estimate, null)
})

test("arrival/decision, clock applicability and precision collapse prevent temporal inference", () => {
  const input = request(); input.arrivalTimeS = 100.5
  assert.equal(run(input).estimate, null)
  input.arrivalTimeS = 103; assert.throws(() => run(input), /cutoff/)
  const outside = request(); outside.clock.jointValues[0] = 11
  assert.equal(run(outside).estimate, null)
  const rounded = request(); rounded.clock.model.referenceOriginS = 1e20; rounded.heading.priorTimeS = 0; rounded.arrivalTimeS = 1e20; rounded.decisionTimeS = 1e20
  const result = run(rounded)
  assert.equal(result.estimate, null); assert.ok(result.reasons.includes("split-clock-coordinate-rounded-in-scalar-time"))
})

test("antipodal observations have no chosen continuation; tiny legitimate innovations are retained", () => {
  const input = request(); input.heading.priorAngleRad = 0; input.heading.measuredAngleRad = -Math.PI
  assert.equal(run(input).estimate, null); assert.ok(run(input).reasons.includes("antipodal-heading-innovation-nonunique"))
  input.heading.measuredAngleRad = 1e-24
  assert.equal(run(input).innovationRad, 1e-24); assert.equal(run(input).posteriorAngleRad, 5e-25)
})

test("scope, tenant, lineage, noise assumptions and malformed JSON are refused", () => {
  const input = request(); input.clock.tenantId = "foreign-tenant"
  assert.throws(() => run(input), /tenant/)
  const missing = request(); missing.inputObservationIds.pop()
  assert.throws(() => run(missing), /union/)
  const broad = request(); broad.heading.priorVarianceRad2 = 1
  assert.throws(() => run(broad), /variances/)
  const noise = request() as unknown as { heading: { noisePolicy: string } }; noise.heading.noisePolicy = "unknown"
  assert.throws(() => executeClockAlignedHeading(noise), /independence/)
  const hidden = request(); Object.defineProperty(hidden, "hidden", { value: 1, enumerable: false })
  assert.throws(() => run(hidden), /Hidden/)
  const accessor = request(); Object.defineProperty(accessor.heading, "priorAngleRad", { get() { throw new Error("getter was invoked") }, enumerable: true })
  assert.throws(() => run(accessor), /accessor/)
})

test("trajectory endpoint budget and corner stops remain partial even after reaching duration", () => {
  const input = flow(), complete = executeTrajectoryPrefix(input)
  assert.equal(complete.status, "COMPUTED"); assert.equal(complete.continuationComplete, true)
  input.data.maxEvents = 0
  const budget = executeTrajectoryPrefix(input)
  assert.equal(budget.requestedDurationReached, true); assert.equal(budget.partial, true); assert.equal(budget.continuationComplete, false)
  input.data.maxEvents = 1; input.data.direction = ["1", "1"]
  const corner = executeTrajectoryPrefix(input)
  assert.equal(corner.requestedDurationReached, true); assert.equal(corner.status, "HELD")
  assert.deepEqual(corner.reasons, ["trajectory-corner_stop"])
})

test("zero-duration exact trajectory is complete while partial sources retain their hold", () => {
  const input = flow(); input.data.duration = "0"; input.data.maxEvents = 0
  assert.equal(executeTrajectoryPrefix(input).continuationComplete, true)
  input.partial = true
  const result = executeTrajectoryPrefix(input)
  assert.equal(result.continuationComplete, true); assert.equal(result.status, "HELD")
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})
