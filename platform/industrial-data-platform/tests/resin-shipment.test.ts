import assert from "node:assert/strict"
import test from "node:test"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { assessResinShipment, RESIN_SIGNAL_KINDS, type ResinShipmentRequest } from "../src/logistics/resin-shipment"
import { resinShipmentFixture } from "../src/pilot/resin-shipment-rehearsal"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"
import { hashCanonical } from "../src/foundation/canonical"
import { capabilityCatalog } from "../src/capabilities/catalog"

const operation = "logistics.resin-shipment-assessment"
const fixture = () => resinShipmentFixture()
const run = (input = fixture()) => assessResinShipment(input)
function alignSources(input: ResinShipmentRequest) {
  const refs: string[] = []
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return
    if (Array.isArray(value)) { value.forEach(visit); return }
    for (const [key, child] of Object.entries(value)) {
      if (key === "sourceObservationIds" || key === "conflictsWith") refs.push(...child as string[])
      else visit(child)
    }
  }
  visit(input.data); input.inputObservationIds = [...new Set(refs)].sort()
}
const air = (input: ResinShipmentRequest) => input.data.scenarios.find(row => row.id === "air-critical")!
const ocean = (input: ResinShipmentRequest) => input.data.scenarios.find(row => row.id === "ocean")!
const row = (result: ReturnType<typeof run>, id = "air-critical") => result.result.scenarios.find(row => row.id === id)!

test("resin shipment assessment is available through the existing governed method catalog", () => {
  assert.ok(scalingTransformationCatalog(process.cwd()).find(item => item.id === "logistics.resin-shipment-assessment"))
  const catalog = capabilityCatalog(scalingTransformationCatalog(process.cwd()))
  const definition = catalog.definitions.find(item => item.id === operation)!
  assert.equal(definition.bundle, "logistics")
  assert.equal(definition.capabilitySubmission, "PINNED_METHOD_CONVENTIONS_ONLY")
})

test("four-to-six-day port delay is an interval with explicit stock and process exposure", () => {
  const result = run(), delayed = row(result, "ocean"), accelerated = row(result)
  assert.deepEqual(delayed.arrivalWindow, { earliestAt: "2026-11-14T12:00:00.000Z", latestAt: "2026-11-16T12:00:00.000Z" })
  assert.deepEqual(delayed.stockCover, { status: "EXCEEDS", lateSeconds: { lower: 86_400, upper: 259_200 } })
  assert.deepEqual(delayed.processWindow, { status: "OVERLAPS", lateSeconds: { lower: 0, upper: 86_400 } })
  assert.equal(delayed.status, "HELD")
  assert.equal(accelerated.status, "REVIEW_CANDIDATE")
  assert.deepEqual(result.result.reviewOrder, ["air-critical"])
  assert.deepEqual(result.result.bottleneckIds, ["signal-PORT_CONGESTION"])
  assert.equal(accelerated.fullShipmentCovered, false); assert.equal(accelerated.criticalMassCovered, true)
  assert.equal(result.result.criticalMassG, 20_000); assert.equal(result.result.totalMassG, 1_000_000)
  assert.equal(result.result.notificationsEmitted, false); assert.equal(result.result.bookingChangesSubmitted, false)
  assert.equal(result.result.continuousMonitoringInstalled, false); assert.equal(result.result.gradeSubstitutionAuthorized, false)
  assert.equal(result.executionAuthorized, false); assert.equal(result.authoritative, false); assert.equal(result.standing, "UNADMITTED")
})

test("a complete negative assessment stays distinct from incomplete evidence and review eligibility", () => {
  const result = run()
  assert.equal(result.partial, false)
  assert.equal(result.status, "COMPUTED")
  assert.equal(row(result, "ocean").assessmentComplete, true)
  assert.equal(row(result, "ocean").status, "HELD")
  const input = fixture(); air(input).capacity!.confirmedMassG = 0
  assert.equal(row(run(input)).assessmentComplete, true)
  assert.equal(row(run(input)).status, "HELD")
  air(input).capacity!.confirmedMassG = 20_000; air(input).handling!.compatibility = "UNSUPPORTED"
  assert.equal(row(run(input)).assessmentComplete, true)
  assert.equal(row(run(input)).status, "HELD")
  air(input).handling!.compatibility = "SUPPORTED"; air(input).additionalCost = { currency: "USD", lowerMinor: 0, upperMinor: 0 }
  assert.equal(row(run(input)).status, "REVIEW_CANDIDATE")
  assert.deepEqual(row(run(input)).additionalCost, { currency: "USD", lowerMinor: 0, upperMinor: 0 })
  air(input).additionalCost = null
  assert.equal(row(run(input)).assessmentComplete, false)
  assert.equal(run(input).partial, true)
})

test("explicit serial-stage increments add bounds without averaging or clipping; duplicate signal reuse refuses", () => {
  const input = fixture()
  ocean(input).delayStages.push({ id: "additional-rail", delaySeconds: { lower: 86_400, upper: 2 * 86_400 }, signalIds: ["signal-RAIL_DWELL"] })
  const result = row(run(input), "ocean")
  assert.deepEqual(result.arrivalWindow, { earliestAt: "2026-11-15T12:00:00.000Z", latestAt: "2026-11-18T12:00:00.000Z" })
  assert.equal(result.handlingWindow.status, "OVERLAPS")
  ocean(input).delayStages[1].signalIds = ["signal-PORT_CONGESTION"]
  assert.throws(() => run(input), /Duplicate delay-stage signal use/)
})

test("an undersized critical split cannot be recommended and material capacity is checked against allocation", () => {
  const input = fixture(); air(input).allocatedMassG = 19_999
  assert.ok(row(run(input)).reasons.includes("CRITICAL_LOT_NOT_COVERED"))
  assert.deepEqual(run(input).result.reviewOrder, [])
  air(input).allocatedMassG = 20_000; air(input).capacity!.confirmedMassG = 19_999
  assert.ok(row(run(input)).reasons.includes("CAPACITY_BELOW_ALLOCATED_MASS"))
})

test("deadline equality is within; a straddled process or stock window stays held", () => {
  const input = fixture(); input.data.shipment.requiredByAt = "2026-11-12T12:00:00.000Z"; input.data.shipment.stockCoverUntil = input.data.shipment.requiredByAt
  assert.equal(row(run(input)).status, "REVIEW_CANDIDATE")
  air(input).baselineArrival!.latestAt = "2026-11-12T12:00:00.001Z"
  const result = row(run(input))
  assert.equal(result.processWindow.status, "OVERLAPS"); assert.equal(result.stockCover.status, "OVERLAPS")
  assert.deepEqual(result.processWindow.lateSeconds, { lower: 0, upper: 0.001 })
  assert.equal(result.status, "HELD")
})

test("unknown costs, capacity, stock and windows never become zero or safe defaults", () => {
  const changes: [string, (input: ResinShipmentRequest) => void][] = [
    ["ADDITIONAL_COST_UNKNOWN", input => { air(input).additionalCost = null }],
    ["CAPACITY_UNKNOWN", input => { air(input).capacity = null }],
    ["CAPACITY_UNKNOWN", input => { air(input).capacity!.confirmedMassG = null }],
    ["STOCK_COVER_UNKNOWN", input => { input.data.shipment.stockCoverUntil = null }],
    ["PROCESS_DEADLINE_UNKNOWN", input => { input.data.shipment.requiredByAt = null }],
    ["HANDLING_WINDOW_UNKNOWN", input => { input.data.shipment.handlingWindow.untilAt = null }],
    ["BASELINE_ARRIVAL_UNKNOWN", input => { air(input).baselineArrival = null }],
    ["INCREMENTAL_DELAY_UNKNOWN", input => { air(input).delayStages.push({ id: "unobserved-delay", delaySeconds: null, signalIds: ["signal-PORT_CONGESTION"] }) }],
  ]
  for (const [reason, change] of changes) {
    const input = fixture(); change(input); alignSources(input); const result = row(run(input))
    assert.ok(result.reasons.includes(reason), reason); assert.equal(result.status, "HELD")
    if (reason === "ADDITIONAL_COST_UNKNOWN") assert.equal(result.additionalCost, null)
    if (reason === "INCREMENTAL_DELAY_UNKNOWN" || reason === "BASELINE_ARRIVAL_UNKNOWN") assert.equal(result.arrivalWindow, null)
  }
})

test("each scenario exposes required signal coverage; no empty feed set establishes a clear corridor", () => {
  const input = fixture(); air(input).signalIds = []
  const result = row(run(input))
  assert.deepEqual([...result.missingSignalKinds].sort(), [...RESIN_SIGNAL_KINDS].sort())
  assert.equal(result.status, "HELD")
  const unknown = fixture(); unknown.data.signals[0].state = "UNKNOWN"
  assert.ok(row(run(unknown)).reasons.includes(`SIGNAL_HELD:${unknown.data.signals[0].id}`))
})

test("partial, stale, expired, missing and future support stays visible and prevents recommendation", () => {
  const changes: ((input: ResinShipmentRequest) => void)[] = [
    input => { input.data.signals[0].support.partial = true },
    input => { input.data.signals[0].support.observedAt = "2026-10-26T12:00:00.000Z" },
    input => { air(input).support.validUntil = input.asOf },
    input => { air(input).support.validUntil = "2026-11-12T12:00:00.000Z" },
    input => { air(input).capacity!.observedAt = null },
    input => { air(input).handling!.receivedAt = "2026-10-29T12:00:00.000Z" },
    input => { air(input).support.observedAt = "2026-10-29T12:00:00.000Z" },
    input => { input.data.policy.maxForecastSeconds = 86_400 },
  ]
  for (const change of changes) { const input = fixture(); change(input); assert.equal(row(run(input)).status, "HELD") }
})

test("one-sided known conflicts hold every use of the evidence without averaging", () => {
  const input = fixture(); input.data.signals[0].support.conflictsWith = [air(input).support.sourceObservationIds[0]]
  alignSources(input)
  assert.ok(row(run(input)).reasons.includes("KNOWN_CONFLICT_WITH_SOURCE"))
  assert.equal(run(input).result.bottleneckIds.length, 0)
})

test("an unused signal received after asOf cannot rewrite the earlier assessment via a conflict link", () => {
  const input = fixture()
  input.data.signals.push({ id: "late-signal", kind: "PORT_CONGESTION", scopeId: "other-scope", state: "CONSTRAINT", support: { ...structuredClone(input.data.signals[0].support), receivedAt: "2026-10-28T12:00:00.001Z", conflictsWith: [air(input).support.sourceObservationIds[0]], sourceObservationIds: ["obs-late-source"] } })
  alignSources(input)
  assert.equal(row(run(input)).status, "REVIEW_CANDIDATE")
  assert.ok(run(input).result.signals.find(row => row.id === "late-signal")!.reasons.includes("RECEIVED_AFTER_AS_OF"))
  input.asOf = "2026-10-28T12:00:00.001Z"
  assert.ok(row(run(input)).reasons.includes("KNOWN_CONFLICT_WITH_SOURCE"))
})

test("material-specific handling applicability is explicit; unsupported compatibility remains held", () => {
  const input = fixture(); input.data.shipment.handlingWindow = { required: false, untilAt: null }
  assert.equal(row(run(input)).handlingWindow.status, "NOT_APPLICABLE")
  assert.equal(row(run(input)).status, "REVIEW_CANDIDATE")
  air(input).handling!.compatibility = "UNKNOWN"
  assert.ok(row(run(input)).reasons.includes("HANDLING_COMPATIBILITY_UNSUPPORTED_OR_UNKNOWN"))
  input.data.shipment.handlingWindow.untilAt = "2026-11-20T00:00:00.000Z"
  assert.throws(() => run(input), /inapplicable handling window/)
})

function alternative(input: ResinShipmentRequest) {
  const scenario = air(input); scenario.kind = "ALTERNATIVE_GRADE"; scenario.gradeId = "alternative-grade"
  scenario.materialApproval = { ...structuredClone(scenario.support), shipmentId: input.data.shipment.id, customerId: input.data.shipment.customerId, producerId: scenario.producerId, gradeId: scenario.gradeId, specificationRevision: scenario.specificationRevision }
  return scenario
}

test("alternative grade requires exact shipment/customer/producer/grade/specification approval support", () => {
  const input = fixture(); const scenario = alternative(input)
  assert.equal(row(run(input)).status, "REVIEW_CANDIDATE")
  assert.equal(row(run(input)).customerMaterialApproval, "DECLARED_REFERENCE_ONLY")
  assert.equal(run(input).result.gradeSubstitutionAuthorized, false)
  for (const key of ["shipmentId", "customerId", "producerId", "gradeId", "specificationRevision"] as const) {
    const bad = structuredClone(input); air(bad).materialApproval![key] = "other"
    assert.equal(row(run(bad)).customerMaterialApproval, "MISSING_OR_MISMATCHED", key)
    assert.equal(row(run(bad)).status, "HELD", key)
  }
  scenario.materialApproval!.validUntil = input.asOf
  assert.equal(row(run(input)).customerMaterialApproval, "HELD_DECLARED_REFERENCE")
  scenario.materialApproval = null
  assert.ok(row(run(input)).reasons.includes("EXACT_CUSTOMER_MATERIAL_APPROVAL_MISSING"))
})

test("unlabelled producer, grade or specification changes cannot bypass the alternative profile", () => {
  for (const key of ["producerId", "gradeId", "specificationRevision"] as const) {
    const input = fixture(); air(input)[key] = "other"
    assert.throws(() => run(input), /explicit alternative-grade/)
  }
})

test("review order compares worst-case arrival only and does not optimize mixed-currency prices", () => {
  const input = fixture(), other = structuredClone(air(input)); other.id = "later-cheap"; other.kind = "REROUTE_GATEWAY"
  other.baselineArrival = { earliestAt: "2026-11-13T00:00:00.000Z", latestAt: "2026-11-13T00:00:00.000Z" }
  other.additionalCost = { currency: "CAD", lowerMinor: 1, upperMinor: 2 }; input.data.scenarios.push(other)
  assert.deepEqual(run(input).result.reviewOrder, ["air-critical", "later-cheap"])
  assert.equal(row(run(input), "later-cheap").additionalCost!.currency, "CAD")
})

test("exact lineage includes excluded/future/conflicting support and rejects omitted or invented sources", () => {
  const missing = fixture(); missing.inputObservationIds.pop(); assert.throws(() => run(missing), /lineage/)
  const extra = fixture(); extra.inputObservationIds.push("obs-unrepresented"); assert.throws(() => run(extra), /lineage/)
  const conflict = fixture(); conflict.data.signals[0].support.conflictsWith = ["obs-conflict"]
  assert.throws(() => run(conflict), /lineage/); alignSources(conflict); assert.equal(run(conflict).partial, true)
})

test("receipts are deterministic, immutable-input projections and supervisor rejects modified results", () => {
  const input = fixture(), before = structuredClone(input), result = run(input)
  assert.deepEqual(input, before); assert.deepEqual(result, run(input))
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(executeOperationsTransformation(operation, input, input.tenantId), result)
  assert.throws(() => executeOperationsTransformation(operation, input, "foreign-tenant"), /tenant/)
  const forged = structuredClone(result); forged.result.gradeSubstitutionAuthorized = true
  assert.throws(() => validateOperationsOutput(operation, input, input.tenantId, forged), /exact tenant-bound deterministic request/)
})

test("malformed units, calendar instants, bounds, references and authority metadata refuse", () => {
  const changes: ((input: ResinShipmentRequest) => void)[] = [
    input => { input.data.shipment.criticalMassG = 0 },
    input => { input.data.shipment.totalMassG = Number.MAX_SAFE_INTEGER + 1 },
    input => { ocean(input).delayStages[0].delaySeconds!.lower = -1 },
    input => { ocean(input).delayStages[0].delaySeconds!.upper = NaN },
    input => { ocean(input).delayStages[0].delaySeconds!.lower = 1.5 },
    input => { ocean(input).delayStages[0].delaySeconds = { lower: 2, upper: 1 } },
    input => { input.asOf = "2026-02-30T12:00:00.000Z" },
    input => { input.asOf = "2026-10-28T08:00:00-04:00" },
    input => { air(input).signalIds.push("unknown-signal") },
    input => { input.data.signals.push(structuredClone(input.data.signals[0])) },
    input => { input.inputObservationIds.push(input.inputObservationIds[0]) },
    input => { Object.assign(air(input), { executionAuthorized: true }) },
    input => { Object.assign(air(input), { tenantId: "foreign" }) },
    input => { Object.assign(air(input), { token: "forbidden" }) },
    input => { air(input).additionalCost!.lowerMinor = -1 },
    input => { air(input).additionalCost!.currency = "usd" },
    input => { input.data.scenarios = Array.from({ length: 17 }, () => structuredClone(air(input))) },
  ]
  for (const change of changes) { const input = fixture(); change(input); assert.throws(() => run(input)) }
  const cyclic = fixture(); Object.assign(cyclic.data, { cycle: cyclic }); assert.throws(() => run(cyclic), /acyclic|Acyclic/)
  const getter = fixture(); Object.defineProperty(getter.data, "extra", { get: () => { throw Error("must not run") }, enumerable: true })
  assert.throws(() => run(getter), /Accessors/)
})
