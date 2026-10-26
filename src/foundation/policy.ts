import fs from "node:fs"

import type { PolicyOwner } from "./types"

export function loadPolicyOwner(file: string): PolicyOwner | null {
  if (!file || !fs.existsSync(file)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object") return null
  const record = parsed as Record<string, unknown>
  if (
    typeof record.ownerPrincipalId !== "string" ||
    typeof record.policyGeneration !== "number" ||
    typeof record.statement !== "string"
  ) {
    return null
  }
  return {
    ownerPrincipalId: record.ownerPrincipalId,
    policyGeneration: record.policyGeneration,
    statement: record.statement,
    source: file,
  }
}
