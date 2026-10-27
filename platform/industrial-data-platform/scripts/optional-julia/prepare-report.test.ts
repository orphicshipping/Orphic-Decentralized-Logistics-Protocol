import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { hashCanonical, sha256 } from "../../src/foundation/canonical"
import { assessSupplyChainRisk, type SupplyChainRiskRequest } from "../../src/logistics/donor-risk"
import { assessTruckReplay, type TruckReplayRequest } from "../../src/logistics/truck-replay"
import { retainedComputeResultDigest } from "../../src/pilot/governed-compute"
import { operationsRehearsalCases } from "../../src/pilot/operations-rehearsal"
import { explainDecision, type DecisionExplanationRequest } from "../../src/scientific/decision-explanation"
import { assessEnvironmentalExposure, type EnvironmentalExposureRequest } from "../../src/scientific/environmental-exposure"
import { prepareRetainedAnalyticalReport } from "./prepare-report"

const tenantId = "pilot-huron-south"
function retained(contractId: string, value: unknown) {
  const result = { jobId: "job-report", contractId, contractVersion: `${contractId}.v1`, imageDigest: null, admission: "UNADMITTED", value }
  const outputDigest = retainedComputeResultDigest(result)
  return {
    input: { job: { contract: "pilot.governed-compute-job.v1", id: result.jobId, tenantId, transformation: { id: contractId, version: result.contractVersion }, state: "succeeded", admission: "UNADMITTED", outputDigest }, result },
    expected: { tenantId, jobId: result.jobId, outputDigest },
  }
}
function risk() {
  const payload = operationsRehearsalCases().find((item) => item.transformationId === "logistics.supply-chain-risk")!.payload as SupplyChainRiskRequest
  delete payload.metrics.transitDelayDays
  payload.inputObservationIds = payload.inputObservationIds.filter((id) => id !== "obs-pilot-delay")
  return assessSupplyChainRisk(payload)
}

test("retained risk report preserves finite intervals and explicit missing derived values without zero fill", () => {
  const fixture = retained("logistics.supply-chain-risk", risk())
  const report = prepareRetainedAnalyticalReport(fixture.input, fixture.expected)
  assert.equal(report.standing, "UNADMITTED")
  assert.equal(report.measurementSupportEstablished, false)
  assert.deepEqual(report.panels[0].points.map(({ lower, upper }) => [lower, upper]), [[10, 15], [null, null], [null, null]])
  assert.equal(report.outputDigest, fixture.expected.outputDigest)
  const { reportDigest, ...body } = report
  assert.equal(reportDigest, hashCanonical(body))
})

test("report refuses foreign tenant, wrong expected output hash, result tampering and promoted source claims", () => {
  const fixture = retained("logistics.supply-chain-risk", risk())
  assert.throws(() => prepareRetainedAnalyticalReport(fixture.input, { ...fixture.expected, tenantId: "tenant-other" }), /expected tenant/)
  assert.throws(() => prepareRetainedAnalyticalReport(fixture.input, { ...fixture.expected, outputDigest: "f".repeat(64) }), /expected tenant/)
  assert.throws(() => prepareRetainedAnalyticalReport({ ...fixture.input, result: { ...fixture.input.result, value: { ...risk(), riskLevel: "LOW" } } }, fixture.expected), /digest/)
  const promoted = retained("logistics.supply-chain-risk", { ...risk(), measurementSupportEstablished: true })
  assert.throws(() => prepareRetainedAnalyticalReport(promoted.input, promoted.expected), /declared-source/)
})

test("independently supplied report binding refuses null and non-string values without coercion", () => {
  const fixture = retained("logistics.supply-chain-risk", risk())
  for (const field of ["tenantId", "jobId", "outputDigest"] as const) {
    for (const value of [null, undefined, true, 123, { toString: () => fixture.expected[field] }, [fixture.expected[field]]]) {
      assert.throws(() => prepareRetainedAnalyticalReport(fixture.input, { ...fixture.expected, [field]: value } as never), /Invalid independently/)
    }
  }
  assert.throws(() => prepareRetainedAnalyticalReport(fixture.input, null as never), /expected report binding must be an object/)
  let getterCalls = 0
  const getterBinding = { ...fixture.expected, get tenantId() { getterCalls += 1; return tenantId } }
  assert.throws(() => prepareRetainedAnalyticalReport(fixture.input, getterBinding), /accessors/)
  assert.equal(getterCalls, 0)
})

test("additive explanation report preserves unknown contributions rather than plotting zero", () => {
  const payload = operationsRehearsalCases().find((item) => item.transformationId === "decision.explain-additive")!.payload as DecisionExplanationRequest
  const fixture = retained("decision.explain-additive", explainDecision(payload))
  const report = prepareRetainedAnalyticalReport(fixture.input, fixture.expected)
  assert.equal(report.panels[0].points[0].lower, -40)
  assert.equal(report.panels[0].points[1].lower, null)
  assert.equal(report.panels[0].points[1].upper, null)
})

test("truck replay report displays model margins and missing samples independently without inferred continuity", () => {
  const request: TruckReplayRequest = {
    contract: "simulation.truck-replay.request.v1", tenantId, replayId: "replay-report", evidenceMode: "simulated", frame: "metric-longitudinal",
    inputObservationIds: ["obs-model", "obs-truck-a", "obs-truck-b"],
    model: { reactionTimeSeconds: { lower: 1, upper: 1 }, brakingDecelerationMps2: { lower: 5, upper: 5 }, clearanceM: { lower: 1, upper: 1 }, sourceObservationIds: ["obs-model"] },
    samples: [
      { id: "sample-a", interval: { start: "2026-10-27T12:00:00.000Z", end: "2026-10-27T12:00:01.000Z" }, egoSpeedMps: { lower: 10, upper: 10 }, leadingSpeedMps: { lower: 0, upper: 0 }, bumperGapM: { lower: 25, upper: 25 }, partial: false, conflictsWith: [], sourceObservationIds: ["obs-truck-a"] },
      { id: "sample-b", interval: { start: "2026-10-27T12:00:03.000Z", end: "2026-10-27T12:00:04.000Z" }, egoSpeedMps: null, leadingSpeedMps: null, bumperGapM: null, partial: true, conflictsWith: [], sourceObservationIds: ["obs-truck-b"] },
    ], policy: { maxUnsupportedGapSeconds: 1 },
  }
  const fixture = retained("simulation.truck-replay", assessTruckReplay(request))
  const report = prepareRetainedAnalyticalReport(fixture.input, fixture.expected)
  assert.match(report.title, /simulated/)
  assert.deepEqual(report.panels[0].points.map(({ lower, upper }) => [lower, upper]), [[4, 4], [null, null]])
})

test("environmental report retains partial model envelopes, not probabilities or zero-filled members", () => {
  const request: EnvironmentalExposureRequest = {
    contract: "environmental.corridor-exposure.request.v1", tenantId, assessmentId: "environment-report", inputObservationIds: ["obs-grid", "obs-sample"],
    grid: { contract: "environmental.frozen-grid.v1", modelId: "ocean-model", producer: "Oceananigans", producerVersion: "0.116.1", codeDigest: `sha256:${"1".repeat(64)}`, configDigest: `sha256:${"2".repeat(64)}`, artifactDigest: `sha256:${"3".repeat(64)}`, frame: "yard-metric", coordinateUnit: "m", valueUnit: "m/s", calendar: "proleptic-gregorian", support: "declared-cell-interval-bounds", xEdges: [0, 10], yEdges: [0, 10], timeEdges: ["2026-10-27T12:00:00.000Z", "2026-10-27T13:00:00.000Z"], sourceObservationIds: ["obs-grid"], members: [{ id: "member-a", cells: [{ mask: "valid", range: { lower: 2, upper: 4 }, sourceObservationIds: ["obs-grid"] }] }, { id: "member-b", cells: [{ mask: "missing", range: null, sourceObservationIds: ["obs-grid"] }] }] },
    samples: [{ id: "sample-1", frame: "yard-metric", x: 5, y: 5, startAt: "2026-10-27T12:15:00.000Z", endAt: "2026-10-27T12:30:00.000Z", sourceObservationIds: ["obs-sample"] }],
    bounds: { unit: "m/s", minimum: null, maximum: 3 },
  }
  const fixture = retained("environmental.corridor-exposure", assessEnvironmentalExposure(request))
  const report = prepareRetainedAnalyticalReport(fixture.input, fixture.expected)
  assert.equal(report.panels[0].unit, "m/s")
  assert.deepEqual([report.panels[0].points[0].lower, report.panels[0].points[0].upper], [2, 4])
  assert.match(report.panels[0].points[0].label, /PARTIAL/)
})

test("report CLI emits bounded prepared bytes and hashes without printing retained data", () => {
  const fixture = retained("logistics.supply-chain-risk", risk())
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-report-"))
  const input = path.join(directory, "input.json"), output = path.join(directory, "report.json")
  fs.writeFileSync(input, JSON.stringify(fixture.input))
  const args = ["--import", "tsx", "scripts/optional-julia/prepare-report.ts", tenantId, fixture.expected.jobId, fixture.expected.outputDigest, input, output]
  const result = spawnSync(process.execPath, args, { cwd: process.cwd(), encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
  const metadata = JSON.parse(result.stdout) as { fileSha256: string }
  assert.equal(metadata.fileSha256, sha256(fs.readFileSync(output)))
  assert.equal(result.stdout.includes("Stock cover"), false)
  assert.equal(spawnSync(process.execPath, args, { cwd: process.cwd(), encoding: "utf8" }).status, 1, "Existing output must not be overwritten.")
})
