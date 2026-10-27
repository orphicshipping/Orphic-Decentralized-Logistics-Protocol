import { FoundationError } from "../foundation/canonical"

/** Fixed request scope shared by the existing read controllers. JWT and resource
 * authorization remain with those controllers and their current owners. */
export const PILOT_READ_INTENTS = {
  "compute-status": { purpose: "compute-status", roles: ["pilot:compute-read"], required: ["jobId"], optional: ["include"] },
  "compute-result": { purpose: "compute-result-inspection", roles: ["pilot:compute-read"], required: ["jobId"], optional: ["include"] },
  twin: { purpose: "twin-inspection", roles: ["pilot:twin-read"], required: ["projectionId"], optional: [] },
  instruments: { purpose: "instrumentation-catalog-inspection", roles: ["pilot:compute-read"], required: [], optional: [] },
  state: { purpose: "temporal-state-inspection", roles: ["pilot:state-read"], required: ["entityId", "validAt", "knownAt"], optional: [] },
  review: { purpose: "review-action-status", roles: ["pilot:review"], required: ["actionDigest"], optional: [] },
  observation: { purpose: "observation-inspection", roles: ["pilot:observation-read"], required: ["observationId","observationDigest"], optional: [] },
} as const
export type PilotReadIntent = keyof typeof PILOT_READ_INTENTS
export const PILOT_READ_HEADERS = { "cache-control": "no-store", vary: "authorization, x-tenant-id, x-read-purpose" } as const
export const MCP_PROTOCOL_VERSION = "2025-06-18"
export const MAX_PILOT_READ_RESPONSE_BYTES = 6 * 1024 * 1024
// Reserve the bounded JSON-RPC ID, content annotation and fixed envelope.
export const MCP_READ_ENVELOPE_RESERVE_BYTES = 4096

export function requireReadTransferSize(payload: string, surface: string): void {
  const limit = MAX_PILOT_READ_RESPONSE_BYTES - (surface === "mcp" ? MCP_READ_ENVELOPE_RESERVE_BYTES : 0)
  if (Buffer.byteLength(payload) > limit) throw new FoundationError("read-size", "The retained read exceeds its bounded transfer size, including its protocol envelope.", 413)
}

export function exactReadQuery(request: Request, required: readonly string[], optional: readonly string[] = [], code = "read-query"): URLSearchParams {
  const query = new URL(request.url).searchParams, allowed = new Set([...required, ...optional])
  if ([...query.keys()].some(key => !allowed.has(key) || query.getAll(key).length !== 1)
    || required.some(key => query.getAll(key).length !== 1)) {
    throw new FoundationError(code, "The read requires its exact resource fields; duplicate, unknown or missing query fields are refused.")
  }
  return query
}

export function requireReadPurpose(request: Request, purpose: string): void {
  if (request.headers.get("x-read-purpose") !== purpose) throw new FoundationError("read-purpose", `The exact ${purpose} read purpose is required.`, 403)
}

export function requirePilotRead(request: Request, intent: PilotReadIntent): URLSearchParams {
  const policy = PILOT_READ_INTENTS[intent]
  requireReadPurpose(request, policy.purpose)
  return exactReadQuery(request, policy.required, policy.optional, intent === "state" ? "temporal-query" : "read-query")
}
