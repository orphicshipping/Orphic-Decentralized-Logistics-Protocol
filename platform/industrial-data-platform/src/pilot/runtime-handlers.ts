import { canonical, FoundationError } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"
import type { RegisteredTransformation, RuntimeKind } from "../scaling/contracts"
import { projectWorkflowKernelJob } from "./workflow-compute-binding"
import { projectCatalogKernelJob } from "./catalog-request-profile"
import { projectCapabilityKernelJob } from "../capabilities/execution"
import { runTerminableJsonProcess } from "./node-kernel-process"
import { executeJuliaCovariance } from "./julia-covariance"
import { JULIA_COVARIANCE_ID } from "./julia-covariance-contract"
import { executeNodeTransformation, outputIdentifiers, validateTransformationOutput, type TransformationOutput } from "./runtime-output"

// Preserve worker/test imports while API consumers use the process-free module.
export { validateTransformationOutput, validateTransformationResult } from "./runtime-output"

export async function executeTransformation(job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal): Promise<TransformationOutput> {
  const kernelJob = projectCatalogKernelJob(projectCapabilityKernelJob(projectWorkflowKernelJob(job, spec), spec))
  if (spec.id === JULIA_COVARIANCE_ID) {
    const executed = await executeJuliaCovariance(kernelJob, spec, signal)
    const value = validateTransformationOutput(job, spec, executed.value)
    return { value, ...outputIdentifiers(spec, value), implementationEvidence: executed.implementationEvidence }
  }
  const emitted = spec.runtime === "node"
    ? executeNodeTransformation(kernelJob, spec)
    : await runProcess(command(spec.runtime), kernelJob.payload, signal, spec.runtime === "julia" ? "canonical.v1" : undefined)
  const value = validateTransformationOutput(job, spec, emitted)
  if (Buffer.byteLength(canonical(value), "utf8") > 8 * 1024 * 1024) {
    throw new FoundationError("worker-output-limit", "The transformation exceeded the 8 MiB output boundary.")
  }
  return { value, ...outputIdentifiers(spec, value) }
}

function command(runtime: Exclude<RuntimeKind, "node">): { file: string; args: string[] } {
  if (runtime === "python") return { file: process.env.PILOT_PYTHON_BIN || "python3", args: ["python/stac_observation.py"] }
  if (runtime === "rust") return { file: process.env.PILOT_RUST_BIN || "rust/spatial-index/target/release/evidence-spatial-index", args: [] }
  return { file: process.env.PILOT_JULIA_BIN || "julia", args: ["--startup-file=no", "--project=julia", "julia/corridor_delay.jl"] }
}

async function runProcess(command: { file: string; args: string[] }, input: unknown, signal: AbortSignal, inputEncoding?: "canonical.v1"): Promise<unknown> {
  return runTerminableJsonProcess({ ...command, input, signal, inputEncoding, cwd: process.cwd() })
}
