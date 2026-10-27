import { FoundationError } from "../foundation/canonical"
import { parseStrictJson } from "./strict-json"

export const PILOT_REQUEST_MAX_BYTES = 65_536

export async function readPilotRequest(request: Request): Promise<Record<string, unknown>> {
  const declaredHeader = request.headers.get("content-length")
  if (declaredHeader != null) {
    const declared = Number(declaredHeader)
    if (!Number.isSafeInteger(declared) || declared < 0) throw new FoundationError("pilot-json", "The pilot request content length is invalid.")
    if (declared > PILOT_REQUEST_MAX_BYTES) throw new FoundationError("pilot-json", "The pilot request exceeds 64 KiB.", 413)
  }
  if (!request.body) throw new FoundationError("pilot-json", "The pilot request body is required.")
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > PILOT_REQUEST_MAX_BYTES) {
      await reader.cancel()
      throw new FoundationError("pilot-json", "The pilot request exceeds 64 KiB.", 413)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return parsePilotRequestBytes(bytes)
}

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
