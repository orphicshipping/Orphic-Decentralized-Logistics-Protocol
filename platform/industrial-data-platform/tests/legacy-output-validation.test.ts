import assert from "node:assert/strict"
import test from "node:test"

import { canonical, hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { computeResultObjectKey, loadRetainedComputeResult, retainedComputeResultDigest, type RetainedComputeResult } from "../src/pilot/governed-compute"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { isOperationsTransformation } from "../src/pilot/operations-compute"
import { pilotRehearsalCases } from "../src/pilot/rehearsal"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { covarianceArtifactDigest, type CovarianceArtifact } from "../src/scientific/covariance-propagation"
import { repoRoot } from "./support"

const tenantId = "pilot-huron-south"
const methods = ["cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal", "uncertainty.covariance-propagate", "reconciliation.affine-exact", "graph.retrieve-bounded", "graph.kernel-eligibility", "decision.settlement-capture"] as const
type Method = typeof methods[number]
type Output = { value: unknown; observationIds: string[]; artifactIds: string[] }

test("the independent legacy Node validation suite covers every non-operational Node contract", () => {
  const actual = scalingTransformationCatalog(repoRoot).filter(spec => spec.runtime === "node" && !isOperationsTransformation(spec.id)).map(spec => spec.id).sort()
  assert.deepEqual(actual, [...methods].sort())
})

for (const id of methods) {
  test(`${id}: leased request recomputation rejects executor forgery before a real worker retains its result`, async () => {
    const fixture = pilotRehearsalCases("node").find(item => item.transformationId === id)!
    const registry = new TransformationRegistry()
    const spec = registry.register(scalingTransformationCatalog(repoRoot).find(item => item.id === id)!).spec
    const queue = new ReferenceComputeQueue({ registry })
    queue.setQuota({ tenantId, maxQueued: 2, maxActive: 1, maxPayloadBytes: 65_536 })
    const payload = structuredClone(fixture.payload)
    const originalPayload = structuredClone(payload)
    queue.enqueue({ tenantId, id: `validation-${id}`, contractId: id, contractVersion: spec.version,
      idempotencyKey: `validation-${id}`, inputDigest: hashCanonical(payload), inputObservationIds: declaredSources(payload), payload, parameters: { localSyntheticValidation: true } })
    const objects = new Map<string, unknown>()
    const worker = new ComputeWorker(queue, registry, `validator-${id}`)
    worker.register(id, spec.version, async ({ job, spec: locked, signal }) => {
      assert.equal(job.leaseToken, null)
      const emitted = await executeNodeTransformationIsolated(job, locked, signal)
      const accepted = validateTransformationResult(job, locked, emitted)
      assert.deepEqual(accepted, emitted)
      assert.deepEqual(job.payload, originalPayload)
      const value = accepted.value as Record<string, unknown>
      assert.equal(value.authoritative, false)
      assert.equal(value.standing ?? value.admission, "UNADMITTED")
      if (id === "cost.volume-breakpoint") { assert.equal(value.amount, 2712); assert.equal(value.status, "partial"); assert.equal(value.executableCost, false) }

      const extra = structuredClone(emitted)
      ;(extra.value as Record<string, unknown>).uncontractedPayload = "executor-controlled-extra"
      rebindClaimedDigests(extra, locked)
      assert.throws(() => validateTransformationResult(job, locked, extra), rejected, "An otherwise valid self-rehashed output must not retain uncontracted fields.")

      const semantic = structuredClone(emitted)
      changeMeaning(id, semantic.value as Record<string, unknown>)
      rebindClaimedDigests(semantic, locked)
      assert.throws(() => validateTransformationResult(job, locked, semantic), rejected, "A plausible, self-rehashed result must still equal the computation of the leased request.")

      const identity = structuredClone(emitted)
      changeIdentity(id, identity.value as Record<string, unknown>)
      rebindClaimedDigests(identity, locked)
      assert.throws(() => validateTransformationResult(job, locked, identity), rejected, "Executor-selected semantic identities must not replace retained request identities.")
      assert.throws(() => validateTransformationResult(job, locked, { ...emitted, artifactIds: ["forged-output-id"] }), rejected)
      assert.throws(() => validateTransformationResult(job, locked, { ...emitted, observationIds: ["forged-observation-id"] }), rejected)

      const envelope: RetainedComputeResult = { jobId: job.id, contractId: locked.id, contractVersion: locked.version, imageDigest: locked.imageDigest, admission: "UNADMITTED", value: accepted.value }
      const digest = retainedComputeResultDigest(envelope)
      objects.set(computeResultObjectKey(job.id, digest), envelope)
      return { digest, observationIds: accepted.observationIds, artifactIds: accepted.artifactIds }
    })
    const completed = await worker.runOnce()
    assert.equal(completed.status, "succeeded", completed.status === "idle" ? "idle" : completed.job.errorDetail ?? completed.status)
    if (completed.status !== "succeeded") throw new Error("The supervised legacy validation did not complete.")
    assert.equal(completed.job.outputAdmission, "UNADMITTED")
    const retained = await loadRetainedComputeResult(completed.job, async key => objects.get(key))
    assert.equal(retainedComputeResultDigest(retained), completed.job.outputDigest)
    assert.equal(queue.pendingOutbox().length, 1)
  })
}

function rejected(error: unknown): boolean { return isFoundationError(error) && error.code === "worker-output-contract" }

/** Attacker-controlled hashes and IDs are deliberately made internally
 * consistent, so these tests exercise request binding rather than checksum shape. */
function rebindClaimedDigests(output: Output, spec: RegisteredTransformation): void {
  const value = output.value as Record<string, unknown>
  if (typeof value.digest === "string") { const body = { ...value }; delete body.digest; value.digest = hashCanonical(body) }
  if (spec.id === "uncertainty.covariance-propagate") value.outputDigest = covarianceArtifactDigest(value.output as CovarianceArtifact)
  if (spec.id === "decision.settlement-capture") { output.observationIds = [...value.recordedObservationIds as string[]]; output.artifactIds = []; return }
  output.observationIds = []
  const nestedId = spec.id === "uncertainty.covariance-propagate" ? (value.output as { id: string }).id : null
  const semanticId = nestedId ?? (spec.id !== "reconciliation.affine-exact" && typeof value.id === "string" ? value.id : null)
  output.artifactIds = [semanticId ?? `artifact:${spec.id}:${hashCanonical(value)}`]
}

function changeMeaning(id: Method, value: Record<string, unknown>): void {
  if (id === "cost.volume-breakpoint") value.amount = 1
  else if (id === "registration.rigid-correlated") (value.fit as Record<string, unknown>).rmsM = 999
  else if (id === "replay.recorded-multimodal") (value.coverage as Record<string, unknown>).aligned = 0
  else if (id === "uncertainty.covariance-propagate") (value.output as { matrix: number[][] }).matrix[0]![0]! += 1
  else if (id === "reconciliation.affine-exact") value.threshold = Number(value.threshold) + 100
  else if (id === "graph.retrieve-bounded") (value.nodes as { attributes: Record<string, unknown> }[])[0]!.attributes.executorAssertion = "accepted"
  else if (id === "graph.kernel-eligibility") value.status = value.status === "ELIGIBLE" ? "NOT_ELIGIBLE" : "ELIGIBLE"
  else (value.absentMetrics as string[]).push("executor-invented-missing-metric")
}

function changeIdentity(id: Method, value: Record<string, unknown>): void {
  if (id === "uncertainty.covariance-propagate") (value.output as { id: string }).id = "forged-covariance"
  else if (id === "reconciliation.affine-exact") value.candidateId = "forged-candidate"
  else if (id === "graph.retrieve-bounded") value.graphDigest = `sha256:${"e".repeat(64)}`
  else if (id === "graph.kernel-eligibility") value.operationId = "forged-operation"
  else if (id === "decision.settlement-capture") (value.recordedObservationIds as string[])[0] = "forged-settlement-observation"
  else value.id = "forged-result"
}

function declaredSources(value: unknown): string[] {
  const result = new Set<string>()
  const visit = (item: unknown): void => {
    if (item === null || typeof item !== "object") return
    for (const [key, value] of Object.entries(item)) {
      if (key === "sourceObservationId" && typeof value === "string") result.add(value)
      else if ((key === "sourceObservationIds" || key === "sourceIds") && Array.isArray(value)) for (const id of value) { if (typeof id === "string") result.add(id) }
      else visit(value)
    }
  }
  visit(value)
  assert.ok(result.size > 0, "Every legacy synthetic request retains explicit input references.")
  assert.ok(Buffer.byteLength(canonical(value)) < 65_536)
  return [...result].sort()
}
