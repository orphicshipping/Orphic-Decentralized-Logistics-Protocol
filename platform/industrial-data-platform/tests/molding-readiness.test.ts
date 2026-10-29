import assert from "node:assert/strict"
import test from "node:test"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { assessMoldingReadiness, type MoldingReadinessRequest } from "../src/logistics/molding-readiness"
import { moldingReadinessFixture } from "../src/pilot/molding-readiness-rehearsal"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"
import { hashCanonical } from "../src/foundation/canonical"

const operation = "logistics.molding-readiness", fixture = () => moldingReadinessFixture()
const run = (input = fixture()) => assessMoldingReadiness(input)
const plan = (input: MoldingReadinessRequest, id = "baseline") => input.data.plans.find(row => row.id === id)!
const step = (input: MoldingReadinessRequest, id: string, planId = "baseline") => plan(input, planId).steps.find(row => row.id === id)!
const result = (output: ReturnType<typeof run>, id = "baseline") => output.result.scenarios.find(row => row.id === id)!
function sources(input: MoldingReadinessRequest) {
  const values: string[] = []
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return
    if (Array.isArray(value)) { value.forEach(visit); return }
    for (const [key, child] of Object.entries(value)) {
      if (key === "sourceObservationIds" || key === "conflictsWith") values.push(...child as string[])
      else visit(child)
    }
  }
  visit(input.data)
  input.inputObservationIds = [...new Set(values)].sort()
}

test("linked molding readiness is available through the governed method catalog", () => {
  assert.ok(scalingTransformationCatalog(process.cwd()).find(item => item.id === "logistics.molding-readiness"))
})

test("mold-bound production does not improve when only the resin is expedited", () => {
  const output = run(), baseline = result(output), air = result(output, "air-only")
  assert.deepEqual(baseline.conditionalReadinessWindow, { earliestAt: "2026-11-20T00:00:00.000Z", latestAt: "2026-11-21T00:00:00.000Z" })
  assert.deepEqual(air.conditionalReadinessWindow, baseline.conditionalReadinessWindow)
  assert.deepEqual(air.modeledEndpointAdvanceSeconds, { earliest: 0, latest: 0 })
  assert.deepEqual(baseline.criticalDependencyIds, ["mold", "qualification", "ready", "setup"])
  assert.equal(baseline.deadline.status, "OVERLAPS"); assert.equal(baseline.status, "HELD")
  assert.equal(baseline.assessmentComplete, true); assert.equal(output.partial, false)
})

test("earlier tooling exposes a different material bottleneck and combined changes improve the endpoint", () => {
  const output = run(), earlier = result(output, "earlier-tool"), both = result(output, "air-and-earlier-tool")
  assert.deepEqual(earlier.conditionalReadinessWindow, { earliestAt: "2026-11-15T00:00:00.000Z", latestAt: "2026-11-17T00:00:00.000Z" })
  assert.deepEqual(both.conditionalReadinessWindow, { earliestAt: "2026-11-15T00:00:00.000Z", latestAt: "2026-11-16T00:00:00.000Z" })
  assert.ok(earlier.criticalDependencyIds.includes("material")); assert.equal(earlier.status, "REVIEW_CANDIDATE")
  assert.deepEqual(both.modeledEndpointAdvanceSeconds, { earliest: 5 * 86_400, latest: 5 * 86_400 })
  assert.deepEqual(output.result.reviewOrder, ["air-and-earlier-tool", "earlier-tool"])
  assert.equal(output.result.physicalProductionReady, false); assert.equal(output.result.equipmentMovementAuthorized, false)
  assert.equal(output.result.materialSubstitutionAuthorized, false); assert.equal(output.result.residualValuationEstablished, false)
  assert.equal(output.result.profitabilityEstablished, false); assert.equal(output.executionAuthorized, false)
})

test("site work-window opening becomes an explicit driver and closing-time equality is allowed", () => {
  const input = fixture()
  step(input, "qualification").workWindow = { opensAt: "2026-11-21T00:00:00.000Z", closesAt: "2026-11-21T12:00:00.000Z" }
  let row = result(run(input))
  assert.deepEqual(row.conditionalReadinessWindow, { earliestAt: "2026-11-21T12:00:00.000Z", latestAt: "2026-11-21T12:00:00.000Z" })
  assert.deepEqual(row.criticalWorkWindowStepIds, ["qualification"])
  assert.equal(row.nodes.find(node => node.id === "qualification")!.reasons.includes("WORK_ACCESS_WINDOW_EXCEEDED"), false)
  step(input, "qualification").workWindow!.closesAt = "2026-11-21T11:59:59.999Z"
  row = result(run(input))
  assert.ok(row.nodes.find(node => node.id === "qualification")!.reasons.includes("WORK_ACCESS_WINDOW_EXCEEDED"))
  assert.equal(row.assessmentComplete, true)
})

test("all tied latest dependencies are retained instead of selecting a unique causal bottleneck", () => {
  const input = fixture(); step(input, "machine").availableAt = { earliestAt: "2026-11-17T12:00:00.000Z", latestAt: "2026-11-18T12:00:00.000Z" }
  const row = result(run(input)), setup = row.nodes.find(node => node.id === "setup")!
  assert.deepEqual(setup.latestDrivers, [{ kind: "DEPENDENCY", id: "machine-install" }, { kind: "DEPENDENCY", id: "mold" }])
  assert.ok(row.criticalDependencyIds.includes("mold")); assert.ok(row.criticalDependencyIds.includes("machine"))
})

test("machine installation can proceed during mold transit; task records stay bound to that machine", () => {
  const input = fixture(), row = result(run(input))
  assert.deepEqual(row.nodes.find(node => node.id === "machine-install")!.window, { earliestAt: "2026-11-13T12:00:00.000Z", latestAt: "2026-11-13T12:00:00.000Z" })
  assert.deepEqual(row.nodes.find(node => node.id === "mold")!.window, { earliestAt: "2026-11-18T12:00:00.000Z", latestAt: "2026-11-19T12:00:00.000Z" })
  step(input, "machine-install").assetId = "a-different-press"
  assert.throws(() => run(input), /machine identity/)
})

test("missing mold identity or mandatory ordering cannot create production readiness", () => {
  const input = fixture(); step(input, "mold").kind = "RESOURCE_AVAILABLE"
  let row = result(run(input))
  assert.ok(row.missingRequiredRoles.includes("MOLD_ON_SITE")); assert.equal(row.conditionalReadinessWindow, null)
  assert.equal(row.assessmentComplete, false); assert.equal(row.status, "HELD")
  const order = fixture(); step(order, "qualification").dependsOn = ["machine", "material"]
  step(order, "ready").dependsOn = ["qualification", "setup"]
  row = result(run(order))
  assert.ok(row.nodes.find(node => node.id === "qualification")!.reasons.includes("QUALIFICATION_REQUIRES_SETUP_AND_MATERIAL"))
  assert.equal(row.conditionalReadinessWindow, null)
})

test("material must be a prerequisite of qualification and available at the declared customer site", () => {
  const input = fixture(); step(input, "qualification").dependsOn = ["setup"]
  const row = result(run(input))
  assert.ok(row.missingRequiredRoles.includes("MATERIAL_ON_SITE")); assert.equal(row.conditionalReadinessWindow, null)
  const wrong = fixture(); wrong.data.material.targetSiteId = "another-site"
  assert.throws(() => run(wrong), /destination differ/)
  Object.assign(wrong.data.material, { targetSiteId: wrong.data.case.siteId, milestone: "VESSEL_AT_PORT" })
  assert.throws(() => run(wrong), /customer availability/)
})

test("unknown machine, duration, access or process demand is held without zero/default substitution", () => {
  const changes: ((input: MoldingReadinessRequest) => void)[] = [
    input => { step(input, "machine").availableAt = null },
    input => { step(input, "setup").durationSeconds = null },
    input => { step(input, "qualification").workWindow = null },
    input => { step(input, "machine").siteId = null },
    input => { input.data.case.requiredMaterialMassG = null },
    input => { input.data.case.requiredByAt = null },
    input => { input.data.case.usableUntilAt = null },
  ]
  for (const change of changes) { const input = fixture(); change(input); const row = result(run(input)); assert.equal(row.assessmentComplete, false); assert.equal(row.status, "HELD") }
})

test("known incompatible assets and insufficient material are complete negative assessments", () => {
  const input = fixture(); step(input, "machine").compatibility = "UNSUPPORTED"
  const row = result(run(input))
  assert.equal(row.assessmentComplete, true); assert.equal(row.status, "HELD")
  assert.ok(row.nodes.find(node => node.id === "machine")!.reasons.includes("COMPATIBILITY_UNSUPPORTED"))
  const mass = fixture(); mass.data.case.requiredMaterialMassG = 1_000_000
  const air = result(run(mass), "air-only")
  assert.equal(air.assessmentComplete, true)
  assert.ok(air.nodes.find(node => node.id === "material")!.reasons.includes("MATERIAL_ALLOCATION_BELOW_PROCESS_REQUIREMENT"))
})

test("remaining use time is bounded but does not establish residual equipment value or net profit", () => {
  const input = fixture()
  assert.deepEqual(result(run(input)).remainingUseSeconds, { lower: 86_400, upper: 2 * 86_400 })
  input.data.policy.minimumUsefulSeconds = 86_401
  assert.ok(result(run(input)).reasons.includes("MINIMUM_USE_WINDOW_NOT_ASSURED"))
  input.data.policy.minimumUsefulSeconds = null; input.data.case.usableUntilAt = null
  assert.equal(result(run(input)).remainingUseSeconds, null)
  assert.equal(run(input).result.residualValuationEstablished, false)
})

test("process compatibility is an explicit exact binding rather than inherited from a shipment-grade approval", () => {
  for (const field of ["producerId", "gradeId", "materialSpecificationRevision", "machineAssetId", "moldAssetId", "processSpecificationRevision"] as const) {
    const input = fixture(); plan(input).processCompatibility![field] = "a-different-object"
    assert.throws(() => run(input), /Process compatibility/)
  }
  const unknown = fixture(); plan(unknown).processCompatibility = null; sources(unknown)
  assert.equal(result(run(unknown)).assessmentComplete, false)
  assert.ok(result(run(unknown)).reasons.includes("PROCESS_COMPATIBILITY_UNKNOWN"))
  const negative = fixture(); plan(negative).processCompatibility!.status = "UNSUPPORTED"
  assert.equal(result(run(negative)).assessmentComplete, true)
  assert.ok(result(run(negative)).reasons.includes("PROCESS_COMPATIBILITY_UNSUPPORTED"))
})

test("customer and process approval support must cover the later process use, including alternative grades", () => {
  const input = fixture(), material = input.data.material.data.scenarios.find(row => row.id === "air-critical")!
  material.kind = "ALTERNATIVE_GRADE"; material.gradeId = "alternate-grade-demo"
  material.materialApproval = { ...structuredClone(material.support), shipmentId: input.data.case.materialShipmentId, customerId: input.data.case.customerId, producerId: material.producerId, gradeId: material.gradeId, specificationRevision: material.specificationRevision }
  assert.throws(() => run(input), /Process compatibility/)
  for (const candidate of input.data.plans.filter(row => row.materialScenarioId === material.id)) candidate.processCompatibility!.gradeId = material.gradeId
  assert.equal(result(run(input), "air-and-earlier-tool").status, "REVIEW_CANDIDATE")
  material.materialApproval.validUntil = "2026-11-13T00:00:00.000Z"
  assert.ok(result(run(input), "air-and-earlier-tool").reasons.includes("MATERIAL_APPROVAL_EXPIRES_BEFORE_USE"))
  material.materialApproval.validUntil = "2026-11-30T00:00:00.000Z"
  plan(input, "air-and-earlier-tool").processCompatibility!.support.validUntil = "2026-11-16T00:00:00.000Z"
  assert.ok(result(run(input), "air-and-earlier-tool").reasons.includes("PROCESS_COMPATIBILITY_EXPIRES_BEFORE_USE"))
})

test("case/site/process/customer mismatches, cycles, unknown references and disconnected evidence refuse", () => {
  const changes: ((input: MoldingReadinessRequest) => void)[] = [
    input => { step(input, "mold").siteId = "other-site" },
    input => { step(input, "setup").processSpecificationRevision = "other-process" },
    input => { input.data.case.customerId = "other-customer" },
    input => { input.data.case.materialShipmentId = "other-shipment" },
    input => { step(input, "setup").dependsOn = ["qualification"] },
    input => { step(input, "ready").dependsOn.push("missing-step") },
    input => { const extra = structuredClone(step(input, "machine")); extra.id = "unused"; plan(input).steps.push(extra) },
    input => { step(input, "mold").id = "material" },
    input => { input.data.baselinePlanId = "unknown-plan" },
    input => { plan(input).materialScenarioId = "unknown-material" },
  ]
  for (const change of changes) { const input = fixture(); change(input); assert.throws(() => run(input)) }
})

test("stale/partial evidence stays held; future receipts cannot contribute a readiness date", () => {
  const input = fixture(); step(input, "mold").support.partial = true
  assert.equal(result(run(input)).status, "HELD"); assert.equal(run(input).partial, true)
  step(input, "mold").support.partial = false; step(input, "mold").support.observedAt = "2026-10-25T00:00:00.000Z"
  assert.ok(result(run(input)).nodes.find(node => node.id === "mold")!.reasons.includes("EVIDENCE_STALE"))
  const future = fixture(); step(future, "machine").support.receivedAt = "2026-10-28T12:00:00.001Z"
  assert.equal(result(run(future)).conditionalReadinessWindow, null)
  const materialFuture = fixture(); materialFuture.data.material.data.scenarios[0].support.receivedAt = "2026-10-28T12:00:00.001Z"
  assert.equal(result(run(materialFuture)).conditionalReadinessWindow, null)
})

test("cross-domain one-sided conflicts taint material and asset uses only when knowable at asOf", () => {
  const input = fixture(), airScenario = input.data.material.data.scenarios.find(row => row.id === "air-critical")!
  const mold = step(input, "mold"); mold.support.conflictsWith = [airScenario.support.sourceObservationIds[0]]; sources(input)
  assert.ok(result(run(input), "air-only").nodes.find(node => node.id === "material")!.reasons.includes("KNOWN_MATERIAL_SOURCE_CONFLICT"))
  mold.support.receivedAt = "2026-10-28T12:00:00.001Z"
  assert.equal(result(run(input), "air-only").nodes.find(node => node.id === "material")!.reasons.includes("KNOWN_MATERIAL_SOURCE_CONFLICT"), false)
  const assets = fixture(); step(assets, "machine").support.conflictsWith = step(assets, "mold").support.sourceObservationIds; sources(assets)
  assert.ok(result(run(assets)).nodes.find(node => node.id === "mold")!.reasons.includes("KNOWN_SOURCE_CONFLICT"))
})

test("input lineage includes every case/material/asset/conflict, including held plans", () => {
  const input = fixture(); input.inputObservationIds.pop(); assert.throws(() => run(input), /lineage/)
  const extra = fixture(); extra.inputObservationIds.push("obs-unrepresented"); assert.throws(() => run(extra), /lineage/)
  const conflict = fixture(); step(conflict, "machine").support.conflictsWith.push("obs-contradiction")
  assert.throws(() => run(conflict), /lineage/); sources(conflict); assert.equal(run(conflict).partial, true)
})

test("receipts preserve tenant/authority boundaries and supervisor recomputes the fixed composition", () => {
  const input = fixture(), before = structuredClone(input), output = run(input)
  assert.deepEqual(input, before); assert.deepEqual(run(input), output)
  const { contentDigest, ...body } = output; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(executeOperationsTransformation(operation, input, input.tenantId), output)
  assert.throws(() => executeOperationsTransformation(operation, input, "foreign-tenant"), /tenant/)
  const altered = structuredClone(output); altered.result.physicalProductionReady = true
  assert.throws(() => validateOperationsOutput(operation, input, input.tenantId, altered), /exact tenant-bound deterministic request/)
})

test("schema/resource/unit boundaries refuse malformed or executable-looking requests", () => {
  const changes: ((input: MoldingReadinessRequest) => void)[] = [
    input => { step(input, "mold").durationSeconds = { lower: 1, upper: 1 } },
    input => { step(input, "setup").durationSeconds!.lower = 0.5 },
    input => { step(input, "setup").durationSeconds!.lower = -1 },
    input => { step(input, "setup").workWindow!.closesAt = step(input, "setup").workWindow!.opensAt },
    input => { input.asOf = "2026-02-30T00:00:00.000Z" },
    input => { input.data.case.requiredMaterialMassG = Infinity },
    input => { input.data.policy.minimumUsefulSeconds = 0 },
    input => { Object.assign(step(input, "mold"), { executionAuthorized: true }) },
    input => { Object.assign(input.data.material, { tenantId: "other" }) },
    input => { input.data.plans = Array.from({ length: 9 }, () => structuredClone(plan(input))) },
    input => { plan(input).steps = Array.from({ length: 33 }, () => structuredClone(step(input, "machine"))) },
  ]
  for (const change of changes) { const input = fixture(); change(input); assert.throws(() => run(input)) }
})
