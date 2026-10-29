import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeInstrumentationInvestigation, type InvestigationRequest } from "../src/pilot/instrumentation-investigation"
import { instrumentationInvestigationRehearsalCases } from "../src/pilot/instrumentation-investigation-rehearsal"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../src/scientific/crs-projection"

const declarations = { "spatial.crs-project": { version: "spatial.crs-project.v1", inputSchema: "spatial.crs-project.request.v1", outputSchema: "spatial.crs-project.receipt.v1" } }
const request = () => structuredClone(instrumentationInvestigationRehearsalCases()[0]!.payload) as InvestigationRequest
const execute = (_id: string, payload: unknown) => projectCrsCoordinates(payload as CrsProjectionRequest)
const digest = (value: unknown) => `sha256:${hashCanonical(value)}`

test("all static investigation failures are refused before any valid preceding kernel executes", () => {
  const mutations: ((r: InvestigationRequest) => void)[] = [
    r => { r.steps[1]!.id = r.steps[0]!.id },
    r => { r.steps[1]!.transformationId = "instrumentation.investigate" },
    r => { r.steps[1]!.transformationId = "network.fetch" },
    r => { r.steps[1]!.payload.tenantId = "other-tenant" },
    r => { r.steps[1]!.payload.contract = "wrong-schema" },
    r => { r.steps[1]!.bindings[0]!.toPath = "/missing" },
    r => { r.steps[1]!.bindings[0]!.fromPath = "/tenantId" },
    r => { r.steps[1]!.bindings[0]!.fromStep = "inverse" },
    r => { r.steps[1]!.bindings.push({ ...r.steps[1]!.bindings[0]! }) },
    r => { r.inputObservationIds.push("obs-unrelated") },
  ]
  for (const mutate of mutations) {
    const input = request(); mutate(input)
    let calls = 0
    assert.throws(() => executeInstrumentationInvestigation(input, input.tenantId, declarations, (id, payload) => { calls++; return execute(id, payload) }))
    assert.equal(calls, 0, "An invalid later declaration must not run its valid prefix.")
  }
})

test("reproducible child refusal retains the exact completed prefix without raw diagnostics", () => {
  const input = request()
  input.steps[1]!.payload.targetCrs = "PRIVATE-DIAGNOSTIC-UNSUPPORTED-CRS"
  input.steps.push({ ...structuredClone(input.steps[0]!), id: "never-run" })
  let calls = 0
  const result = executeInstrumentationInvestigation(input, input.tenantId, declarations, (id, payload) => { calls++; return execute(id, payload) }) as Record<string, unknown>
  assert.equal(calls, 2)
  const steps = result.steps as Record<string, unknown>[]
  assert.equal(steps.length, 1)
  assert.equal(steps[0]!.id, "forward")
  assert.deepEqual(steps[0]!.output, execute("spatial.crs-project", input.steps[0]!.payload))
  const incomplete = result.incomplete as Record<string, unknown>
  assert.equal(incomplete.contract, "instrumentation.investigate.incomplete.v1")
  assert.equal(incomplete.status, "REFUSED")
  assert.equal(incomplete.reason, "CHILD_CONTRACT_REFUSED")
  assert.equal(incomplete.stepId, "inverse")
  assert.deepEqual(incomplete.remainingStepIds, ["never-run"])
  assert.equal(Object.hasOwn(incomplete, "message"), false)
  assert.equal(JSON.stringify(result).includes("PRIVATE-DIAGNOSTIC"), false)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.inputDigest, digest(input))
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, digest(body))
  assert.deepEqual(result.sourceObservationIds, input.inputObservationIds)
  assert.deepEqual(validateOperationsOutput("instrumentation.investigate", input, input.tenantId, result), result)
  assert.deepEqual(executeOperationsTransformation("instrumentation.investigate", input, input.tenantId), result)
})

test("supervisor recomputation rejects a rehashed fabricated refusal and fabricated retained prefix", () => {
  const input = request()
  const successful = executeOperationsTransformation("instrumentation.investigate", input, input.tenantId) as Record<string, unknown>
  const { contentDigest: _old, ...body } = successful; void _old
  const forged = { ...body, incomplete: { contract: "instrumentation.investigate.incomplete.v1", status: "REFUSED", reason: "CHILD_CONTRACT_REFUSED", stepId: "inverse", remainingStepIds: [] } }
  assert.throws(() => validateOperationsOutput("instrumentation.investigate", input, input.tenantId, { ...forged, contentDigest: digest(forged) }), /differs from its exact tenant-bound deterministic request/)

  input.steps[1]!.payload.targetCrs = "unsupported"
  const refused = executeOperationsTransformation("instrumentation.investigate", input, input.tenantId) as Record<string, unknown>
  const { contentDigest: _refusalDigest, ...refusalBody } = refused; void _refusalDigest
  const forgedPrefix = { ...refusalBody, steps: [] }
  assert.throws(() => validateOperationsOutput("instrumentation.investigate", input, input.tenantId, { ...forgedPrefix, contentDigest: digest(forgedPrefix) }), /differs from its exact tenant-bound deterministic request/)
})

test("unexpected execution faults are not converted into validated numerical refusal receipts", () => {
  const input = request(); const expected = new Error("private runtime fault")
  let calls = 0
  assert.throws(() => executeInstrumentationInvestigation(input, input.tenantId, declarations, (id, payload) => { calls++; if (calls === 2) throw expected; return execute(id, payload) }), error => error === expected)
  assert.equal(calls, 2)
})
