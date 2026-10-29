import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { canonical, hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { capabilityCatalog, capabilityDefinition, capabilityImplementation, COVARIANCE_CAPABILITY } from "../src/capabilities/catalog"
import { projectCapabilityKernelJob } from "../src/capabilities/execution"
import { resolveConfiguredCapabilityImplementation } from "../src/capabilities/runtime-catalog"
import { retainedComputeResultDigest, validateRetainedComputeResult } from "../src/pilot/governed-compute"
import { startKernelExecutor, executeTransformationViaKernelExecutor } from "../src/pilot/kernel-executor"
import { executeJuliaCovariance, JULIA_COVARIANCE_ID } from "../src/pilot/julia-covariance"
import { executeTransformation, validateTransformationResult } from "../src/pilot/runtime-handlers"
import { covarianceArtifactDigest, propagateCovariance } from "../src/scientific/covariance-propagation"
import { covarianceInterchangeFixture, JULIA_IMPL, NODE_IMPL } from "./covariance-interchange-fixture"
import { repoRoot } from "./support"

const actual = process.env.ORPHIC_CAPABILITY_NATIVE_TEST === "true"
const code = (expected: string) => (error: unknown) => isFoundationError(error) && error.code === expected

test("one unchanged covariance capability has two explicit compatible implementations and keeps Node default", async () => {
  const f = covarianceInterchangeFixture(), node = await f.prepare(NODE_IMPL), julia = await f.prepare(JULIA_IMPL)
  assert.equal(f.catalog.definitions.length, 102); assert.equal(f.catalog.implementations.length, 103)
  assert.deepEqual(capabilityDefinition(node.spec), capabilityDefinition(julia.spec))
  assert.equal(f.implementations.length, 2)
  assert.equal(f.catalog.defaultImplementations.find(d => d.capabilityId === COVARIANCE_CAPABILITY)?.implementationId, NODE_IMPL)
  assert.equal(resolveConfiguredCapabilityImplementation(repoRoot, f.definition.id, f.definition.version, f.env).runtime, "node")
  assert.deepEqual(node.raw.requestEvidence, julia.raw.requestEvidence)
  assert.deepEqual(node.submission.inputObservationIds, julia.submission.inputObservationIds)
  assert.deepEqual(projectCapabilityKernelJob(node.job, node.spec).payload, projectCapabilityKernelJob(julia.job, julia.spec).payload)
  assert.notEqual(node.submission.inputDigest, julia.submission.inputDigest)
  assert.deepEqual(f.sources.map(s => s.observation.conflictsWith), [["source-b"], ["source-a"]])
  for (const field of ["inputSchema", "outputSchema"] as const) assert.throws(() => capabilityCatalog([{ ...julia.spec, [field]: "unapproved.v2" }]), code("capability-core-incompatible"))
  assert.throws(() => capabilityImplementation({ ...julia.spec, acceptsPartial: false }), code("capability-core-incompatible"))
  assert.throws(() => resolveConfiguredCapabilityImplementation(repoRoot, f.definition.id, f.definition.version, f.env, { id: "unapproved-covariance:rust", version: "v1" }), code("capability-implementation"))
})

test("both choices refuse unset semantics and missing lineage; Julia refuses reference-invalid arithmetic before process start", async () => {
  for (const implementation of [NODE_IMPL, JULIA_IMPL]) {
    await assert.rejects(covarianceInterchangeFixture(request => { request.input.units = ["unknown", "s"] }).prepare(implementation), code("capability-semantics"))
    await assert.rejects(covarianceInterchangeFixture(request => { request.input.frame = "unset" }).prepare(implementation), code("capability-semantics"))
    await assert.rejects(covarianceInterchangeFixture(request => { request.input.sourceObservationIds = ["not-retained"] }).prepare(implementation), code("compute-source-evidence"))
  }
  const f = covarianceInterchangeFixture(request => {
    request.input.quantityIds = ["x"]; request.input.units = ["m"]; request.input.referenceValues = [0]; request.input.matrix = [[Number.MIN_VALUE]]
    request.jacobian = [[.5]]; request.linearizationPoint = [0]
    request.output.quantityIds = ["u"]; request.output.units = ["declared-u"]; request.output.referenceValues = [0]
  })
  const prepared = await f.prepare(JULIA_IMPL)
  await assert.rejects(executeTransformation(prepared.job, prepared.spec, new AbortController().signal), code("covariance-arithmetic"))
  const valid = covarianceInterchangeFixture(), selected = await valid.prepare(JULIA_IMPL)
  for (const key of ["project-sha256", "manifest-sha256", "validator-source-sha256", "reference-source-sha256", "executor-source-sha256"]) {
    await assert.rejects(executeJuliaCovariance(projectCapabilityKernelJob(selected.job, selected.spec), { ...selected.spec, libraries: { ...selected.spec.libraries, [key]: "f".repeat(64) } }, new AbortController().signal), code("julia-covariance-contract"))
  }
})

test("guarded Node and isolated Julia retain identical rational-fixture receipt and actual Julia evidence through RPC/custody", { skip: !actual, timeout: 90_000 }, async () => {
  const f = covarianceInterchangeFixture(), directory = fs.mkdtempSync(path.join(os.tmpdir(), "cov-impl-"))
  const values: unknown[] = []
  try {
    for (const implementation of [NODE_IMPL, JULIA_IMPL]) {
      const p = await f.prepare(implementation), socketPath = path.join(directory, `${p.spec.runtime}.sock`)
      const server = await startKernelExecutor({ socketPath, runtime: p.spec.runtime, specs: [p.spec] })
      try {
        const leased = p.queue.lease("interchange-worker")!, job = { ...leased, leaseToken: null }
        const output = await executeTransformationViaKernelExecutor(job, p.spec, new AbortController().signal, socketPath)
        const value = output.value as ReturnType<typeof propagateCovariance>
        // Independent exact rational fixture: (1/2, -3/64; -3/64,137/64).
        assert.deepEqual(value.output.matrix, [[1 / 2, -3 / 64], [-3 / 64, 137 / 64]])
        assert.equal(value.output.coverage.isPartial, true)
        assert.deepEqual(value.output.coverage.absentQuantityIds, ["unobserved-z"])
        assert.deepEqual(value.output.sourceObservationIds, ["source-a", "source-b"])
        assert.deepEqual(value.output.assumptions, f.payload.input.assumptions)
        assert.equal(value.standing, "UNADMITTED"); assert.equal(value.authoritative, false)
        values.push(value)
        if (implementation === NODE_IMPL) assert.equal(output.implementationEvidence, undefined)
        else {
          const evidence = output.implementationEvidence!
          const kernel = evidence.kernelOutput as { matrix: number[][] }
          assert.deepEqual(kernel.matrix, value.output.matrix)
          assert.equal(evidence.kernelOutputCanonicalDigest, hashCanonical(kernel))
          assert.equal((evidence.validator as { scope: string }).scope, "ABSTRACT_J_C_J_TRANSPOSE_ONLY")
          assert.equal(evidence.domainQualification, "UNRESOLVED")
          for (const mutate of [
            (forged: typeof output) => { (forged.implementationEvidence!.kernelOutput as { matrix: number[][] }).matrix[0]![0] = .6 },
            (forged: typeof output) => { (forged.implementationEvidence!.validator as Record<string, unknown>).sourceDigest = "f".repeat(64) },
            (forged: typeof output) => { forged.implementationEvidence!.physicalActionAuthorized = true },
          ]) { const forged = structuredClone(output); mutate(forged); assert.throws(() => validateTransformationResult(job, p.spec, forged), code("julia-covariance-contract")) }
          const forged = structuredClone(output), changed = forged.value as typeof value
          ;(changed.output.matrix as number[][])[0]![0] = .6; changed.outputDigest = covarianceArtifactDigest(changed.output)
          assert.throws(() => validateTransformationResult(job, p.spec, forged), code("julia-covariance-contract"))
        }
        const retained = { jobId: job.id, contractId: p.spec.id, contractVersion: p.spec.version, imageDigest: p.spec.imageDigest, admission: "UNADMITTED" as const,
          value, ...(output.implementationEvidence ? { implementationEvidence: output.implementationEvidence } : {}) }
        const completed = p.queue.complete(leased.id, "interchange-worker", leased.leaseToken!, { digest: retainedComputeResultDigest(retained), observationIds: output.observationIds, artifactIds: output.artifactIds })
        assert.deepEqual(validateRetainedComputeResult(retained, completed), retained)
        if (p.spec.id === JULIA_COVARIANCE_ID) assert.equal(retained.implementationEvidence?.implementationSpecDigest, p.spec.specDigest)
      } finally { await server.close() }
    }
    assert.equal(canonical(values[0]), canonical(values[1]))
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})
