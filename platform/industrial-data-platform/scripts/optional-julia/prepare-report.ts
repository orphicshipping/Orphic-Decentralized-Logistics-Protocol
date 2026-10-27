import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { canonical, FoundationError, hashCanonical, sha256 } from "../../src/foundation/canonical"
import { validateRetainedComputeResult } from "../../src/pilot/governed-compute"
import { parseStrictJson } from "../../src/pilot/strict-json"
import type { ComputeJob } from "../../src/scaling/queue"

type Point = { id: string; label: string; lower: number | null; upper: number | null; sourceObservationIds: string[] }
type Panel = { title: string; unit: string; points: Point[] }
export type AnalyticalReport = {
  contract: "orphic.analytical-report.v1"
  tenantId: string
  jobId: string
  outputDigest: string
  transformationId: string
  title: string
  panels: Panel[]
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  notes: string[]
  reportDigest: string
}

/** Converts a governed API result to a data-only report. Expected binding comes from the governed read. */
export function prepareRetainedAnalyticalReport(
  input: unknown,
  expected: { tenantId: string; jobId: string; outputDigest: string },
): AnalyticalReport {
  object(expected, "expected report binding")
  if (typeof expected.tenantId !== "string" || typeof expected.jobId !== "string" || typeof expected.outputDigest !== "string"
    || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(expected.tenantId)
    || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(expected.jobId)
    || !/^[a-f0-9]{64}$/.test(expected.outputDigest)) fail("Invalid independently supplied tenant/job/output digest binding.")
  const wrapper = object(input, "governed result")
  const job = object(wrapper.job, "governed job")
  const apiView = job.contract === "pilot.governed-compute-job.v1"
  const transformation = apiView ? object(job.transformation, "transformation") : null
  if (job.tenantId !== expected.tenantId || job.id !== expected.jobId || job.outputDigest !== expected.outputDigest
    || job.state !== "succeeded" || (apiView ? job.admission : job.outputAdmission) !== "UNADMITTED") {
    fail("The completed job does not match the expected tenant, identity, digest or standing.")
  }
  const boundJob = {
    id: job.id, tenantId: job.tenantId,
    contractId: apiView ? transformation!.id : job.contractId,
    contractVersion: apiView ? transformation!.version : job.contractVersion,
    outputDigest: job.outputDigest,
  } as ComputeJob
  const result = validateRetainedComputeResult(wrapper.result, boundJob)
  const value = object(result.value, "retained receipt")
  if (value.tenantId !== expected.tenantId || value.standing !== "UNADMITTED" || value.authoritative !== false
    || value.sourceLinkage !== "DECLARED_REFERENCES" || value.measurementSupportEstablished !== false) {
    fail("Only tenant-bound unadmitted receipts with explicit declared-source limits may be plotted.")
  }
  const sources = ids(value.sourceObservationIds)
  const panels: Panel[] = []
  let title: string
  if (value.contract === "logistics.supply-chain-risk.v1" && boundJob.contractId === "logistics.supply-chain-risk") {
    title = "Supply-chain coverage and replenishment — declared intervals"
    panels.push({ title: "Policy inputs and derived buffer", unit: "day", points: [
      intervalPoint("stock-cover", "Stock cover", value.stockCoverDays, sources),
      intervalPoint("replenishment", "Replenishment", value.replenishmentDays, sources),
      intervalPoint("buffer", "Stock minus replenishment buffer", value.bufferDays, sources),
    ] })
  } else if (value.contract === "simulation.truck-replay.receipt.v1" && boundJob.contractId === "simulation.truck-replay") {
    title = `${text(value.evidenceMode, "truck evidence mode")} truck replay — model gap margins`
    const samples = array(value.samples, 512, "truck samples")
    panels.push({ title: "Declared stopping-model gap margin; not continuous safety", unit: "m", points: samples.map((raw) => {
      const sample = object(raw, "truck sample")
      const interval = object(sample.interval, "sample interval")
      return intervalPoint(text(sample.id, "sample identity"), `${text(interval.start, "sample start")} / ${text(sample.status, "sample status")}`, sample.gapMarginM, ids(sample.sourceObservationIds))
    }) })
  } else if (value.contract === "environmental.corridor-exposure.receipt.v1" && boundJob.contractId === "environmental.corridor-exposure") {
    title = "Environmental model member envelope — requested stationary samples only"
    const model = object(value.model, "environmental model")
    panels.push({ title: "Available-member bounds; unavailable members do not become zero", unit: text(model.valueUnit, "model value unit"), points: array(value.samples, 512, "environmental samples").map((raw) => {
      const row = object(raw, "environmental sample")
      return intervalPoint(text(row.id, "sample identity"), `${text(row.startAt, "sample start")} / ${text(row.status, "sample status")}${row.partial === true ? " / PARTIAL" : ""}`, row.supportedMemberEnvelope, ids(row.sourceObservationIds))
    }) })
  } else if (value.contract === "governed-decision-explanation.receipt.v1" && boundJob.contractId === "decision.explain-additive") {
    title = "Declared additive-model contributions — no causal or model-accuracy claim"
    panels.push({ title: "Contribution relative to declared baseline", unit: text(value.outputUnit, "output unit"), points: array(value.contributions, 128, "contributions").map((raw) => {
      const row = object(raw, "contribution")
      const contribution = nullableNumber(row.contribution)
      return { id: text(row.featureId, "feature identity"), label: text(row.featureId, "feature label"), lower: contribution, upper: contribution, sourceObservationIds: [...new Set(ids(row.baselineSourceObservationIds).concat(ids(row.sourceObservationIds, true)))] }
    }) })
  } else fail("The retained contract has no explicit report adapter; generic numeric field guessing is prohibited.")
  for (const panel of panels) for (const point of panel.points) {
    if (point.sourceObservationIds.some((id) => !sources.includes(id))) fail("A plotted point claims source lineage absent from its receipt.")
  }
  const body = {
    contract: "orphic.analytical-report.v1" as const,
    tenantId: expected.tenantId, jobId: expected.jobId, outputDigest: expected.outputDigest,
    transformationId: text(boundJob.contractId, "transformation ID"), title, panels, sourceObservationIds: sources,
    standing: "UNADMITTED" as const, authoritative: false as const,
    sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const,
    notes: [
      "This report verifies the expected retained-result digest and tenant/job binding; the caller must obtain those expected values from a governed read.",
      "Retained references establish custody of declared claims, not independent measurement support, probability, model accuracy or action permission.",
      "Missing intervals are explicitly listed and omitted from geometry. No missing value becomes zero and no line connects samples across missing evidence.",
      "Interval marks display declared bounds. They are not confidence intervals unless an independently qualified upstream contract establishes that interpretation.",
    ],
  }
  if (Buffer.byteLength(canonical(body)) > 512 * 1024) fail("The analytical report exceeds its 512 KiB bound.")
  return { ...body, reportDigest: hashCanonical(body) }
}

function intervalPoint(id: string, label: string, value: unknown, sourceObservationIds: string[]): Point {
  if (value === null) return { id, label, lower: null, upper: null, sourceObservationIds }
  const range = object(value, "interval")
  const lower = nullableNumber(range.lower), upper = nullableNumber(range.upper)
  if (lower === null || upper === null || lower > upper) fail("Only closed finite intervals or explicit missing intervals are plotted.")
  return { id, label, lower, upper, sourceObservationIds }
}
function nullableNumber(value: unknown): number | null {
  if (value === null) return null
  if (typeof value !== "number" || !Number.isFinite(value)) fail("Plot values must be finite or explicitly null.")
  return value
}
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${label} must be an object.`)
  if (Object.values(Object.getOwnPropertyDescriptors(value)).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail(`${label} must not contain accessors.`)
  return value as Record<string, unknown>
}
function array(value: unknown, max: number, label: string): unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > max || Object.keys(value).length !== value.length) fail(`${label} must be a bounded dense array.`)
  return value
}
function ids(value: unknown, allowEmpty = false): string[] {
  if (allowEmpty && Array.isArray(value) && value.length === 0) return []
  const items = array(value, 1_000, "source identities")
  if (items.some((id) => typeof id !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(id)) || new Set(items).size !== items.length) fail("Source identities must be unique and bounded.")
  return [...items] as string[]
}
function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) fail(`${label} must be bounded text.`)
  return value
}
function fail(message: string): never { throw new FoundationError("analytical-report", message) }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [tenantId, jobId, outputDigest, inputFile, outputFile] = process.argv.slice(2)
    if (!tenantId || !jobId || !outputDigest || !inputFile || !outputFile || process.argv.length !== 7) fail("Usage: prepare-report.ts TENANT JOB_ID EXPECTED_OUTPUT_SHA256 GOVERNED_RESULT.json REPORT.json")
    if (fs.statSync(inputFile).size > 10 * 1024 * 1024) fail("The governed result input exceeds 10 MiB.")
    const inputBytes = fs.readFileSync(inputFile)
    if (inputBytes.length > 10 * 1024 * 1024) fail("The governed result input exceeds 10 MiB.")
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(inputBytes)
    parseStrictJson(decoded)
    const report = prepareRetainedAnalyticalReport(JSON.parse(decoded), { tenantId, jobId, outputDigest })
    const encoded = `${canonical(report)}\n`
    fs.writeFileSync(outputFile, encoded, { flag: "wx", mode: 0o600 })
    process.stdout.write(`${JSON.stringify({ file: outputFile, fileSha256: sha256(encoded), reportDigest: report.reportDigest, standing: report.standing })}\n`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
