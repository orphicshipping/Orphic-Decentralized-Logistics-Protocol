import { spawn } from "node:child_process"

import { FoundationError } from "../foundation/canonical"
import { projectVolumeCost } from "../decision/nonlinear-cost"
import { registerCorrelatedRigid } from "../scientific/correlated-registration"
import { reconcileAffineState } from "../scientific/affine-reconciliation"
import { propagateCovariance } from "../scientific/covariance-propagation"
import { replayRecordedMultimodal } from "../scientific/recorded-replay"
import type { ComputeJob } from "../scaling/queue"
import type { RegisteredTransformation, RuntimeKind } from "../scaling/contracts"
import { parseStrictJson } from "./strict-json"

export async function executeTransformation(job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal): Promise<{ value: unknown; observationIds: string[] }> {
  const value = spec.runtime === "node"
    ? executeNodeTransformation(job, spec)
    : await runProcess(command(spec.runtime), job.payload, signal)
  return { value, observationIds: outputObservationIds(spec.runtime, value, job.id) }
}

function executeNodeTransformation(job: ComputeJob, spec: RegisteredTransformation): unknown {
  if (spec.id === "cost.volume-breakpoint") return projectVolumeCost(job.payload as Parameters<typeof projectVolumeCost>[0])
  if (spec.id === "registration.rigid-correlated") return registerCorrelatedRigid(job.payload as Parameters<typeof registerCorrelatedRigid>[0])
  if (spec.id === "replay.recorded-multimodal") return replayRecordedMultimodal(job.payload as Parameters<typeof replayRecordedMultimodal>[0])
  if (spec.id === "uncertainty.covariance-propagate") return propagateCovariance(job.payload as Parameters<typeof propagateCovariance>[0])
  if (spec.id === "reconciliation.affine-exact") return reconcileAffineState(job.payload as Parameters<typeof reconcileAffineState>[0])
  throw new FoundationError("worker-handler-missing", `No Node transformation handler is registered for ${spec.id}@${spec.version}.`)
}

function command(runtime: Exclude<RuntimeKind, "node">): { file: string; args: string[] } {
  if (runtime === "python") return { file: process.env.PILOT_PYTHON_BIN || "python3", args: ["python/stac_observation.py"] }
  if (runtime === "rust") return { file: process.env.PILOT_RUST_BIN || "rust/spatial-index/target/release/evidence-spatial-index", args: [] }
  return { file: process.env.PILOT_JULIA_BIN || "julia", args: ["--project=julia", "julia/corridor_delay.jl"] }
}

async function runProcess(command: { file: string; args: string[] }, input: unknown, signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"], signal })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let bytes = 0
    const collect = (target: Buffer[], chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 8 * 1024 * 1024) child.kill("SIGKILL")
      else target.push(chunk)
    }
    child.stdout.on("data", (chunk: Buffer) => collect(stdout, chunk))
    child.stderr.on("data", (chunk: Buffer) => collect(stderr, chunk))
    child.on("error", reject)
    child.on("close", (code) => {
      if (bytes > 8 * 1024 * 1024) return reject(new FoundationError("worker-output-limit", "The transformation exceeded the 8 MiB output boundary."))
      if (code !== 0) return reject(new FoundationError("worker-process", Buffer.concat(stderr).toString("utf8").slice(0, 4096) || `The transformation exited with ${code}.`))
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(stdout))
        resolve(parseStrictJson(decoded))
      } catch {
        reject(new FoundationError("worker-output", "The transformation did not emit one valid UTF-8 JSON value."))
      }
    })
    child.stdin.end(JSON.stringify(input))
  })
}

function outputObservationIds(runtime: RuntimeKind, value: unknown, jobId: string): string[] {
  const output = value as { id?: unknown; observation?: { id?: unknown }; summaryObservation?: { id?: unknown } }
  const candidate = runtime === "python" ? output.observation?.id : runtime === "julia" ? output.summaryObservation?.id : output.id
  return [typeof candidate === "string" && candidate ? candidate : `obs-${runtime}-${jobId}`]
}
