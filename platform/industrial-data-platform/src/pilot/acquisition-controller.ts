import { constants } from "node:fs"
import { open } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { FoundationError } from "../foundation/canonical"
import { readBoundedBody } from "../platform/transport"
import { acquisitionExact, acquisitionId, acquisitionRetryDelay, prepareAcquisitionPage, type AcquisitionPageInput } from "./acquisition-control"
import type { AcquisitionRunView } from "./acquisition-broker"

export type AcquisitionControllerConfig = { api: string; tokenFile: string; tenantId: string; planId: string; syntheticSource: string; local: boolean; pollMs: number }
export class AcquisitionHttpError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfterSeconds: number | null) { super(`Acquisition HTTP boundary refused ${status} (${code}).`) }
}
export function loadAcquisitionControllerConfig(env: NodeJS.ProcessEnv = process.env): AcquisitionControllerConfig {
  const local = env.PILOT_LOCAL_REHEARSAL === "true"
  if (!local || env.PILOT_ACQUISITION_SYNTHETIC !== "true") throw new Error("Only the explicitly enabled local synthetic acquisition adapter is installed.")
  const api = endpoint(env.PILOT_ACQUISITION_API, local, "/api/pilot/acquisition", true)
  const syntheticSource = endpoint(env.PILOT_ACQUISITION_SYNTHETIC_URL, true, "/acquisition/pages")
  if (new URL(syntheticSource).protocol !== "http:" || new URL(syntheticSource).hostname !== "127.0.0.1") throw new Error("The synthetic source must be a numeric loopback HTTP fixture.")
  const tokenFile = env.PILOT_ACQUISITION_TOKEN_FILE
  if (!tokenFile || !tokenFile.startsWith("/") || tokenFile.includes("\0")) throw new Error("An absolute dedicated controller token-file path is required.")
  const tenantId = env.PILOT_TENANT_ID ?? ""
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) throw new Error("A bounded configured tenant is required.")
  const planId = acquisitionId(env.PILOT_ACQUISITION_PLAN_ID)
  const pollMs = Number(env.PILOT_ACQUISITION_POLL_MS ?? "1000")
  if (!Number.isSafeInteger(pollMs) || pollMs < 250 || pollMs > 30_000) throw new Error("Controller poll interval must be250..30000ms.")
  return { api, tokenFile, tenantId, planId, syntheticSource, local, pollMs }
}
function endpoint(value: string | undefined, local: boolean, pathname: string, privateLocalApi = false): string {
  if (!value || value.length > 2048) throw new Error("A fixed bounded acquisition endpoint is required.")
  const url = new URL(value)
  const localHttp = local && url.protocol === "http:" && (url.hostname === "127.0.0.1" || privateLocalApi && url.hostname === "app" && url.port === "4317")
  if (url.username || url.password || url.search || url.hash || url.pathname !== pathname || (url.protocol !== "https:" && !localHttp)) throw new Error("Acquisition endpoints require exact paths and HTTPS, or an explicitly local loopback/fixed private API endpoint.")
  return url.href
}
/** Reopen on every API request so rotation is observed without a restart.
 * Reject links, huge files and non-ASCII bearer material before any network. */
export async function readAcquisitionToken(file: string): Promise<string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size < 1 || info.size > 16 * 1024 || (info.mode & 0o022) !== 0) throw new Error("The acquisition token file is not a bounded non-writable regular secret file.")
    const buffer = Buffer.alloc(16 * 1024 + 1), read = await handle.read(buffer, 0, buffer.length, 0)
    if (read.bytesRead !== info.size || read.bytesRead > 16 * 1024) throw new Error("The acquisition token file changed or exceeded its bound.")
    const token = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, read.bytesRead)).trim()
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new Error("The controller requires a signed JWT secret file.")
    return token
  } finally { await handle.close() }
}
export async function callAcquisitionApi(config: Pick<AcquisitionControllerConfig,"api"|"tokenFile"|"tenantId">, value: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
  const token = await readAcquisitionToken(config.tokenFile)
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  const response = await fetch(config.api, { method: "POST", redirect: "error", signal: deadline,
    headers: { authorization: `Bearer ${token}`, "x-tenant-id": config.tenantId, "content-type": "application/json" }, body: JSON.stringify(value) })
  return parseBoundedResponse(response, deadline, 512 * 1024)
}
async function parseBoundedResponse(response: Response, signal: AbortSignal, maximum: number): Promise<Record<string, unknown>> {
  const declared = response.headers.get("content-length")
  if (declared !== null && (!/^[0-9]{1,10}$/.test(declared) || Number(declared) > maximum)) {
    void response.body?.cancel().catch(() => undefined)
    throw new FoundationError("acquisition-body-size", "The acquisition response exceeds its declared byte bound.", 413)
  }
  const jsonType = (response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")
  if (!response.ok) {
    const bytes = await readBoundedBody(response.body, "acquisition-controller", maximum, signal)
    let errorCode = "http-failed"
    if (jsonType) {
      try {
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
        if (value && typeof value === "object" && "error" in value && typeof value.error === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(value.error)) errorCode = value.error
      } catch { /* The HTTP error status remains authoritative for retry policy. */ }
    }
    const retry = response.headers.get("retry-after"), retryAfter = retry !== null && /^[0-9]{1,9}$/.test(retry) ? Math.min(30, Number(retry)) : null
    throw new AcquisitionHttpError(response.status, errorCode, retryAfter)
  }
  if (!jsonType) { void response.body?.cancel().catch(() => undefined); throw new FoundationError("acquisition-content-type", "Acquisition HTTP responses require JSON.", 409) }
  const bytes = await readBoundedBody(response.body, "acquisition-controller", maximum, signal)
  let value: unknown
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) }
  catch { throw new FoundationError("acquisition-response-format", "The acquisition response is not valid UTF-8 JSON.", 409) }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new FoundationError("acquisition-response", "Acquisition response must be a bounded JSON object.", 409)
  return value as Record<string, unknown>
}
export async function fetchSyntheticAcquisitionPage(config: AcquisitionControllerConfig, run: AcquisitionRunView, index: number, pageToken: string | null, signal: AbortSignal): Promise<AcquisitionPageInput> {
  const url = new URL(config.syntheticSource)
  url.searchParams.set("portfolio", String(run.control.plan.source.parameters.portfolio)); url.searchParams.set("page", String(index))
  if (pageToken !== null) url.searchParams.set("pageToken", pageToken)
  if (run.run.previousPosition !== null) url.searchParams.set("cursor", run.run.previousPosition)
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
  const response = await fetch(url, { redirect: "error", signal: deadline, headers: { accept: "application/json" } })
  const envelope = acquisitionExact(await parseBoundedResponse(response, deadline, 128 * 1024), ["contract", "page"])
  if (envelope.contract !== "orphic.synthetic-usgs-page.v1") throw new FoundationError("acquisition-source-schema", "The source returned an unknown page profile.", 409)
  const page = envelope.page as AcquisitionPageInput
  const prepared = prepareAcquisitionPage(config.tenantId, run.control, page)
  if (prepared.manifest.index !== index || prepared.manifest.requestToken !== pageToken) throw new FoundationError("acquisition-page-token", "The source page differs from its exact requested index/token.", 409)
  return page
}

type Dependencies = {
  call: (value: Record<string, unknown>, signal: AbortSignal) => Promise<Record<string, unknown>>
  fetchPage: (run: AcquisitionRunView, index: number, token: string | null, signal: AbortSignal) => Promise<AcquisitionPageInput>
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  progress: (state: string) => Promise<void>
}
export class AcquisitionController {
  private readonly dependencies: Dependencies
  constructor(readonly config: AcquisitionControllerConfig, dependencies: Partial<Dependencies> = {}) {
    this.dependencies = { progress: async () => {}, call: (value, signal) => callAcquisitionApi(config, value, signal), fetchPage: (run, index, token, signal) => fetchSyntheticAcquisitionPage(config, run, index, token, signal), sleep: async (ms, signal) => { await delay(ms, undefined, { signal }) }, ...dependencies }
  }
  async runOnce(signal: AbortSignal): Promise<{ state: string; reason?: string; runId?: string }> {
    signal.throwIfAborted()
    const base = { planId: this.config.planId }
    let run = await this.dependencies.call({ operation: "claim", ...base }, signal) as unknown as AcquisitionRunView
    if (!run.claimed) return { state: "idle", reason: run.reason }
    const lease = run.lease
    if (!lease) throw new Error("A claimed acquisition run did not contain a lease.")
    const input = { ...base, lease }
    try {
      // A finite operation bound complements independent database duration and
      // page/item/byte fences. Paused result polling never refetches a page.
      for (let step = 0; step < 700; step++) {
        signal.throwIfAborted()
        run = await this.dependencies.call({ operation: "heartbeat", ...input }, signal) as unknown as AcquisitionRunView
        await this.dependencies.progress("leased")
        const captured = run.pages.filter(page => page.stage === "CAPTURED").sort((a, b) => a.index - b.index)
        const verified = run.pages.filter(page => page.stage === "VERIFIED").sort((a, b) => a.index - b.index)
        const pending = captured.find(page => !verified.some(value => value.index === page.index))
        if (pending) {
          const result = await this.dependencies.call({ operation: "confirm", ...input, index: pending.index }, signal)
          if (result.pending) await this.dependencies.sleep(500, signal)
          continue
        }
        if (verified.length && verified.at(-1)!.body.manifest.nextPageToken === null) {
          const completed = await this.dependencies.call({ operation: "complete", ...input }, signal)
          returnedRunState(completed, lease.runId, ["succeeded"])
          return { state: "succeeded", runId: lease.runId }
        }
        if (captured.length >= run.control.bounds.maxPages) throw new FoundationError("acquisition-budget-exhausted", "The page budget ended before a complete listing.", 413)
        const pageToken = verified.at(-1)?.body.manifest.nextPageToken ?? null
        const page = await this.dependencies.fetchPage(run, captured.length, pageToken, signal)
        // Fence source disablement/revision after in-flight I/O and before any
        // retention/queue side effect. Broker checks again on page commit.
        await this.dependencies.call({ operation: "heartbeat", ...input }, signal)
        await this.dependencies.call({ operation: "page", ...input, page }, signal)
      }
      throw new FoundationError("acquisition-budget-exhausted", "The controller operation budget ended before a complete listing.", 413)
    } catch (error) {
      if (signal.aborted) throw error // The expired lease is recovered after restart.
      if (error instanceof AcquisitionHttpError && error.code === "acquisition-stale-lease") return { state: "fenced", runId: lease.runId }
      const status = error instanceof AcquisitionHttpError ? error.status : error instanceof FoundationError ? error.http : 503
      const retryable = status === 429 || status >= 500
      const errorCode = status === 413 ? "budget-exhausted" : status === 429 ? "rate-limited" : retryable ? "transport" : "source-invalid"
      let state: string
      try {
        const failed = await this.dependencies.call({ operation: "fail", ...input, errorCode, retryable, delayMs: acquisitionRetryDelay(lease.attempt, error instanceof AcquisitionHttpError ? error.retryAfterSeconds : null) }, signal)
        const durable = returnedRunState(failed, lease.runId, ["retry", "partial", "dead-letter", "cancelled"])
        state = durable === "dead-letter" ? "failed" : durable === "cancelled" ? "fenced" : durable
      } catch (failure) {
        if (!(failure instanceof AcquisitionHttpError) || failure.code !== "acquisition-stale-lease") throw failure
        state = "fenced"
      }
      return { state, runId: lease.runId, reason: error instanceof AcquisitionHttpError || error instanceof FoundationError ? error.code : "transport" }
    }
  }
}

function returnedRunState(value:Record<string,unknown>,runId:string,allowed:readonly string[]):string {
  const run=value.run
  if(!run||typeof run!=="object"||Array.isArray(run)||!("runId"in run)||run.runId!==runId||!("state"in run)||typeof run.state!=="string"||!allowed.includes(run.state)) throw new FoundationError("acquisition-run-contract","The broker reply does not establish the exact durable run outcome.",409)
  return run.state
}

// Reuse this bounded token-only transport; endpoint/scope policy remains with
// each fixed service loader and authenticated broker.
export { callAcquisitionApi as callPilotService, AcquisitionHttpError as PilotServiceHttpError, readAcquisitionToken as readPilotServiceToken }
