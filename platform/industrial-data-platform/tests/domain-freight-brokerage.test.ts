import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { assessDomainFreightBrokerage, translateDomainFreightNotice } from "../src/logistics/domain-freight-brokerage"
import { domainFreightAirFixture, domainFreightBrokerageFixture, domainFreightSeaFixture } from "../src/pilot/domain-extensions-rehearsal"
import { executeOperationsTransformation } from "../src/pilot/operations-compute"

test("a complete declared resin brokerage stays a dry run with no geographic or agent authority", () => {
  const input = domainFreightBrokerageFixture(), prior = structuredClone(input)
  const receipt = assessDomainFreightBrokerage(input)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.evidenceMode, "RETAINED_CLAIM_ASSESSMENT")
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.authoritative, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.equal(receipt.result.status, "REVIEWABLE_DECLARATION")
  assert.equal(receipt.result.provenanceClass, "DECLARED_OBSERVATION")
  assert.equal(receipt.result.bookingStatus, "dry-run")
  assert.equal(receipt.result.quoteAccepted, false)
  assert.equal(receipt.result.paymentAuthorized, false)
  assert.equal(receipt.result.dispatchAuthorized, false)
  assert.equal(receipt.result.documentBytesAccepted, false)
  assert.equal(receipt.result.agentAuthorityEstablished, false)
  assert.equal(receipt.result.observedShipmentEstablished, false)
  assert.equal(receipt.result.physicalMovementEstablished, false)
  assert.equal(receipt.result.corridor.postgisInstalled, false)
  assert.equal(receipt.result.corridor.surveyedGeographyEstablished, false)
  assert.equal(receipt.result.corridor.spatialSqlAuthorized, false)
  assert.equal(receipt.result.corridor.vocabulary, "DECLARED_SOUTHERN_ONTARIO_POLYMER_CORRIDOR")
  assert.deepEqual(receipt.result.holds, [])
  assert.deepEqual(receipt.result.rates[0]!.amountMinor, 250000)
  assert.deepEqual(input, prior)
  assert.deepEqual(receipt, assessDomainFreightBrokerage(input))
})

test("the same complete claim marked synthetic cannot be read as an observed shipment", () => {
  const input = domainFreightBrokerageFixture()
  input.data.provenanceClass = "SYNTHETIC_SCENARIO"
  const receipt = assessDomainFreightBrokerage(input)
  assert.equal(receipt.evidenceMode, "SIMULATED")
  assert.equal(receipt.result.status, "SYNTHETIC_DRY_RUN")
  assert.equal(receipt.result.observedShipmentEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.partial, false)
})

test("unknown money, missing custody, excess mass and an unlisted corridor stay explicit holds", () => {
  let input = domainFreightBrokerageFixture()
  input.data.rates[0]!.amountMinor = null
  input.data.rates[0]!.currency = null
  input.data.rates[0]!.quoteDigest = null
  let receipt = assessDomainFreightBrokerage(input)
  assert.equal(receipt.result.status, "HELD")
  assert.ok(receipt.result.holds.includes("RATE_UNKNOWN"))
  assert.equal(receipt.result.rates[0]!.amountMinor, null)

  input = domainFreightBrokerageFixture()
  input.data.documents = input.data.documents.filter(row => row.kind !== "COA")
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("DOCUMENT_REQUIRED_MISSING:COA"))

  input = domainFreightBrokerageFixture()
  input.data.load.massKg = "25000"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("MASS_EXCEEDS_DECLARED_CAPACITY"))

  input = domainFreightBrokerageFixture()
  input.data.lane.corridorId = "corridor.unlisted"
  input.data.corridor.id = "corridor.unlisted"
  input.data.legs[0]!.corridorId = "corridor.unlisted"
  input.data.matches[0]!.corridorId = "corridor.unlisted"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("CORRIDOR_NOT_IN_DECLARED_VOCABULARY"))
  assert.equal(assessDomainFreightBrokerage(input).result.corridor.postgisInstalled, false)
})

test("competing custody holds, a later status head replaces the earlier claim, and execution requests are refused", () => {
  let input = domainFreightBrokerageFixture()
  input.data.documents.push({ ...input.data.documents[0]!, id: "bol-copy", occurrenceId: "occurrence-bol-copy" })
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("DOCUMENT_COMPETING:BOL"))

  input = domainFreightBrokerageFixture()
  input.data.statuses.push({ ...input.data.statuses[0]!, id: "status-transit", occurrenceId: "occurrence-status-transit", milestone: "IN_TRANSIT_CLAIM",
    occurredAt: "2026-10-29T11:00:30.000Z", receivedAt: "2026-10-29T11:02:00.000Z", supersedesIds: ["status"] })
  const moved = assessDomainFreightBrokerage(input)
  assert.deepEqual(moved.result.currentIds.statuses, ["status-transit"])
  assert.equal(moved.result.status, "REVIEWABLE_DECLARATION")
  assert.equal(moved.result.physicalMovementEstablished, false)

  input = domainFreightBrokerageFixture()
  input.data.bookings[0]!.requestStatus = "DISPATCH"
  assert.throws(() => assessDomainFreightBrokerage(input), /dry run/)
  input = domainFreightBrokerageFixture()
  input.data.corridor.nodes = [{ id: "node.windsor", sequence: 0 }, { id: "node.gta", sequence: 1 }, { id: "node.alliston", sequence: 2 }]
  input.data.lane.originId = "node.windsor"
  input.data.lane.destinationId = "node.alliston"
  input.data.legs[0]!.originId = "node.windsor"
  input.data.legs[0]!.destinationId = "node.alliston"
  input.data.matches[0]!.originId = "node.windsor"
  input.data.matches[0]!.destinationId = "node.alliston"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("CORRIDOR_NOT_FOLLOWING_DECLARED_ORDER"))
})

test("a carrier notice translates into an unbound claim and the registered kernel preserves the dry run", () => {
  const notice = translateDomainFreightNotice({ contract: "logistics.domain-freight-notice.v1", noticeId: "notice-1", carrierId: "carrier-A", shipmentRef: "shipment-1", milestone: "DELIVERED", occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T11:01:00.000Z" })
  assert.equal(notice.milestone, "DELIVERED_CLAIM")
  assert.equal(notice.admitted, false)
  assert.equal(notice.executionAuthorized, false)
  assert.equal(notice.observationBound, false)
  assert.throws(() => translateDomainFreightNotice({ contract: "logistics.domain-freight-notice.v1", noticeId: "notice-2", carrierId: "carrier-A", shipmentRef: "shipment-1", milestone: "RELEASED", occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T11:01:00.000Z" }), /milestone/)
  assert.throws(() => assessDomainFreightBrokerage(notice), /wrong contract|object required|unknown or missing fields/)

  const input = domainFreightBrokerageFixture()
  const output = executeOperationsTransformation("logistics.domain-freight-brokerage", input, input.tenantId) as ReturnType<typeof assessDomainFreightBrokerage>
  assert.equal(output.contract, "logistics.domain-freight-brokerage.receipt.v1")
  assert.equal(output.result.status, "REVIEWABLE_DECLARATION")
  assert.equal(output.executionAuthorized, false)
  assert.throws(() => executeOperationsTransformation("logistics.domain-freight-brokerage", input, "foreign-tenant"), /tenant/)
})

test("a declared air lab-sample move prices chargeable mass without a flight plan or filing authority", () => {
  const input = domainFreightAirFixture(), prior = structuredClone(input)
  const receipt = assessDomainFreightBrokerage(input)
  assert.equal(receipt.result.status, "REVIEWABLE_DECLARATION")
  assert.deepEqual(receipt.result.holds, [])
  assert.deepEqual(receipt.result.modes, ["land", "air"])
  assert.equal(receipt.result.volumetricMassKg, "1")
  assert.equal(receipt.result.chargeableMassKg, "2.5")
  assert.equal(receipt.result.rates[0]!.amountMinor, 1250)
  assert.equal(receipt.result.airspaceChecked, false)
  assert.equal(receipt.result.flightPlanAuthorized, false)
  assert.equal(receipt.result.customsFilingEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.result.bookingStatus, "dry-run")
  assert.equal(receipt.result.corridor.vocabulary, "DECLARED_AIR_SEA_GATEWAY_VOCABULARY")
  assert.equal(receipt.result.corridor.postgisInstalled, false)
  assert.deepEqual(input, prior)

  const synthetic = domainFreightAirFixture()
  synthetic.data.provenanceClass = "SYNTHETIC_SCENARIO"
  const simulated = assessDomainFreightBrokerage(synthetic)
  assert.equal(simulated.evidenceMode, "SIMULATED")
  assert.equal(simulated.result.status, "SYNTHETIC_DRY_RUN")
  assert.equal(simulated.result.observedShipmentEstablished, false)
})

test("air and sea gaps stay explicit and a machine cannot be rated as air cargo", () => {
  let input = domainFreightAirFixture()
  input.data.commodity.class = "RESIDUAL_MACHINERY"
  for (const match of input.data.matches) match.commodityClass = "RESIDUAL_MACHINERY"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("MODE_COMMODITY_UNSUPPORTED"))

  input = domainFreightAirFixture()
  input.data.load.lengthCm = null
  input.data.load.widthCm = null
  input.data.load.heightCm = null
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("CHARGEABLE_MASS_UNKNOWN"))

  input = domainFreightAirFixture()
  input.data.load.pieces = null
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("PIECES_UNKNOWN"))

  input = domainFreightAirFixture()
  input.data.dangerousGoods = []
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("DG_DECLARATION_MISSING"))

  input = domainFreightAirFixture()
  input.data.documents = input.data.documents.filter(row => row.kind !== "MAWB")
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("DOCUMENT_REQUIRED_MISSING:MAWB_OR_HAWB"))

  input = domainFreightAirFixture()
  input.data.legs[1]!.destinationId = "node.ord"
  input.data.legs[1]!.corridorId = "corridor.yyz-ord"
  input.data.matches[1]!.destinationId = "node.ord"
  input.data.matches[1]!.corridorId = "corridor.yyz-ord"
  input.data.lane.destinationId = "node.ord"
  input.data.corridor.nodes[2]!.id = "node.ord"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("GATEWAY_NOT_IN_DECLARED_VOCABULARY"))

  input = domainFreightAirFixture()
  input.data.schedules[0]!.cutoffAt = "2026-10-29T10:30:00.000Z"
  input.data.schedules[0]!.eventAt = "2026-10-29T10:00:00.000Z"
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("CUTOFF_AFTER_DEPARTURE"))

  input = domainFreightAirFixture()
  input.data.rates[0]!.amountMinor = 1251
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("RATE_EXTENSION_DIFFERENCE"))

  input = domainFreightAirFixture()
  input.data.rates[0]!.basisQuantity = "2"
  input.data.rates[0]!.amountMinor = 1000
  assert.ok(assessDomainFreightBrokerage(input).result.holds.includes("RATE_BASIS_MISMATCH"))
})

test("a declared sea machinery leg stays a dry run and does not accrue demurrage or stow the ship", () => {
  const input = domainFreightSeaFixture()
  const receipt = assessDomainFreightBrokerage(input)
  assert.equal(receipt.result.status, "REVIEWABLE_DECLARATION")
  assert.deepEqual(receipt.result.holds, [])
  assert.deepEqual(receipt.result.modes, ["sea"])
  assert.equal(receipt.result.vesselStabilityEstablished, false)
  assert.equal(receipt.result.stowageAuthorized, false)
  assert.equal(receipt.result.demurrageAccrualEstablished, false)
  assert.equal(receipt.result.customsFilingEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.result.bookingStatus, "dry-run")
  assert.equal(receipt.result.documents.some(row => row.kind === "BOL"), false)

  let held = domainFreightSeaFixture()
  held.data.documents = []
  assert.ok(assessDomainFreightBrokerage(held).result.holds.includes("DOCUMENT_REQUIRED_MISSING:MBL_OR_HBL"))

  held = domainFreightSeaFixture()
  held.data.legs[0]!.handlingClass = "LCL"
  held.data.matches[0]!.equipmentClass = "LCL"
  assert.ok(assessDomainFreightBrokerage(held).result.holds.includes("VOLUME_UNKNOWN"))

  held = domainFreightSeaFixture()
  held.data.clocks = []
  assert.ok(assessDomainFreightBrokerage(held).result.holds.includes("DEMURRAGE_CLOCK_UNKNOWN"))

  held = domainFreightSeaFixture()
  held.data.schedules[0]!.eventAt = "2026-10-29T11:00:00.000Z"
  held.data.schedules[0]!.cutoffAt = "2026-10-29T09:00:00.000Z"
  assert.ok(assessDomainFreightBrokerage(held).result.holds.includes("GATE_IN_AFTER_CUTOFF"))

  held = domainFreightSeaFixture()
  held.data.legs[0]!.handlingClass = "FCL"
  held.data.matches[0]!.equipmentClass = "FCL"
  assert.ok(assessDomainFreightBrokerage(held).result.holds.includes("DOCUMENT_REQUIRED_MISSING:CONTAINER_SEAL"))
  assert.equal(assessDomainFreightBrokerage(held).result.demurrageAccrualEstablished, false)
})
