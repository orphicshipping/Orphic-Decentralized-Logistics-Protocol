import { randomUUID } from "node:crypto"

import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { loadPilotConfig } from "../src/pilot/config"
import { estimateMaximumCostMicrousd } from "../src/pilot/cost-control"
import { executeTransformationViaKernelExecutor } from "../src/pilot/kernel-executor"
import { PilotObjectStore } from "../src/pilot/object-store"
import { bindRetainedDecisionInput, computeResultObjectKey, retainedComputeResultDigest } from "../src/pilot/governed-compute"
import type { WorkerResult } from "../src/scaling/worker"

async function main() {
  const runtime = runtimeKind(process.env.PILOT_WORKER_RUNTIME)
  const serviceId = process.env.PILOT_SERVICE_ID?.trim() || `pilot-worker-${runtime}`
  const workerId = `${serviceId}:${randomUUID()}`
  const config = loadPilotConfig()
  const store = new PostgresComputeStore(config.databaseUrl)
  const objects = new PilotObjectStore(config.objectStore)
  const registry = new TransformationRegistry()
  const specs = pilotTransformationCatalog(process.cwd(), imageDigests(process.env))
  for (const spec of specs) registry.register(spec)
  const registeredSpecs = registry.list()
  const runtimeSpecs = registeredSpecs.filter((item) => item.runtime === runtime)
  try {
    await store.assertWorkerTransformationCatalog(runtimeSpecs)
  } catch (error) {
    await store.close()
    throw error
  }
  const leaseMs = boundedInteger(process.env.PILOT_WORKER_LEASE_MS ?? "75000", "PILOT_WORKER_LEASE_MS", 30_000)
  const costCapabilities = new Map<string, { attempt: number; workerId: string; leaseToken: string }>()
  const queue = {
    lease: async () => {
      const leased = await store.lease(workerId, { runtime, leaseMs, transformations: runtimeSpecs })
      if (leased?.leaseOwner && leased.leaseToken) {
        costCapabilities.set(leased.id, { attempt: leased.attempt, workerId: leased.leaseOwner, leaseToken: leased.leaseToken })
      }
      return leased
    },
    heartbeat: (jobId: string, owner: string, leaseToken: string) => store.heartbeat(jobId, owner, leaseToken, { leaseMs }),
    complete: async (jobId: string, owner: string, leaseToken: string, output: { digest: string; observationIds: string[]; artifactIds: string[] }) => {
      try {
        return await store.completeWithAudit(
          jobId,
          owner,
          leaseToken,
          output,
          { serviceId, runtime, resultKey: computeResultObjectKey(jobId, output.digest) },
        )
      } finally {
        costCapabilities.delete(jobId)
      }
    },
    fail: async (jobId: string, owner: string, leaseToken: string, error: { code: string; detail: string }) => {
      try {
        return await store.failWithAudit(jobId, owner, leaseToken, error, { serviceId, runtime })
      } finally {
        costCapabilities.delete(jobId)
      }
    },
  }
  const worker = new ComputeWorker(queue, registry, workerId)
  for (const spec of runtimeSpecs) {
    worker.register(spec.id, spec.version, async ({ job, spec: registered, signal }) => {
      const estimated = estimateMaximumCostMicrousd(registered)
      const costCapability = costCapabilities.get(job.id)
      if (!costCapability || costCapability.attempt !== job.attempt) {
        throw new Error(`Compute attempt ${job.id}:${job.attempt} has no retained cost capability.`)
      }
      await store.recordCost({
        tenantId: job.tenantId,
        jobId: job.id,
        attempt: job.attempt,
        workerId: costCapability.workerId,
        leaseToken: costCapability.leaseToken,
        runtime,
        estimatedMicrousd: estimated,
      })
      let executionJob = job
      if (registered.id === "decision.settlement-capture") {
        executionJob = await bindRetainedDecisionInput(job, (tenantId, key, readSignal) => objects.getJson(tenantId, key, readSignal), signal)
      }
      const output = await executeTransformationViaKernelExecutor(executionJob, registered, signal)
      if (signal.aborted) throw new Error("The compute attempt was aborted before result retention.")
      const resultEnvelope = {
        jobId: job.id,
        contractId: registered.id,
        contractVersion: registered.version,
        // Preserve the selected execution image even when this supervisor uses Node.
        imageDigest: registered.imageDigest,
        admission: "UNADMITTED",
        value: output.value,
        ...(output.implementationEvidence ? { implementationEvidence: output.implementationEvidence } : {}),
      } as const
      const expectedDigest = retainedComputeResultDigest(resultEnvelope)
      const resultKey = computeResultObjectKey(job.id, expectedDigest)
      const retained = await objects.putJson(job.tenantId, resultKey, resultEnvelope, new Date(), signal)
      if (retained.digest !== expectedDigest) throw new Error("The retained result digest did not match its content-addressed key.")
      if (signal.aborted) throw new Error("The compute attempt was aborted during result retention.")
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
  }

  let stopping = false
  process.once("SIGTERM", () => { stopping = true })
  process.once("SIGINT", () => { stopping = true })
  try {
    while (!stopping) {
      const result = await worker.runOnce()
      if (result.status === "idle") {
        await delay(boundedInteger(process.env.PILOT_WORKER_POLL_MS ?? "1000", "PILOT_WORKER_POLL_MS", 100))
        continue
      }
      if (result.status === "lease-lost") recordLeaseLossDiagnostic(result, { workerId, serviceId, runtime })
    }
  } finally {
    await store.close()
  }
}

function recordLeaseLossDiagnostic(
  result: Extract<WorkerResult, { status: "lease-lost" }>,
  context: { workerId: string; serviceId: string; runtime: RuntimeKind },
): void {
  // Lease loss is not a committed state transition, and the former capability
  // cannot safely authorize a durable audit after fencing. Emit a bounded
  // supervisor diagnostic while expiry recovery remains authoritative.
  console.error(JSON.stringify({
    contract: "pilot.worker-lease-lost.v1",
    tenantId: result.job.tenantId,
    jobId: result.job.id,
    workerId: context.workerId,
    serviceId: context.serviceId,
    runtime: context.runtime,
    transition: result.status,
    errorCode: result.failure.code,
    errorDetail: result.failure.detail.slice(0, 1024),
  }))
}

function runtimeKind(value: string | undefined): RuntimeKind {
  if (value === "node" || value === "python" || value === "rust" || value === "julia") return value
  throw new Error("PILOT_WORKER_RUNTIME must be node, python, rust, or julia.")
}

function imageDigests(env: NodeJS.ProcessEnv): Record<RuntimeKind, string> {
  const entries = { node: env.PILOT_NODE_IMAGE_DIGEST, python: env.PILOT_PYTHON_IMAGE_DIGEST, rust: env.PILOT_RUST_IMAGE_DIGEST, julia: env.PILOT_JULIA_IMAGE_DIGEST }
  for (const [runtime, digest] of Object.entries(entries)) if (!digest || !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw new Error(`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST is required.`)
  return Object.fromEntries(Object.entries(entries).map(([runtime, digest]) => [runtime, digest!.toLowerCase()])) as Record<RuntimeKind, string>
}

function boundedInteger(value: string, name: string, minimum: number): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > 3_600_000) throw new Error(`${name} must be an integer from ${minimum} through 3600000.`)
  return parsed
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
