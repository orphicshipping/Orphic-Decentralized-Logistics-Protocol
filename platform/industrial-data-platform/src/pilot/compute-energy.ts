import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"
import { SCALE_CONTRACT_VERSION, type RegisteredTransformation, type TransformationSpec } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import type { TransformationHandler } from "../scaling/worker"
import { createOperationsRequestObservation, retainedComputeResultDigest, validateRetainedObservationEnvelope, type RetainedObservationReference } from "./governed-compute"
import { runTerminableJsonProcess, type TransformationOutput } from "./node-kernel-process"

export const COMPUTE_ENERGY_REVISION = "b40abcc2160de5c91d98dd6eeb2ffd0615426fa1"
export const COMPUTE_ENERGY_PROGRAM_FILES = [
  "src/lib.rs", "src/main.rs", "src/cuda.rs", "src/energy.rs", "src/kernels.ptx", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml",
  "vendor/notations/execution-commitment/Cargo.toml", "vendor/notations/execution-commitment/src/lib.rs", "vendor/notations/execution-commitment/src/sha256.rs",
  "vendor/notations/execution-serialization/Cargo.toml", "vendor/notations/execution-serialization/src/lib.rs",
] as const

export type ComputeEnergyRequest = {
  contract: "orphic.compute-energy.request.v1"
  tenantId: string; requestId: string; inputFrame: string; outputFrame: string; units: "m"
  sources: Array<{ observationId: string; digest: string }>
  backend: "cpu" | "cuda"; deviceIndex: number
  limits: { maxSamples: number; maxStages: number; maxDeviceBytes: number; maxSampleStages: number; maxElapsedMs: number; maxDeviceEnergyMillijoules: number | null }
  stages: Array<
    { kind: "affine3"; fromFrame: string; toFrame: string; linear: number[][]; translation: number[] }
    | { kind: "inertial-step3"; frame: string; dtSeconds: number; bias: number[]; gravity: number[] }
  >
  samples: number[][]
}
export type ComputeEnergyPayload = {
  request: ComputeEnergyRequest
  requestEvidence: RetainedObservationReference
  sourceEvidence: RetainedObservationReference[]
}

/** Same length-prefixed, domain-separated format as the vendored Notations crate. */
export function notationsCommit(tag: string, fields: readonly Uint8Array[]): string {
  const length = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }
  const name = Buffer.from(tag, "utf8"), hash = createHash("sha256")
  hash.update(length(name.byteLength)); hash.update(name); hash.update(length(fields.length))
  for (const field of fields) { hash.update(length(field.byteLength)); hash.update(field) }
  return hash.digest("hex")
}

export function computeEnergyProgramDigest(repoRoot: string): string {
  return notationsCommit("orphic.compute-energy.program.v1", COMPUTE_ENERGY_PROGRAM_FILES.map(file => fs.readFileSync(path.join(repoRoot, "rust/compute-energy", file))))
}

/** Opt-in specification; registration does not activate a deployment or change existing workers. */
export function computeEnergySpec(repoRoot: string, backend: "cpu" | "cuda"): TransformationSpec {
  const programDigest = computeEnergyProgramDigest(repoRoot)
  return {
    contract: "scale.transformation", contractVersion: SCALE_CONTRACT_VERSION,
    id: `compute.energy.${backend}`, version: "1.0.0", runtime: "rust", entrypoint: "rust/compute-energy/src/main.rs",
    sourceDigest: hashCanonical({ programDigest, bridge: sha256(fs.readFileSync(path.join(repoRoot, "src/pilot/compute-energy.ts"))) }),
    imageDigest: null, deployment: "local-rehearsal", inputSchema: "orphic.compute-energy.request.v1", outputSchema: "orphic.compute-energy.receipt.v1",
    acceptsPartial: false, preserves: ["tenant-boundary", "source-lineage", "retained-request", "coordinate-frame", "SI-units", "energy-measurement-scope", "non-authority"],
    invalidWhen: ["backend-unavailable", "retained-input-mismatch", "resource-ceiling", "non-finite-input-or-output", "frame-chain-mismatch", "energy-counter-unavailable-for-budget"],
    libraries: { rust: "1.90.0", serde: "1.0.228", serde_json: "1.0.145", "notations-commitment-revision": COMPUTE_ENERGY_REVISION, "cuda-ptx": "6.0-sm_60" },
    deterministic: false, cacheable: false, network: "none",
    resources: { cpuMillis: 30_000, memoryMiB: 256, gpuCount: backend === "cuda" ? 1 : 0, timeoutMs: 31_000, maxConcurrency: 1 },
    outputAdmission: "UNADMITTED",
  }
}

type Retain = (job: ComputeJob, spec: RegisteredTransformation, output: TransformationOutput, signal: AbortSignal) => Promise<{ digest: string; observationIds: string[]; artifactIds: string[] }>

/** Uses existing evidence, lease, termination and retention ports; owns no DB or storage authority. */
export function createComputeEnergyHandler(options: {
  binaryPath: string
  binarySha256: string
  programDigest: string
  loadRetainedJson: (tenantId: string, objectKey: string, signal: AbortSignal) => Promise<unknown>
  retainOutput: Retain
}): TransformationHandler {
  need(path.isAbsolute(options.binaryPath) && digest(options.binarySha256) && digest(options.programDigest), "The native binary requires an absolute path and pinned binary/program digests.")
  return async ({ job, spec, signal }) => {
    need(job.leaseToken === null && spec.runtime === "rust" && spec.version === "1.0.0" && spec.outputAdmission === "UNADMITTED" && spec.network === "none", "Invalid lease-free runtime boundary.")
    const payload = object(job.payload)
    need(Object.keys(payload).sort().join(",") === "request,requestEvidence,sourceEvidence" && hashCanonical(payload) === job.inputDigest, "Queued payload differs from its request digest.")
    const request = object(payload.request) as unknown as ComputeEnergyRequest
    need(request.tenantId === job.tenantId && request.contract === "orphic.compute-energy.request.v1", "The compute request belongs to another tenant or schema.")
    need((request.backend === "cpu" || request.backend === "cuda") && spec.id === `compute.energy.${request.backend}`
      && spec.resources.gpuCount === (request.backend === "cuda" ? 1 : 0), "Requested backend differs from the registered resource contract.")
    need(Array.isArray(request.samples) && request.samples.length > 0 && request.samples.length <= 32768
      && request.samples.every(row => Array.isArray(row) && row.length === 9 && row.every(v => typeof v === "number" && Number.isFinite(v))), "Samples require nine finite SI components.")
    need(Array.isArray(request.sources) && request.sources.length > 0 && request.sources.length <= 256
      && request.sources.every(s => s && typeof s.observationId === "string" && digest(s.digest))
      && new Set(request.sources.map(s => s.observationId)).size === request.sources.length, "Invalid source bindings.")
    const sourceIds = request.sources.map(s => s.observationId).sort()
    need(canonical(sourceIds) === canonical([...job.inputObservationIds].sort()), "Queued source lineage differs from the pipeline.")
    const requestReference = reference(payload.requestEvidence)
    const retained = validateRetainedObservationEnvelope(await options.loadRetainedJson(job.tenantId, requestReference.objectKey, signal), job.tenantId, requestReference)
    need(canonical(retained.observation) === canonical(createOperationsRequestObservation(requestReference.observationId, job.tenantId, request)), "The exact numerical request differs from its retained claim.")
    need(Array.isArray(payload.sourceEvidence) && payload.sourceEvidence.length === sourceIds.length, "Every source requires retained evidence.")
    const refs = payload.sourceEvidence.map(reference)
    need(canonical(refs.map(r => r.observationId).sort()) === canonical(sourceIds), "Source evidence differs from declared lineage.")
    for (const ref of refs) {
      const source = request.sources.find(s => s.observationId === ref.observationId)!
      need(ref.observationDigest === `sha256:${source.digest}`, "Declared source digest differs from retained evidence.")
      validateRetainedObservationEnvelope(await options.loadRetainedJson(job.tenantId, ref.objectKey, signal), job.tenantId, ref)
    }
    need(!signal.aborted, "Compute attempt was cancelled before execution.")
    need(sha256(fs.readFileSync(options.binaryPath)) === options.binarySha256, "Native executable differs from its pinned binary digest.")
    // JSON is the exact process boundary: normalize JS -0 before computing input bytes.
    const wireRequest = JSON.parse(JSON.stringify(request)) as ComputeEnergyRequest
    const reply = await runTerminableJsonProcess({ file: options.binaryPath, args: [], input: wireRequest, signal })
    validateComputeEnergyReceipt(reply, wireRequest, options.programDigest)
    need(!signal.aborted, "Compute attempt was cancelled before retention.")
    const output: TransformationOutput = { value: reply, observationIds: [], artifactIds: [`artifact-compute-energy-${hashCanonical(reply)}`] }
    const retainedOutput = await options.retainOutput(job, spec, output, signal)
    const expectedDigest = retainedComputeResultDigest({ jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value: reply })
    need(!signal.aborted && retainedOutput.digest === expectedDigest
      && canonical(retainedOutput.observationIds) === canonical(output.observationIds)
      && canonical(retainedOutput.artifactIds) === canonical(output.artifactIds), "Result retention failed its digest or lineage boundary.")
    return retainedOutput
  }
}

export function validateComputeEnergyReceipt(value: unknown, request: ComputeEnergyRequest, programDigest: string): void {
  const receipt = object(value), device = object(receipt.device), telemetry = object(receipt.telemetry)
  need(receipt.contract === "orphic.compute-energy.receipt.v1" && receipt.tenantId === request.tenantId && receipt.requestId === request.requestId
    && receipt.programDigest === programDigest && receipt.vendorRevision === COMPUTE_ENERGY_REVISION
    && receipt.requestDigest === notationsCommit("orphic.compute-energy.request.v1", [Buffer.from(programDigest), Buffer.from(JSON.stringify(request))])
    && receipt.inputDigest === sampleDigest(request.samples) && receipt.inputFrame === request.inputFrame && receipt.outputFrame === request.outputFrame
    && receipt.units === "m" && canonical(receipt.sources) === canonical(request.sources)
    && receipt.standing === "UNADMITTED" && receipt.executionAuthorized === false && typeof receipt.occurrenceId === "string" && /^\d+-\d+-\d+$/.test(receipt.occurrenceId), "Native receipt is not bound to its exact request and authority contract.")
  need(Array.isArray(receipt.samples) && receipt.samples.length === request.samples.length
    && receipt.samples.every(row => Array.isArray(row) && row.length === 9 && row.every(v => typeof v === "number" && Number.isFinite(v) && !Object.is(v, -0))), "Invalid native sample output.")
  need(receipt.outputDigest === sampleDigest(receipt.samples as number[][]), "Native output digest differs from emitted values.")
  need(device.kind === request.backend && typeof device.name === "string" && device.name.length > 0 && device.name.length <= 256
    && telemetry.energyExclusive === false && Number.isSafeInteger(telemetry.elapsedMicros) && Number(telemetry.elapsedMicros) >= 0
    && Number(telemetry.elapsedMicros) < request.limits.maxElapsedMs * 1000, "Invalid device or timing receipt.")
  const measured = telemetry.deviceEnergyMillijoules
  need(measured === null || (Number.isSafeInteger(measured) && Number(measured) >= 0), "Invalid device energy measurement.")
  need(telemetry.energyScope === (measured === null ? "unavailable" : "whole-device-interval"), "Energy scope differs from its counter availability.")
  if (request.backend === "cpu") {
    need(device.index === null && device.pciBusId === null && device.driverVersion === null && measured === null
      && telemetry.hostToDeviceBytes === 0 && telemetry.deviceToHostBytes === 0 && telemetry.kernelLaunches === 0
      && telemetry.energyBudgetEnforcement === "unavailable" && request.limits.maxDeviceEnergyMillijoules === null, "CPU receipt claims GPU work or measured energy.")
  } else {
    need(device.index === request.deviceIndex && typeof device.pciBusId === "string" && device.pciBusId.length <= 64
      && Number.isSafeInteger(device.driverVersion) && Number(device.driverVersion) > 0
      && telemetry.hostToDeviceBytes === request.samples.length * 72 + request.stages.length * 96
      && telemetry.deviceToHostBytes === request.samples.length * 72 && telemetry.kernelLaunches === request.stages.length
      && telemetry.energyBudgetEnforcement === (request.limits.maxDeviceEnergyMillijoules === null ? "not-requested" : "after-synchronized-stage-and-download"), "CUDA receipt differs from the declared resident pipeline.")
    if (request.limits.maxDeviceEnergyMillijoules !== null) need(measured !== null && Number(measured) <= request.limits.maxDeviceEnergyMillijoules, "Device energy ceiling was not measured or was exceeded.")
  }
}

function sampleDigest(samples: number[][]): string {
  const bytes = Buffer.alloc(samples.length * 72)
  samples.forEach((row, i) => row.forEach((v, j) => bytes.writeDoubleLE(v === 0 ? 0 : v, (i * 9 + j) * 8)))
  return notationsCommit("orphic.compute-energy.samples.v1", [bytes])
}
function reference(value: unknown): RetainedObservationReference {
  const r = object(value)
  need(typeof r.observationId === "string" && typeof r.observationDigest === "string" && typeof r.objectKey === "string", "Invalid retained observation reference.")
  return r as RetainedObservationReference
}
function object(value: unknown): Record<string, unknown> { need(value !== null && typeof value === "object" && !Array.isArray(value), "Expected a compute object."); return value as Record<string, unknown> }
function digest(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) }
function need(value: unknown, message: string): asserts value { if (!value) throw new FoundationError("compute-energy", message, 409) }
