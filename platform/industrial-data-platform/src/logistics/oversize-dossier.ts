import { economicBase, economicReceipt, exact, identities, identity, instant, integer, invalid, list, object, unique } from "./economic-contract"
import { correctionHeads, decimalClaim, decimalUnits, domainHolds, domainStamp, evidenceReasons, sameBinding, STAMP_KEYS } from "./domain-evidence"

export const OVERSIZE_DOSSIER_TRANSFORMATIONS = {
  "logistics.oversize-dossier": { version: "logistics.oversize-dossier.v1", entrypoint: "src/logistics/oversize-dossier.ts", inputSchema: "logistics.oversize-dossier.request.v1", outputSchema: "logistics.oversize-dossier.receipt.v1" },
} as const
const KINDS = ["PERMIT", "CLEARANCE", "LOAD_RATING", "SEASONAL_LIMIT", "ESCORT", "CARRIER_AUTHORITY", "INSURANCE", "HANDOFF"] as const
type Kind = typeof KINDS[number]
const nullableMm = (v: unknown) => v === null ? null : integer(v, 0, 100_000)

/** A supplied checklist and revision-bound evidence inventory. No legal rule is
 * inferred from geography and no issued-claim or clearance value authorizes travel. */
export function assessOversizeDossier(value: unknown) {
  const base = economicBase(value, "logistics.oversize-dossier.request.v1"), d = base.data
  exact(d, ["caseId", "shipmentId", "profileId", "profileRevision", "load", "vehicle", "route", "movementStart", "movementEnd", "requirements", "evidence"])
  const caseId = identity(d.caseId), shipmentId = identity(d.shipmentId), profileId = identity(d.profileId), profileRevision = identity(d.profileRevision)
  const movementStart = instant(d.movementStart), movementEnd = instant(d.movementEnd)
  if (movementStart >= movementEnd) invalid("movement interval")
  const l = object(d.load); exact(l, ["id", "revision", "assetIds", "cargoClass", "massKg"])
  if (!["MACHINERY", "TOOLING", "RESIN", "OTHER_NON_CONTROLLED"].includes(String(l.cargoClass))) invalid("bounded cargo metadata scope")
  const load = { id: identity(l.id), revision: identity(l.revision), assetIds: identities(l.assetIds, 1, 16), cargoClass: l.cargoClass as string, massKg: decimalClaim(l.massKg) }
  const v = object(d.vehicle); exact(v, ["id", "revision", "carrierId", "loadedLengthMm", "loadedWidthMm", "loadedHeightMm", "loadedGrossKg", "axles"])
  const vehicle = { id: identity(v.id), revision: identity(v.revision), carrierId: identity(v.carrierId), loadedLengthMm: nullableMm(v.loadedLengthMm), loadedWidthMm: nullableMm(v.loadedWidthMm), loadedHeightMm: nullableMm(v.loadedHeightMm), loadedGrossKg: decimalClaim(v.loadedGrossKg),
    axles: list(v.axles, 1, 32).map(x => { const a = object(x); exact(a, ["id", "weightKg"]); return { id: identity(a.id), weightKg: decimalClaim(a.weightKg) } }) }
  unique(vehicle.axles.map(a => a.id))
  const r = object(d.route); exact(r, ["id", "revision", "segmentIds", "jurisdictionIds"])
  const route = { id: identity(r.id), revision: identity(r.revision), segmentIds: identities(r.segmentIds, 1, 64), jurisdictionIds: identities(r.jurisdictionIds, 1, 16) }
  const binding = { caseId, shipmentId, loadId: load.id, loadRevision: load.revision, vehicleId: vehicle.id, vehicleRevision: vehicle.revision, carrierId: vehicle.carrierId, routeId: route.id, routeRevision: route.revision, profileId, profileRevision }
  const requirements = list(d.requirements, 1, 64).map(x => {
    const q = object(x); exact(q, ["id", "kind", "scopeId", "issuerId", "jurisdictionId", "minimumCoverageMinor", "currency", "minimumClearanceMm", "clearanceReferenceId", "expectedFromPartyId", "expectedToPartyId", "expectedSealId"])
    const id = identity(q.id), scopeId = identity(q.scopeId), issuerId = identity(q.issuerId), jurisdictionId = identity(q.jurisdictionId)
    if (!KINDS.includes(q.kind as Kind) || ![route.id, ...route.segmentIds].includes(scopeId) || !route.jurisdictionIds.includes(jurisdictionId)) invalid("requirement kind/route/jurisdiction binding")
    const kind = q.kind as Kind, minimumCoverageMinor = q.minimumCoverageMinor === null ? null : integer(q.minimumCoverageMinor, 0, 1e12), currency = q.currency === null ? null : identity(q.currency), minimumClearanceMm = nullableMm(q.minimumClearanceMm)
    const party = (v: unknown) => v === null ? null : identity(v)
    const expectedFromPartyId = party(q.expectedFromPartyId), expectedToPartyId = party(q.expectedToPartyId), expectedSealId = party(q.expectedSealId), clearanceReferenceId = party(q.clearanceReferenceId)
    if (currency !== null && !["CAD", "USD"].includes(currency)) invalid("insurance currency")
    if (kind !== "INSURANCE" && (minimumCoverageMinor !== null || currency !== null) || kind !== "CLEARANCE" && (minimumClearanceMm !== null || clearanceReferenceId !== null)
      || kind !== "HANDOFF" && [expectedFromPartyId, expectedToPartyId, expectedSealId].some(a => a !== null)) invalid("fields outside requirement kind")
    return { id, kind, scopeId, issuerId, jurisdictionId, minimumCoverageMinor, currency, minimumClearanceMm, clearanceReferenceId, expectedFromPartyId, expectedToPartyId, expectedSealId }
  })
  unique(requirements.map(q => q.id))
  // Distinct declared identities cannot hide duplicate checklist obligations.
  unique(requirements.map(q => `${q.kind}:${q.scopeId}:${q.issuerId}:${q.jurisdictionId}`))
  const holds = domainHolds(base)
  for (const field of ["loadedLengthMm", "loadedWidthMm", "loadedHeightMm", "loadedGrossKg"] as const) if (vehicle[field] === null) holds.push(`VEHICLE_${field}_UNKNOWN`)
  if ([vehicle.loadedLengthMm, vehicle.loadedWidthMm, vehicle.loadedHeightMm].some(v => v === 0)) holds.push("LOADED_DIMENSION_NONPOSITIVE")
  if (vehicle.loadedGrossKg !== null && decimalUnits(vehicle.loadedGrossKg) === BigInt(0)) holds.push("LOADED_GROSS_NONPOSITIVE")
  if (load.massKg === null) holds.push("LOAD_MASS_UNKNOWN")
  if (vehicle.axles.some(a => a.weightKg === null)) holds.push("AXLE_WEIGHTS_UNKNOWN")
  else if (vehicle.loadedGrossKg !== null && vehicle.axles.reduce((s, a) => s + decimalUnits(a.weightKg)!, BigInt(0)) !== decimalUnits(vehicle.loadedGrossKg)) holds.push("AXLE_SUM_DIFFERS_FROM_LOADED_GROSS")
  if (load.massKg !== null && vehicle.loadedGrossKg !== null && decimalUnits(load.massKg)! > decimalUnits(vehicle.loadedGrossKg)!) holds.push("PAYLOAD_EXCEEDS_LOADED_GROSS_CLAIM")
  for (const required of ["PERMIT", "CARRIER_AUTHORITY", "INSURANCE", "CLEARANCE", "LOAD_RATING", "SEASONAL_LIMIT", "ESCORT", "HANDOFF"] as const) if (!requirements.some(q => q.kind === required)) holds.push(`CHECKLIST_KIND_UNSPECIFIED:${required}`)
  const evidence = list(d.evidence, 0, 128).map(x => {
    const e = object(x); exact(e, [...STAMP_KEYS, ...Object.keys(binding), "requirementId", "issuerId", "jurisdictionId", "scopeId", "evidenceRevision", "claim"])
    sameBinding(e, binding, "oversize")
    const requirementId = identity(e.requirementId), requirement = requirements.find(q => q.id === requirementId)
    if (!requirement) invalid("unknown checklist requirement")
    sameBinding(e, { issuerId: requirement.issuerId, jurisdictionId: requirement.jurisdictionId, scopeId: requirement.scopeId }, "requirement")
    const row = { ...domainStamp(e, base), requirementId, issuerId: requirement.issuerId, jurisdictionId: requirement.jurisdictionId, scopeId: requirement.scopeId, evidenceRevision: identity(e.evidenceRevision) }
    const reasons = evidenceReasons(row, movementStart, movementEnd), claim = object(e.claim)
    let normalized: Record<string, unknown>
    if (requirement.kind === "PERMIT") {
      exact(claim, ["applicationId", "permitId", "status", "conditionsSatisfied"])
      const applicationId = claim.applicationId === null ? null : identity(claim.applicationId), permitId = claim.permitId === null ? null : identity(claim.permitId)
      if (!["NOT_FILED", "FILED", "ISSUED_CLAIM", "DENIED_CLAIM", "REVOKED_CLAIM"].includes(String(claim.status)) || ![true, false, null].includes(claim.conditionsSatisfied as boolean | null)) invalid("permit claim")
      if (claim.status !== "ISSUED_CLAIM") reasons.push(`PERMIT_${claim.status}`)
      if (permitId === null) reasons.push("PERMIT_ID_UNKNOWN")
      if (claim.conditionsSatisfied !== true) reasons.push("PERMIT_CONDITIONS_UNRESOLVED")
      normalized = { applicationId, permitId, status: claim.status, conditionsSatisfied: claim.conditionsSatisfied }
    } else if (requirement.kind === "CLEARANCE") {
      exact(claim, ["axis", "measurementKind", "availableMm", "uncertaintyMm", "referenceId", "surveyRevision"])
      if (!["HEIGHT", "WIDTH", "LENGTH"].includes(String(claim.axis)) || claim.measurementKind !== "LOCAL_FREE_PASSAGE_DISTANCE") invalid("clearance axis or distance meaning; absolute elevation is unsupported")
      const availableMm = nullableMm(claim.availableMm), uncertaintyMm = nullableMm(claim.uncertaintyMm), referenceId = claim.referenceId === null ? null : identity(claim.referenceId), surveyRevision = claim.surveyRevision === null ? null : identity(claim.surveyRevision)
      const dimension = claim.axis === "HEIGHT" ? vehicle.loadedHeightMm : claim.axis === "WIDTH" ? vehicle.loadedWidthMm : vehicle.loadedLengthMm
      const requiredMm = dimension === null || requirement.minimumClearanceMm === null ? null : dimension + requirement.minimumClearanceMm
      const guaranteedAvailableMm = availableMm === null || uncertaintyMm === null ? null : availableMm - uncertaintyMm
      if (requiredMm === null || guaranteedAvailableMm === null || referenceId === null || surveyRevision === null || requirement.clearanceReferenceId === null) reasons.push("CLEARANCE_SUPPORT_UNKNOWN")
      else if (guaranteedAvailableMm < requiredMm) reasons.push("CLEARANCE_INSUFFICIENT_OR_OVERLAPPING")
      if (referenceId !== requirement.clearanceReferenceId) reasons.push("CLEARANCE_REFERENCE_MISMATCH")
      normalized = { axis: claim.axis, measurementKind: claim.measurementKind, availableMm, uncertaintyMm, referenceId, surveyRevision, requiredMm, guaranteedAvailableMm }
    } else if (requirement.kind === "LOAD_RATING") {
      exact(claim, ["ratingBasis", "engineeringRevision", "maxGrossKg", "axleLimits"])
      if (claim.ratingBasis !== "EXACT_DECLARED_VEHICLE_CONFIGURATION") invalid("generic load rating cannot qualify a vehicle configuration")
      const engineeringRevision = claim.engineeringRevision === null ? null : identity(claim.engineeringRevision), maxGrossKg = decimalClaim(claim.maxGrossKg)
      const axleLimits = list(claim.axleLimits, 0, 32).map(x => { const a = object(x); exact(a, ["axleId", "maxKg"]); const axleId = identity(a.axleId); if (!vehicle.axles.some(v => v.id === axleId)) invalid("load rating axle binding"); return { axleId, maxKg: decimalClaim(a.maxKg) } })
      unique(axleLimits.map(a => a.axleId))
      if (engineeringRevision === null || maxGrossKg === null || vehicle.loadedGrossKg === null) reasons.push("GROSS_RATING_UNKNOWN")
      else if (decimalUnits(vehicle.loadedGrossKg)! > decimalUnits(maxGrossKg)!) reasons.push("GROSS_RATING_EXCEEDED")
      for (const axle of vehicle.axles) {
        const limit = axleLimits.find(a => a.axleId === axle.id)
        if (!limit || limit.maxKg === null || axle.weightKg === null) reasons.push(`AXLE_RATING_UNKNOWN:${axle.id}`)
        else if (decimalUnits(axle.weightKg)! > decimalUnits(limit.maxKg)!) reasons.push(`AXLE_RATING_EXCEEDED:${axle.id}`)
      }
      normalized = { ratingBasis: claim.ratingBasis, engineeringRevision, maxGrossKg, axleLimits }
    } else if (requirement.kind === "INSURANCE") {
      exact(claim, ["policyId", "currency", "coverageMinor", "cargoExcluded", "carrierId"])
      if (claim.carrierId !== vehicle.carrierId || ![true, false, null].includes(claim.cargoExcluded as boolean | null)) invalid("insurance carrier or exclusion binding")
      const policyId = claim.policyId === null ? null : identity(claim.policyId), currency = claim.currency === null ? null : identity(claim.currency), coverageMinor = claim.coverageMinor === null ? null : integer(claim.coverageMinor, 0, 1e12)
      if (currency !== null && !["CAD", "USD"].includes(currency)) invalid("coverage currency")
      if (policyId === null || coverageMinor === null || requirement.minimumCoverageMinor === null || requirement.currency === null || currency !== requirement.currency) reasons.push("INSURANCE_AMOUNT_OR_BASIS_UNKNOWN")
      else if (coverageMinor < requirement.minimumCoverageMinor) reasons.push("INSURANCE_BELOW_SUPPLIED_MINIMUM")
      if (claim.cargoExcluded !== false) reasons.push("INSURANCE_CARGO_SCOPE_UNRESOLVED")
      normalized = { policyId, currency, coverageMinor, cargoExcluded: claim.cargoExcluded, carrierId: vehicle.carrierId }
    } else if (requirement.kind === "HANDOFF") {
      exact(claim, ["fromPartyId", "toPartyId", "assetIds", "sealId", "acknowledgementId", "acknowledgedAt", "condition"])
      const fromPartyId = identity(claim.fromPartyId), toPartyId = identity(claim.toPartyId), assetIds = identities(claim.assetIds, 1, 16), sealId = claim.sealId === null ? null : identity(claim.sealId)
      const acknowledgementId = claim.acknowledgementId === null ? null : identity(claim.acknowledgementId), acknowledgedAt = claim.acknowledgedAt === null ? null : instant(claim.acknowledgedAt)
      if (!["MATCHING_CLAIM", "DISCREPANCY", "UNKNOWN"].includes(String(claim.condition))) invalid("custody condition")
      if (fromPartyId === toPartyId || fromPartyId !== requirement.expectedFromPartyId || toPartyId !== requirement.expectedToPartyId || requirement.expectedSealId === null || sealId !== requirement.expectedSealId || [...assetIds].sort().join() !== [...load.assetIds].sort().join()) reasons.push("HANDOFF_IDENTITY_OR_SEAL_MISMATCH")
      if (acknowledgementId === null || acknowledgedAt === null || acknowledgedAt > row.receivedAt || acknowledgedAt < row.occurredAt || claim.condition !== "MATCHING_CLAIM") reasons.push("HANDOFF_ACKNOWLEDGEMENT_UNRESOLVED")
      normalized = { fromPartyId, toPartyId, assetIds, sealId, acknowledgementId, acknowledgedAt, condition: claim.condition }
    } else {
      exact(claim, ["documentId", "status", "conditionsSatisfied"])
      const documentId = claim.documentId === null ? null : identity(claim.documentId)
      if (!["SUPPORTED_CLAIM", "NOT_REQUIRED_CLAIM", "REFUSED_CLAIM", "UNKNOWN"].includes(String(claim.status)) || ![true, false, null].includes(claim.conditionsSatisfied as boolean | null)) invalid("authority/restriction/escort claim")
      if (documentId === null || !["SUPPORTED_CLAIM", "NOT_REQUIRED_CLAIM"].includes(String(claim.status)) || claim.conditionsSatisfied !== true) reasons.push(`${requirement.kind}_SUPPORT_UNRESOLVED`)
      if (requirement.kind === "CARRIER_AUTHORITY" && claim.status === "NOT_REQUIRED_CLAIM") reasons.push("CARRIER_AUTHORITY_UNRESOLVED")
      normalized = { documentId, status: claim.status, conditionsSatisfied: claim.conditionsSatisfied }
    }
    return { ...row, kind: requirement.kind, claim: normalized, reasons: [...new Set(reasons)].sort() }
  })
  const current = correctionHeads(evidence, e => e.requirementId)
  const checklist = requirements.map(q => {
    const heads = current.filter(e => e.requirementId === q.id), reasons = heads.length === 0 ? ["REQUIRED_EVIDENCE_MISSING"] : heads.length > 1 ? ["COMPETING_CURRENT_CLAIMS"] : [...heads[0]!.reasons]
    return { ...q, currentEvidenceIds: heads.map(e => e.id).sort(), evidenceComplete: reasons.length === 0, reasons }
  })
  if (checklist.some(q => !q.evidenceComplete)) holds.push("DECLARED_CHECKLIST_INCOMPLETE")
  const uniqueHolds = [...new Set(holds)].sort()
  return economicReceipt("logistics.oversize-dossier.receipt.v1", base, value, { ...binding, load, vehicle, route, movementStart, movementEnd,
    status: uniqueHolds.length ? "HELD" : "REVIEWABLE_DECLARED_DOSSIER", holds: uniqueHolds, checklist, evidence,
    reviewDisposition: "NOT_SUPPLIED_BY_THIS_COMPUTATION", issuerStatuses: current.filter(e => e.kind === "PERMIT").map(e => ({ requirementId: e.requirementId, evidenceId: e.id, status: e.claim.status })),
    statutoryChecklistCompletenessEstablished: false, regulatoryClassificationEstablished: false, issuerAuthenticityEstablished: false, carrierSuitabilityEstablished: false, insuranceCoverageVerified: false,
    clearanceSurveyQualified: false, bridgeEngineeringApproved: false, physicalCustodyVerified: false, permitFilingAuthorized: false, movementAuthorized: false, externalActionPerformed: false }, uniqueHolds.length > 0, "RETAINED_CLAIM_ASSESSMENT")
}
