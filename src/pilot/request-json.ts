import { FoundationError } from "../foundation/canonical"
import { parseStrictJson } from "./strict-json"

export const PILOT_REQUEST_MAX_BYTES = 65_536

export function parsePilotRequestBytes(bytes: Uint8Array): Record<string, unknown> {
  if (bytes.byteLength === 0) throw new FoundationError("pilot-json", "The pilot request body is required.")
  if (bytes.byteLength > PILOT_REQUEST_MAX_BYTES) throw new FoundationError("pilot-json", "The pilot request exceeds 64 KiB.", 413)
  let source: string
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new FoundationError("pilot-json", "The pilot request must contain valid UTF-8.")
  }
  let parsed: unknown
  try {
    parsed = parseStrictJson(source)
  } catch (error) {
    const detail = error instanceof Error ? error.message : "invalid JSON"
    throw new FoundationError("pilot-json", `The pilot request is not unambiguous JSON: ${detail}`)
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new FoundationError("pilot-json", "The pilot request must be a JSON object.")
  }
  return parsed as Record<string, unknown>
}
