import { workflowAttemptTimeout } from "../pilot/workflow-compute-binding"
import { FoundationError } from "../foundation/canonical"
import { transformationKey, type RegisteredTransformation, type TransformationRegistry } from "./contracts"
import type { ComputeJob } from "./queue"
import { capabilityAttemptTimeout } from "../capabilities/execution"

type Awaitable<T> = T | Promise<T>

export type ComputeQueuePort = {
  lease(workerId: string): Awaitable<ComputeJob | null>
  heartbeat?(jobId: string, workerId: string, leaseToken: string): Awaitable<ComputeJob>
  complete(jobId: string, workerId: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }): Awaitable<ComputeJob>
  fail(jobId: string, workerId: string, leaseToken: string, error: { code: string; detail: string }): Awaitable<ComputeJob>
}

export type TransformationHandler = (input: {
  job: ComputeJob
  spec: RegisteredTransformation
  signal: AbortSignal
}) => Promise<{ digest: string; observationIds: string[]; artifactIds: string[] }>

export type WorkerResult =
  | { status: "idle" }
  | { status: "succeeded"; job: ComputeJob }
  | { status: "retry" | "dead-letter"; job: ComputeJob }
  | { status: "lease-lost"; job: ComputeJob; failure: { code: string; detail: string } }

export class ComputeWorker {
  private readonly handlers = new Map<string, TransformationHandler>()
  private readonly heartbeatIntervalMs: number
  private readonly shutdownGraceMs: number
  private readonly transitionDeadlineMs: number

  constructor(
    private readonly queue: ComputeQueuePort,
    private readonly registry: TransformationRegistry,
    private readonly workerId: string,
    options: { heartbeatIntervalMs?: number; shutdownGraceMs?: number; transitionDeadlineMs?: number } = {},
  ) {
    if (!workerId) throw new FoundationError("worker", "A compute worker needs an ID.")
    this.heartbeatIntervalMs = boundedControlInterval(options.heartbeatIntervalMs ?? 10_000, "heartbeat interval")
    this.shutdownGraceMs = boundedControlInterval(options.shutdownGraceMs ?? 1_000, "shutdown grace")
    this.transitionDeadlineMs = boundedControlInterval(options.transitionDeadlineMs ?? 5_000, "transition deadline")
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
    const leaseToken = leased.leaseToken ?? ""
    try {
      if (!leaseToken) throw new FoundationError("compute-lease", "The compute queue returned a lease without a fencing token.", 409)
      const spec = this.registry.resolve(leased.contractId, leased.contractVersion)
      const attemptTimeoutMs = Math.min(capabilityAttemptTimeout(leased, spec), workflowAttemptTimeout(leased, spec))
      const handler = this.handlers.get(transformationKey(spec.id, spec.version))
      if (!handler) throw new FoundationError("worker-handler-missing", `No handler is registered for ${spec.id}@${spec.version}.`)
      const heartbeat = beginLeaseHeartbeat(this.queue, leased.id, this.workerId, leaseToken, this.heartbeatIntervalMs)
      let output: { digest: string; observationIds: string[]; artifactIds: string[] }
      try {
        output = await withTimeout(
          attemptTimeoutMs,
          this.shutdownGraceMs,
          heartbeat.failure,
          (signal) => handler({ job: { ...leased, leaseToken: null }, spec, signal }),
        )
      } finally {
        await heartbeat.stop()
      }
      capabilityAttemptTimeout(leased, spec)
      workflowAttemptTimeout(leased, spec)
      const completed = await boundedTransition(
        () => this.queue.complete(leased.id, this.workerId, leaseToken, output),
        this.transitionDeadlineMs,
        "completion",
      )
      if (completed.outputAdmission !== "UNADMITTED") throw new FoundationError("ncp-cannot-admit", "A compute worker cannot admit its own output.")
      return { status: "succeeded", job: completed }
    } catch (error) {
      const failure = normalizeFailure(error)
      try {
        const failed = await boundedTransition(
          () => this.queue.fail(leased.id, this.workerId, leaseToken, failure),
          this.transitionDeadlineMs,
          "failure",
        )
        return { status: failed.state === "dead-letter" ? "dead-letter" : "retry", job: failed }
      } catch (leaseError) {
        const lost = normalizeFailure(leaseError)
        return { status: "lease-lost", job: { ...leased, leaseToken: null }, failure: { code: lost.code, detail: `${failure.code}: ${failure.detail}; ${lost.detail}` } }
      }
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

type HeartbeatControl = {
  failure: Promise<never>
  stop: () => Promise<void>
}

function beginLeaseHeartbeat(
  queue: ComputeQueuePort,
  jobId: string,
  workerId: string,
  leaseToken: string,
  intervalMs: number,
): HeartbeatControl {
  if (!queue.heartbeat) return { failure: new Promise<never>(() => undefined), stop: async () => undefined }
  let failure: unknown = null
  let stopped = false
  let running = false
  let inFlight = Promise.resolve()
  let rejectFailure!: (error: unknown) => void
  const failurePromise = new Promise<never>((_resolve, reject) => { rejectFailure = reject })
  // Promise.race installs a handler during every attempt. This defensive sink
  // also keeps a heartbeat rejected during final cleanup from becoming an
  // unhandled process-level rejection.
  void failurePromise.catch(() => undefined)
  const markFailure = (error: unknown) => {
    if (failure || stopped) return
    failure = error
    rejectFailure(error)
  }
  const pulse = () => {
    if (stopped || failure || running) return
    running = true
    const request = Promise.resolve().then(() => queue.heartbeat!(jobId, workerId, leaseToken))
    void request.catch(() => undefined)
    inFlight = raceDeadline(request, Math.min(intervalMs, 5_000), "Compute lease heartbeat did not settle before its control deadline.")
      .then(() => undefined, markFailure)
      .finally(() => { running = false })
  }
  pulse()
  const timer = setInterval(pulse, intervalMs)
  timer.unref?.()
  return {
    failure: failurePromise,
    stop: async () => {
      clearInterval(timer)
      await raceDeadline(inFlight, Math.min(intervalMs, 5_000), "Compute lease heartbeat cleanup did not settle.").catch(markFailure)
      stopped = true
      if (failure) throw failure
    },
  }
}

async function withTimeout<T>(
  timeoutMs: number,
  shutdownGraceMs: number,
  controlFailure: Promise<never>,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = null
  let timedOut = false
  const timeoutError = new FoundationError("worker-timeout", `Transformation exceeded its ${timeoutMs} ms timeout.`)
  const task = Promise.resolve().then(() => run(controller.signal))
  void task.catch(() => undefined)
  try {
    return await Promise.race([
      task,
      controlFailure,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          controller.abort()
          reject(timeoutError)
        }, timeoutMs)
      }),
    ])
  } catch (error) {
    controller.abort()
    await settleWithin(task, shutdownGraceMs)
    if (timedOut) throw timeoutError
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function settleWithin(task: Promise<unknown>, graceMs: number): Promise<void> {
  const settled = task.then(() => undefined, () => undefined)
  let handle: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      settled,
      new Promise<void>((resolve) => { handle = setTimeout(resolve, graceMs) }),
    ])
  } finally {
    if (handle) clearTimeout(handle)
  }
}

async function boundedTransition<T>(run: () => Awaitable<T>, timeoutMs: number, transition: string): Promise<T> {
  const task = Promise.resolve().then(run)
  void task.catch(() => undefined)
  return raceDeadline(
    task,
    timeoutMs,
    `Compute ${transition} did not settle before its control deadline; commit status is unknown.`,
    "worker-transition-timeout",
  )
}

async function raceDeadline<T>(task: Promise<T>, timeoutMs: number, message: string, code = "compute-lease"): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      task,
      new Promise<T>((_resolve, reject) => {
        handle = setTimeout(() => reject(new FoundationError(code, message, 409)), timeoutMs)
      }),
    ])
  } finally {
    if (handle) clearTimeout(handle)
  }
}

function boundedControlInterval(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1 || value > 60_000) {
    throw new FoundationError("worker-control", `Worker ${label} must be an integer from 1 through 60000 milliseconds.`)
  }
  return value
}

function normalizeFailure(error: unknown): { code: string; detail: string } {
  if (error instanceof FoundationError) return { code: error.code, detail: error.message }
  if (error instanceof Error) return { code: "worker-failed", detail: error.message }
  return { code: "worker-failed", detail: "The transformation failed with a non-error value." }
}
