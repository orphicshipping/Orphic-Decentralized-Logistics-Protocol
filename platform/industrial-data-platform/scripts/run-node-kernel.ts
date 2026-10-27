import { canonical, FoundationError } from "../src/foundation/canonical"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import { parseStrictJson } from "../src/pilot/strict-json"
import type { RegisteredTransformation } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"

const MAX_INPUT_BYTES = 16 * 1024 * 1024

async function main(): Promise<void> {
  const input = await readInput()
  if (!plain(input) || !exactKeys(input, new Set(["job", "spec"])) || !plain(input.job) || !plain(input.spec)) {
    throw new FoundationError("worker-input", "The Node kernel process needs one job and one transformation specification.")
  }
  const job = input.job as unknown as ComputeJob
  const spec = input.spec as unknown as RegisteredTransformation
  if (spec.runtime !== "node" || job.leaseToken != null || job.contractId !== spec.id || job.contractVersion !== spec.version) {
    throw new FoundationError("worker-input", "The Node kernel job does not match its lease-free Node specification.")
  }
  const output = await executeTransformation(job, spec, new AbortController().signal)
  process.stdout.write(canonical(output))
}

async function readInput(): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > MAX_INPUT_BYTES) throw new FoundationError("worker-input-limit", "The Node kernel input exceeded 16 MiB.")
    chunks.push(buffer)
  }
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))
  parseStrictJson(decoded)
  return JSON.parse(decoded) as unknown
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function exactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
