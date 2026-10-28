import { randomUUID } from "node:crypto"
import fs from "node:fs"
import net from "node:net"

import { canonical, FoundationError, hashCanonical, isFoundationError } from "../foundation/canonical"
import { executeNodeTransformationIsolated, type TransformationOutput } from "./node-kernel-process"
import { executeTransformation, validateTransformationResult } from "./runtime-handlers"
import { parseStrictJson } from "./strict-json"
import { transformationKey, type RegisteredTransformation, type RuntimeKind } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"

const REQUEST_CONTRACT = "pilot.kernel-executor.request.v1" as const
const RESPONSE_CONTRACT = "pilot.kernel-executor.response.v1" as const
const MAX_REQUEST_BYTES = 16 * 1024 * 1024
const MAX_RESPONSE_BYTES = 9 * 1024 * 1024
const MAX_ERROR_BYTES = 4096

type KernelRequest = {
  contract: typeof REQUEST_CONTRACT
  requestId: string
  runtime: RuntimeKind
  job: ComputeJob
  spec: RegisteredTransformation
}

type KernelResponse = {
  contract: typeof RESPONSE_CONTRACT
  requestId: string
  ok: true
  output: TransformationOutput
} | {
  contract: typeof RESPONSE_CONTRACT
  requestId: string
  ok: false
  error: { code: string; detail: string }
}

export type KernelExecutorServer = {
  close: () => Promise<void>
  socketPath: string
}

export type KernelExecutorIdentity = {
  socketUid: number
  socketGid: number
  runtimeUid: number
  runtimeGid: number
}

/**
 * Invokes the credential-free executor through a dedicated Unix-domain
 * capability. The job is already lease-token-free at this boundary. No
 * database URL, object credential, encryption key, or network endpoint is
 * serialized into the request.
 */
export async function executeTransformationViaKernelExecutor(
  job: ComputeJob,
  spec: RegisteredTransformation,
  signal: AbortSignal,
  socketPath = process.env.PILOT_KERNEL_SOCKET,
): Promise<TransformationOutput> {
  if (!socketPath) throw new FoundationError("kernel-executor", "PILOT_KERNEL_SOCKET is required for isolated execution.", 503)
  if (job.leaseToken != null) throw new FoundationError("compute-lease", "A kernel executor cannot receive a lease fencing token.", 409)
  if (spec.network !== "none") throw new FoundationError("kernel-network", "The isolated executor accepts only network-none transformations.", 409)
  const request: KernelRequest = { contract: REQUEST_CONTRACT, requestId: randomUUID(), runtime: spec.runtime, job, spec }
  const encoded = Buffer.from(`${canonical(request)}\n`, "utf8")
  if (encoded.length > MAX_REQUEST_BYTES) throw new FoundationError("worker-input-limit", "The kernel RPC request exceeded 16 MiB.", 413)

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: socketPath })
    const chunks: Buffer[] = []
    let bytes = 0
    let settled = false
    let connected = false
    const hardTimer = setTimeout(() => finish(new FoundationError("worker-timeout", "The kernel executor exceeded its bounded RPC deadline.")), spec.resources.timeoutMs + 1_000)
    hardTimer.unref?.()

    const finish = (error: unknown, output?: TransformationOutput) => {
      if (settled) return
      settled = true
      clearTimeout(hardTimer)
      signal.removeEventListener("abort", abort)
      socket.destroy()
      if (error) reject(error)
      else resolve(output!)
    }
    const abort = () => finish(new FoundationError("worker-aborted", "The kernel executor request was cancelled."))
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) return abort()

    socket.once("connect", () => {
      connected = true
      socket.write(encoded)
    })
    socket.on("data", (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > MAX_RESPONSE_BYTES) return finish(new FoundationError("worker-output-limit", "The kernel RPC response exceeded 9 MiB."))
      chunks.push(chunk)
    })
    socket.once("error", (error) => finish(new FoundationError("kernel-executor", `Kernel executor connection failed: ${boundedDetail(error)}.`, 503)))
    socket.once("end", () => {
      if (settled) return
      try {
        const response = parseResponse(Buffer.concat(chunks), request.requestId)
        if (!response.ok) return finish(new FoundationError(response.error.code, response.error.detail))
        finish(null, validateTransformationResult(job, spec, response.output))
      } catch (error) {
        finish(error)
      }
    })
    socket.once("close", () => {
      if (!settled && !connected) finish(new FoundationError("kernel-executor", "The kernel executor socket closed before connection.", 503))
      else if (!settled) finish(new FoundationError("kernel-executor", "The kernel executor closed without a complete response.", 503))
    })
  })
}

export async function startKernelExecutor(input: {
  socketPath: string
  runtime: RuntimeKind
  specs: readonly RegisteredTransformation[]
  execute?: (job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal) => Promise<TransformationOutput>
  identity?: KernelExecutorIdentity
  onContainmentFailure?: () => void
}): Promise<KernelExecutorServer> {
  if (!input.socketPath) throw new FoundationError("kernel-executor", "A kernel executor socket path is required.")
  if (input.identity) validateExecutorIdentity(input.identity)
  const specs = new Map<string, RegisteredTransformation>()
  for (const spec of input.specs) {
    if (spec.runtime !== input.runtime || spec.network !== "none" || !spec.productionReady || spec.imageDigest == null) {
      throw new FoundationError("kernel-executor", "Executor specifications must match one runtime, network-none policy, and immutable image.")
    }
    specs.set(transformationKey(spec.id, spec.version), structuredClone(spec))
  }
  if (specs.size === 0) throw new FoundationError("kernel-executor", "A kernel executor needs at least one bound transformation.")
  const prior = fs.lstatSync(input.socketPath, { throwIfNoEntry: false })
  if (prior && !prior.isSocket()) throw new FoundationError("kernel-executor", "The configured executor socket path is occupied by a non-socket entry.")
  fs.rmSync(input.socketPath, { force: true })
  let active = false
  let quarantined = false
  const execute = input.execute ?? defaultExecute
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    const respond = (response: KernelResponse) => socket.end(`${canonical(response)}\n`, () => socket.destroy())
    if (quarantined) {
      respond(failure("unknown", new FoundationError("worker-containment", "The executor is quarantined and requires restart.", 503)))
      return
    }
    if (active) {
      respond(failure("unknown", new FoundationError("kernel-busy", "The single-job kernel executor is busy.", 503)))
      return
    }
    active = true
    const controller = new AbortController()
    const chunks: Buffer[] = []
    let bytes = 0
    let handled = false
    let executing = false
    let released = false
    const release = () => {
      if (released) return
      released = true
      active = false
    }
    socket.setTimeout(5_000)
    socket.once("timeout", () => {
      if (handled) return
      handled = true
      controller.abort()
      respond(failure("unknown", new FoundationError("kernel-request-timeout", "The kernel RPC request did not arrive within five seconds.")))
      release()
    })
    socket.on("data", (chunk: Buffer) => {
      if (handled) {
        controller.abort()
        socket.destroy()
        return
      }
      bytes += chunk.length
      if (bytes > MAX_REQUEST_BYTES) {
        handled = true
        controller.abort()
        respond(failure("unknown", new FoundationError("worker-input-limit", "The kernel RPC request exceeded 16 MiB.", 413)))
        release()
        return
      }
      chunks.push(chunk)
      const requestBytes = Buffer.concat(chunks)
      const newline = requestBytes.indexOf(0x0a)
      if (newline === -1) return
      if (newline !== requestBytes.length - 1) {
        handled = true
        respond(failure("unknown", new FoundationError("kernel-request", "The kernel RPC request must contain one bounded frame.")))
        release()
        return
      }
      void handleRequest(requestBytes)
    })
    socket.once("error", () => controller.abort())
    socket.once("close", () => {
      controller.abort()
      if (!executing) release()
    })
    socket.once("end", () => {
      if (handled) {
        controller.abort()
        socket.destroy()
        return
      }
      handled = true
      respond(failure("unknown", new FoundationError("kernel-request", "The kernel RPC request ended before one complete frame arrived.")))
      release()
    })

    const handleRequest = async (requestBytes: Buffer) => {
      if (handled) return
      handled = true
      executing = true
      socket.setTimeout(0)
      let requestId = "unknown"
      try {
        const request = parseRequest(requestBytes, input.runtime, specs)
        requestId = request.requestId
        const timer = setTimeout(() => controller.abort(), request.spec.resources.timeoutMs)
        timer.unref?.()
        try {
          const output = await execute(request.job, request.spec, controller.signal)
          if (controller.signal.aborted) throw new FoundationError("worker-timeout", `Transformation exceeded its ${request.spec.resources.timeoutMs} ms executor timeout.`)
          respond(success(requestId, output))
        } finally {
          clearTimeout(timer)
        }
      } catch (error) {
        if (isFoundationError(error) && error.code === "worker-containment") {
          quarantined = true
          // Reusing this PID namespace after lost descendant custody is unsafe.
          // The production daemon exits via its callback so init/container
          // teardown kills the namespace; library callers remain fail-closed.
          queueMicrotask(() => input.onContainmentFailure?.())
        }
        respond(failure(requestId, error))
      } finally {
        executing = false
        release()
      }
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(input.socketPath, () => {
      server.off("error", reject)
      try {
        fs.chmodSync(input.socketPath, 0o600)
        if (input.identity) {
          fs.chownSync(input.socketPath, input.identity.socketUid, input.identity.socketGid)
          dropExecutorPrivileges(input.identity)
        }
        resolve()
      } catch (error) {
        server.close(() => reject(error))
      }
    })
  })
  return {
    socketPath: input.socketPath,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => {
      if (!input.identity) fs.rmSync(input.socketPath, { force: true })
      if (error) reject(error)
      else resolve()
    })),
  }
}

function validateExecutorIdentity(identity: KernelExecutorIdentity): void {
  for (const [name, value] of Object.entries(identity)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
      throw new FoundationError("kernel-identity", `Kernel executor ${name} must be a positive system identity.`)
    }
  }
  if (identity.socketUid === identity.runtimeUid) {
    throw new FoundationError("kernel-identity", "The kernel runtime UID must differ from the supervisor socket UID.")
  }
}

function dropExecutorPrivileges(identity: KernelExecutorIdentity): void {
  if (typeof process.getuid !== "function" || typeof process.setuid !== "function" || typeof process.setgid !== "function"
    || typeof process.setgroups !== "function" || process.getuid() !== 0) {
    throw new FoundationError("kernel-identity", "The executor must start as root only long enough to establish and separate its socket identity.")
  }
  process.setgroups([])
  process.setgid(identity.runtimeGid)
  process.setuid(identity.runtimeUid)
  if (process.getuid() !== identity.runtimeUid || process.getgid?.() !== identity.runtimeGid) {
    throw new FoundationError("kernel-identity", "The executor did not irreversibly enter its unprivileged runtime identity.")
  }
}

export function assertKernelExecutorIsolation(input: {
  environment: Readonly<Record<string, string | undefined>>
  networkInterfaces: readonly string[]
  secretEntries: readonly string[]
}): void {
  const forbidden = /(?:^|_)(?:DATABASE|PASSWORD|PASSWD|TOKEN|API_KEY|ACCESS_KEY|SECRET(?:_KEY)?|PRIVATE_KEY|ENCRYPTION_KEY|CREDENTIALS?|OIDC)(?:_|$)/i
  const exposed = Object.keys(input.environment).filter((name) => forbidden.test(name))
  if (exposed.length > 0) throw new FoundationError("kernel-isolation", `Kernel executor environment exposes forbidden capabilities: ${exposed.sort().join(", ")}.`)
  const interfaces = [...new Set(input.networkInterfaces)].filter(Boolean).sort()
  if (interfaces.length !== 1 || interfaces[0] !== "lo") throw new FoundationError("kernel-isolation", `Kernel executor must expose exactly the loopback interface; found: ${interfaces.join(", ") || "none"}.`)
  if (input.secretEntries.length > 0) throw new FoundationError("kernel-isolation", "Kernel executor has mounted runtime secrets.")
}

async function defaultExecute(job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal): Promise<TransformationOutput> {
  return spec.runtime === "node"
    ? executeNodeTransformationIsolated(job, spec, signal)
    : executeTransformation(job, spec, signal)
}

function parseRequest(bytes: Buffer, runtime: RuntimeKind, allowed: ReadonlyMap<string, RegisteredTransformation>): KernelRequest {
  const value = decodeOne(bytes, MAX_REQUEST_BYTES, "request")
  if (!plain(value) || !exactKeys(value, new Set(["contract", "requestId", "runtime", "job", "spec"]))
    || value.contract !== REQUEST_CONTRACT || value.runtime !== runtime || !uuid(value.requestId) || !plain(value.job) || !plain(value.spec)) {
    throw new FoundationError("kernel-request", "The kernel executor request has an invalid envelope.")
  }
  const job = value.job as unknown as ComputeJob
  const spec = value.spec as unknown as RegisteredTransformation
  const expected = allowed.get(transformationKey(spec.id, spec.version))
  if (!expected || hashCanonical(expected) !== hashCanonical(spec) || spec.runtime !== runtime || spec.network !== "none"
    || job.leaseToken != null || job.contractId !== spec.id || job.contractVersion !== spec.version) {
    throw new FoundationError("kernel-request", "The kernel request is not bound to its runtime, immutable specification, or lease-free job.", 409)
  }
  return structuredClone(value) as KernelRequest
}

function parseResponse(bytes: Buffer, requestId: string): KernelResponse {
  const value = decodeOne(bytes, MAX_RESPONSE_BYTES, "response")
  if (!plain(value) || value.contract !== RESPONSE_CONTRACT || value.requestId !== requestId || typeof value.ok !== "boolean") {
    throw new FoundationError("kernel-response", "The kernel executor response is not bound to this request.")
  }
  if (value.ok) {
    if (!exactKeys(value, new Set(["contract", "requestId", "ok", "output"]))) throw new FoundationError("kernel-response", "The kernel success response has an invalid shape.")
    return success(requestId, transformationOutput(value.output))
  }
  if (!exactKeys(value, new Set(["contract", "requestId", "ok", "error"])) || !plain(value.error)
    || !exactKeys(value.error, new Set(["code", "detail"])) || !bounded(value.error.code, 128) || !bounded(value.error.detail, MAX_ERROR_BYTES)) {
    throw new FoundationError("kernel-response", "The kernel failure response has an invalid shape.")
  }
  return { contract: RESPONSE_CONTRACT, requestId, ok: false, error: { code: value.error.code, detail: value.error.detail } }
}

function success(requestId: string, output: TransformationOutput): KernelResponse {
  return { contract: RESPONSE_CONTRACT, requestId, ok: true, output: transformationOutput(output) }
}

function failure(requestId: string, error: unknown): KernelResponse {
  const code = isFoundationError(error) ? error.code : "worker-failed"
  const detail = boundedDetail(error)
  return { contract: RESPONSE_CONTRACT, requestId, ok: false, error: { code: code.slice(0, 128), detail } }
}

function transformationOutput(value: unknown): TransformationOutput {
  if (!plain(value) || !exactKeys(value, new Set(["value", "observationIds", "artifactIds", ...(Object.hasOwn(value, "implementationEvidence") ? ["implementationEvidence"] : [])]))
    || !boundedIds(value.observationIds) || !boundedIds(value.artifactIds)) {
    throw new FoundationError("kernel-response", "The kernel transformation output has an invalid shape.")
  }
  if (value.implementationEvidence !== undefined && !plain(value.implementationEvidence)) throw new FoundationError("kernel-response", "Implementation evidence must be a bounded protocol object.")
  return { value: structuredClone(value.value), observationIds: [...value.observationIds], artifactIds: [...value.artifactIds],
    ...(value.implementationEvidence ? { implementationEvidence: structuredClone(value.implementationEvidence) as Record<string, unknown> } : {}) }
}

function decodeOne(bytes: Buffer, maximum: number, label: string): unknown {
  if (bytes.length < 2 || bytes.length > maximum || bytes.at(-1) !== 0x0a) throw new FoundationError(`kernel-${label}`, `The kernel ${label} is incomplete or outside its byte boundary.`)
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, -1))
  parseStrictJson(decoded)
  return JSON.parse(decoded) as unknown
}

function boundedIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100_000 && new Set(value).size === value.length
    && value.every((item) => typeof item === "string" && bounded(item, 256))
}

function bounded(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
}

function boundedDetail(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  return detail.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_ERROR_BYTES) || "Kernel execution failed."
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function exactKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}
