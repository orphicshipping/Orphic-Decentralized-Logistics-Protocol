import { performance } from "node:perf_hooks"

import { hashCanonical } from "../src/foundation/canonical"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import {
  pilotRehearsalCases,
  verifyPilotRehearsalIdentifiers,
  verifyPilotRehearsalOutput,
} from "../src/pilot/rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { isOperationsTransformation, operationsInputLineage } from "../src/pilot/operations-compute"

async function main(): Promise<void> {
  const runtime = runtimeKind(process.argv[2])
  const candidates = scalingTransformationCatalog(process.cwd()).filter((item) => item.runtime === runtime)
  if (candidates.length === 0) throw new Error(`No ${runtime} transformation is registered.`)
  const rehearsals = pilotRehearsalCases(runtime)
  const expected = candidates.map((candidate) => candidate.id).sort()
  const supplied = rehearsals.map((rehearsal) => rehearsal.transformationId).sort()
  if (JSON.stringify(expected) !== JSON.stringify(supplied)) {
    throw new Error(`${runtime} rehearsal coverage does not exactly match the transformation catalog.`)
  }
  const registry = new TransformationRegistry()
  for (const candidate of candidates) registry.register(candidate)
  const rehearsalStarted = performance.now()
  const transformations = []
  for (const rehearsal of rehearsals) {
    const candidate = candidates.find((item) => item.id === rehearsal.transformationId)!
    const spec = registry.resolve(candidate.id, candidate.version)
    const now = new Date().toISOString()
    const job = rehearsalJob(runtime, rehearsal.transformationId, rehearsal.payload, spec.version, spec.resources.timeoutMs, now)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), spec.resources.timeoutMs)
    const started = performance.now()
    try {
      const output = await executeTransformation(job, spec, controller.signal)
      verifyPilotRehearsalOutput(runtime, output.value, rehearsal.transformationId)
      verifyPilotRehearsalIdentifiers(rehearsal, output)
      transformations.push({
        transformation: { id: spec.id, version: spec.version, sourceDigest: spec.sourceDigest },
        outputKind: rehearsal.outputKind,
        outputDigest: hashCanonical(output.value),
        outputObservationIds: output.observationIds,
        outputArtifactIds: output.artifactIds,
        durationMs: performance.now() - started,
        result: "passed",
      })
    } finally {
      clearTimeout(timeout)
    }
  }
  console.log(JSON.stringify({
    contract: "pilot.runtime-image-rehearsal.v2",
    runtime,
    transformationCount: transformations.length,
    transformations,
    durationMs: performance.now() - rehearsalStarted,
    network: "none",
    admission: "UNADMITTED",
    authoritative: false,
    result: "passed",
  }))
}

function rehearsalJob(
  runtime: RuntimeKind,
  transformationId: string,
  payload: unknown,
  contractVersion: string,
  timeoutMs: number,
  now: string,
): ComputeJob {
  return {
    id: `pilot-rehearsal-${runtime}-${transformationId}`,
    tenantId: "pilot-huron-south",
    contractId: transformationId,
    contractVersion,
    idempotencyKey: `pilot-rehearsal-${runtime}-${transformationId}`,
    inputDigest: hashCanonical(payload),
    parameterDigest: hashCanonical({ rehearsal: true, transformationId }),
    inputObservationIds: isOperationsTransformation(transformationId)
      ? operationsInputLineage(transformationId, payload, "pilot-huron-south")
      : ["obs-pilot-rehearsal-source"],
    payload,
    payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 1,
    availableAt: now,
    leaseOwner: "pilot-image-rehearsal",
    leaseToken: "pilot-image-rehearsal-token",
    leaseUntil: new Date(Date.now() + timeoutMs).toISOString(),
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

function runtimeKind(value: string | undefined): RuntimeKind {
  if (value === "node" || value === "python" || value === "rust" || value === "julia") return value
  throw new Error("Usage: rehearse-pilot-runtime.ts <node|python|rust|julia>")
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
