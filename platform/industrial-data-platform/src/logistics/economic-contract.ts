import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type EconomicSupport = { observedAt: string | null; receivedAt: string | null; validUntil: string | null; partial: boolean; conflictsWith: string[]; sourceObservationIds: string[] }
export type EconomicBase = { tenantId: string; operationId: string; asOf: string; inputObservationIds: string[]; support: EconomicSupport }
export type FiniteGame = { actors: { id: string; actions: string[] }[]; costs: (number | null)[][]; costUnit: "abstract-cost" | "CAD-cent" | "USD-cent"; minimumProbability: number; tolerance: number }
export type GameCandidate = { solverId: string; status: "CONVERGED" | "NONCONVERGED" | "PARTIAL"; probabilities: number[][] }
export type FiniteGameRequest = EconomicBase & { contract: "simulation.finite-game.request.v1"; data: FiniteGame & { candidate: GameCandidate | null } }

/** Inspect descriptors before reading values. No accessors, hidden properties,
 * cycles, nonfinite values, executable hooks, credentials or unbounded trees. */
export function inspectEconomicJson(value: unknown): void {
  let nodes = 0
  const active = new Set<object>()
  const walk = (v: unknown, depth: number): void => {
    if (++nodes > 12_000 || depth > 20) invalid("structure budget exceeded")
    if (v === null || typeof v === "boolean") return
    if (typeof v === "number") { if (!Number.isFinite(v) || Math.abs(v) > 1e15) invalid("non-finite or unbounded number"); return }
    if (typeof v === "string") { if (v.length > 512 || /[\u0000-\u001f\u007f]/.test(v)) invalid("invalid text"); return }
    if (typeof v !== "object") invalid("JSON data required")
    if (active.has(v)) invalid("cyclic JSON")
    active.add(v)
    const array = Array.isArray(v), prototype = Object.getPrototypeOf(v)
    if (array ? prototype !== Array.prototype : ![Object.prototype, null].includes(prototype)) invalid("plain JSON required")
    const props = Object.getOwnPropertyDescriptors(v), keys = Reflect.ownKeys(v)
    if (array) {
      const length = props.length?.value
      if (!Number.isSafeInteger(length) || length > 4096 || keys.length !== length + 1) invalid("bounded dense array required")
      for (let i = 0; i < length; i++) { const d = props[String(i)]; if (!d || !("value" in d) || !d.enumerable) invalid("array data required"); walk(d.value, depth + 1) }
    } else for (const key of keys) {
      if (typeof key !== "string" || /^(?:__proto__|constructor|prototype)$/.test(key) || /password|secret|token|apikey|api_key|credential/i.test(key)) invalid("forbidden field")
      const d = props[key]!; if (!("value" in d) || !d.enumerable) invalid("data properties required")
      walk(d.value, depth + 1)
    }
    active.delete(v)
  }
  walk(value, 0)
  if (new TextEncoder().encode(canonical(value)).length > 60 * 1024) invalid("request byte budget exceeded")
}
export function object(v: unknown): Record<string, unknown> { if (!v || typeof v !== "object" || Array.isArray(v)) invalid("object required"); return v as Record<string, unknown> }
export function exact(v: Record<string, unknown>, keys: readonly string[]): void { if (Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) invalid("unknown or missing fields") }
export function list(v: unknown, min: number, max: number): unknown[] { if (!Array.isArray(v) || v.length < min || v.length > max) invalid("collection bound"); return v }
export function identity(v: unknown): string { if (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v)) invalid("invalid identity"); return v }
export function identities(v: unknown, min = 0, max = 512): string[] { const out = list(v, min, max).map(identity); unique(out); return out }
export function unique(v: readonly string[]): void { if (new Set(v).size !== v.length) invalid("duplicate identity") }
export function finite(v: unknown, lo: number, hi: number): number { if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) invalid("numeric bound"); return v }
export function integer(v: unknown, lo: number, hi: number): number { const n = finite(v, lo, hi); if (!Number.isSafeInteger(n)) invalid("integer required"); return n }
export function instant(v: unknown): string { if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString() !== v) invalid("canonical UTC instant required"); return v }

export function economicBase(value: unknown, contract: string): EconomicBase & { data: Record<string, unknown> } {
  inspectEconomicJson(value)
  const r = object(value); exact(r, ["contract", "tenantId", "operationId", "asOf", "inputObservationIds", "support", "data"])
  if (r.contract !== contract) invalid("wrong contract")
  const tenantId = identity(r.tenantId), operationId = identity(r.operationId), asOf = instant(r.asOf), inputObservationIds = identities(r.inputObservationIds, 1)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) invalid("tenant identity")
  const s = object(r.support); exact(s, ["observedAt", "receivedAt", "validUntil", "partial", "conflictsWith", "sourceObservationIds"])
  const time = (v: unknown) => v === null ? null : instant(v)
  if (typeof s.partial !== "boolean") invalid("explicit partiality required")
  const support: EconomicSupport = { observedAt: time(s.observedAt), receivedAt: time(s.receivedAt), validUntil: time(s.validUntil), partial: s.partial,
    conflictsWith: identities(s.conflictsWith, 0, 64), sourceObservationIds: identities(s.sourceObservationIds, 1, 448) }
  if (support.observedAt && support.receivedAt && support.observedAt > support.receivedAt) invalid("observation follows receipt")
  const refs = new Set([...support.sourceObservationIds, ...support.conflictsWith])
  if (refs.size !== inputObservationIds.length || inputObservationIds.some(id => !refs.has(id))) invalid("exact source union required")
  return { tenantId, operationId, asOf, inputObservationIds, support, data: object(r.data) }
}
export function supportHolds(base: EconomicBase): string[] {
  const s = base.support, holds: string[] = []
  if (!s.observedAt || !s.receivedAt) holds.push("SUPPORT_TIME_UNKNOWN")
  if (s.observedAt && s.observedAt > base.asOf || s.receivedAt && s.receivedAt > base.asOf) holds.push("SUPPORT_AFTER_AS_OF")
  if (!s.validUntil) holds.push("SUPPORT_VALIDITY_UNKNOWN")
  else if (s.validUntil <= base.asOf) holds.push("SUPPORT_EXPIRED")
  if (s.conflictsWith.length) holds.push("UNRESOLVED_SUPPORT_CONFLICT")
  return holds
}
export function parseGame(data: Record<string, unknown>, withCandidate = true): FiniteGame {
  exact(data, ["actors", "costs", "costUnit", "minimumProbability", "tolerance", ...(withCandidate ? ["candidate"] : [])])
  const actors = list(data.actors, 2, 4).map(v => { const a = object(v); exact(a, ["id", "actions"]); return { id: identity(a.id), actions: identities(a.actions, 2, 4) } })
  unique(actors.map(a => a.id))
  const cells = actors.reduce((n, a) => n * a.actions.length, 1)
  if (cells > 256) invalid("tensor cell budget exceeded")
  const costs = list(data.costs, actors.length, actors.length).map(v => list(v, cells, cells).map(c => c === null ? null : finite(c, -1e6, 1e6)))
  if (!["abstract-cost", "CAD-cent", "USD-cent"].includes(String(data.costUnit))) invalid("declared cost unit required")
  if (data.costUnit !== "abstract-cost" && costs.some(t => t.some(c => c !== null && !Number.isSafeInteger(c)))) invalid("currency costs require integer minor units")
  const minimumProbability = finite(data.minimumProbability, 0, 1), tolerance = finite(data.tolerance, 1e-12, 1e-6)
  if (actors.some(a => minimumProbability * a.actions.length > 1)) invalid("minimum probability is infeasible")
  return { actors, costs, costUnit: data.costUnit as FiniteGame["costUnit"], minimumProbability, tolerance }
}
export function economicReceipt<T extends object>(contract: string, base: EconomicBase, input: unknown, result: T, partial: boolean, mode: "SIMULATED" | "RETAINED_CLAIM_ASSESSMENT" = "SIMULATED") {
  const body = { contract, tenantId: base.tenantId, operationId: base.operationId, asOf: base.asOf,
    inputDigest: `sha256:${hashCanonical(input)}`, sourceObservationIds: [...base.inputObservationIds].sort(), source: base.support,
    evidenceMode: mode, partial, standing: "UNADMITTED" as const, authoritative: false as const,
    sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const,
    empiricalBehaviorEstablished: false as const, result }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}
export function invalid(reason: string): never { throw new FoundationError("economic-scenario-invalid", `Invalid economic scenario: ${reason}.`) }
