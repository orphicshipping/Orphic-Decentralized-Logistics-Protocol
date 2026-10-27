import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const PLAN_TRANSFORMATIONS = {
  "acquisition.plan-assess": { version: "acquisition.plan-assess.v1", entrypoint: "src/pilot/acquisition-plans.ts", inputSchema: "acquisition.plan-assess.request.v1", outputSchema: "acquisition.plan-assess.receipt.v1" },
  "acquisition.checkpoint-transition": { version: "acquisition.checkpoint-transition.v1", entrypoint: "src/pilot/acquisition-plans.ts", inputSchema: "acquisition.checkpoint-transition.request.v1", outputSchema: "acquisition.checkpoint-transition.receipt.v1" },
} as const
export type AcquisitionPlan = {
  planId: string; enabled: boolean; sourceEnabled: boolean; mode: "snapshot" | "incremental"; intervalSeconds: number | null
  source: { sourceId: string; adapterId: string; adapterVersion: string; configurationDigest: string; parameters: Record<string, unknown> }
  cursorPolicy: { kind: "none" | "opaque" | "source-revision-time"; parameterName: string | null; lookbackSeconds: number }
  sourceObservationIds: string[]
}
export type AcquisitionCheckpointCandidate = {
  contract: "acquisition.checkpoint-candidate.v1"; tenantId: string; planId: string; bindingDigest: string; sequence: number
  position: string | null; lastSucceededAt: string; previousCheckpointDigest: string | null; runId: string; runReceiptDigest: string
  retentionSupport: "UNVERIFIED_DECLARATION"; storageRetentionVerified: false; globalCheckpointHeadVerified: false
  standing: "UNADMITTED"; authoritative: false; sourceLinkage: "DECLARED_REFERENCES"; measurementSupportEstablished: false; executionAuthorized: false
  contentDigest: string
}
export type AcquisitionRunReceipt = {
  runId: string; planId: string; bindingDigest: string; baseCheckpointDigest: string | null
  startedAt: string; finishedAt: string; status: "ACQUIRED" | "DUPLICATE" | "FAILED" | "PARTIAL"
  complete: boolean; listingComplete: boolean; retention: "DECLARED_DURABLE" | "UNKNOWN"; retainedReceiptDigest: string | null
  previousPosition: string | null; nextPosition: string | null; positionRelation: "ADVANCE" | "UNCHANGED" | "UNKNOWN"
  items: { artifactId: string; versionId: string; rawDigest: string; retainedDigest: string | null; status: "ACQUIRED" | "DUPLICATE"; sourceObservationIds: string[] }[]
  sourceObservationIds: string[]; conflictsWith: string[]; contentDigest: string
}
export type AcquisitionPlanRequest = {
  contract: "acquisition.plan-assess.request.v1" | "acquisition.checkpoint-transition.request.v1"
  tenantId: string; assessmentId: string; now: string; inputObservationIds: string[]; plan: AcquisitionPlan
  priorCheckpoint: null | { value: AcquisitionCheckpointCandidate; expectedDigest: string; sourceObservationIds: string[] }
  run?: AcquisitionRunReceipt
}
const COMMON = ["contract", "tenantId", "assessmentId", "now", "inputObservationIds", "plan", "priorCheckpoint"]
const CANDIDATE_FIELDS = ["contract", "tenantId", "planId", "bindingDigest", "sequence", "position", "lastSucceededAt", "previousCheckpointDigest", "runId", "runReceiptDigest", "retentionSupport", "storageRetentionVerified", "globalCheckpointHeadVerified", "standing", "authoritative", "sourceLinkage", "measurementSupportEstablished", "executionAuthorized", "contentDigest"]
const RUN_FIELDS = ["runId", "planId", "bindingDigest", "baseCheckpointDigest", "startedAt", "finishedAt", "status", "complete", "listingComplete", "retention", "retainedReceiptDigest", "previousPosition", "nextPosition", "positionRelation", "items", "sourceObservationIds", "conflictsWith", "contentDigest"]
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/
const RESERVED_CURSOR_PARAMETERS = new Set(["tenantId", "standing", "admission", "authoritative", "executionAuthorized", "measurementSupportEstablished",
  "storageRetentionVerified", "globalCheckpointHeadVerified", "checkpointInstalled", "sourceRegistryVerified", "sourceLinkage",
  "id", "contract", "contractId", "contractVersion", "planId", "sourceId", "adapterId", "adapterVersion", "assessmentId", "operationId", "invocationId", "jobId",
  "inputObservationIds", "sourceObservationIds", "contentDigest", "inputDigest", "requestDigest", "resultDigest", "constructor", "prototype", "__proto__"])

/** Pure plan and transition assessment. A receipt never installs a scheduler or writes a checkpoint head. */
export function executeAcquisitionPlan(id: string, payload: unknown) {
  if (!Object.hasOwn(PLAN_TRANSFORMATIONS, id)) fail("contract", "Unknown acquisition plan operation.")
  inspect(payload)
  const request = object(payload), transition = id === "acquisition.checkpoint-transition"
  exact(request, transition ? [...COMMON, "run"] : COMMON)
  if (request.contract !== `${id}.request.v1`) fail("contract", "An acquisition operation requires its exact request schema.")
  const tenantId = identifier(request.tenantId), assessmentId = identifier(request.assessmentId), now = instant(request.now)
  validateTenantDeclarations(request, tenantId)
  const inputIds = sources(request.inputObservationIds), refs = new Set<string>()
  const plan = validatePlan(request.plan)
  plan.sourceObservationIds.forEach((ref) => refs.add(ref))
  const bindingDigest = acquisitionPlanBindingDigest(plan)
  const prior = checkpoint(request.priorCheckpoint, tenantId, plan, bindingDigest, now, refs)
  const reasons = [...(!plan.enabled ? ["plan-disabled"] : []), ...(!plan.sourceEnabled ? ["source-disabled"] : [])]
  const requestParameters = structuredClone(plan.source.parameters)
  let resumePosition = prior?.position ?? null
  if (plan.mode === "incremental" && resumePosition !== null) {
    if (plan.cursorPolicy.kind === "source-revision-time") resumePosition = timestamp(instant(resumePosition) - plan.cursorPolicy.lookbackSeconds * 1000)
    requestParameters[plan.cursorPolicy.parameterName!] = resumePosition
  }
  const nextDueAt = plan.intervalSeconds === null ? null : prior === null ? request.now as string : timestamp(instant(prior.lastSucceededAt) + plan.intervalSeconds * 1000)
  const due = reasons.length === 0 && plan.intervalSeconds !== null && (prior === null || now >= instant(nextDueAt))
  let result: Record<string, unknown>
  if (!transition) {
    result = {
      status: reasons.length ? "HELD" : plan.intervalSeconds === null ? "MANUAL_ONLY" : due ? "DUE" : "NOT_DUE", reasons,
      due, nextDueAt, intervalSeconds: plan.intervalSeconds, mode: plan.mode,
      request: { sourceId: plan.source.sourceId, adapterId: plan.source.adapterId, adapterVersion: plan.source.adapterVersion,
        requestedAt: request.now, parameters: requestParameters },
      resume: { priorPosition: prior?.position ?? null, requestedPosition: resumePosition, policy: structuredClone(plan.cursorPolicy),
        checkpointIsGlobalWatermark: false, lateArrivalCompletenessEstablished: false },
      priorCheckpointDigest: prior?.contentDigest ?? null, bindingDigest, sourceRegistryVerified: false,
    }
  } else {
    const run = validateRun(request.run, plan, prior, bindingDigest, now, refs)
    if (run.status !== "ACQUIRED" && run.status !== "DUPLICATE") reasons.push(`run-${run.status.toLowerCase()}`)
    if (!run.complete) reasons.push("run-incomplete")
    if (!run.listingComplete) reasons.push("source-listing-incomplete")
    if (run.retention !== "DECLARED_DURABLE" || run.retainedReceiptDigest === null || run.items.some((item) => item.retainedDigest === null)) reasons.push("durable-retention-support-unavailable")
    if (run.conflictsWith.length) reasons.push("conflicting-run-evidence")
    if (plan.mode === "incremental" && run.items.length > 0 && run.nextPosition === null) reasons.push("incremental-cursor-unavailable")
    if (plan.mode === "incremental" && run.nextPosition !== run.previousPosition && run.positionRelation !== "ADVANCE") reasons.push("adapter-cursor-progress-unestablished")
    if (plan.cursorPolicy.kind === "source-revision-time" && run.nextPosition !== null && instant(run.nextPosition) > instant(run.finishedAt)) reasons.push("source-revision-time-after-run-finish")
    let candidate: AcquisitionCheckpointCandidate | null = null
    if (!reasons.length) {
      const body = {
        contract: "acquisition.checkpoint-candidate.v1" as const, tenantId, planId: plan.planId, bindingDigest,
        sequence: (prior?.sequence ?? 0) + 1, position: plan.mode === "snapshot" ? null : run.nextPosition,
        lastSucceededAt: run.finishedAt, previousCheckpointDigest: prior?.contentDigest ?? null, runId: run.runId, runReceiptDigest: run.contentDigest,
        retentionSupport: "UNVERIFIED_DECLARATION" as const, storageRetentionVerified: false as const, globalCheckpointHeadVerified: false as const,
        standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const,
        measurementSupportEstablished: false as const, executionAuthorized: false as const,
      }
      candidate = { ...body, contentDigest: acquisitionCheckpointDigest(body) }
    }
    result = {
      status: candidate === null ? "HELD" : "CANDIDATE", reasons, priorCheckpointDigest: prior?.contentDigest ?? null,
      retainedPriorCheckpoint: prior === null ? null : structuredClone(prior), candidate,
      cursorAdvanced: candidate !== null && candidate.position !== (prior?.position ?? null), successfulPollRecorded: candidate !== null,
      emptyRun: run.items.length === 0, runStatus: run.status, runReceiptDigest: run.contentDigest, itemCount: run.items.length,
      storageRetentionVerified: false, retentionSupport: "CALLER_DECLARED_NOT_VERIFIED", cursorOrderVerified: false,
      globalCheckpointHeadVerified: false, checkpointInstalled: false, scientificCompletenessEstablished: false,
    }
  }
  if (canonical(inputIds) !== canonical([...refs].sort())) fail("lineage", "Input observations must exactly equal the union of plan, prior-checkpoint, run, item and conflict references.")
  const receipt = {
    contract: `${id}.receipt.v1`, tenantId, assessmentId, inputDigest: digest(request), sourceObservationIds: inputIds, result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Plans and run/retention receipts are declared inputs. This pure method performs no network acquisition, source admission, storage verification, scheduling or checkpoint-head write.",
      "The candidate binds an exact prior digest and source/adapter/configuration/parameter/cursor policy. Concurrent candidates may fork; no global latest checkpoint or compare-and-swap transaction is inferred.",
      "Opaque positions are never parsed or lexically ordered. Source-revision-time handling is an explicitly selected source policy, not a global event-time or scientific-completeness watermark.",
      "Declared complete ACQUIRED/DUPLICATE runs with declared durable support can produce unadmitted candidates. Failed, partial, truncated, unsupported or conflicting runs preserve the prior checkpoint.",
      "A complete empty poll can record its successful poll time only with an unchanged position. Late-arrival lookback permits overlap and duplicate retention; it does not prove that all late records were found.",
    ],
  }
  return JSON.parse(canonical({ ...receipt, contentDigest: digest(receipt) })) as typeof receipt & { contentDigest: string }
}

/** Scheduling enablement/interval and source-claim IDs do not change the acquired stream's binding. */
export function acquisitionPlanBindingDigest(value: AcquisitionPlan | unknown): string {
  inspect(value)
  const plan = validatePlan(value)
  return digest({ planId: plan.planId, mode: plan.mode, source: plan.source, cursorPolicy: plan.cursorPolicy })
}
export function acquisitionRunReceiptDigest(value: unknown): string { return bodyDigest(value) }
export function acquisitionCheckpointDigest(value: unknown): string { return bodyDigest(value) }
export function acquisitionTransitionDigest(value: unknown): string { return bodyDigest(value, 256 * 1024) }
function bodyDigest(value: unknown, maxBytes = 58 * 1024): string {
  inspect(value, maxBytes, maxBytes > 58 * 1024 ? 16_384 : 4096, maxBytes > 58 * 1024 ? 40 : 32)
  const body = { ...object(value) }; delete body.contentDigest
  return digest(body)
}
function validatePlan(value: unknown): AcquisitionPlan {
  const plan = object(value)
  exact(plan, ["planId", "enabled", "sourceEnabled", "mode", "intervalSeconds", "source", "cursorPolicy", "sourceObservationIds"])
  identifier(plan.planId); bool(plan.enabled); bool(plan.sourceEnabled)
  if (plan.mode !== "snapshot" && plan.mode !== "incremental") fail("plan", "A plan mode must be snapshot or incremental.")
  if (plan.intervalSeconds !== null) integer(plan.intervalSeconds, 1, 31_536_000)
  const source = object(plan.source)
  exact(source, ["sourceId", "adapterId", "adapterVersion", "configurationDigest", "parameters"])
  identifier(source.sourceId); identifier(source.adapterId); identifier(source.adapterVersion); checksum(source.configurationDigest); object(source.parameters)
  const policy = object(plan.cursorPolicy)
  exact(policy, ["kind", "parameterName", "lookbackSeconds"])
  integer(policy.lookbackSeconds, 0, 31_536_000)
  if (!["none", "opaque", "source-revision-time"].includes(String(policy.kind))) fail("policy", "Unsupported source-specific cursor policy.")
  if (plan.mode === "snapshot") {
    if (policy.kind !== "none" || policy.parameterName !== null || policy.lookbackSeconds !== 0) fail("policy", "Snapshots cannot inject an incremental cursor or lookback.")
  } else {
    if (policy.kind === "none" || typeof policy.parameterName !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(policy.parameterName)
      || RESERVED_CURSOR_PARAMETERS.has(policy.parameterName)) fail("policy", "Incremental mode requires an explicit safe adapter cursor parameter.")
    if (Object.hasOwn(object(source.parameters), policy.parameterName)) fail("policy", "Base source parameters cannot override the separately bound resume cursor.")
    if (policy.kind === "opaque" && policy.lookbackSeconds !== 0) fail("policy", "Opaque cursor lookback cannot be inferred from seconds.")
  }
  sources(plan.sourceObservationIds)
  return plan as unknown as AcquisitionPlan
}
function checkpoint(value: unknown, tenantId: string, plan: AcquisitionPlan, binding: string, now: number, refs: Set<string>): AcquisitionCheckpointCandidate | null {
  if (value === null) return null
  const prior = object(value); exact(prior, ["value", "expectedDigest", "sourceObservationIds"])
  sources(prior.sourceObservationIds).forEach((ref) => refs.add(ref)); checksum(prior.expectedDigest)
  const c = object(prior.value); exact(c, CANDIDATE_FIELDS)
  checksum(c.contentDigest); checksum(c.bindingDigest); checksum(c.runReceiptDigest); identifier(c.runId)
  if (c.previousCheckpointDigest !== null) checksum(c.previousCheckpointDigest)
  const sequence = integer(c.sequence, 1, 1_000_000_000), completed = instant(c.lastSucceededAt)
  cursor(c.position)
  if (c.contract !== "acquisition.checkpoint-candidate.v1" || c.tenantId !== tenantId || c.planId !== plan.planId || c.bindingDigest !== binding
    || c.contentDigest !== prior.expectedDigest || c.contentDigest !== acquisitionCheckpointDigest(c)
    || c.retentionSupport !== "UNVERIFIED_DECLARATION" || c.storageRetentionVerified !== false || c.globalCheckpointHeadVerified !== false
    || c.standing !== "UNADMITTED" || c.authoritative !== false || c.sourceLinkage !== "DECLARED_REFERENCES" || c.measurementSupportEstablished !== false || c.executionAuthorized !== false) fail("prior", "Prior checkpoint, expected digest, tenant, plan, source configuration or authority binding differs.")
  if (completed > now || sequence >= 1_000_000_000 || (sequence === 1 && c.previousCheckpointDigest !== null) || (sequence > 1 && c.previousCheckpointDigest === null)) fail("prior", "Prior checkpoint time or predecessor sequence is inconsistent.")
  if (plan.mode === "snapshot" && c.position !== null) fail("prior", "A snapshot checkpoint must have no cursor.")
  if (plan.cursorPolicy.kind === "source-revision-time" && c.position !== null && instant(c.position) > completed) fail("prior", "A prior source-revision cursor cannot follow its declared successful run time.")
  return structuredClone(c) as unknown as AcquisitionCheckpointCandidate
}
function validateRun(value: unknown, plan: AcquisitionPlan, prior: AcquisitionCheckpointCandidate | null, binding: string, now: number, refs: Set<string>): AcquisitionRunReceipt {
  const run = object(value); exact(run, RUN_FIELDS)
  identifier(run.runId); identifier(run.planId); checksum(run.bindingDigest); checksum(run.contentDigest)
  if (run.baseCheckpointDigest !== null) checksum(run.baseCheckpointDigest)
  if (run.retainedReceiptDigest !== null) checksum(run.retainedReceiptDigest)
  if (run.planId !== plan.planId || run.bindingDigest !== binding || run.baseCheckpointDigest !== (prior?.contentDigest ?? null)
    || run.contentDigest !== acquisitionRunReceiptDigest(run)) fail("run", "Run receipt must bind the exact plan, source parameters, prior checkpoint and content.")
  const started = instant(run.startedAt), finished = instant(run.finishedAt)
  if (started > finished || finished > now || (prior && (started < instant(prior.lastSucceededAt) || finished <= instant(prior.lastSucceededAt) || run.runId === prior.runId))) fail("run", "Run time is stale, future or inconsistent with the declared predecessor.")
  if (!["ACQUIRED", "DUPLICATE", "FAILED", "PARTIAL"].includes(String(run.status))) fail("run", "Unsupported acquisition run status.")
  bool(run.complete); bool(run.listingComplete)
  if (run.retention !== "DECLARED_DURABLE" && run.retention !== "UNKNOWN") fail("run", "Retention support must explicitly remain a declaration or unknown.")
  cursor(run.previousPosition); cursor(run.nextPosition)
  if (run.previousPosition !== (prior?.position ?? null) || !["ADVANCE", "UNCHANGED", "UNKNOWN"].includes(String(run.positionRelation))) fail("run", "The run must start at the exact declared prior cursor.")
  if (run.previousPosition === run.nextPosition && run.positionRelation === "ADVANCE") fail("run", "An unchanged cursor cannot claim progress.")
  if (run.previousPosition !== run.nextPosition && run.positionRelation === "UNCHANGED") fail("run", "Different cursor positions cannot claim to be unchanged.")
  const seen = new Set<string>()
  for (const raw of array(run.items, 0, 128)) {
    const item = object(raw); exact(item, ["artifactId", "versionId", "rawDigest", "retainedDigest", "status", "sourceObservationIds"])
    const artifactId = identifier(item.artifactId), versionId = identifier(item.versionId), key = canonical([artifactId, versionId])
    if (seen.has(key)) fail("run", "Duplicate or conflicting artifact/version receipts cannot inflate run progress.")
    seen.add(key); checksum(item.rawDigest); if (item.retainedDigest !== null) checksum(item.retainedDigest)
    if (item.status !== "ACQUIRED" && item.status !== "DUPLICATE") fail("run", "Each retained item needs an acquired or duplicate outcome.")
    sources(item.sourceObservationIds).forEach((ref) => refs.add(ref))
    if (run.status === "DUPLICATE" && item.status !== "DUPLICATE") fail("run", "A duplicate run cannot claim newly acquired items.")
  }
  const items = run.items as AcquisitionRunReceipt["items"]
  if (!items.length && run.nextPosition !== run.previousPosition) fail("run", "An empty run cannot invent a new cursor position.")
  if (run.status === "ACQUIRED" && items.length > 0 && items.every((item) => item.status === "DUPLICATE")) fail("run", "An acquired nonempty run must include an acquired item; otherwise declare duplicate.")
  if (plan.mode === "snapshot" && (run.previousPosition !== null || run.nextPosition !== null)) fail("run", "Snapshot acquisition cannot advance an incremental cursor.")
  if (plan.cursorPolicy.kind === "source-revision-time") {
    const previous = run.previousPosition === null ? null : instant(run.previousPosition), next = run.nextPosition === null ? null : instant(run.nextPosition)
    if (previous !== null && next !== null && next < previous) fail("run", "A source-revision cursor cannot regress; lookback affects the query only.")
  }
  sources(run.sourceObservationIds).forEach((ref) => refs.add(ref)); sources(run.conflictsWith, true).forEach((ref) => refs.add(ref))
  return run as unknown as AcquisitionRunReceipt
}
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape", "Acquisition plans require plain JSON objects."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, fields: string[]) { if (Object.keys(value).length !== fields.length || fields.some((key) => !Object.hasOwn(value, key))) fail("shape", "Unexpected or missing acquisition plan field.") }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("identity", "Acquisition identities must be bounded tokens."); return value as string }
function checksum(value: unknown): void { if (typeof value !== "string" || !DIGEST.test(value)) fail("digest", "An acquisition binding requires a SHA-256 content digest.") }
function bool(value: unknown): void { if (typeof value !== "boolean") fail("shape", "Explicit acquisition booleans are required.") }
function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("bounds", "Acquisition count or interval exceeds its declared bounds."); return value as number }
function cursor(value: unknown): void { if (value !== null && (typeof value !== "string" || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value))) fail("cursor", "An opaque cursor must be null or a bounded non-control string.") }
function array(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("bounds", "Acquisition array exceeds its explicit bound."); return value as unknown[] }
function sources(value: unknown, empty = false): string[] { const refs = array(value, empty ? 0 : 1, 1000).map(identifier); if (new Set(refs).size !== refs.length) fail("lineage", "Acquisition references cannot repeat an observation identity."); return refs.sort() }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("time", "Acquisition time requires an explicit millisecond UTC instant."); const ms = Date.parse(value as string); if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) fail("time", "Invalid acquisition UTC calendar instant."); return ms }
function timestamp(ms: number): string { if (!Number.isSafeInteger(ms) || Math.abs(ms) > 8.64e15) fail("time", "Acquisition scheduling exceeds the supported UTC range."); const value = new Date(ms).toISOString(); instant(value); return value }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(code: string, message: string): never { throw new FoundationError(`acquisition-plan-${code}`, message, code === "bounds" ? 413 : 409) }
function validateTenantDeclarations(value: unknown, tenantId: string): void {
  if (!value || typeof value !== "object") return
  for (const [key, child] of Object.entries(value)) {
    if (key === "tenantId" && child !== tenantId) fail("tenant", "Nested acquisition tenant declarations must match the request tenant.")
    validateTenantDeclarations(child, tenantId)
  }
}
function inspect(value: unknown, maxBytes = 58 * 1024, maxNodes = 4096, maxDepth = 32): void {
  let nodes = 0; const ancestors = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++nodes > maxNodes || depth > maxDepth) fail("bounds", "Acquisition plan JSON exceeds its node or depth limit.")
    if (item === null || typeof item === "string" || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("shape", "Nonfinite acquisition data is refused."); return }
    if (!item || typeof item !== "object" || ancestors.has(item)) fail("shape", "Acquisition plans require acyclic finite JSON.")
    const fields = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(fields).some((field) => !Object.hasOwn(field, "value"))) fail("shape", "Acquisition accessors and symbols are refused.")
    if (Array.isArray(item)) {
      if (Object.getPrototypeOf(item) !== Array.prototype || Object.keys(item).length !== item.length || Object.keys(fields).length !== item.length + 1) fail("shape", "Acquisition arrays must be plain and dense.")
      for (let i = 0; i < item.length; i++) if (!Object.hasOwn(item, i)) fail("shape", "Acquisition arrays must be plain and dense.")
    }
    else { object(item); if (Object.keys(item).length !== Object.keys(fields).length) fail("shape", "Hidden acquisition fields are refused.") }
    ancestors.add(item)
    for (const [key, child] of Object.entries(item)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("shape", "Unsafe acquisition property.")
      if ((key === "authoritative" || key === "executionAuthorized" || key === "measurementSupportEstablished") && child !== false) fail("authority", "Acquisition calculations cannot establish authority or measurement support.")
      if ((key === "standing" || key === "admission") && child !== "UNADMITTED") fail("authority", "Acquisition candidates must remain unadmitted.")
      visit(child, depth + 1)
    }
    ancestors.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > maxBytes) fail("bounds", "Acquisition plan exceeds its bounded retained JSON profile.")
}
