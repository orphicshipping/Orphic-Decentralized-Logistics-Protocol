import type { PilotRehearsalCase } from "./rehearsal"

function fixture(id: string, tenantId: string) {
  const refs: string[] = []
  return {
    stamp(name: string, occurredAt = "2026-10-29T11:00:00.000Z", receivedAt = "2026-10-29T11:01:00.000Z") {
      const ref = `obs-pilot-${id}-${name}`; refs.push(ref)
      return { id: name, occurrenceId: `occurrence-${name}`, occurredAt, receivedAt, validFrom: "2026-10-29T00:00:00.000Z" as string | null,
        validUntil: "2026-10-30T00:00:00.000Z" as string | null, supersedesIds: [] as string[], partial: false, sourceObservationIds: [ref], conflictsWith: [] as string[] }
    },
    base() { return { contract: `logistics.${id}.request.v1`, tenantId, operationId: `example-${id}`, asOf: "2026-10-29T12:00:00.000Z", inputObservationIds: [...refs],
      support: { observedAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T11:01:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", partial: false, conflictsWith: [] as string[], sourceObservationIds: [...refs] } } },
  }
}
const measurement = (value: string | null, uncertaintyAbs: string | null, unit: string) => ({ value, uncertaintyAbs, unit })

export function polymerTransferFixture(tenantId = "pilot-huron-south") {
  const f = fixture("polymer-transfer", tenantId), binding = { caseId: "resin-case", producerId: "producer-A", materialId: "resin-A", grade: "grade-A", specificationRevision: "spec-r1", lotId: "producer-A-lot-1", facilityId: "transloader-A", transferId: "transfer-1" }
  const transferStart = "2026-10-29T10:00:00.000Z", transferEnd = "2026-10-29T11:00:00.000Z"
  const measurements = [
    { ...f.stamp("gross"), ...binding, kind: "GROSS", containerId: "truck-1", scaleId: "scale-1", calibrationId: "cal-1" as string | null, calibrationValidUntil: "2026-11-01T00:00:00.000Z" as string | null, measuredAt: "2026-10-29T10:59:00.000Z" as string | null, quantity: measurement("1400.1", "0.01", "kg") },
    { ...f.stamp("tare", "2026-10-29T09:55:00.000Z", "2026-10-29T09:56:00.000Z"), ...binding, kind: "TARE", containerId: "truck-1", scaleId: "scale-1", calibrationId: "cal-1" as string | null, calibrationValidUntil: "2026-11-01T00:00:00.000Z" as string | null, measuredAt: "2026-10-29T09:55:00.000Z" as string | null, quantity: measurement("1000", "0.02", "kg") },
  ]
  const moisture = [{ ...f.stamp("moisture", "2026-10-29T09:51:00.000Z", "2026-10-29T09:52:00.000Z"), ...binding, sampleId: "sample-1", sampledAt: "2026-10-29T09:50:00.000Z" as string | null, sampleLocationId: "railcar-1", methodId: "method-A", basis: "WET_MASS", instrumentId: "instrument-1", calibrationId: "lab-cal-1" as string | null, calibrationValidUntil: "2026-11-01T00:00:00.000Z" as string | null, measurement: measurement("10", "2", "mass-ppm") }]
  const cleaning = [{ ...f.stamp("cleaning", "2026-10-29T09:31:00.000Z", "2026-10-29T09:32:00.000Z"), ...binding, equipmentId: "hose-1", procedureRevision: "clean-r1", cleanedAt: "2026-10-29T09:30:00.000Z" as string | null, status: "COMPLETED_CLAIM", previousMaterialId: "prior-resin" as string | null, previousGrade: "prior-grade" as string | null, residual: measurement("0.001", "0.001", "kg") }]
  const splits = [{ ...f.stamp("split"), ...binding, sourceBatchId: "source-batch", destinationBatchId: "truck-batch", remainderBatchId: "railcar-remainder",
    sourceMassKg: "1000.3" as string | null, transferredMassKg: "400.1" as string | null, remainderMassKg: "600.1" as string | null, lossKg: "0.05" as string | null, sampleMassKg: "0.03" as string | null, residueMassKg: "0.02" as string | null }]
  const wms = [{ ...f.stamp("wms"), ...binding, sourceSystemId: "client-wms", stockRevision: "stock-r1", scope: "SOURCE_CONTAINER", containerId: "railcar-1", windowStart: transferStart, windowEnd: transferEnd, unit: "kg",
    openingKg: "1000.3" as string | null, receiptsKg: "0" as string | null, dispatchKg: "400.1" as string | null, samplesKg: "0.03" as string | null, lossKg: "0.05" as string | null, residueKg: "0.02" as string | null, closingKg: "600.1" as string | null, heldKg: "600.1" as string | null }]
  return { ...f.base(), data: { ...binding, transferStart, transferEnd, sourceContainerId: "railcar-1", destinationContainerId: "truck-1", equipmentIds: ["hose-1"], procedureRevision: "clean-r1",
    qualityProfile: { id: "customer-resin-profile", revision: "profile-r1", moistureMaxPpm: "20" as string | null, moistureBasis: "WET_MASS" as string | null, moistureMethodId: "method-A" as string | null,
      maxTareAgeSeconds: 3600 as number | null, maxSampleAgeSeconds: 3600 as number | null, maxCleaningAgeSeconds: 3600 as number | null, maxCarryoverKg: "0.01" as string | null, quantityToleranceKg: "0" as string | null }, measurements, moisture, cleaning, splits, wms } }
}

export function oversizeDossierFixture(tenantId = "pilot-huron-south") {
  const f = fixture("oversize-dossier", tenantId), binding = { caseId: "machine-case", shipmentId: "machine-shipment", loadId: "machine-load", loadRevision: "load-r1", vehicleId: "tractor-trailer", vehicleRevision: "vehicle-r1", carrierId: "carrier-A", routeId: "ontario-route", routeRevision: "route-r1", profileId: "client-move-profile", profileRevision: "profile-r1" }
  const kinds = ["PERMIT", "CLEARANCE", "LOAD_RATING", "SEASONAL_LIMIT", "ESCORT", "CARRIER_AUTHORITY", "INSURANCE", "HANDOFF"]
  const requirements = kinds.map((kind, i) => ({ id: `requirement-${i}`, kind, scopeId: ["CLEARANCE", "LOAD_RATING"].includes(kind) ? "bridge-1" : "ontario-route", issuerId: `issuer-${i}`, jurisdictionId: "Ontario",
    minimumCoverageMinor: kind === "INSURANCE" ? 100_000_000 : null, currency: kind === "INSURANCE" ? "CAD" : null, minimumClearanceMm: kind === "CLEARANCE" ? 100 : null, clearanceReferenceId: kind === "CLEARANCE" ? "survey-reference" : null,
    expectedFromPartyId: kind === "HANDOFF" ? "seller-A" : null, expectedToPartyId: kind === "HANDOFF" ? "carrier-A" : null, expectedSealId: kind === "HANDOFF" ? "seal-A" : null }))
  const claims: Record<string, unknown>[] = [
    { applicationId: "application-1", permitId: "permit-1", status: "ISSUED_CLAIM", conditionsSatisfied: true },
    { axis: "HEIGHT", measurementKind: "LOCAL_FREE_PASSAGE_DISTANCE", availableMm: 4500, uncertaintyMm: 50, referenceId: "survey-reference", surveyRevision: "survey-r1" },
    { ratingBasis: "EXACT_DECLARED_VEHICLE_CONFIGURATION", engineeringRevision: "engineering-r1", maxGrossKg: "60000", axleLimits: [{ axleId: "axle-1", maxKg: "25000" }, { axleId: "axle-2", maxKg: "35000" }] },
    { documentId: "season-r1", status: "SUPPORTED_CLAIM", conditionsSatisfied: true },
    { documentId: "escort-r1", status: "SUPPORTED_CLAIM", conditionsSatisfied: true },
    { documentId: "carrier-authority-r1", status: "SUPPORTED_CLAIM", conditionsSatisfied: true },
    { policyId: "policy-1", currency: "CAD", coverageMinor: 200_000_000, cargoExcluded: false, carrierId: "carrier-A" },
    { fromPartyId: "seller-A", toPartyId: "carrier-A", assetIds: ["machine-asset"], sealId: "seal-A", acknowledgementId: "handoff-ack", acknowledgedAt: "2026-10-29T11:00:30.000Z", condition: "MATCHING_CLAIM" },
  ]
  const evidence = requirements.map((q, i) => ({ ...f.stamp(`evidence-${i}`), ...binding, requirementId: q.id, issuerId: q.issuerId, jurisdictionId: q.jurisdictionId, scopeId: q.scopeId, evidenceRevision: "evidence-r1", claim: claims[i]! }))
  return { ...f.base(), data: { caseId: binding.caseId, shipmentId: binding.shipmentId, profileId: binding.profileId, profileRevision: binding.profileRevision,
    load: { id: binding.loadId, revision: binding.loadRevision, assetIds: ["machine-asset"], cargoClass: "MACHINERY", massKg: "30000" as string | null },
    vehicle: { id: binding.vehicleId, revision: binding.vehicleRevision, carrierId: binding.carrierId, loadedLengthMm: 18000 as number | null, loadedWidthMm: 3200 as number | null, loadedHeightMm: 4200 as number | null, loadedGrossKg: "50000" as string | null, axles: [{ id: "axle-1", weightKg: "20000" as string | null }, { id: "axle-2", weightKg: "30000" as string | null }] },
    route: { id: binding.routeId, revision: binding.routeRevision, segmentIds: ["road-1", "bridge-1"], jurisdictionIds: ["Ontario"] }, movementStart: "2026-10-29T13:00:00.000Z", movementEnd: "2026-10-29T15:00:00.000Z", requirements, evidence } }
}

export function domainFreightBrokerageFixture(tenantId = "pilot-huron-south") {
  const f = fixture("domain-freight-brokerage", tenantId)
  const binding = { caseId: "resin-brokerage", commodityId: "resin-A", shipmentId: "shipment-1" }
  const quote = `sha256:${"ab".repeat(32)}`
  const matches = [{ ...f.stamp("match"), ...binding, legId: "leg-land", carrierId: "carrier-A", equipmentClass: "DRY_VAN", commodityClass: "RESIN", originId: "node.alliston", destinationId: "node.windsor", corridorId: "corridor.alliston-gta-windsor", massCapacityKg: "20000" as string | null }]
  const rates = [{ ...f.stamp("rate"), ...binding, currency: "CAD" as string | null, amountMinor: 250000 as number | null, quoteDigest: quote as string | null, rateUnit: "PER_SHIPMENT", unitRateMinor: null as number | null, basisQuantity: null as string | null }]
  const bookings = [{ ...f.stamp("booking"), ...binding, requestStatus: "DRY_RUN_REQUEST", quoteDigest: quote as string | null, providerId: "provider-A" }]
  const statuses = [{ ...f.stamp("status"), ...binding, milestone: "TENDERED", carrierId: "carrier-A" }]
  const documents = [
    { ...f.stamp("bol"), ...binding, kind: "BOL", documentId: "bol-1", holderId: "carrier-A", digest: `sha256:${"11".repeat(32)}` },
    { ...f.stamp("coa"), ...binding, kind: "COA", documentId: "coa-1", holderId: "lab-A", digest: `sha256:${"22".repeat(32)}` },
  ]
  const agents = [{ ...f.stamp("agent"), ...binding, agentId: "agent-broker", role: "BROKER", qualificationId: "qualification-1" }]
  return { ...f.base(), data: { provenanceClass: "DECLARED_OBSERVATION", caseId: binding.caseId, shipmentId: binding.shipmentId,
    commodity: { class: "RESIN", commodityId: binding.commodityId },
    lane: { originId: "node.alliston", destinationId: "node.windsor", corridorId: "corridor.alliston-gta-windsor" },
    corridor: { id: "corridor.alliston-gta-windsor", revision: "corridor-r1", nodes: [{ id: "node.alliston", sequence: 0 }, { id: "node.gta", sequence: 1 }, { id: "node.windsor", sequence: 2 }] },
    movementStart: "2026-10-29T08:00:00.000Z", movementEnd: "2026-10-29T11:00:00.000Z",
    load: { massKg: "400.1" as string | null, pieces: null as number | null, volumeM3: null as string | null, lengthCm: null as number | null, widthCm: null as number | null, heightCm: null as number | null, volumetricDivisorCm3PerKg: null as number | null },
    legs: [{ id: "leg-land", sequence: 0, mode: "land", originId: "node.alliston", destinationId: "node.windsor", handlingClass: "DRY_VAN", corridorId: "corridor.alliston-gta-windsor" }],
    matches, rates, bookings, statuses, documents, agents, dangerousGoods: [] as unknown[], filings: [] as unknown[], schedules: [] as unknown[], clocks: [] as unknown[] } }
}

export function domainFreightAirFixture(tenantId = "pilot-huron-south") {
  const f = fixture("domain-freight-brokerage", tenantId)
  const binding = { caseId: "sample-air", commodityId: "sample-A", shipmentId: "shipment-air" }
  const quote = `sha256:${"cd".repeat(32)}`
  const lane = { originId: "node.alliston", destinationId: "node.yhm", corridorId: "corridor.alliston-yhm" }
  const matches = [
    { ...f.stamp("match-land"), ...binding, legId: "leg-land", carrierId: "carrier-A", equipmentClass: "LABORATORY", commodityClass: "LAB_SAMPLE", originId: "node.alliston", destinationId: "node.yyz", corridorId: "corridor.alliston-yyz", massCapacityKg: "1000" as string | null },
    { ...f.stamp("match-air"), ...binding, legId: "leg-air", carrierId: "carrier-air", equipmentClass: "LABORATORY", commodityClass: "LAB_SAMPLE", originId: "node.yyz", destinationId: "node.yhm", corridorId: "corridor.yyz-yhm", massCapacityKg: "1000" as string | null },
  ]
  const rates = [{ ...f.stamp("rate"), ...binding, currency: "CAD" as string | null, amountMinor: 1250 as number | null, quoteDigest: quote as string | null, rateUnit: "PER_CHARGEABLE_KG", unitRateMinor: 500 as number | null, basisQuantity: "2.5" as string | null }]
  const bookings = [{ ...f.stamp("booking"), ...binding, requestStatus: "DRY_RUN_REQUEST", quoteDigest: quote as string | null, providerId: "provider-air" }]
  const statuses = [{ ...f.stamp("status"), ...binding, milestone: "TENDERED", carrierId: "carrier-air" }]
  const documents = [
    { ...f.stamp("bol"), ...binding, kind: "BOL", documentId: "bol-air", holderId: "carrier-A", digest: `sha256:${"31".repeat(32)}` },
    { ...f.stamp("coa"), ...binding, kind: "COA", documentId: "coa-air", holderId: "lab-A", digest: `sha256:${"32".repeat(32)}` },
    { ...f.stamp("mawb"), ...binding, kind: "MAWB", documentId: "mawb-1", holderId: "carrier-air", digest: `sha256:${"33".repeat(32)}` },
  ]
  const agents = [{ ...f.stamp("agent"), ...binding, agentId: "agent-broker", role: "BROKER", qualificationId: "qualification-air" }]
  const dangerousGoods = [{ ...f.stamp("dg"), ...binding, status: "NOT_RESTRICTED", classId: null as string | null }]
  const filings = [{ ...f.stamp("filing"), ...binding, regime: "CUSTOMS", status: "NOT_REQUIRED" }]
  const schedules = [{ ...f.stamp("schedule"), ...binding, legId: "leg-air", cutoffAt: "2026-10-29T09:00:00.000Z" as string | null, eventAt: "2026-10-29T10:00:00.000Z" as string | null }]
  return { ...f.base(), data: { provenanceClass: "DECLARED_OBSERVATION", caseId: binding.caseId, shipmentId: binding.shipmentId,
    commodity: { class: "LAB_SAMPLE", commodityId: binding.commodityId }, lane,
    corridor: { id: lane.corridorId, revision: "air-r1", nodes: [{ id: "node.alliston", sequence: 0 }, { id: "node.yyz", sequence: 1 }, { id: "node.yhm", sequence: 2 }] },
    movementStart: "2026-10-29T08:00:00.000Z", movementEnd: "2026-10-29T11:00:00.000Z",
    load: { massKg: "2.5" as string | null, pieces: 1 as number | null, volumeM3: null as string | null, lengthCm: 20 as number | null, widthCm: 20 as number | null, heightCm: 15 as number | null, volumetricDivisorCm3PerKg: 6000 as number | null },
    legs: [
      { id: "leg-land", sequence: 0, mode: "land", originId: "node.alliston", destinationId: "node.yyz", handlingClass: "LABORATORY", corridorId: "corridor.alliston-yyz" },
      { id: "leg-air", sequence: 1, mode: "air", originId: "node.yyz", destinationId: "node.yhm", handlingClass: "LABORATORY", corridorId: "corridor.yyz-yhm" },
    ],
    matches, rates, bookings, statuses, documents, agents, dangerousGoods, filings, schedules, clocks: [] as unknown[] } }
}

export function domainFreightSeaFixture(tenantId = "pilot-huron-south") {
  const f = fixture("domain-freight-brokerage", tenantId)
  const binding = { caseId: "machine-sea", commodityId: "press-A", shipmentId: "shipment-sea" }
  const quote = `sha256:${"ef".repeat(32)}`
  const matches = [{ ...f.stamp("match"), ...binding, legId: "leg-sea", carrierId: "carrier-sea", equipmentClass: "RORO", commodityClass: "RESIDUAL_MACHINERY", originId: "node.port-halifax", destinationId: "node.port-montreal", corridorId: "corridor.halifax-montreal", massCapacityKg: "40000" as string | null }]
  const rates = [{ ...f.stamp("rate"), ...binding, currency: "USD" as string | null, amountMinor: 850000 as number | null, quoteDigest: quote as string | null, rateUnit: "PER_SHIPMENT", unitRateMinor: null as number | null, basisQuantity: null as string | null }]
  const bookings = [{ ...f.stamp("booking"), ...binding, requestStatus: "DRY_RUN_REQUEST", quoteDigest: quote as string | null, providerId: "provider-sea" }]
  const statuses = [{ ...f.stamp("status"), ...binding, milestone: "TENDERED", carrierId: "carrier-sea" }]
  const documents = [{ ...f.stamp("mbl"), ...binding, kind: "MBL", documentId: "mbl-1", holderId: "carrier-sea", digest: `sha256:${"44".repeat(32)}` }]
  const agents = [{ ...f.stamp("agent"), ...binding, agentId: "agent-broker", role: "BROKER", qualificationId: "qualification-sea" }]
  const filings = [{ ...f.stamp("filing"), ...binding, regime: "ACI", status: "DECLARED_FILED" }]
  const schedules = [{ ...f.stamp("schedule"), ...binding, legId: "leg-sea", cutoffAt: "2026-10-29T10:30:00.000Z" as string | null, eventAt: "2026-10-29T09:00:00.000Z" as string | null }]
  const clocks = [{ ...f.stamp("clock"), ...binding, legId: "leg-sea", kind: "DEMURRAGE", startedAt: "2026-10-29T09:00:00.000Z" as string | null, freeDays: null as number | null, tariffMinorPerDay: null as number | null }]
  return { ...f.base(), data: { provenanceClass: "DECLARED_OBSERVATION", caseId: binding.caseId, shipmentId: binding.shipmentId,
    commodity: { class: "RESIDUAL_MACHINERY", commodityId: binding.commodityId },
    lane: { originId: "node.port-halifax", destinationId: "node.port-montreal", corridorId: "corridor.halifax-montreal" },
    corridor: { id: "corridor.halifax-montreal", revision: "sea-r1", nodes: [{ id: "node.port-halifax", sequence: 0 }, { id: "node.port-montreal", sequence: 1 }] },
    movementStart: "2026-10-29T08:00:00.000Z", movementEnd: "2026-10-29T11:00:00.000Z",
    load: { massKg: "18000" as string | null, pieces: null as number | null, volumeM3: null as string | null, lengthCm: null as number | null, widthCm: null as number | null, heightCm: null as number | null, volumetricDivisorCm3PerKg: null as number | null },
    legs: [{ id: "leg-sea", sequence: 0, mode: "sea", originId: "node.port-halifax", destinationId: "node.port-montreal", handlingClass: "RORO", corridorId: "corridor.halifax-montreal" }],
    matches, rates, bookings, statuses, documents, agents, dangerousGoods: [] as unknown[], filings, schedules, clocks } }
}

export function domainFreightInlandResinFixture(tenantId = "pilot-huron-south") {
  const f = fixture("domain-freight-brokerage", tenantId)
  const binding = { caseId: "resin-inland", commodityId: "resin-sea", shipmentId: "shipment-inland" }
  const quote = `sha256:${"a1".repeat(32)}`
  const lane = { originId: "node.port-halifax", destinationId: "node.alliston", corridorId: "corridor.halifax-alliston" }
  const matches = [
    { ...f.stamp("match-sea"), ...binding, legId: "leg-sea", carrierId: "carrier-sea", equipmentClass: "FCL", commodityClass: "RESIN", originId: "node.port-halifax", destinationId: "node.port-montreal", corridorId: "corridor.halifax-montreal", massCapacityKg: "40000" as string | null },
    { ...f.stamp("match-land"), ...binding, legId: "leg-land", carrierId: "carrier-A", equipmentClass: "DRY_VAN", commodityClass: "RESIN", originId: "node.port-montreal", destinationId: "node.alliston", corridorId: "corridor.montreal-gta-alliston", massCapacityKg: "20000" as string | null },
  ]
  const rates = [{ ...f.stamp("rate"), ...binding, currency: "CAD" as string | null, amountMinor: 640000 as number | null, quoteDigest: quote as string | null, rateUnit: "PER_SHIPMENT", unitRateMinor: null as number | null, basisQuantity: null as string | null }]
  const bookings = [{ ...f.stamp("booking"), ...binding, requestStatus: "DRY_RUN_REQUEST", quoteDigest: quote as string | null, providerId: "provider-inland" }]
  const statuses = [{ ...f.stamp("status"), ...binding, milestone: "TENDERED", carrierId: "carrier-sea" }]
  const documents = [
    { ...f.stamp("bol"), ...binding, kind: "BOL", documentId: "bol-inland", holderId: "carrier-A", digest: `sha256:${"55".repeat(32)}` },
    { ...f.stamp("coa"), ...binding, kind: "COA", documentId: "coa-inland", holderId: "lab-A", digest: `sha256:${"56".repeat(32)}` },
    { ...f.stamp("mbl"), ...binding, kind: "MBL", documentId: "mbl-inland", holderId: "carrier-sea", digest: `sha256:${"57".repeat(32)}` },
    { ...f.stamp("seal"), ...binding, kind: "CONTAINER_SEAL", documentId: "seal-inland", holderId: "carrier-sea", digest: `sha256:${"58".repeat(32)}` },
  ]
  const agents = [{ ...f.stamp("agent"), ...binding, agentId: "agent-broker", role: "BROKER", qualificationId: "qualification-inland" }]
  const filings = [{ ...f.stamp("filing"), ...binding, regime: "ACI", status: "DECLARED_FILED" }]
  const schedules = [{ ...f.stamp("schedule"), ...binding, legId: "leg-sea", cutoffAt: "2026-10-29T10:30:00.000Z" as string | null, eventAt: "2026-10-29T09:00:00.000Z" as string | null }]
  const clocks = [{ ...f.stamp("clock"), ...binding, legId: "leg-sea", kind: "DEMURRAGE", startedAt: "2026-10-27T12:00:00.000Z" as string | null, freeDays: 1 as number | null, tariffMinorPerDay: 2500 as number | null }]
  return { ...f.base(), data: { provenanceClass: "DECLARED_OBSERVATION", caseId: binding.caseId, shipmentId: binding.shipmentId,
    commodity: { class: "RESIN", commodityId: binding.commodityId }, lane,
    corridor: { id: lane.corridorId, revision: "inland-r1", nodes: [{ id: "node.port-halifax", sequence: 0 }, { id: "node.port-montreal", sequence: 1 }, { id: "node.gta", sequence: 2 }, { id: "node.alliston", sequence: 3 }] },
    movementStart: "2026-10-29T08:00:00.000Z", movementEnd: "2026-10-29T11:00:00.000Z",
    load: { massKg: "12000" as string | null, pieces: null as number | null, volumeM3: null as string | null, lengthCm: null as number | null, widthCm: null as number | null, heightCm: null as number | null, volumetricDivisorCm3PerKg: null as number | null },
    legs: [
      { id: "leg-sea", sequence: 0, mode: "sea", originId: "node.port-halifax", destinationId: "node.port-montreal", handlingClass: "FCL", corridorId: "corridor.halifax-montreal" },
      { id: "leg-land", sequence: 1, mode: "land", originId: "node.port-montreal", destinationId: "node.alliston", handlingClass: "DRY_VAN", corridorId: "corridor.montreal-gta-alliston" },
    ],
    matches, rates, bookings, statuses, documents, agents, dangerousGoods: [] as unknown[], filings, schedules, clocks } }
}

export function physicalEconomyFixture(tenantId = "pilot-huron-south") {
  const f = fixture("physical-economy", tenantId), caseId = "molding-economy"
  const row = (id: string, side: string, mode: string, amount: number, count: string, unit: string) => ({ ...f.stamp(id), caseId, chargeId: `${mode}-${side}`, mode, category: "TRANSLOAD", side, responsiblePartyId: "client-A", recoverability: "RECOVERABLE",
    quantity: { dimension: unit === "kg" ? "MASS" : "COUNT", unit: unit as string | null, value: count as string | null }, rateUnit: unit as string | null, rateMinor: amount as number | null, claimedTotalMinor: (count === "1.005" ? 101 : amount) as number | null,
    allocationBasisId: "allocation-r1" as string | null, allocations: [{ objectId: "lot-A", weightPpm: 333333 as number | null }, { objectId: "order-A", weightPpm: 666667 as number | null }] })
  const rows = [row("plan-cost", "COST", "PLANNED", 100, "1.005", "kg"), row("plan-revenue", "REVENUE", "PLANNED", 150, "1", "item"), row("actual-cost", "COST", "OBSERVED_CLAIM", 300, "1", "item"), row("actual-revenue", "REVENUE", "OBSERVED_CLAIM", 400, "1", "item")]
  const capacities = [{ ...f.stamp("capacity"), caseId, capacityId: "press-capacity", mode: "PLANNED", resourceId: "press-1", dimension: "MASS", rateUnit: "kg-per-h" as string | null, ratePerHour: "100" as string | null, windowStart: "2026-10-29T13:00:00.000Z", windowEnd: "2026-10-29T15:00:00.000Z" }]
  const flow = (id: string, amount: string, start: string, end: string) => ({ ...f.stamp(id), caseId, flowId: id, mode: "PLANNED", resourceId: "press-1", fromId: "yard-A", toId: "yard-B", materialId: "resin-A", grade: "grade-A", specificationRevision: "spec-r1", quantity: { dimension: "MASS", unit: "kg" as string | null, value: amount as string | null }, windowStart: start, windowEnd: end, capacityId: "press-capacity", distribution: "UNIFORM_DECLARED_FLOW" })
  const flows = [flow("flow-A", "60", "2026-10-29T13:00:00.000Z", "2026-10-29T14:00:00.000Z"), flow("flow-B", "40", "2026-10-29T13:30:00.000Z", "2026-10-29T14:30:00.000Z")]
  const remedies = [{ ...f.stamp("remedy"), caseId, remedyId: "alternative-transfer", kind: "RESCHEDULE", baselineMode: "PLANNED", baselineCostRowIds: ["plan-cost"], proposedCostMinor: 80 as number | null, revenueDeltaMinor: 0 as number | null, assumptionIds: ["client-supplied-alternative"] }]
  return { ...f.base(), data: { caseId, currency: "CAD", rounding: "HALF_AWAY_FROM_ZERO_THEN_LARGEST_REMAINDER_OBJECT_ID", objects: [{ id: "yard-A", kind: "LOCATION" }, { id: "yard-B", kind: "LOCATION" }, { id: "press-1", kind: "MACHINE" }, { id: "lot-A", kind: "LOT" }, { id: "order-A", kind: "ORDER" }], rows, flows, capacities, remedies } }
}

/** These fixtures are synthetic supplied claims, never permits, bookings, or quality release. */
export function domainExtensionsRehearsalCases(tenantId = "pilot-huron-south"): PilotRehearsalCase[] {
  return [{ transformationId: "logistics.polymer-transfer", outputKind: "artifact", payload: polymerTransferFixture(tenantId) },
    { transformationId: "logistics.domain-freight-brokerage", outputKind: "artifact", payload: domainFreightBrokerageFixture(tenantId) },
    { transformationId: "logistics.oversize-dossier", outputKind: "artifact", payload: oversizeDossierFixture(tenantId) },
    { transformationId: "logistics.physical-economy", outputKind: "artifact", payload: physicalEconomyFixture(tenantId) }]
}
