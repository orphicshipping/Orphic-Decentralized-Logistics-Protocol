import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { TransformationSpec } from "../scaling/contracts"
import { SCIENTIFIC_LEGACY_PROFILES } from "./legacy-profiles-scientific"
import { DOMAIN_LEGACY_PROFILES } from "./legacy-profiles-domain"
import { INFRASTRUCTURE_LEGACY_PROFILES } from "./legacy-profiles-infrastructure"
import type { LegacyMethodProfile } from "./legacy-profile-types"

/** Explicit reviewed entries only. A newly registered kernel does not become a
 * modern capability merely because it resembles another method. */
export const LEGACY_METHOD_PROFILES: readonly LegacyMethodProfile[] = Object.freeze([
  ...SCIENTIFIC_LEGACY_PROFILES, ...DOMAIN_LEGACY_PROFILES, ...INFRASTRUCTURE_LEGACY_PROFILES,
].map(p => Object.freeze({ ...p, limits: Object.freeze([...p.limits]),
  conventionPaths: Object.freeze([...p.conventionPaths]), referenceTests: Object.freeze([...p.referenceTests]) })))
const byId = new Map(LEGACY_METHOD_PROFILES.map(p => [p.id, p]))
if (byId.size !== LEGACY_METHOD_PROFILES.length) throw new Error("Duplicate legacy capability semantic profile.")

export type LegacyCapabilitySemantics = {
  scope: "PINNED_METHOD_CONVENTIONS"
  method: string
  profileDigest: string
  conventionsDigest: string
  effects: "ADVISORY_NO_EXTERNAL_ACTION"
}

export function legacyMethodProfile(id: string): (LegacyMethodProfile & { profileDigest: string }) | null {
  const profile = byId.get(id)
  return profile ? { ...profile, profileDigest: hashCanonical({ contract: "capability.method-conventions.v1", ...profile }) } : null
}

/** Source version/schema changes require a separately reviewed profile. */
export function assertLegacyProfileCompatible(spec: TransformationSpec): void {
  const p = legacyMethodProfile(spec.id)
  if (p && (spec.version !== p.version || spec.inputSchema !== p.inputSchema || spec.outputSchema !== p.outputSchema || spec.entrypoint !== p.entrypoint)) fail("A method convention profile cannot follow a changed version, schema or implementation owner.")
}

export function legacyCapabilityProfile(id: string) {
  const p = legacyMethodProfile(id)
  if (!p) return null
  return {
    submission: "PINNED_METHOD_CONVENTIONS_ONLY",
    semantics: { status: "EXPLICIT_METHOD_CONVENTION_PROFILE", units: p.units, coordinates: p.coordinates, time: p.time,
      profileContract: "capability.method-conventions.v1", profileDigest: p.profileDigest,
      inputSchema: p.inputSchema, outputSchema: p.outputSchema, conventionPaths: [...p.conventionPaths],
      referenceTests: [...p.referenceTests] },
    limits: [...p.limits, "This adapter preserves the existing kernel's declared conventions and validation; it does not establish source authenticity, measurement calibration, scientific independence, admission or physical authority."],
    uncertainty: p.uncertainty,
  } as const
}

/** Small command metadata binds the reviewed convention contract and only its
 * named fields in the separately retained immutable input. Arrays stay in the
 * retained artifact, never copied into the command envelope. */
export function legacyCapabilitySemantics(id: string, payload: Record<string, unknown>): LegacyCapabilitySemantics | null {
  const p = legacyMethodProfile(id)
  if (!p) return null
  inspect(payload)
  const values = p.conventionPaths.map(pointer => ({ pointer, selected: select(payload, pointer) }))
  return { scope: "PINNED_METHOD_CONVENTIONS", method: id, profileDigest: p.profileDigest,
    conventionsDigest: hashCanonical({ contract: "capability.method-convention-values.v1", values }), effects: "ADVISORY_NO_EXTERNAL_ACTION" }
}

export function parseLegacySemantics(value: Record<string, unknown>): LegacyCapabilitySemantics | null {
  if (value.scope !== "PINNED_METHOD_CONVENTIONS") return null
  const fields = ["scope", "method", "profileDigest", "conventionsDigest", "effects"]
  if (Object.keys(value).length !== fields.length || fields.some(f => !Object.hasOwn(value, f))
    || typeof value.method !== "string" || value.effects !== "ADVISORY_NO_EXTERNAL_ACTION"
    || typeof value.profileDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.profileDigest)
    || typeof value.conventionsDigest !== "string" || !/^[a-f0-9]{64}$/.test(value.conventionsDigest)) fail("Exact bounded method convention metadata is required.")
  const p = legacyMethodProfile(value.method)
  if (!p || value.profileDigest !== p.profileDigest) fail("Unknown or stale method convention profile.")
  return { ...value } as LegacyCapabilitySemantics
}

export function validateLegacyCapabilitySemantics(id: string, semantics: unknown, payload: Record<string, unknown>, tenantId: string): boolean {
  const p = legacyMethodProfile(id)
  if (!p) return false
  const expected = legacyCapabilitySemantics(id, payload)
  const catalogInput = ["cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal"].includes(id)
  const schemaLess = ["graph.retrieve-bounded", "graph.kernel-eligibility", "decision.settlement-capture"].includes(id)
  if (payload.tenantId !== tenantId || (!schemaLess && payload.contract !== (catalogInput ? "pilot.catalog-input.v1" : p.inputSchema))
    || canonical(semantics) !== canonical(expected)) fail("Retained input must match the selected method's exact schema, tenant and declared convention commitment.")
  return true
}

/** Preserve absent/null and wildcard order distinctly. Paths are literal
 * repository-owned JSON pointers; callers cannot submit selectors or hooks. */
function select(payload: unknown, pointer: string): unknown {
  if (!pointer.startsWith("/") || pointer.length > 256) fail("Invalid registered convention pointer.")
  const parts = pointer.slice(1).split("/").map(s => s.replace(/~1/g, "/").replace(/~0/g, "~"))
  const walk = (value: unknown, index: number): unknown => {
    if (index === parts.length) return { presence: "present", value }
    if (!value || typeof value !== "object") return { presence: "absent" }
    const key = parts[index]!
    if (key === "*") {
      if (Array.isArray(value)) return { collection: "array", values: value.map(v => walk(v, index + 1)) }
      return { collection: "object", values: Object.keys(value).sort().map(k => ({ key: k, value: walk((value as Record<string, unknown>)[k], index + 1) })) }
    }
    if (!Object.hasOwn(value, key)) return { presence: "absent" }
    return walk((value as Record<string, unknown>)[key], index + 1)
  }
  return walk(payload, 0)
}

function inspect(value: unknown): void {
  let nodes = 0
  const active = new Set<object>()
  const visit = (v: unknown, depth: number): void => {
    if (++nodes > 65_536 || depth > 64) fail("Method convention input exceeds its structural budget.")
    if (v === null || typeof v === "string" || typeof v === "boolean" || typeof v === "number" && Number.isFinite(v)) return
    if (!v || typeof v !== "object" || active.has(v)) fail("Method convention input must be acyclic finite JSON.")
    const array = Array.isArray(v), prototype = Object.getPrototypeOf(v)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) fail("Method convention input must be plain JSON.")
    const descriptors = Object.getOwnPropertyDescriptors(v), keys = Reflect.ownKeys(v)
    if (array && (keys.length !== v.length + 1 || v.length > 16_384)) fail("Method convention collections must be bounded and dense.")
    active.add(v)
    for (const key of keys) {
      if (array && key === "length") continue
      if (typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key)) fail("Unsafe convention field.")
      if (array && (!/^(?:0|[1-9][0-9]*)$/.test(key) || Number(key) >= v.length)) fail("Method convention arrays cannot contain named properties or holes.")
      const d = descriptors[key]!
      if (!("value" in d) || !d.enumerable) fail("Method convention input cannot execute accessors or hide properties.")
      visit(d.value, depth + 1)
    }
    active.delete(v)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 128 * 1024) fail("Method convention input exceeds the retained payload byte budget.")
}
function fail(message: string): never { throw new FoundationError("capability-semantics", message, 409) }
