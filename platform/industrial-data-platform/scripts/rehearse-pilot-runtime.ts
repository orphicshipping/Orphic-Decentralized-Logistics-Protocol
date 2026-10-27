import { performance } from "node:perf_hooks"

import { hashCanonical } from "../src/foundation/canonical"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import { pilotRehearsalPayload, verifyPilotRehearsalOutput } from "../src/pilot/rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"

async function main(): Promise<void> {
  const runtime = runtimeKind(process.argv[2])
  const candidate = scalingTransformationCatalog(process.cwd()).find((item) => item.runtime === runtime)
  if (!candidate) throw new Error(`No ${runtime} transformation is registered.`)
  const registry = new TransformationRegistry()
  registry.register(candidate)
  const spec = registry.resolve(candidate.id, candidate.version)
  const payload = pilotRehearsalPayload(runtime)
  const now = new Date().toISOString()
  const job: ComputeJob = {
    id: `pilot-rehearsal-${runtime}`,
    tenantId: "pilot-huron-south",
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: `pilot-rehearsal-${runtime}`,
    inputDigest: hashCanonical(payload),
    parameterDigest: hashCanonical({ rehearsal: true }),
    inputObservationIds: ["obs-pilot-rehearsal-source"],
    payload,
    payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 1,
    availableAt: now,
    leaseOwner: "pilot-image-rehearsal",
    leaseUntil: new Date(Date.now() + spec.resources.timeoutMs).toISOString(),
    outputDigest: null,
    outputObservationIds: [],
    outputAdmission: "UNADMITTED",
    errorCode: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), spec.resources.timeoutMs)
  const started = performance.now()
  try {
    const output = await executeTransformation(job, spec, controller.signal)
    verifyPilotRehearsalOutput(runtime, output.value)
    console.log(JSON.stringify({
      contract: "pilot.runtime-image-rehearsal.v1",
      runtime,
      transformation: { id: spec.id, version: spec.version, sourceDigest: spec.sourceDigest },
      outputDigest: hashCanonical(output.value),
      outputObservationIds: output.observationIds,
      durationMs: performance.now() - started,
      network: "none",
      admission: "UNADMITTED",
      authoritative: false,
      result: "passed",
    }))
  } finally {
    clearTimeout(timeout)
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
