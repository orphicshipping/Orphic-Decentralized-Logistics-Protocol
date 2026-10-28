import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const RESIN_SHIPMENT_TRANSFORMATIONS = {
  "logistics.resin-shipment-assessment": {
    version: "logistics.resin-shipment-assessment.v1", entrypoint: "src/logistics/resin-shipment.ts",
    inputSchema: "logistics.resin-shipment-assessment.request.v1", outputSchema: "logistics.resin-shipment-assessment.receipt.v1",
  },
} as const

export const RESIN_SIGNAL_KINDS = ["PORT_CONGESTION", "RAIL_DWELL", "VESSEL_RELIABILITY", "CARRIER_CAPACITY", "DOCUMENTATION_CUSTOMS", "HANDLING_WINDOW", "GRADE_AVAILABILITY"] as const
type SignalKind = typeof RESIN_SIGNAL_KINDS[number]
type Interval = { lower: number; upper: number }
type Evidence = {
  observedAt: string | null; receivedAt: string | null; validUntil: string | null
  partial: boolean; conflictsWith: string[]; sourceObservationIds: string[]
}
type ScenarioKind = "KEEP_PLAN" | "EXPEDITE_CRITICAL_LOT" | "REROUTE_GATEWAY" | "RESCHEDULE_BOOKING" | "ALTERNATIVE_GRADE"
export type ResinShipmentRequest = {
  contract: "logistics.resin-shipment-assessment.request.v1"; tenantId: string; assessmentId: string; asOf: string; inputObservationIds: string[]
  data: {
    shipment: {
      id: string; customerId: string; producerId: string; gradeId: string; specificationRevision: string
      totalMassG: number; criticalMassG: number; requiredByAt: string | null; stockCoverUntil: string | null
      handlingWindow: { required: boolean; untilAt: string | null }; support: Evidence
    }
    policy: { maxEvidenceAgeSeconds: number; maxForecastSeconds: number; requiredSignalKinds: SignalKind[] }
    signals: { id: string; kind: SignalKind; scopeId: string; state: "CONSTRAINT" | "CLEAR" | "UNKNOWN"; support: Evidence }[]
    scenarios: {
      id: string; kind: ScenarioKind; routeId: string; producerId: string; gradeId: string; specificationRevision: string; allocatedMassG: number
      baselineArrival: { earliestAt: string; latestAt: string } | null
      delayModel: "DECLARED_INCREMENTAL_SERIAL_STAGES"
      delayStages: { id: string; delaySeconds: Interval | null; signalIds: string[] }[]
      signalIds: string[]; support: Evidence
      capacity: ({ confirmedMassG: number | null } & Evidence) | null
      handling: ({ compatibility: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN" } & Evidence) | null
      materialApproval: ({ shipmentId: string; customerId: string; producerId: string; gradeId: string; specificationRevision: string } & Evidence) | null
      additionalCost: { currency: string; lowerMinor: number; upperMinor: number } | null
    }[]
  }
}

const EVIDENCE_KEYS = ["observedAt", "receivedAt", "validUntil", "partial", "conflictsWith", "sourceObservationIds"]
const YEAR = 31_536_000
const SCENARIO_KINDS = ["KEEP_PLAN", "EXPEDITE_CRITICAL_LOT", "REROUTE_GATEWAY", "RESCHEDULE_BOOKING", "ALTERNATIVE_GRADE"] as const

/** Conditional comparison of retained scenario claims. No acquisition, polling, notifications or external actions. */
export function assessResinShipment(payload: unknown) {
  inspectResinPlanningJson(payload)
  const input = object(payload)
  exact(input, ["contract", "tenantId", "assessmentId", "asOf", "inputObservationIds", "data"])
  if (input.contract !== "logistics.resin-shipment-assessment.request.v1") fail("Wrong resin shipment contract.")
  identity(input.tenantId); identity(input.assessmentId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(String(input.tenantId))) fail("Invalid tenant.")
  const asOf = instant(input.asOf), sources = ids(input.inputObservationIds)
  const data = object(input.data); exact(data, ["shipment", "policy", "signals", "scenarios"])
  const policy = object(data.policy); exact(policy, ["maxEvidenceAgeSeconds", "maxForecastSeconds", "requiredSignalKinds"])
  const age = integer(policy.maxEvidenceAgeSeconds, 0, YEAR), horizon = integer(policy.maxForecastSeconds, 0, YEAR)
  const required = list(policy.requiredSignalKinds, 1, RESIN_SIGNAL_KINDS.length).map(value => choice(value, RESIN_SIGNAL_KINDS))
  unique(required, "required signal kinds")
  const sourceUnion: string[] = []
  const knownConflicts = new Set<string>()
  const support = (value: unknown, extra: string[] = []) => {
    const v = object(value); exact(v, [...EVIDENCE_KEYS, ...extra])
    const observed = nullableInstant(v.observedAt), received = nullableInstant(v.receivedAt), until = nullableInstant(v.validUntil)
    if (typeof v.partial !== "boolean") fail("Explicit evidence partiality required.")
    const references = ids(v.sourceObservationIds), conflicts = ids(v.conflictsWith, true)
    sourceUnion.push(...references, ...conflicts)
    if (observed !== null && received !== null && observed <= received && received <= asOf) conflicts.forEach(id => knownConflicts.add(id))
    const reasons: string[] = []
    if (observed === null) reasons.push("OBSERVATION_TIME_UNKNOWN")
    if (received === null) reasons.push("RECEIPT_TIME_UNKNOWN")
    if (observed !== null && observed > asOf) reasons.push("OBSERVED_AFTER_AS_OF")
    if (received !== null && received > asOf) reasons.push("RECEIVED_AFTER_AS_OF")
    if (observed !== null && received !== null && observed > received) reasons.push("OBSERVATION_AFTER_RECEIPT")
    if (observed !== null && asOf - observed > age * 1000) reasons.push("EVIDENCE_STALE")
    if (until === null) reasons.push("SUPPORT_VALIDITY_UNKNOWN")
    else if (until <= asOf) reasons.push("SUPPORT_EXPIRED")
    if (v.partial) reasons.push("PARTIAL_SOURCE")
    if (conflicts.length) reasons.push("CONFLICTING_SOURCE")
    return { reasons, references, conflicts, until }
  }
  const shipment = object(data.shipment)
  exact(shipment, ["id", "customerId", "producerId", "gradeId", "specificationRevision", "totalMassG", "criticalMassG", "requiredByAt", "stockCoverUntil", "handlingWindow", "support"])
  for (const key of ["id", "customerId", "producerId", "gradeId", "specificationRevision"]) identity(shipment[key])
  const totalMass = integer(shipment.totalMassG, 1, 1e12), criticalMass = integer(shipment.criticalMassG, 1, totalMass)
  const deadline = nullableInstant(shipment.requiredByAt), stock = nullableInstant(shipment.stockCoverUntil)
  const handlingWindow = object(shipment.handlingWindow); exact(handlingWindow, ["required", "untilAt"])
  if (typeof handlingWindow.required !== "boolean") fail("Explicit handling-window applicability required.")
  const handlingDeadline = nullableInstant(handlingWindow.untilAt)
  if (!handlingWindow.required && handlingDeadline !== null) fail("An inapplicable handling window cannot declare a deadline.")
  const shipmentSupport = support(shipment.support)
  const signals = list(data.signals, 0, 64).map(value => {
    const v = object(value); exact(v, ["id", "kind", "scopeId", "state", "support"])
    const id = identity(v.id), kind = choice(v.kind, RESIN_SIGNAL_KINDS), scopeId = identity(v.scopeId)
    const state = choice(v.state, ["CONSTRAINT", "CLEAR", "UNKNOWN"] as const), evidence = support(v.support)
    const reasons = [...evidence.reasons, ...(state === "UNKNOWN" ? ["SIGNAL_STATE_UNKNOWN"] : [])]
    return { id, kind, scopeId, state, reasons, sourceObservationIds: evidence.references, conflictsWith: evidence.conflicts }
  })
  unique(signals.map(signal => signal.id), "signal IDs")
  // A known conflict taints both uses of the cited evidence, even if only one
  // party declares the conflict. This is not a statistical independence score.
  const scenarioInputs = list(data.scenarios, 1, 16).map(value => {
    const v = object(value)
    exact(v, ["id", "kind", "routeId", "producerId", "gradeId", "specificationRevision", "allocatedMassG", "baselineArrival", "delayModel", "delayStages", "signalIds", "support", "capacity", "handling", "materialApproval", "additionalCost"])
    const id = identity(v.id), kind = choice(v.kind, SCENARIO_KINDS)
    for (const key of ["routeId", "producerId", "gradeId", "specificationRevision"]) identity(v[key])
    const mass = integer(v.allocatedMassG, 1, totalMass), evidence = support(v.support)
    const signalIds = ids(v.signalIds, true)
    const referenced = signalIds.map(id => {
      const signal = signals.find(row => row.id === id)
      if (!signal) fail("Scenario references an unknown signal.")
      return signal
    })
    if (v.delayModel !== "DECLARED_INCREMENTAL_SERIAL_STAGES") fail("Unsupported delay aggregation model.")
    const stages = list(v.delayStages, 0, 16).map(value => {
      const stage = object(value); exact(stage, ["id", "delaySeconds", "signalIds"])
      const signalIds = ids(stage.signalIds)
      if (signalIds.some(id => !referenced.some(row => row.id === id))) fail("Delay stages must reference scenario signals.")
      return { id: identity(stage.id), delaySeconds: interval(stage.delaySeconds, YEAR), signalIds }
    })
    unique(stages.map(stage => stage.id), "delay stage IDs")
    unique(stages.flatMap(stage => stage.signalIds), "delay-stage signal use")
    let baseline: { earliest: number; latest: number } | null = null
    if (v.baselineArrival !== null) {
      const window = object(v.baselineArrival); exact(window, ["earliestAt", "latestAt"])
      baseline = { earliest: instant(window.earliestAt), latest: instant(window.latestAt) }
      if (baseline.earliest > baseline.latest) fail("Reversed arrival window.")
    }
    let capacity: { mass: number | null; evidence: ReturnType<typeof support> } | null = null
    if (v.capacity !== null) {
      const raw = object(v.capacity), evidence = support(raw, ["confirmedMassG"])
      const mass = raw.confirmedMassG === null ? null : integer(raw.confirmedMassG, 0, 1e12)
      capacity = { mass, evidence }
    }
    let handling: { compatibility: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN"; evidence: ReturnType<typeof support> } | null = null
    if (v.handling !== null) {
      const raw = object(v.handling), evidence = support(raw, ["compatibility"])
      handling = { compatibility: choice(raw.compatibility, ["SUPPORTED", "UNSUPPORTED", "UNKNOWN"] as const), evidence }
    }
    let approval: { matches: boolean; evidence: ReturnType<typeof support> } | null = null
    if (v.materialApproval !== null) {
      const raw = object(v.materialApproval), evidence = support(raw, ["shipmentId", "customerId", "producerId", "gradeId", "specificationRevision"])
      for (const key of ["shipmentId", "customerId", "producerId", "gradeId", "specificationRevision"]) identity(raw[key])
      approval = { matches: raw.shipmentId === shipment.id && raw.customerId === shipment.customerId && raw.producerId === v.producerId && raw.gradeId === v.gradeId && raw.specificationRevision === v.specificationRevision, evidence }
    }
    const substituted = v.producerId !== shipment.producerId || v.gradeId !== shipment.gradeId || v.specificationRevision !== shipment.specificationRevision
    if (substituted !== (kind === "ALTERNATIVE_GRADE")) fail("Material changes require an explicit alternative-grade scenario.")
    let cost: { currency: string; lowerMinor: number; upperMinor: number } | null = null
    if (v.additionalCost !== null) {
      const raw = object(v.additionalCost); exact(raw, ["currency", "lowerMinor", "upperMinor"])
      if (typeof raw.currency !== "string" || !/^[A-Z]{3}$/.test(raw.currency)) fail("Explicit three-letter cost currency required.")
      cost = { currency: raw.currency, lowerMinor: integer(raw.lowerMinor, 0, 1e12), upperMinor: integer(raw.upperMinor, 0, 1e12) }
      if (cost.lowerMinor > cost.upperMinor) fail("Reversed additional-cost interval.")
    }
    return { id, kind, routeId: v.routeId as string, producerId: v.producerId as string, gradeId: v.gradeId as string, specificationRevision: v.specificationRevision as string, mass, evidence, referenced, stages, baseline, capacity, handling, approval, substituted, cost }
  })
  unique(scenarioInputs.map(row => row.id), "scenario IDs")
  if (canonical(sources) !== canonical([...new Set(sourceUnion)].sort())) fail("Input lineage must equal all declared evidence and conflicts, including excluded support.")
  const tainted = (references: string[]) => references.some(id => knownConflicts.has(id))
  for (const signal of signals) if (tainted(signal.sourceObservationIds)) signal.reasons.push("KNOWN_CONFLICT_WITH_SOURCE")
  const evidenceReasons = (evidence: ReturnType<typeof support>) => [...evidence.reasons, ...(tainted(evidence.references) ? ["KNOWN_CONFLICT_WITH_SOURCE"] : [])]
  const rows = scenarioInputs.map(scenario => {
    const reasons = [...evidenceReasons(shipmentSupport), ...evidenceReasons(scenario.evidence)]
    const constraintReasons: string[] = []
    for (const signal of scenario.referenced) if (signal.reasons.length) reasons.push(`SIGNAL_HELD:${signal.id}`)
    const missingKinds = required.filter(kind => !scenario.referenced.some(row => row.kind === kind))
    reasons.push(...missingKinds.map(kind => `SIGNAL_COVERAGE_UNKNOWN:${kind}`))
    if (!scenario.baseline) reasons.push("BASELINE_ARRIVAL_UNKNOWN")
    if (scenario.stages.some(stage => stage.delaySeconds === null)) reasons.push("INCREMENTAL_DELAY_UNKNOWN")
    if (scenario.mass < criticalMass) constraintReasons.push("CRITICAL_LOT_NOT_COVERED")
    if (deadline === null) reasons.push("PROCESS_DEADLINE_UNKNOWN")
    if (stock === null) reasons.push("STOCK_COVER_UNKNOWN")
    if (handlingWindow.required && handlingDeadline === null) reasons.push("HANDLING_WINDOW_UNKNOWN")
    if (!scenario.capacity || scenario.capacity.mass === null) reasons.push("CAPACITY_UNKNOWN")
    else {
      reasons.push(...evidenceReasons(scenario.capacity.evidence).map(reason => `CAPACITY:${reason}`))
      if (scenario.capacity.mass < scenario.mass) constraintReasons.push("CAPACITY_BELOW_ALLOCATED_MASS")
    }
    if (!scenario.handling || scenario.handling.compatibility === "UNKNOWN") reasons.push("HANDLING_COMPATIBILITY_UNSUPPORTED_OR_UNKNOWN")
    else if (scenario.handling.compatibility === "UNSUPPORTED") constraintReasons.push("HANDLING_COMPATIBILITY_UNSUPPORTED_OR_UNKNOWN")
    if (scenario.handling) reasons.push(...evidenceReasons(scenario.handling.evidence).map(reason => `HANDLING:${reason}`))
    if (scenario.substituted && (!scenario.approval || !scenario.approval.matches)) reasons.push("EXACT_CUSTOMER_MATERIAL_APPROVAL_MISSING")
    if (scenario.approval) reasons.push(...evidenceReasons(scenario.approval.evidence).map(reason => `MATERIAL_APPROVAL:${reason}`))
    if (scenario.cost === null) reasons.push("ADDITIONAL_COST_UNKNOWN")
    let arrival: { earliestAt: string; latestAt: string } | null = null
    if (scenario.baseline && scenario.stages.every(stage => stage.delaySeconds !== null)) {
      const lower = scenario.stages.reduce((sum, stage) => sum + stage.delaySeconds!.lower, 0)
      const upper = scenario.stages.reduce((sum, stage) => sum + stage.delaySeconds!.upper, 0)
      const earliest = scenario.baseline.earliest + lower * 1000, latest = scenario.baseline.latest + upper * 1000
      if (!Number.isSafeInteger(earliest) || !Number.isSafeInteger(latest) || Math.abs(earliest) > 8.64e15 || Math.abs(latest) > 8.64e15) fail("Arrival arithmetic outside exact supported milliseconds.")
      arrival = { earliestAt: new Date(earliest).toISOString(), latestAt: new Date(latest).toISOString() }
      if (earliest < asOf) reasons.push("ARRIVAL_WINDOW_STARTS_BEFORE_AS_OF")
      if (latest - asOf > horizon * 1000) reasons.push("FORECAST_HORIZON_EXCEEDED")
      if (scenario.evidence.until === null || latest >= scenario.evidence.until) reasons.push("MODEL_VALIDITY_DOES_NOT_COVER_ARRIVAL")
    }
    const compare = (cutoff: number | null) => {
      if (!arrival || cutoff === null) return { status: "UNKNOWN" as const, lateSeconds: null }
      const early = instant(arrival.earliestAt), late = instant(arrival.latestAt)
      return { status: late <= cutoff ? "WITHIN" as const : early > cutoff ? "EXCEEDS" as const : "OVERLAPS" as const,
        lateSeconds: { lower: Math.max(0, (early - cutoff) / 1000), upper: Math.max(0, (late - cutoff) / 1000) } }
    }
    const process = compare(deadline), stockExposure = compare(stock)
    const handlingExposure = handlingWindow.required ? compare(handlingDeadline) : { status: "NOT_APPLICABLE" as const, lateSeconds: null }
    if (process.status !== "WITHIN") constraintReasons.push(`PROCESS_WINDOW:${process.status}`)
    if (stockExposure.status !== "WITHIN") constraintReasons.push(`STOCK_COVER:${stockExposure.status}`)
    if (handlingWindow.required && handlingExposure.status !== "WITHIN") constraintReasons.push(`HANDLING_WINDOW:${handlingExposure.status}`)
    const held = [...new Set([...reasons, ...constraintReasons])].sort()
    return { id: scenario.id, kind: scenario.kind, routeId: scenario.routeId, material: { producerId: scenario.producerId, gradeId: scenario.gradeId, specificationRevision: scenario.specificationRevision },
      allocatedMassG: scenario.mass, criticalMassCovered: scenario.mass >= criticalMass, fullShipmentCovered: scenario.mass >= totalMass,
      arrivalWindow: arrival, delayStages: scenario.stages, processWindow: process, stockCover: stockExposure, handlingWindow: handlingExposure,
      additionalCost: scenario.cost, declaredSignalIds: scenario.referenced.map(row => row.id), missingSignalKinds: missingKinds,
      assessmentComplete: reasons.length === 0, status: held.length ? "HELD" as const : "REVIEW_CANDIDATE" as const, reasons: held,
      customerMaterialApproval: !scenario.substituted ? "ORIGINAL_MATERIAL" : !scenario.approval || !scenario.approval.matches ? "MISSING_OR_MISMATCHED" : evidenceReasons(scenario.approval.evidence).length ? "HELD_DECLARED_REFERENCE" : "DECLARED_REFERENCE_ONLY", sourceObservationIds: scenario.evidence.references }
  })
  const reviewOrder = rows.filter(row => row.status === "REVIEW_CANDIDATE").sort((a, b) => instant(a.arrivalWindow!.latestAt) - instant(b.arrivalWindow!.latestAt) || a.id.localeCompare(b.id)).map(row => row.id)
  const body = {
    contract: "logistics.resin-shipment-assessment.receipt.v1", tenantId: input.tenantId as string, assessmentId: input.assessmentId as string, asOf: input.asOf as string,
    inputDigest: `sha256:${hashCanonical(input)}`, sourceObservationIds: sources,
    status: rows.some(row => !row.assessmentComplete) || signals.some(signal => signal.reasons.length) ? "PARTIAL" : "COMPUTED",
    partial: rows.some(row => !row.assessmentComplete) || signals.some(signal => signal.reasons.length),
    result: { shipmentId: shipment.id as string, criticalMassG: criticalMass, totalMassG: totalMass, units: { mass: "g", delay: "s", cost: "currency-minor-units" },
      signals, bottleneckIds: signals.filter(row => row.state === "CONSTRAINT" && !row.reasons.length).map(row => row.id), scenarios: rows, reviewOrder,
      rankingMethod: "SUPPORTED_CRITICAL_LOT_OPTIONS_BY_LATEST_ARRIVAL_THEN_ID", requiredSignalKinds: required,
      continuousMonitoringInstalled: false, notificationsEmitted: false, bookingChangesSubmitted: false, physicalActionsEmitted: false, gradeSubstitutionAuthorized: false,
      uncertaintyMeaning: "CALLER_DECLARED_BOUNDS_NOT_CALIBRATED_PROBABILITIES" },
    standing: "UNADMITTED", authoritative: false, executionAuthorized: false, measurementSupportEstablished: false, sourceLinkage: "DECLARED_REFERENCES",
    limitations: [
      "Inputs are retained declarations. Signal scope, delay model, capacity, compatibility and customer approvals are not independently verified by this calculation.",
      "Stages represent nonoverlapping additional sequential delays beyond baseline. No delay is inferred from a signal label; supplied overlapping or already-included delays can invalidate the model. Bounds require no independence assumption and are not probabilities.",
      "Stock cover and handling deadlines are client inputs, not an inventory consumption, moisture or calibrated risk model. Only the allocated critical mass is compared; other stock and lots remain outside this assessment.",
      "Review order uses worst-case arrival only. Additional costs are supplied deltas, not all-in prices, realized margins or a cross-currency optimization. Unknown costs are never zero.",
      "No monitoring loop, source acquisition, provider call, notification, booking, payment, material release, substitution or equipment control is installed or authorized.",
    ],
  }
  const receipt = { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
  return JSON.parse(canonical(receipt)) as typeof receipt
}

function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected an object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Collection bound exceeded."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity."); return value }
function unique(values: string[], name: string): void { if (new Set(values).size !== values.length) fail(`Duplicate ${name}.`) }
function ids(value: unknown, empty = false): string[] { const result = list(value, empty ? 0 : 1, 256).map(identity); unique(result, "references"); return result.sort() }
function choice<T extends string>(value: unknown, choices: readonly T[]): T { if (typeof value !== "string" || !choices.includes(value as T)) fail("Unsupported enum value."); return value as T }
function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("Explicit bounded integer/unit required."); return value === 0 ? 0 : value }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Canonical UTC millisecond instant required."); return Date.parse(value) }
function nullableInstant(value: unknown): number | null { return value === null ? null : instant(value) }
function interval(value: unknown, max: number): Interval | null { if (value === null) return null; const raw = object(value); exact(raw, ["lower", "upper"]); const lower = integer(raw.lower, 0, max), upper = integer(raw.upper, 0, max); if (lower > upper) fail("Reversed delay interval."); return { lower, upper } }
function fail(message: string): never { throw new FoundationError("resin-shipment-invalid", message) }

/** Shared bounded JSON boundary for resin and linked molding planning. */
export function inspectResinPlanningJson(value: unknown): void {
  const active = new Set<object>(); let nodes = 0
  const blocked = new Set(["__proto__", "prototype", "constructor", "authoritative", "standing", "admission", "executionAuthorized", "measurementSupportEstablished", "apiKey", "token", "password", "credentials", "authorization"])
  const visit = (entry: unknown, depth: number): void => {
    if (++nodes > 12_000 || depth > 24) fail("JSON structural bound exceeded.")
    if (entry === null || typeof entry === "boolean") return
    if (typeof entry === "number") { if (!Number.isFinite(entry)) fail("Nonfinite number."); return }
    if (typeof entry === "string") { if (entry.length > 4096) fail("Text bound exceeded."); return }
    if (!entry || typeof entry !== "object" || active.has(entry)) fail("Acyclic plain JSON required.")
    const array = Array.isArray(entry), proto = Object.getPrototypeOf(entry)
    if ((array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(entry).length) fail("Plain JSON prototypes required.")
    if (Object.values(Object.getOwnPropertyDescriptors(entry)).some(d => !Object.hasOwn(d, "value"))) fail("Accessors prohibited.")
    if (array ? Object.keys(entry).length !== entry.length || Object.getOwnPropertyNames(entry).length !== entry.length + 1 : Object.keys(entry).length !== Object.getOwnPropertyNames(entry).length) fail("Dense enumerable JSON required.")
    active.add(entry)
    for (const [key, child] of Object.entries(entry)) { if (blocked.has(key) || key === "tenantId" && depth !== 0) fail("Authority, credentials or nested tenant fields prohibited."); visit(child, depth + 1) }
    active.delete(entry)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Request exceeds 60 KiB.")
}
