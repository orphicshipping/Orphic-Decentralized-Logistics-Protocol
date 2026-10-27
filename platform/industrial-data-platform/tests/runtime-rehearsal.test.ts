import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import {
  pilotRehearsalCases,
  verifyPilotRehearsalIdentifiers,
  verifyPilotRehearsalOutput,
} from "../src/pilot/rehearsal"
import { executeTransformation, validateTransformationOutput } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { repoRoot } from "./support"

test("the Node host rehearsal covers and executes every catalogued Node transformation", async () => {
  const candidates = scalingTransformationCatalog(repoRoot).filter((item) => item.runtime === "node")
  const rehearsals = pilotRehearsalCases("node")
  assert.deepEqual(
    rehearsals.map((item) => item.transformationId).sort(),
    candidates.map((item) => item.id).sort(),
  )

  const registry = new TransformationRegistry()
  for (const candidate of candidates) registry.register(candidate)
  for (const rehearsal of rehearsals) {
    const candidate = candidates.find((item) => item.id === rehearsal.transformationId)
    assert.ok(candidate)
    const spec = registry.resolve(candidate.id, candidate.version)
    const result = await executeTransformation(job(spec.id, spec.version, rehearsal.payload), spec, new AbortController().signal)
    verifyPilotRehearsalOutput("node", result.value, rehearsal.transformationId)
    verifyPilotRehearsalIdentifiers(rehearsal, result)
  }
})

test("runtime rehearsal identifier verification refuses observation/artifact type confusion", () => {
  const cost = pilotRehearsalCases("node").find((item) => item.transformationId === "cost.volume-breakpoint")!
  assert.throws(
    () => verifyPilotRehearsalIdentifiers(cost, { observationIds: ["cost-result"], artifactIds: [] }),
    /declared artifact identifiers/,
  )
})

test("runtime output validation binds the catalog schema before identifier extraction", () => {
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === "spatial.rtree")!
  const registry = new TransformationRegistry()
  const spec = registry.register(candidate).spec
  assert.throws(
    () => validateTransformationOutput(job(spec.id, spec.version, {}), { ...spec, outputSchema: "unregistered.output.v1" }, {}),
    /no matching runtime output validator/,
  )
  assert.throws(
    () => validateTransformationOutput(job(spec.id, spec.version, {}), spec, {
      contract: "spatial.rtree",
      contractVersion: "spatial.rtree.v1",
      frame: "OGC:CRS84",
      query: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
      items: [],
      sourceIds: ["obs-source"],
      authoritative: true,
      kernel: { name: "rstar", version: "0.12.2" },
    }),
    /spatial\.rtree\.v1 boundary/,
  )
})

test("runtime output validation refuses a digest-invalid Node result", async () => {
  const rehearsal = pilotRehearsalCases("node").find((item) => item.transformationId === "registration.rigid-correlated")!
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === rehearsal.transformationId)!
  const registry = new TransformationRegistry()
  const spec = registry.register(candidate).spec
  const computeJob = job(spec.id, spec.version, rehearsal.payload)
  const result = await executeTransformation(computeJob, spec, new AbortController().signal)
  assert.throws(
    () => validateTransformationOutput(computeJob, spec, { ...(result.value as Record<string, unknown>), digest: "0".repeat(64) }),
    /failed its self-digest binding/,
  )
})

function job(contractId: string, contractVersion: string, payload: unknown): ComputeJob {
  const now = "2026-10-27T12:00:00.000Z"
  return {
    id: `job-rehearsal-${contractId}`,
    tenantId: "pilot-huron-south",
    contractId,
    contractVersion,
    idempotencyKey: `rehearsal-${contractId}`,
    inputDigest: hashCanonical(payload),
    parameterDigest: hashCanonical({ rehearsal: true, contractId }),
    inputObservationIds: (payload as { inputObservationIds?: string[] }).inputObservationIds ?? ["obs-pilot-rehearsal-source"],
    payload,
    payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 1,
    availableAt: now,
    leaseOwner: "pilot-image-rehearsal",
    leaseToken: "pilot-image-rehearsal-token",
    leaseUntil: "2026-10-27T12:01:15.000Z",
    outputDigest: null,
    outputObservationIds: [],
    outputArtifactIds: [],
    outputAdmission: "UNADMITTED",
    errorCode: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  }
}
