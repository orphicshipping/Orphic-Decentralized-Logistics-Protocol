import { FoundationError } from "../foundation/canonical"
import { transformationKey, type RegisteredTransformation, type TransformationRegistry } from "./contracts"
import type { ComputeJob } from "./queue"

type Awaitable<T> = T | Promise<T>

export type ComputeQueuePort = {
  lease(workerId: string): Awaitable<ComputeJob | null>
  complete(jobId: string, workerId: string, output: { digest: string; observationIds: string[] }): Awaitable<ComputeJob>
  fail(jobId: string, workerId: string, error: { code: string; detail: string }): Awaitable<ComputeJob>
}

export type TransformationHandler = (input: {
  job: ComputeJob
  spec: RegisteredTransformation
  signal: AbortSignal
}) => Promise<{ digest: string; observationIds: string[] }>

export type WorkerResult =
  | { status: "idle" }
  | { status: "succeeded"; job: ComputeJob }
  | { status: "retry" | "dead-letter"; job: ComputeJob }

export class ComputeWorker {
  private readonly handlers = new Map<string, TransformationHandler>()

  constructor(
    private readonly queue: ComputeQueuePort,
    private readonly registry: TransformationRegistry,
    private readonly workerId: string,
  ) {
    if (!workerId) throw new FoundationError("worker", "A compute worker needs an ID.")
  }

  register(id: string, version: string, handler: TransformationHandler): void {
    this.registry.resolve(id, version)
    const key = transformationKey(id, version)
    if (this.handlers.has(key)) throw new FoundationError("worker-handler", `Handler ${key} is already registered.`)
    this.handlers.set(key, handler)
  }

  async runOnce(): Promise<WorkerResult> {
    const leased = await this.queue.lease(this.workerId)
    if (!leased) return { status: "idle" }
    try {
      const spec = this.registry.resolve(leased.contractId, leased.contractVersion)
      const handler = this.handlers.get(transformationKey(spec.id, spec.version))
      if (!handler) throw new FoundationError("worker-handler-missing", `No handler is registered for ${spec.id}@${spec.version}.`)
      const output = await withTimeout(spec.resources.timeoutMs, (signal) => handler({ job: leased, spec, signal }))
      const completed = await this.queue.complete(leased.id, this.workerId, output)
      if (completed.outputAdmission !== "UNADMITTED") throw new FoundationError("ncp-cannot-admit", "A compute worker cannot admit its own output.")
      return { status: "succeeded", job: completed }
    } catch (error) {
      const failure = normalizeFailure(error)
      const failed = await this.queue.fail(leased.id, this.workerId, failure)
      return { status: failed.state === "dead-letter" ? "dead-letter" : "retry", job: failed }
    }
  }

  async runBatch(maxJobs: number): Promise<WorkerResult[]> {
    if (!Number.isInteger(maxJobs) || maxJobs < 1) throw new FoundationError("worker-batch", "A worker batch limit must be a positive integer.")
    const results: WorkerResult[] = []
    for (let index = 0; index < maxJobs; index += 1) {
      const result = await this.runOnce()
      results.push(result)
      if (result.status === "idle") break
    }
    return results
  }
}

async function withTimeout<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new FoundationError("worker-timeout", `Transformation exceeded its ${timeoutMs} ms timeout.`))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function normalizeFailure(error: unknown): { code: string; detail: string } {
  if (error instanceof FoundationError) return { code: error.code, detail: error.message }
  if (error instanceof Error) return { code: "worker-failed", detail: error.message }
  return { code: "worker-failed", detail: "The transformation failed with a non-error value." }
}
