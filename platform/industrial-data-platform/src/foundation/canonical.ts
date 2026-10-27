import { createHash, randomBytes } from "node:crypto"

/**
 * Development-profile limits. Industrial retrieval is the incremental
 * projection, not a larger copy of these caps. Do not raise them to
 * imply production capacity.
 */
export const LIMITS = {
  listingBound: 10_000,
  exactScanMaxBytes: 1_048_576,
  projectionBatchRecords: 500,
  projectionBatchMaxBytes: 256 * 1024,
  intakeMaxBytes: 2_097_152,
} as const

export class FoundationError extends Error {
  readonly code: string
  readonly http: number

  constructor(code: string, message: string, http = 400) {
    super(message)
    this.name = "FoundationError"
    this.code = code
    this.http = http
  }
}

export function isFoundationError(error: unknown): error is FoundationError {
  if (error instanceof FoundationError) return true
  if (!error || typeof error !== "object") return false
  const record = error as { name?: unknown; code?: unknown; http?: unknown; message?: unknown }
  return record.name === "FoundationError" && typeof record.code === "string" && typeof record.http === "number" && typeof record.message === "string"
}

export const CANONICAL_POLICY = {
  version: "canonical.v1",
  keyOrder: "sorted-utf16",
  duplicates: "preserved-in-arrays",
  missing: "null-not-zero-and-not-omitted",
  numbers: "json-number-or-decimal-string-as-written",
  schemaVersion: "carried-by-the-caller",
} as const

export function canonical(value: unknown): string {
  if (value === undefined) {
    throw new FoundationError(
      "canonical-undefined",
      "Cannot canonicalize undefined.",
    )
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(",")}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort()
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonical(obj[key])}`)
    .join(",")}}`
}

export function sha256(bytes: Buffer | string): string {
  const data = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes
  return createHash("sha256").update(data).digest("hex")
}

export function hashCanonical(value: unknown): string {
  return sha256(canonical(value))
}

export type Clock = () => Date

export function systemClock(): Date {
  return new Date()
}

export function createIdFactory(seed = randomBytes(4).toString("hex")) {
  let n = 0
  return (prefix: string) => {
    n += 1
    return `${prefix}_${seed}_${n.toString(36)}`
  }
}

export function decimalMilli(value: string): number {
  const match = /^(\d+)\.(\d+)$/.exec(value)
  if (!match) {
    throw new FoundationError(
      "decimal",
      `Expected a decimal string such as 0.947, received ${value}.`,
    )
  }
  const frac = match[2].padEnd(3, "0").slice(0, 3)
  return Number(match[1]) * 1000 + Number(frac)
}

export function milliLabel(milli: number): string {
  const whole = Math.floor(milli / 1000)
  const frac = String(milli % 1000).padStart(3, "0")
  return `${whole}.${frac}`
}
