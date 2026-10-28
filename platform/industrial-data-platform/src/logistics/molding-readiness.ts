import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { assessResinShipment, inspectResinPlanningJson, type ResinShipmentRequest } from "./resin-shipment"

export const MOLDING_READINESS_TRANSFORMATIONS = {
  "logistics.molding-readiness": { version: "logistics.molding-readiness.v1", entrypoint: "src/logistics/molding-readiness.ts", inputSchema: "logistics.molding-readiness.request.v1", outputSchema: "logistics.molding-readiness.receipt.v1" },
} as const

const KINDS = ["MOLD_ON_SITE", "MACHINE_ON_SITE", "RESOURCE_AVAILABLE", "MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION", "PROCESS_READY"] as const
const REQUIRED_ROLES = ["MATERIAL_ON_SITE", "MOLD_ON_SITE", "MACHINE_ON_SITE", "MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION"] as const
type Kind = typeof KINDS[number]
type Evidence = ResinShipmentRequest["data"]["shipment"]["support"]
type Window = { earliestAt: string; latestAt: string }
type Duration = { lower: number; upper: number }
export type MoldingReadinessRequest = {
  contract: "logistics.molding-readiness.request.v1"; tenantId: string; assessmentId: string; asOf: string; inputObservationIds: string[]
  data: {
    case: { id: string; customerId: string; siteId: string; processSpecificationRevision: string; materialShipmentId: string; requiredMaterialMassG: number | null; requiredByAt: string | null; usableUntilAt: string | null; support: Evidence }
    policy: { maxEvidenceAgeSeconds: number; maxForecastSeconds: number; minimumUsefulSeconds: number | null }
    material: { targetSiteId: string | null; milestone: "CUSTOMER_MATERIAL_AVAILABLE"; inputObservationIds: string[]; data: ResinShipmentRequest["data"] }
    baselinePlanId: string
    plans: { id: string; materialScenarioId: string; terminalStepId: string
      processCompatibility: { producerId: string; gradeId: string; materialSpecificationRevision: string; machineAssetId: string; moldAssetId: string; processSpecificationRevision: string; status: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN"; support: Evidence } | null
      steps: {
      id: string; kind: Kind; assetId: string; siteId: string | null; processSpecificationRevision: string | null; dependsOn: string[]
      availableAt: Window | null; durationSeconds: Duration | null; workWindow: { opensAt: string; closesAt: string } | null
      compatibility: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN"; support: Evidence
    }[] }[]
  }
}

type Bounds = { earliest: number; latest: number }
type Driver = { kind: "DEPENDENCY" | "WORK_WINDOW_OPEN"; id: string }
const YEAR = 31_536_000
const EVIDENCE_KEYS = ["observedAt", "receivedAt", "validUntil", "partial", "conflictsWith", "sourceObservationIds"]

/** Fixed local composition: existing resin projection plus a bounded AND/sequential readiness graph. */
export function assessMoldingReadiness(payload: unknown) {
  inspectResinPlanningJson(payload)
  const raw = object(payload); exact(raw, ["contract", "tenantId", "assessmentId", "asOf", "inputObservationIds", "data"])
  if (raw.contract !== "logistics.molding-readiness.request.v1") fail("Wrong molding readiness contract.")
  const tenantId = id(raw.tenantId), assessmentId = id(raw.assessmentId), asOf = instant(raw.asOf), inputs = ids(raw.inputObservationIds)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant.")
  const data = object(raw.data); exact(data, ["case", "policy", "material", "baselinePlanId", "plans"])
  const profile = object(data.case); exact(profile, ["id", "customerId", "siteId", "processSpecificationRevision", "materialShipmentId", "requiredMaterialMassG", "requiredByAt", "usableUntilAt", "support"])
  for (const key of ["id", "customerId", "siteId", "processSpecificationRevision", "materialShipmentId"]) id(profile[key])
  const requiredMass = profile.requiredMaterialMassG === null ? null : integer(profile.requiredMaterialMassG, 1, 1e12)
  const requiredBy = optionalInstant(profile.requiredByAt), usefulUntil = optionalInstant(profile.usableUntilAt)
  const policy = object(data.policy); exact(policy, ["maxEvidenceAgeSeconds", "maxForecastSeconds", "minimumUsefulSeconds"])
  const age = integer(policy.maxEvidenceAgeSeconds, 0, YEAR), horizon = integer(policy.maxForecastSeconds, 0, YEAR)
  const minimumUseful = policy.minimumUsefulSeconds === null ? null : integer(policy.minimumUsefulSeconds, 1, YEAR)
  const sources: string[] = [], knownConflicts = new Set<string>()
  const support = (value: unknown, maxAge = age, strict = true) => {
    const v = object(value); if (strict) exact(v, EVIDENCE_KEYS)
    const observed = optionalInstant(v.observedAt), received = optionalInstant(v.receivedAt), until = optionalInstant(v.validUntil)
    const refs = ids(v.sourceObservationIds), conflicts = ids(v.conflictsWith, true)
    if (typeof v.partial !== "boolean") fail("Explicit evidence partiality required.")
    sources.push(...refs, ...conflicts)
    const knownAt = observed !== null && received !== null && observed <= received && received <= asOf
    if (knownAt) conflicts.forEach(reference => knownConflicts.add(reference))
    const reasons: string[] = []
    if (observed === null || received === null) reasons.push("EVIDENCE_TIME_UNKNOWN")
    if (observed !== null && observed > asOf || received !== null && received > asOf) reasons.push("EVIDENCE_AFTER_AS_OF")
    if (observed !== null && received !== null && observed > received) reasons.push("OBSERVATION_AFTER_RECEIPT")
    if (observed !== null && asOf - observed > maxAge * 1000) reasons.push("EVIDENCE_STALE")
    if (until === null) reasons.push("EVIDENCE_VALIDITY_UNKNOWN")
    else if (until <= asOf) reasons.push("EVIDENCE_EXPIRED")
    if (v.partial) reasons.push("SOURCE_PARTIAL")
    if (conflicts.length) reasons.push("DECLARED_SOURCE_CONFLICT")
    return { refs, conflicts, knownAt, until, reasons }
  }
  const caseSupport = support(profile.support)
  const material = object(data.material); exact(material, ["targetSiteId", "milestone", "inputObservationIds", "data"])
  if (material.milestone !== "CUSTOMER_MATERIAL_AVAILABLE") fail("Material must refer to customer availability, not port/vessel arrival.")
  if (material.targetSiteId !== null && id(material.targetSiteId) !== profile.siteId) fail("Material and production destination differ.")
  const materialProjection = assessResinShipment({ contract: "logistics.resin-shipment-assessment.request.v1", tenantId, assessmentId: `resin-${hashCanonical(assessmentId).slice(0, 48)}`, asOf: raw.asOf, inputObservationIds: material.inputObservationIds, data: material.data })
  const materialData = material.data as ResinShipmentRequest["data"]
  if (materialData.shipment.customerId !== profile.customerId || materialData.shipment.id !== profile.materialShipmentId) fail("Material shipment/customer binding differs from the production case.")
  const materialEvidence = new Map<Evidence, ReturnType<typeof support>>()
  const remember = (stamp: Evidence) => { if (!materialEvidence.has(stamp)) materialEvidence.set(stamp, support(stamp, materialData.policy.maxEvidenceAgeSeconds, false)) }
  remember(materialData.shipment.support)
  materialData.signals.forEach(signal => remember(signal.support))
  materialData.scenarios.forEach(scenario => { remember(scenario.support); if (scenario.capacity) remember(scenario.capacity); if (scenario.handling) remember(scenario.handling); if (scenario.materialApproval) remember(scenario.materialApproval) })
  const plans = list(data.plans, 1, 8).map(value => {
    const plan = object(value); exact(plan, ["id", "materialScenarioId", "terminalStepId", "processCompatibility", "steps"])
    const planId = id(plan.id), materialId = id(plan.materialScenarioId), terminal = id(plan.terminalStepId)
    const selected = materialProjection.result.scenarios.find(row => row.id === materialId)
    const selectedInput = materialData.scenarios.find(row => row.id === materialId)
    if (!selected || !selectedInput) fail("Unknown material scenario.")
    const steps = list(plan.steps, 1, 32).map(value => {
      const v = object(value); exact(v, ["id", "kind", "assetId", "siteId", "processSpecificationRevision", "dependsOn", "availableAt", "durationSeconds", "workWindow", "compatibility", "support"])
      const stepId = id(v.id), kind = choice(v.kind, KINDS), dependsOn = ids(v.dependsOn, true)
      if (stepId === "material") fail("material is the reserved existing resin projection node.")
      id(v.assetId)
      if (v.siteId !== null && id(v.siteId) !== profile.siteId || v.processSpecificationRevision !== null && id(v.processSpecificationRevision) !== profile.processSpecificationRevision) fail("Step site/process specification binding differs from this case.")
      const compatibility = choice(v.compatibility, ["SUPPORTED", "UNSUPPORTED", "UNKNOWN"] as const)
      const stamp = support(v.support), available = window(v.availableAt), duration = interval(v.durationSeconds)
      let work: { opens: number; closes: number } | null = null
      if (v.workWindow !== null) {
        const w = object(v.workWindow); exact(w, ["opensAt", "closesAt"])
        work = { opens: instant(w.opensAt), closes: instant(w.closesAt) }
        if (work.opens >= work.closes) fail("Reversed or empty work-access window.")
      }
      const leaf = ["MOLD_ON_SITE", "MACHINE_ON_SITE", "RESOURCE_AVAILABLE"].includes(kind)
      if (leaf && (dependsOn.length || work !== null) || !leaf && (available !== null || !dependsOn.length)) fail("Availability and dependent task conventions differ.")
      if ((leaf || kind === "PROCESS_READY") && duration !== null && (duration.lower !== 0 || duration.upper !== 0)) fail("Availability/join nodes require explicit zero work duration.")
      if (kind === "PROCESS_READY" && work !== null) fail("A readiness join is not a work-access task.")
      return { id: stepId, kind, assetId: v.assetId as string, siteId: v.siteId, processSpecificationRevision: v.processSpecificationRevision, dependsOn, available, duration, work, leaf, compatibility, stamp }
    })
    unique(steps.map(step => step.id), "step identities")
    const map = new Map(steps.map(step => [step.id, step]))
    if (map.get(terminal)?.kind !== "PROCESS_READY") fail("Terminal must be a process readiness join.")
    const visited = new Map<string, Set<string>>(), active = new Set<string>()
    const ancestors = (stepId: string): Set<string> => {
      if (stepId === "material") return new Set()
      const cached = visited.get(stepId); if (cached) return cached
      if (active.has(stepId)) fail("Readiness dependency cycle.")
      const step = map.get(stepId); if (!step) fail("Unknown dependency reference.")
      active.add(stepId)
      const result = new Set<string>()
      for (const dependency of step.dependsOn) { result.add(dependency); ancestors(dependency).forEach(value => result.add(value)) }
      active.delete(stepId); visited.set(stepId, result); return result
    }
    steps.forEach(step => ancestors(step.id))
    const contributing = ancestors(terminal)
    if (steps.some(step => step.id !== terminal && !contributing.has(step.id))) fail("Every supplied step must contribute to the selected terminal.")
    const kinds = (set: Set<string>) => new Set([...set].map(key => key === "material" ? "MATERIAL_ON_SITE" : map.get(key)!.kind))
    const missingRoles = REQUIRED_ROLES.filter(kind => !kinds(contributing).has(kind))
    const machineAssets = steps.filter(step => step.kind === "MACHINE_ON_SITE"), molds = steps.filter(step => step.kind === "MOLD_ON_SITE")
    if (machineAssets.length > 1 || molds.length > 1) fail("This profile supports one machine and mold per plan.")
    let compatibility: { status: "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN"; stamp: ReturnType<typeof support> } | null = null
    if (plan.processCompatibility !== null) {
      const binding = object(plan.processCompatibility); exact(binding, ["producerId", "gradeId", "materialSpecificationRevision", "machineAssetId", "moldAssetId", "processSpecificationRevision", "status", "support"])
      for (const key of ["producerId", "gradeId", "materialSpecificationRevision", "machineAssetId", "moldAssetId", "processSpecificationRevision"]) id(binding[key])
      if (binding.producerId !== selected.material.producerId || binding.gradeId !== selected.material.gradeId || binding.materialSpecificationRevision !== selected.material.specificationRevision
        || binding.processSpecificationRevision !== profile.processSpecificationRevision || machineAssets.length && binding.machineAssetId !== machineAssets[0].assetId || molds.length && binding.moldAssetId !== molds[0].assetId) fail("Process compatibility is not bound to the selected material, machine, mold and process revision.")
      compatibility = { status: choice(binding.status, ["SUPPORTED", "UNSUPPORTED", "UNKNOWN"] as const), stamp: support(binding.support) }
    }
    const orderReasons = new Map<string, string[]>()
    steps.forEach(step => {
      const lineage = ancestors(step.id), roles = kinds(lineage), reasons: string[] = []
      if (["MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION"].includes(step.kind) && machineAssets.length && step.assetId !== machineAssets[0].assetId) fail("Task asset differs from the plan's machine identity.")
      if (step.kind === "MACHINE_INSTALLATION" && !roles.has("MACHINE_ON_SITE")) reasons.push("INSTALLATION_REQUIRES_MACHINE_ON_SITE")
      if (step.kind === "TOOL_SETUP" && (!roles.has("MOLD_ON_SITE") || !roles.has("MACHINE_INSTALLATION"))) reasons.push("SETUP_REQUIRES_INSTALLED_MACHINE_AND_MOLD")
      if (step.kind === "PROCESS_QUALIFICATION" && (!roles.has("TOOL_SETUP") || !lineage.has("material"))) reasons.push("QUALIFICATION_REQUIRES_SETUP_AND_MATERIAL")
      if (step.id === terminal && missingRoles.length) reasons.push(...missingRoles.map(role => `REQUIRED_ROLE_MISSING:${role}`))
      orderReasons.set(step.id, reasons)
    })
    const relevant: Evidence[] = [materialData.shipment.support, selectedInput.support, ...materialData.signals.filter(row => selectedInput.signalIds.includes(row.id)).map(row => row.support)]
    if (selectedInput.capacity) relevant.push(selectedInput.capacity)
    if (selectedInput.handling) relevant.push(selectedInput.handling)
    if (selectedInput.materialApproval) relevant.push(selectedInput.materialApproval)
    const materialApproval = selectedInput.materialApproval ? materialEvidence.get(selectedInput.materialApproval)! : null
    return { id: planId, materialId, selected, relevant, materialApproval, compatibility, terminal, steps, map, orderReasons, missingRoles }
  })
  unique(plans.map(plan => plan.id), "plan identities")
  const baselineId = id(data.baselinePlanId)
  if (!plans.some(plan => plan.id === baselineId)) fail("Baseline must be a supplied plan.")
  if (canonical(inputs) !== canonical([...new Set(sources)].sort())) fail("Input lineage must exactly match all material, case, asset and conflict references.")
  const evidenceReasons = (stamp: ReturnType<typeof support>) => [...stamp.reasons, ...(stamp.refs.some(ref => knownConflicts.has(ref)) ? ["KNOWN_SOURCE_CONFLICT"] : [])]
  const rows = plans.map(plan => {
    const materialStamps = plan.relevant.map(stamp => materialEvidence.get(stamp)!)
    const materialReasons = [...plan.selected.reasons]
    if (materialStamps.some(stamp => stamp.refs.some(ref => knownConflicts.has(ref)))) materialReasons.push("KNOWN_MATERIAL_SOURCE_CONFLICT")
    if (material.targetSiteId === null) materialReasons.push("MATERIAL_DESTINATION_UNKNOWN")
    if (requiredMass !== null && plan.selected.allocatedMassG < requiredMass) materialReasons.push("MATERIAL_ALLOCATION_BELOW_PROCESS_REQUIREMENT")
    const materialKnown = materialStamps.every(stamp => stamp.knownAt) && material.targetSiteId !== null
    type Projected = { id: string; kind: string; assetId: string; window: Bounds | null; assessmentComplete: boolean; reasons: string[]; latestDrivers: Driver[]; sourceObservationIds: string[] }
    const evaluated = new Map<string, Projected>()
    evaluated.set("material", { id: "material", kind: "MATERIAL_ON_SITE", assetId: profile.materialShipmentId as string,
      window: materialKnown && plan.selected.arrivalWindow ? window(plan.selected.arrivalWindow) : null,
      assessmentComplete: plan.selected.assessmentComplete && materialKnown && !materialStamps.some(stamp => stamp.refs.some(ref => knownConflicts.has(ref))),
      reasons: materialReasons, latestDrivers: [], sourceObservationIds: [...new Set(materialStamps.flatMap(stamp => [...stamp.refs, ...stamp.conflicts]))].sort() })
    const evaluate = (stepId: string): Projected => {
      const prior = evaluated.get(stepId); if (prior) return prior
      const step = plan.map.get(stepId)!, dependencies = step.dependsOn.map(evaluate)
      const reasons = [...evidenceReasons(step.stamp), ...plan.orderReasons.get(stepId)!], constraints: string[] = []
      if (step.siteId === null || step.processSpecificationRevision === null) reasons.push("STEP_BINDING_UNKNOWN")
      if (step.compatibility === "UNKNOWN") reasons.push("COMPATIBILITY_UNKNOWN")
      if (step.compatibility === "UNSUPPORTED") constraints.push("COMPATIBILITY_UNSUPPORTED")
      if (step.duration === null) reasons.push("DURATION_UNKNOWN")
      if (step.leaf && step.available === null) reasons.push("AVAILABILITY_UNKNOWN")
      const task = ["MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION"].includes(step.kind)
      if (task && step.work === null) reasons.push("WORK_ACCESS_WINDOW_UNKNOWN")
      if (dependencies.some(node => !node.assessmentComplete)) reasons.push("DEPENDENCY_SUPPORT_INCOMPLETE")
      if (dependencies.some(node => node.reasons.length)) constraints.push("DEPENDENCY_HELD")
      let projected: Bounds | null = null, latestDrivers: Driver[] = []
      if (step.stamp.knownAt && step.siteId !== null && step.processSpecificationRevision !== null && !plan.orderReasons.get(stepId)!.length && step.duration !== null && (step.leaf ? step.available !== null : dependencies.every(node => node.window !== null) && (!task || step.work !== null))) {
        if (step.leaf) projected = { ...step.available! }
        else {
          const releases: { bounds: Bounds; driver: Driver }[] = dependencies.map(node => ({ bounds: node.window!, driver: { kind: "DEPENDENCY", id: node.id } }))
          if (task) releases.push({ bounds: { earliest: step.work!.opens, latest: step.work!.opens }, driver: { kind: "WORK_WINDOW_OPEN", id: step.id } })
          const earliestStart = Math.max(...releases.map(row => row.bounds.earliest)), latestStart = Math.max(...releases.map(row => row.bounds.latest))
          latestDrivers = releases.filter(row => row.bounds.latest === latestStart).map(row => row.driver)
          projected = { earliest: addSeconds(earliestStart, step.duration.lower), latest: addSeconds(latestStart, step.duration.upper) }
          if (task && projected.latest > step.work!.closes) constraints.push("WORK_ACCESS_WINDOW_EXCEEDED")
        }
        if (projected.earliest < asOf) reasons.push("READINESS_STARTS_BEFORE_AS_OF")
        if (projected.latest - asOf > horizon * 1000) reasons.push("FORECAST_HORIZON_EXCEEDED")
        if (step.stamp.until === null || projected.latest >= step.stamp.until) reasons.push("SUPPORT_DOES_NOT_COVER_FORECAST")
      }
      const result: Projected = { id: step.id, kind: step.kind, assetId: step.assetId, window: projected, assessmentComplete: reasons.length === 0,
        reasons: [...new Set([...reasons, ...constraints])].sort(), latestDrivers, sourceObservationIds: [...new Set([...step.stamp.refs, ...step.stamp.conflicts, ...dependencies.flatMap(node => node.sourceObservationIds)])].sort() }
      evaluated.set(stepId, result); return result
    }
    const terminal = evaluate(plan.terminal), reasons = [...evidenceReasons(caseSupport)]
    if (plan.compatibility === null || plan.compatibility.status === "UNKNOWN") reasons.push("PROCESS_COMPATIBILITY_UNKNOWN")
    if (plan.compatibility) reasons.push(...evidenceReasons(plan.compatibility.stamp).map(reason => `PROCESS_COMPATIBILITY:${reason}`))
    if (requiredMass === null) reasons.push("PROCESS_MATERIAL_REQUIREMENT_UNKNOWN")
    if (requiredBy === null) reasons.push("PROCESS_DEADLINE_UNKNOWN")
    if (minimumUseful !== null && usefulUntil === null) reasons.push("USE_WINDOW_UNKNOWN")
    if (!caseSupport.knownAt) reasons.push("CASE_NOT_KNOWN_AT_AS_OF")
    if (!terminal.assessmentComplete) reasons.push("DEPENDENCY_SUPPORT_INCOMPLETE")
    if (terminal.window && (caseSupport.until === null || terminal.window.latest >= caseSupport.until)) reasons.push("CASE_VALIDITY_DOES_NOT_COVER_FORECAST")
    const readiness = caseSupport.knownAt ? terminal.window : null
    if (readiness && plan.compatibility && (plan.compatibility.stamp.until === null || readiness.latest >= plan.compatibility.stamp.until)) reasons.push("PROCESS_COMPATIBILITY_EXPIRES_BEFORE_USE")
    if (readiness && plan.materialApproval && (plan.materialApproval.until === null || readiness.latest >= plan.materialApproval.until)) reasons.push("MATERIAL_APPROVAL_EXPIRES_BEFORE_USE")
    const deadline = compare(readiness, requiredBy)
    const remaining = readiness && usefulUntil !== null ? { lower: Math.max(0, (usefulUntil - readiness.latest) / 1000), upper: Math.max(0, (usefulUntil - readiness.earliest) / 1000) } : null
    const constraints = [...terminal.reasons]
    if (plan.compatibility?.status === "UNSUPPORTED") constraints.push("PROCESS_COMPATIBILITY_UNSUPPORTED")
    if (deadline.status !== "WITHIN") constraints.push(`PROCESS_WINDOW:${deadline.status}`)
    if (minimumUseful !== null && remaining && remaining.lower < minimumUseful) constraints.push("MINIMUM_USE_WINDOW_NOT_ASSURED")
    const criticalIds = new Set<string>(), criticalWorkWindows = new Set<string>()
    const trace = (nodeId: string) => {
      if (criticalIds.has(nodeId)) return
      criticalIds.add(nodeId)
      for (const driver of evaluated.get(nodeId)!.latestDrivers) if (driver.kind === "DEPENDENCY") trace(driver.id); else criticalWorkWindows.add(driver.id)
    }
    if (readiness) trace(plan.terminal)
    const allReasons = [...new Set([...reasons, ...constraints])].sort()
    return { id: plan.id, materialScenarioId: plan.materialId, material: plan.selected.material, conditionalReadinessWindow: emit(readiness), deadline, remainingUseSeconds: remaining,
      minimumUsefulSeconds: minimumUseful, missingRequiredRoles: plan.missingRoles, assessmentComplete: reasons.length === 0,
      status: allReasons.length ? "HELD" as const : "REVIEW_CANDIDATE" as const, reasons: allReasons,
      criticalDependencyIds: [...criticalIds].sort(), criticalWorkWindowStepIds: [...criticalWorkWindows].sort(),
      nodes: [...evaluated.values()].map(node => ({ ...node, window: emit(node.window) })), materialAdditionalCost: plan.selected.additionalCost,
      processCompatibility: plan.compatibility?.status ?? "UNKNOWN", sourceObservationIds: [...new Set([...caseSupport.refs, ...caseSupport.conflicts, ...terminal.sourceObservationIds, ...(plan.compatibility ? [...plan.compatibility.stamp.refs, ...plan.compatibility.stamp.conflicts] : [])])].sort() }
  })
  const baseline = rows.find(row => row.id === baselineId)!
  const scenarios = rows.map(row => ({ ...row, modeledEndpointAdvanceSeconds: baseline.conditionalReadinessWindow && row.conditionalReadinessWindow ? {
    earliest: (instant(baseline.conditionalReadinessWindow.earliestAt) - instant(row.conditionalReadinessWindow.earliestAt)) / 1000,
    latest: (instant(baseline.conditionalReadinessWindow.latestAt) - instant(row.conditionalReadinessWindow.latestAt)) / 1000,
  } : null }))
  const reviewOrder = scenarios.filter(row => row.status === "REVIEW_CANDIDATE").sort((a, b) => instant(a.conditionalReadinessWindow!.latestAt) - instant(b.conditionalReadinessWindow!.latestAt) || a.id.localeCompare(b.id)).map(row => row.id)
  const partial = materialProjection.partial || scenarios.some(row => !row.assessmentComplete)
  const body = { contract: "logistics.molding-readiness.receipt.v1", tenantId, assessmentId, asOf: raw.asOf, inputDigest: `sha256:${hashCanonical(raw)}`, sourceObservationIds: inputs,
    status: partial ? "PARTIAL" : "COMPUTED", partial, result: { caseId: profile.id, customerId: profile.customerId, siteId: profile.siteId, processSpecificationRevision: profile.processSpecificationRevision,
      baselinePlanId: baselineId, materialProjection, scenarios, reviewOrder, rankingMethod: "SUPPORTED_PLANS_BY_LATEST_READINESS_THEN_ID", uncertaintyMeaning: "CONDITIONAL_INTERVAL_BOUNDS_NOT_CALIBRATED_PROBABILITIES",
      physicalProductionReady: false, equipmentMovementAuthorized: false, materialSubstitutionAuthorized: false, residualValuationEstablished: false, profitabilityEstablished: false, externalActionsEmitted: false },
    standing: "UNADMITTED", authoritative: false, executionAuthorized: false, measurementSupportEstablished: false, sourceLinkage: "DECLARED_REFERENCES",
    limitations: [
      "Fixed local composition of the existing resin assessment and an AND/sequential timing graph. All prerequisites are required; this is not a universal scheduler, resource allocator or independent domain validator.",
      "Availability means the declared asset is at the same customer site for the stated process revision. Durations are elapsed seconds; tasks succeed only as assumed. Work windows are closed endpoints, not a shift/holiday calendar or access authorization.",
      "Latest-endpoint drivers and endpoint changes explain the supplied model. They do not establish a unique causal critical path, independent uncertainty, actual timing gain or calibrated probabilities.",
      "Remaining use time is conditional on the supplied end date. Material cost is only its existing supplied delta; equipment, rigging, permits, installation, losses and residual proceeds are not valued or optimized here.",
      "No source monitoring, asset valuation, grade/machine qualification, booking, customer notification, brokerage authority or physical production/equipment action is established.",
    ] }
  const receipt = { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
  return JSON.parse(canonical(receipt)) as typeof receipt
}

function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected an object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]) { if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Collection bound exceeded."); return value }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid identity."); return value }
function ids(value: unknown, empty = false): string[] { const result = list(value, empty ? 0 : 1, 256).map(id); unique(result, "references"); return result.sort() }
function unique(values: string[], name: string) { if (new Set(values).size !== values.length) fail(`Duplicate ${name}.`) }
function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("Bounded integer/unit required."); return value === 0 ? 0 : value }
function choice<T extends string>(value: unknown, allowed: readonly T[]): T { if (typeof value !== "string" || !allowed.includes(value as T)) fail("Unsupported kind."); return value as T }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Canonical UTC milliseconds required."); return Date.parse(value) }
function optionalInstant(value: unknown): number | null { return value === null ? null : instant(value) }
function window(value: unknown): Bounds | null { if (value === null) return null; const v = object(value); exact(v, ["earliestAt", "latestAt"]); const earliest = instant(v.earliestAt), latest = instant(v.latestAt); if (earliest > latest) fail("Reversed availability interval."); return { earliest, latest } }
function interval(value: unknown): Duration | null { if (value === null) return null; const v = object(value); exact(v, ["lower", "upper"]); const lower = integer(v.lower, 0, YEAR), upper = integer(v.upper, 0, YEAR); if (lower > upper) fail("Reversed work duration."); return { lower, upper } }
function addSeconds(at: number, seconds: number): number { const result = at + seconds * 1000; if (!Number.isSafeInteger(result) || result < 0 || result > 253402300799999) fail("Time arithmetic outside supported calendar."); return result }
function emit(value: Bounds | null): Window | null { return value ? { earliestAt: new Date(value.earliest).toISOString(), latestAt: new Date(value.latest).toISOString() } : null }
function compare(value: Bounds | null, cutoff: number | null) { if (!value || cutoff === null) return { status: "UNKNOWN", lateSeconds: null }; return { status: value.latest <= cutoff ? "WITHIN" : value.earliest > cutoff ? "EXCEEDS" : "OVERLAPS", lateSeconds: { lower: Math.max(0, (value.earliest - cutoff) / 1000), upper: Math.max(0, (value.latest - cutoff) / 1000) } } }
function fail(message: string): never { throw new FoundationError("molding-readiness-invalid", message) }
