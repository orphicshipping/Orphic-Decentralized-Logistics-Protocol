import { spawn } from "node:child_process"
import path from "node:path"

import { FoundationError } from "../foundation/canonical"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import { parseStrictJson } from "./strict-json"

const MAX_KERNEL_INPUT_BYTES = 16 * 1024 * 1024
const MAX_KERNEL_OUTPUT_BYTES = 9 * 1024 * 1024
const MAX_KERNEL_ERROR_BYTES = 4096
const TERMINATION_GRACE_MS = 250

export type TransformationOutput = {
  value: unknown
  observationIds: string[]
  artifactIds: string[]
}

/**
 * Runs a Node kernel outside the supervisor event loop. The child owns no
 * database or object-store capability and receives a lease-token-free job.
 * Aborting the attempt terminates the process, including synchronous kernels
 * that cannot observe AbortSignal while they are executing.
 */
export async function executeNodeTransformationIsolated(
  job: ComputeJob,
  spec: RegisteredTransformation,
  signal: AbortSignal,
): Promise<TransformationOutput> {
  if (spec.runtime !== "node") throw new FoundationError("worker-runtime", "The isolated Node boundary accepts only Node transformations.")
  if (job.leaseToken != null) throw new FoundationError("compute-lease", "A Node kernel process cannot receive a lease fencing token.", 409)
  const script = path.resolve(process.cwd(), "scripts/run-node-kernel.ts")
  const heapMiB = Math.max(64, Math.floor(spec.resources.memoryMiB))
  const value = await runTerminableJsonProcess({
    file: process.execPath,
    args: [`--max-old-space-size=${heapMiB}`, "--import", "tsx", script],
    input: { job, spec },
    signal,
  })
  return validateTransformationOutput(value)
}

export async function runTerminableJsonProcess(input: {
  file: string
  args: string[]
  input: unknown
  signal: AbortSignal
  cwd?: string
}): Promise<unknown> {
  if (input.signal.aborted) throw new FoundationError("worker-aborted", "The kernel attempt was aborted before it started.")
  const encoded = Buffer.from(JSON.stringify(input.input), "utf8")
  if (encoded.length > MAX_KERNEL_INPUT_BYTES) throw new FoundationError("worker-input-limit", "The kernel input exceeded the 16 MiB process boundary.")

  return new Promise((resolve, reject) => {
    const useProcessGroup = process.platform !== "win32"
    const child = spawn(input.file, input.args, {
      cwd: input.cwd ?? process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      detached: useProcessGroup,
      env: isolatedKernelEnvironment(),
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let stdoutBytes = 0
    let retainedStderrBytes = 0
    let overflow = false
    let aborted = false
    let settled = false
    let forceTimer: ReturnType<typeof setTimeout> | null = null

    const terminate = (signal: NodeJS.Signals) => {
      if (useProcessGroup && child.pid != null) {
        try {
          process.kill(-child.pid, signal)
          return
        } catch {
          // Fall back to the direct child if the process group no longer exists
          // or the host does not support negative process-group identifiers.
        }
      }
      child.kill(signal)
    }

    const finish = (error: unknown, value?: unknown) => {
      if (settled) return
      settled = true
      input.signal.removeEventListener("abort", abort)
      if (forceTimer) clearTimeout(forceTimer)
      if (error) reject(error)
      else resolve(value)
    }
    const abort = () => {
      if (aborted || settled) return
      aborted = true
      terminate("SIGTERM")
      forceTimer = setTimeout(() => terminate("SIGKILL"), TERMINATION_GRACE_MS)
    }
    input.signal.addEventListener("abort", abort, { once: true })
    // Close the check/listener race: cancellation can occur after spawn but
    // before the listener is installed.
    if (input.signal.aborted) abort()

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length
      if (stdoutBytes > MAX_KERNEL_OUTPUT_BYTES) {
        overflow = true
        terminate("SIGKILL")
      } else stdout.push(chunk)
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (retainedStderrBytes < MAX_KERNEL_ERROR_BYTES) {
        const retained = chunk.subarray(0, MAX_KERNEL_ERROR_BYTES - retainedStderrBytes)
        stderr.push(retained)
        retainedStderrBytes += retained.length
      }
    })
    child.on("error", (error) => finish(error))
    child.on("close", (code, childSignal) => {
      if (useProcessGroup && child.pid != null) {
        try {
          process.kill(-child.pid, "SIGKILL")
        } catch {
          // The process group is already empty.
        }
      }
      if (aborted) return finish(new FoundationError("worker-aborted", "The kernel process was terminated after cancellation."))
      if (overflow) return finish(new FoundationError("worker-output-limit", "The kernel exceeded its bounded process output."))
      if (code !== 0) {
        const detail = Buffer.concat(stderr).toString("utf8").trim()
        return finish(new FoundationError("worker-process", detail || `The kernel exited with ${code ?? childSignal ?? "unknown"}.`))
      }
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(stdout))
        parseStrictJson(decoded)
        finish(null, JSON.parse(decoded) as unknown)
      } catch {
        finish(new FoundationError("worker-output", "The kernel did not emit one valid UTF-8 JSON value."))
      }
    })
    child.stdin.on("error", (error) => {
      if (!aborted) {
        terminate("SIGKILL")
        finish(error)
      }
    })
    child.stdin.end(encoded)
  })
}

function isolatedKernelEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { NODE_ENV: "production" }
  for (const name of ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "JULIA_DEPOT_PATH", "PYTHONDONTWRITEBYTECODE"] as const) {
    const value = process.env[name]
    if (value != null) environment[name] = value
  }
  return environment
}

function validateTransformationOutput(value: unknown): TransformationOutput {
  if (!plain(value) || !exactKeys(value, new Set(["value", "observationIds", "artifactIds"]))
    || !boundedIds(value.observationIds) || !boundedIds(value.artifactIds)) {
    throw new FoundationError("worker-output", "The isolated Node kernel returned an invalid transformation envelope.")
  }
  return {
    value: structuredClone(value.value),
    observationIds: [...value.observationIds],
    artifactIds: [...value.artifactIds],
  }
}

function boundedIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100_000
    && value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 256 && item.trim() === item)
    && new Set(value).size === value.length
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function exactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}
