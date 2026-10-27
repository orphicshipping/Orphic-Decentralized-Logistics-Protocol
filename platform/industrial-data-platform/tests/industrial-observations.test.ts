import assert from "node:assert/strict"
import test from "node:test"
import { executeIndustrialObservations } from "../src/scientific/industrial-observations"

const common = { tenantId: "tenant-a", operationId: "inspection-a", inputObservationIds: ["obs-a"], source: { sourceObservationIds: ["obs-a"], conflictsWith: [], partial: false } }
function thermal() { return { ...structuredClone(common), contract: "industrial.thermal-support.request.v1", assetId: "asset-a", clock: "utc", bandC: [0, 10], inspections: [{ id: "HELD", kind: "contact-temperature", sourceObservationId: "obs-a", instrumentId: "thermometer-a", procedureId: "procedure-a", sampleIntervalS: [1, 2], temperatureC: 5, uncertaintyBoundC: 1, calibration: { id: "calibration-a", instrumentId: "thermometer-a", unit: "Cel", validIntervalS: [0, 3] } }] } }
function ewma() { return { ...structuredClone(common), contract: "industrial.segmented-ewma.request.v1", clock: "utc", unit: "Cel", lambda: 0.5, initialValue: -1, maximumGapS: 2, samples: [{ id: "sample-a", timeS: 0, value: 1, sourceObservationId: "obs-a", conflicted: false }] } }

test("industrial partiality follows evidence state rather than arbitrary IDs containing HELD", () => {
  const result = executeIndustrialObservations(thermal())
  assert.equal(result.partial, false)
  assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.executionAuthorized, false)
})
test("EWMA refuses nonzero product underflow while preserving exact cancellation and legitimate zeros", () => {
  const input = ewma()
  assert.equal((executeIndustrialObservations(input).result.rows as { ewma: number }[])[0].ewma, 0)
  input.lambda = 0.001; input.samples[0].value = Number.MIN_VALUE; input.initialValue = 0
  assert.throws(() => executeIndustrialObservations(input), /underflow/)
})
test("missing, conflicted and excessive-gap samples break support without interpolation", () => {
  const input = ewma() as Omit<ReturnType<typeof ewma>, "samples"> & { samples: { id: string; timeS: number; value: number | null; sourceObservationId: string; conflicted: boolean }[] }
  input.samples = [{ id: "a", timeS: 0, value: 1, sourceObservationId: "obs-a", conflicted: false }, { id: "b", timeS: 1, value: null, sourceObservationId: "obs-a", conflicted: false }, { id: "c", timeS: 2, value: 1, sourceObservationId: "obs-a", conflicted: true }, { id: "d", timeS: 5, value: 3, sourceObservationId: "obs-a", conflicted: false }, { id: "e", timeS: 8, value: 3, sourceObservationId: "obs-a", conflicted: false }]
  const result = executeIndustrialObservations(input), rows = result.result.rows as { ewma: number | null; reset: boolean }[]
  assert.deepEqual(rows.map((row) => row.ewma), [0, null, null, 1, 1]); assert.equal(rows[4].reset, true)
  assert.equal(result.partial, true); assert.equal(result.result.controlLimits, null)
})
test("thermal support keeps image evidence and invalid calibration held", () => {
  const input = thermal(); input.inspections[0].sampleIntervalS = [1, 3]
  assert.equal(executeIndustrialObservations(input).partial, true)
  Object.assign(input.inspections[0], { kind: "palette-image", temperatureC: null, uncertaintyBoundC: null })
  const result = executeIndustrialObservations(input)
  assert.equal((result.result.rows as { support: string }[])[0].support, "UNSUPPORTED_IMAGE"); assert.equal(result.result.continuousComplianceEstablished, false)
})
test("recorded rows preserve zeros, malformed records, missing values and conflicting samples", () => {
  const input = { ...structuredClone(common), contract: "industrial.recorded-machine.request.v1", assetId: "asset-a", instrumentId: "sensor-a", clock: "device", text: "sampleS\tarrivalS\tchannel\tunit\tvalue\tuncertaintyBound\tcalibrationId\n0\t0\tload\tkg\t0\t0\tcal-a\n1\t1\tload\tkg\tNA\tNA\tNA\nbroken-row\n2\t2\tload\tkg\t2\t0\tcal-a\n2\t2\tload\tkg\t3\t0\tcal-a\n3\t3\tload\tkg\t1e-999\t0\tcal-a" }
  const result = executeIndustrialObservations(input), rows = result.result.rows as { value: number | null; status: string; reasons: string[] }[]
  assert.equal(rows.length, 6); assert.equal(rows[0].value, 0); assert.equal(rows[1].value, null); assert.equal(rows[2].status, "MALFORMED")
  assert.ok(rows[3].reasons.includes("same-channel-time-conflict")); assert.equal(rows[5].status, "MALFORMED")
  assert.equal(result.partial, true)
})
test("industrial requests reject forged lineage, hidden fields, getters and duplicate rows", () => {
  const wrong = thermal(); wrong.inputObservationIds = ["obs-foreign"]
  assert.throws(() => executeIndustrialObservations(wrong), /union/)
  const hidden = thermal(); Object.defineProperty(hidden, "extra", { value: true })
  assert.throws(() => executeIndustrialObservations(hidden), /Hidden/)
  const getter = thermal(); Object.defineProperty(getter.inspections[0], "temperatureC", { get() { throw new Error("getter executed") }, enumerable: true })
  assert.throws(() => executeIndustrialObservations(getter), /accessor/)
  const duplicate = thermal(); duplicate.inspections.push(duplicate.inspections[0]); assert.throws(() => executeIndustrialObservations(duplicate), /Duplicate/)
})
