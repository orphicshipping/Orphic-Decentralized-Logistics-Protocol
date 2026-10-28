import fs from "node:fs"
import path from "node:path"
import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"
import { covarianceArtifactDigest, propagateCovariance, type CovariancePropagationRequest, type CovariancePropagationReceipt } from "../scientific/covariance-propagation"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import { runTerminableJsonProcess } from "./node-kernel-process"

export const JULIA_COVARIANCE_ID = "uncertainty.covariance-propagate.julia"
export const JULIA_COVARIANCE_VERSION = "uncertainty.covariance-propagate.julia.v1"
export const JULIA_COVARIANCE_FILES = {
  project: "julia/covariance/Project.toml", manifest: "julia/covariance/Manifest.toml",
  reference: "src/scientific/covariance-propagation.ts",
  validator: "src/pilot/julia-covariance.ts",
} as const
type KernelOutput = { contract: "capability.covariance-julia-kernel.v1"; requestCanonicalDigest: string; juliaVersion: string; jsonVersion: string; matrix: number[][] }

export async function executeJuliaCovariance(job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal) {
  validateModelBinding(spec)
  const encoded = canonical(job.payload)
  if (Buffer.byteLength(encoded) > 60 * 1024) fail("Input exceeds the bounded retained-request profile.")
  // Reference eligibility refuses unknown support, nonfinite arithmetic,
  // spurious exact zeros and underflow before an untrusted process runs.
  const expected = propagateCovariance(job.payload as CovariancePropagationRequest)
  const emitted = await runTerminableJsonProcess({
    file: process.env.PILOT_JULIA_BIN || "julia",
    args: ["--startup-file=no", "--project=julia/covariance", "julia/covariance/pushforward.jl"],
    input: job.payload, inputEncoding: "canonical.v1", signal, timeoutMs: spec.resources.timeoutMs,
  })
  const kernel = validateKernel(job, spec, emitted, expected)
  const value = receiptFromActualMatrix(expected, kernel.matrix)
  return { value, implementationEvidence: evidence(spec, kernel, expected) }
}

export function validateJuliaCovarianceReceipt(job: ComputeJob, value: unknown): CovariancePropagationReceipt {
  const expected = propagateCovariance(job.payload as CovariancePropagationRequest)
  if (canonical(expected) !== canonical(value)) fail("Receipt differs from the checked retained request/reference result.")
  return structuredClone(value) as CovariancePropagationReceipt
}

/** Revalidated by the credential-bearing supervisor; evidence never grants domain or physical authority. */
export function validateJuliaCovarianceEvidence(job: ComputeJob, spec: RegisteredTransformation, value: unknown, supplied: unknown): Record<string, unknown> {
  validateModelBinding(spec)
  if (!plain(supplied)) fail("The Julia result needs its explicit implementation evidence.")
  const expected = propagateCovariance(job.payload as CovariancePropagationRequest)
  const kernel = validateKernel(job, spec, supplied.kernelOutput, expected)
  if (canonical(value) !== canonical(receiptFromActualMatrix(expected, kernel.matrix)) || canonical(supplied) !== canonical(evidence(spec, kernel, expected))) {
    fail("Implementation evidence or actual-matrix receipt differs from its independently validated request.")
  }
  return structuredClone(supplied)
}

function validateKernel(job: ComputeJob, spec: RegisteredTransformation, value: unknown, expected: CovariancePropagationReceipt): KernelOutput {
  if (!plain(value) || Object.keys(value).sort().join(",") !== "contract,jsonVersion,juliaVersion,matrix,requestCanonicalDigest"
    || value.contract !== "capability.covariance-julia-kernel.v1" || value.requestCanonicalDigest !== hashCanonical(job.payload)
    || value.juliaVersion !== spec.libraries.Julia || value.jsonVersion !== spec.libraries.JSON
    || canonical(value.matrix) !== canonical(expected.output.matrix)) fail("Julia output does not match its exact request, pinned libraries or checked binary64 reference matrix.")
  return structuredClone(value) as KernelOutput
}

function receiptFromActualMatrix(expected: CovariancePropagationReceipt, matrix: number[][]): CovariancePropagationReceipt {
  // ACTUAL Julia cells are retained after comparison. Metadata/hashes use the
  // established JS canonical contract; Julia JSON spelling is not substituted.
  const output = { ...structuredClone(expected.output), matrix: structuredClone(matrix) }
  return { ...structuredClone(expected), output, outputDigest: covarianceArtifactDigest(output) }
}

function evidence(spec: RegisteredTransformation, kernelOutput: KernelOutput, expected: CovariancePropagationReceipt) {
  return {
    contract: "capability.covariance-implementation-evidence.v1", implementationSpecDigest: spec.specDigest,
    kernelOutput, kernelOutputCanonicalDigest: hashCanonical(kernelOutput),
    validator: { id: "orphic.checked-typescript-covariance-reference.v1", sourceDigest: spec.libraries["validator-source-sha256"], referenceSourceDigest: spec.libraries["reference-source-sha256"],
      referenceReceiptDigest: hashCanonical(expected), comparison: "EXACT_BINARY64_JSON_NORMAL_FORM", scope: "ABSTRACT_J_C_J_TRANSPOSE_ONLY" },
    modelEnvironment: { projectDigest: spec.libraries["project-sha256"], manifestDigest: spec.libraries["manifest-sha256"] },
    domainQualification: "UNRESOLVED", fieldAccuracyEstablished: false, physicalActionAuthorized: false,
  }
}

function validateModelBinding(spec: RegisteredTransformation) {
  if (spec.id !== JULIA_COVARIANCE_ID || spec.version !== JULIA_COVARIANCE_VERSION || spec.runtime !== "julia" || spec.network !== "none" || spec.resources.gpuCount !== 0) fail("Unknown Julia covariance implementation binding.")
  for (const [name, file] of Object.entries(JULIA_COVARIANCE_FILES)) {
    const key = name === "reference" || name === "validator" ? `${name}-source-sha256` : `${name}-sha256`
    if (sha256(fs.readFileSync(path.resolve(process.cwd(), file))) !== spec.libraries[key]) fail("Model environment or numerical reference source binding changed.")
  }
}
function plain(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) }
function fail(message: string): never { throw new FoundationError("julia-covariance-contract", message, 409) }
