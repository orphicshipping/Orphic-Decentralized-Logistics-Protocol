import { FoundationError } from "../foundation/canonical"
import { parseStrictJson } from "./strict-json"

export const PILOT_REQUEST_MAX_BYTES = 65_536

/** Preserve HTTP codes while distinguishing malformed JSON from wrong shape. */
export class PilotRequestFormatError extends FoundationError {
  constructor(readonly reason: "syntax" | "shape", message: string) { super("pilot-json",message) }
}

export async function readPilotRequest(request: Request, maxBytes = PILOT_REQUEST_MAX_BYTES): Promise<Record<string, unknown>> {
  validateLimit(maxBytes)
  const declaredHeader = request.headers.get("content-length")
  if (declaredHeader != null) {
    const declared = Number(declaredHeader)
    if (!Number.isSafeInteger(declared) || declared < 0) throw new FoundationError("pilot-json", "The pilot request content length is invalid.")
    if (declared > maxBytes) throw new FoundationError("pilot-json", `The pilot request exceeds ${maxBytes / 1024} KiB.`, 413)
  }
  if (!request.body) throw new FoundationError("pilot-json", "The pilot request body is required.")
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new FoundationError("pilot-json", `The pilot request exceeds ${maxBytes / 1024} KiB.`, 413)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return parsePilotRequestBytes(bytes, maxBytes)
}

export function parsePilotRequestBytes(bytes: Uint8Array, maxBytes = PILOT_REQUEST_MAX_BYTES): Record<string, unknown> {
  validateLimit(maxBytes)
  if (bytes.byteLength === 0) throw new FoundationError("pilot-json", "The pilot request body is required.")
  if (bytes.byteLength > maxBytes) throw new FoundationError("pilot-json", `The pilot request exceeds ${maxBytes / 1024} KiB.`, 413)
  let source: string
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new PilotRequestFormatError("syntax", "The pilot request must contain valid UTF-8.")
  }
  let parsed: unknown
  try {
    parsed = parseStrictJson(source)
  } catch (error) {
    const detail = error instanceof Error ? error.message : "invalid JSON"
    throw new PilotRequestFormatError("syntax", `The pilot request is not unambiguous JSON: ${detail}`)
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PilotRequestFormatError("shape", "The pilot request must be a JSON object.")
  }
  return parsed as Record<string, unknown>
}

function validateLimit(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 128 * 1024) throw new FoundationError("pilot-json-limit", "The server request bound must be a positive integer no larger than 128 KiB.")
}
