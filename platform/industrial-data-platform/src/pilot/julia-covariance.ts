import { canonical } from "../foundation/canonical"
import { propagateCovariance, type CovariancePropagationRequest } from "../scientific/covariance-propagation"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import { runTerminableJsonProcess } from "./node-kernel-process"
import { validateModelBinding, validateKernel, receiptFromActualMatrix, evidence, fail } from "./julia-covariance-contract"

export { JULIA_COVARIANCE_ID, JULIA_COVARIANCE_VERSION, JULIA_COVARIANCE_FILES, validateJuliaCovarianceReceipt, validateJuliaCovarianceEvidence } from "./julia-covariance-contract"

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
