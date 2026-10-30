import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const INVESTIGATION_TRANSFORMATIONS = {
  "instrumentation.investigate": {
    version: "instrumentation.investigate.v1", entrypoint: "src/pilot/instrumentation-investigation.ts",
    inputSchema: "instrumentation.investigate.request.v1", outputSchema: "instrumentation.investigate.receipt.v1",
  },
} as const

export type InvestigationRequest = {
  contract: "instrumentation.investigate.request.v1"
  tenantId: string
  investigationId: string
  inputObservationIds: string[]
  steps: {
    id: string
    transformationId: string
    payload: Record<string, unknown>
    bindings: { fromStep: string; fromPath: string; toPath: string; interpretation: string }[]
  }[]
}

type Executor = (id: string, payload: unknown, tenantId: string) => unknown
type Declaration = { version: string; inputSchema: string; outputSchema: string }
export type InvestigationIncomplete = {
  contract: "instrumentation.investigate.incomplete.v1"
  status: "REFUSED"
  reason: "CHILD_CONTRACT_REFUSED"
  stepId: string
  transformationId: string
  transformationVersion: string
  resolvedInputDigest: string
  bindings: Record<string, unknown>[]
  remainingStepIds: string[]
}
type PreparedStep = {
  id: string; transformationId: string; spec: Declaration; sources: string[]
  payload: Record<string, unknown>
  bindings: { fromStep: string; fromPath: string; toPath: string; interpretation: string; from: string[]; to: string[] }[]
}
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const RESERVED = new Set(["__proto__", "prototype", "constructor", "tenantId", "contract", "inputObservationIds", "sourceObservationIds", "standing", "admission", "authoritative", "executionAuthorized", "measurementSupportEstablished", "sourceLinkage", "contentDigest", "inputDigest"])

/** A single bounded job of local calculations. It neither schedules jobs nor admits their results. */
export function executeInstrumentationInvestigation(
  input: unknown, tenantId: string, declarations: Readonly<Record<string, Declaration>>, execute: Executor,
): unknown {
  validateJson(input)
  const request = object(structuredClone(input))
  exact(request, ["contract", "tenantId", "investigationId", "inputObservationIds", "steps"])
  if (request.contract !== "instrumentation.investigate.request.v1" || request.tenantId !== tenantId
    || typeof request.investigationId !== "string" || !ID.test(request.investigationId)) fail("Invalid investigation identity or contract.")
  const sources = sourceIds(request.inputObservationIds)
  if (!Array.isArray(request.steps) || request.steps.length < 1 || request.steps.length > 8) fail("An investigation requires one to eight explicit local steps.")
  // Complete the static plan before invoking a kernel. Invalid later steps must
  // not consume compute or discard a valid prefix that should never have run.
  const prepared = preflight(request.steps, sources, tenantId, declarations)
  const retained = new Map<string, Record<string, unknown>>()
  const results: Record<string, unknown>[] = []
  let incomplete: InvestigationIncomplete | undefined
  for (const [index, step] of prepared.entries()) {
    const { spec, sources: stepSources } = step
    const payload = structuredClone(step.payload)
    const resolvedBindings: Record<string, unknown>[] = []
    for (const binding of step.bindings) {
      const { from, to, ...declaration } = binding
      const prior = retained.get(binding.fromStep)!
      const value = structuredClone(read(prior, from))
      const parent = read(payload, to.slice(0, -1))
      ;(parent as Record<string, unknown>)[to[to.length - 1]!] = value
      resolvedBindings.push({ ...declaration, valueDigest: digest(value), semanticCompatibilityEstablished: false })
    }
    validateJson(payload)
    let emitted: unknown
    try {
      emitted = execute(step.transformationId, payload, tenantId)
    } catch (error) {
      // Only a typed, reproducible local contract refusal can be a numerical
      // outcome. The existing supervisor recomputes this exact branch before
      // retaining it. Unexpected faults, cancellation and process death remain
      // failed execution attempts; they cannot be relabelled validated results.
      if (!(error instanceof FoundationError)) throw error
      incomplete = {
        contract: "instrumentation.investigate.incomplete.v1", status: "REFUSED", reason: "CHILD_CONTRACT_REFUSED",
        stepId: step.id, transformationId: step.transformationId, transformationVersion: spec.version,
        resolvedInputDigest: digest(payload), bindings: resolvedBindings,
        remainingStepIds: prepared.slice(index + 1).map((remaining) => remaining.id),
      }
      break
    }
    // A forged or malformed result is a trust-boundary failure, not a refusal
    // receipt. Preserve the original fail-closed behavior outside the catch.
    const output = object(emitted)
    if (output.contract !== spec.outputSchema || output.tenantId !== tenantId || output.standing !== "UNADMITTED"
      || output.authoritative !== false || output.executionAuthorized !== false
      || output.measurementSupportEstablished !== false || output.sourceLinkage !== "DECLARED_REFERENCES"
      || canonical(sourceIds(output.sourceObservationIds)) !== canonical(stepSources)) fail("An investigation step violated its result or authority contract.")
    const { contentDigest, ...body } = output
    if (contentDigest !== digest(body) || output.inputDigest !== digest(payload)) fail("A step must bind its exact resolved input and result content.")
    const detached = structuredClone(output)
    results.push({ id: step.id, transformationId: step.transformationId, transformationVersion: spec.version,
      resolvedInputDigest: digest(payload), bindings: resolvedBindings, output: detached })
    retained.set(step.id, detached)
  }
  const receipt = {
    contract: "instrumentation.investigate.receipt.v1", tenantId, investigationId: request.investigationId,
    inputDigest: digest(request), steps: results, sourceObservationIds: sources,
    ...(incomplete ? { incomplete } : {}),
    standing: "UNADMITTED", authoritative: false, executionAuthorized: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    semanticCompatibilityEstablished: false,
    limitations: ["Explicit numeric/data bindings do not establish physical, unit or model compatibility.",
      "Intermediate results remain derived artifacts; no step becomes an admitted observation.",
      "Replay is recomputation of this declared local composition, not independent algorithm verification."],
  }
  if (Buffer.byteLength(canonical(receipt)) > 1_048_576) fail("The bounded investigation result is too large.")
  return { ...receipt, contentDigest: digest(receipt) }
}

function preflight(steps: unknown[], sources: string[], tenantId: string, declarations: Readonly<Record<string, Declaration>>): PreparedStep[] {
  const priorSteps = new Map<string, string[]>()
  const used = new Set<string>()
  const prepared: PreparedStep[] = []
  for (const raw of steps) {
    const step = object(raw)
    exact(step, ["id", "transformationId", "payload", "bindings"])
    if (typeof step.id !== "string" || !ID.test(step.id) || priorSteps.has(step.id)
      || typeof step.transformationId !== "string" || step.transformationId === "instrumentation.investigate"
      || !Object.hasOwn(declarations, step.transformationId)) fail("Steps require unique identities and a registered nonrecursive local operation.")
    const spec = structuredClone(declarations[step.transformationId]!)
    const payload = structuredClone(object(step.payload))
    if (payload.tenantId !== tenantId || payload.contract !== spec.inputSchema) fail("Every step must declare the same tenant and the exact registered input schema.")
    const stepSources = sourceIds(payload.inputObservationIds)
    if (stepSources.some((id) => !sources.includes(id))) fail("Step lineage must be contained in the retained investigation source set.")
    stepSources.forEach((id) => used.add(id))
    if (!Array.isArray(step.bindings) || step.bindings.length > 16) fail("Step bindings must be an explicit bounded list.")
    const destinations: string[][] = []
    const bindings: PreparedStep["bindings"] = []
    for (const rawBinding of step.bindings) {
      const binding = object(rawBinding)
      exact(binding, ["fromStep", "fromPath", "toPath", "interpretation"])
      if (typeof binding.fromStep !== "string" || typeof binding.interpretation !== "string"
        || binding.interpretation.trim().length < 1 || binding.interpretation.length > 1024) fail("Bindings need an earlier step and an explicit interpretation.")
      const prior = priorSteps.get(binding.fromStep)
      if (!prior) fail("Bindings may reference only earlier steps; cycles and forward references are refused.")
      if (prior.some((id) => !stepSources.includes(id))) fail("A dependent step must retain every source identity of its upstream result.")
      const from = pointer(binding.fromPath)
      const to = pointer(binding.toPath)
      if (destinations.some((other) => prefix(other, to) || prefix(to, other))) fail("Bindings cannot overlap or overwrite each other.")
      destinations.push(to)
      // Require an existing destination. Schemas and authority fields cannot be created by a binding.
      read(payload, to)
      const parent = read(payload, to.slice(0, -1))
      if (!parent || typeof parent !== "object") fail("A binding destination must have an existing object or array parent.")
      bindings.push({ fromStep: binding.fromStep, fromPath: binding.fromPath as string, toPath: binding.toPath as string, interpretation: binding.interpretation, from, to })
    }
    prepared.push({ id: step.id, transformationId: step.transformationId, spec, sources: stepSources, payload, bindings })
    priorSteps.set(step.id, stepSources)
  }
  if (canonical([...used].sort()) !== canonical(sources)) fail("Every retained source must be used by a declared step; unrelated lineage is refused.")
  return prepared
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail("An investigation requires plain JSON objects.")
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or absent investigation field.")
}
function sourceIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 256 || value.some((id) => typeof id !== "string" || !ID.test(id)) || new Set(value).size !== value.length) fail("Source identities must be unique, nonempty and bounded.")
  return [...value].sort()
}
function pointer(value: unknown): string[] {
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("/")) fail("Bindings require bounded JSON pointers.")
  const parts = value.slice(1).split("/")
  if (parts.length > 16 || parts.some((part) => !/^[A-Za-z0-9_.:-]+$/.test(part) || RESERVED.has(part))) fail("Bindings cannot select identity, authority or unsafe property names.")
  return parts
}
function read(value: unknown, parts: string[]): unknown {
  let result = value
  for (const part of parts) {
    if (!result || typeof result !== "object" || !Object.hasOwn(result, part)) fail("A binding pointer does not select an existing own value.")
    if (Array.isArray(result) && !/^(0|[1-9][0-9]*)$/.test(part)) fail("Array pointers must use canonical indices.")
    result = (result as Record<string, unknown>)[part]
  }
  return result
}
function prefix(a: string[], b: string[]) { return a.length <= b.length && a.every((part, i) => part === b[i]) }
function digest(value: unknown) { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("instrumentation-investigation", message) }
function validateJson(value: unknown) {
  let nodes = 0
  const seen = new Set<object>()
  const visit = (node: unknown, depth: number) => {
    if (++nodes > 4096 || depth > 32) fail("Investigation exceeds retained JSON structural limits.")
    if (node === null || typeof node === "boolean" || typeof node === "string") return
    if (typeof node === "number") { if (!Number.isFinite(node)) fail("Nonfinite investigation numbers are refused."); return }
    if (!node || typeof node !== "object" || seen.has(node)) fail("Investigation must contain finite acyclic JSON.")
    if (!Array.isArray(node)) object(node)
    seen.add(node)
    for (const [key, child] of Object.entries(node)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe JSON property.")
      visit(child, depth + 1)
    }
    seen.delete(node)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Investigation exceeds the retained request byte limit.")
}
