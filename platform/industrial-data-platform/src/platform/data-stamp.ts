import { FoundationError } from "../foundation/canonical"

/**
 * Phenomenon time, result time, publication time, receipt time and ledger time stay separate.
 * A mirrored copy of one acquisition is not a second observation.
 */

export type StampRole = "phenomenon" | "result" | "publication" | "receipt" | "ledger"
export type TimeScaleName = "GPS" | "UTC" | "Galileo" | "TAI" | "unknown"

export type DataStamp = {
  role: StampRole
  value: string | null
  scale: TimeScaleName | null
  presence: "present" | "unknown"
}

export function dataStamp(input: {
  phenomenon?: { value: string; scale: TimeScaleName } | null
  result?: { value: string; scale: TimeScaleName } | null
  publication?: { value: string; scale: TimeScaleName } | null
  receipt?: { value: string; scale: TimeScaleName } | null
  ledger?: { value: string; scale: TimeScaleName } | null
}): DataStamp[] {
  return (["phenomenon", "result", "publication", "receipt", "ledger"] as const).map((role) => {
    const item = input[role]
    if (!item) return { role, value: null, scale: null, presence: "unknown" as const }
    return { role, value: item.value, scale: item.scale, presence: "present" as const }
  })
}

export function assertScaleKept(stamp: DataStamp, claimed: TimeScaleName) {
  if (stamp.presence !== "present" || stamp.scale !== claimed) {
    throw new FoundationError("time-scale", "A source time scale is not relabeled. GPS time is not UTC without a verified conversion.")
  }
}

export type Corroboration = {
  independent: boolean
  reason: string
}

export function corroborate(input: { sensorId: string; acquisitionId: string; distributors: string[] }): Corroboration {
  if (input.distributors.length > 1) {
    return {
      independent: false,
      reason: "Distributors of the same sensor acquisition are one primary record. A mirror is not independent confirmation.",
    }
  }
  return { independent: true, reason: "One distributor is recorded. Independence from another sensor is not claimed." }
}
