import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeInstrumentationInvestigation, type InvestigationRequest } from "../src/pilot/instrumentation-investigation"
import { instrumentationInvestigationRehearsalCases } from "../src/pilot/instrumentation-investigation-rehearsal"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../src/scientific/crs-projection"
import { executeOperationsTransformation, validateOperationsOutput } from "../src/pilot/operations-compute"

const declarations = { "spatial.crs-project": { version: "spatial.crs-project.v1", inputSchema: "spatial.crs-project.request.v1", outputSchema: "spatial.crs-project.receipt.v1" } }
const request = () => structuredClone(instrumentationInvestigationRehearsalCases()[0]!.payload) as InvestigationRequest
const execute = (_id: string, payload: unknown) => projectCrsCoordinates(payload as CrsProjectionRequest)
const run = (input: unknown) => executeInstrumentationInvestigation(input, "pilot-huron-south", declarations, execute) as { steps: { output: ReturnType<typeof projectCrsCoordinates>; resolvedInputDigest: string }[]; inputDigest: string; contentDigest: string; standing: string; executionAuthorized: boolean }

test("local investigation binds two actual local kernels, retains intermediate content and reproduces original coordinates", () => {
  const input = request(); const original = structuredClone(input)
  const result = run(input)
  const first = result.steps[0]!.output.samples[0]!.coordinates!
  assert.ok(Math.abs(first[0]! - 6378137 * Math.PI / 18) < 1e-6)
  const final = result.steps[1]!.output.samples[0]!.coordinates!
  assert.ok(Math.abs(final[0]! - 10) < 1e-10 && Math.abs(final[1]! - 45) < 1e-10)
  assert.notEqual(result.steps[1]!.resolvedInputDigest, `sha256:${hashCanonical(input.steps[1]!.payload)}`)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.executionAuthorized, false)
  assert.deepEqual(input, original); assert.deepEqual(run(input), result)
})

test("local investigation refuses recursion, cycles, unknown operations and cross-tenant steps", () => {
  for (const mutate of [
    (r: InvestigationRequest) => { r.steps[1]!.transformationId = "instrumentation.investigate" },
    (r: InvestigationRequest) => { r.steps[0]!.bindings = [{ fromStep: "inverse", fromPath: "/samples", toPath: "/samples", interpretation: "cycle" }] },
    (r: InvestigationRequest) => { r.steps[1]!.transformationId = "network.fetch" },
    (r: InvestigationRequest) => { r.steps[1]!.payload.tenantId = "other-tenant" },
  ]) { const input = request(); mutate(input); assert.throws(() => run(input)) }
})

test("local bindings cannot change identities, inject prototype properties or overlap", () => {
  for (const path of ["/tenantId", "/samples/0/sourceObservationIds", "/__proto__/polluted", "/samples/0/contentDigest", "/samples/00/coordinates", "/missing"]) {
    const input = request(); input.steps[1]!.bindings[0]!.toPath = path; assert.throws(() => run(input))
  }
  const input = request(); input.steps[1]!.bindings.push({ ...input.steps[1]!.bindings[0]! }); assert.throws(() => run(input), /overlap/)
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false)
})

test("dependent calculations cannot drop upstream source lineage or attach unrelated source claims", () => {
  const input = request(); input.inputObservationIds.push("obs-extra")
  assert.throws(() => run(input), /Every retained source/)
  input.steps[0]!.payload.inputObservationIds = ["obs-extra", "obs-pilot-instrument-coordinate"]
  ;(input.steps[0]!.payload.samples as Record<string, unknown>[])[0]!.sourceObservationIds = ["obs-extra", "obs-pilot-instrument-coordinate"]
  assert.throws(() => run(input), /upstream/)
})

test("forged self-rehashed child result and input bindings are refused", () => {
  const input = request()
  assert.throws(() => executeInstrumentationInvestigation(input, input.tenantId, declarations, (_id, payload) => {
    const result = execute(_id, payload); result.inputDigest = `sha256:${"0".repeat(64)}`
    const { contentDigest: _old, ...body } = result
    void _old
    return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
  }), /exact resolved input/)
})

test("the real supervisor refuses a numeric child forgery even when child and investigation are rehashed", () => {
  const input = request()
  const actual = executeOperationsTransformation("instrumentation.investigate", input, input.tenantId) as ReturnType<typeof run>
  assert.deepEqual(validateOperationsOutput("instrumentation.investigate", input, input.tenantId, actual), actual)
  const forged = structuredClone(actual)
  forged.steps[1]!.output.samples[0]!.coordinates![0] = 999
  const { contentDigest: _childDigest, ...childBody } = forged.steps[1]!.output
  void _childDigest
  forged.steps[1]!.output.contentDigest = `sha256:${hashCanonical(childBody)}`
  const { contentDigest: _receiptDigest, ...receiptBody } = forged
  void _receiptDigest
  forged.contentDigest = `sha256:${hashCanonical(receiptBody)}`
  assert.throws(() => validateOperationsOutput("instrumentation.investigate", input, input.tenantId, forged), /differs from its exact tenant-bound deterministic request/)
})

test("investigation enforces retained structural limits before any kernel call", () => {
  let calls = 0
  const input = request(); input.steps[0]!.payload.extra = Array.from({ length: 4100 }, () => 0)
  assert.throws(() => executeInstrumentationInvestigation(input, input.tenantId, declarations, () => { calls++; return {} }), /structural limits/)
  assert.equal(calls, 0)
  const huge = request(); huge.steps[0]!.payload.extra = "x".repeat(62_000); assert.throws(() => run(huge), /byte limit/)
})

test("resolved bindings cannot expand a dependent input beyond the structural budget", () => {
  const input = request()
  let calls = 0
  assert.throws(() => executeInstrumentationInvestigation(input, input.tenantId, declarations, (_id, payload) => {
    calls++
    const output = execute(_id, payload)
    // Model a registered producer with a much larger derived array than its small retained input.
    output.samples[0]!.coordinates = Array.from({ length: 4096 }, () => 0)
    const { contentDigest: _old, ...body } = output
    void _old
    return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
  }), /structural limits/)
  assert.equal(calls, 1, "Expanded input must be refused before invoking the dependent kernel.")
})
