import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { loadPilotConfig } from "../src/pilot/config"
import { estimateMaximumCostMicrousd } from "../src/pilot/cost-control"
import { PilotObjectStore } from "../src/pilot/object-store"
import { executeTransformation } from "../src/pilot/runtime-handlers"

async function main() {
  const runtime = runtimeKind(process.env.PILOT_WORKER_RUNTIME)
  const workerId = process.env.PILOT_SERVICE_ID?.trim() || `pilot-${runtime}-worker`
  const config = loadPilotConfig()
  const store = new PostgresComputeStore(config.databaseUrl)
  const objects = new PilotObjectStore(config.objectStore)
  const registry = new TransformationRegistry()
  const specs = pilotTransformationCatalog(process.cwd(), imageDigests(process.env))
  for (const spec of specs) registry.register(spec)
  const queue = {
    lease: () => store.lease(workerId, { runtime }),
    complete: (jobId: string, owner: string, output: { digest: string; observationIds: string[] }) => store.complete(jobId, owner, output),
    fail: (jobId: string, owner: string, error: { code: string; detail: string }) => store.fail(jobId, owner, error),
  }
  const worker = new ComputeWorker(queue, registry, workerId)
  for (const spec of registry.list().filter((item) => item.runtime === runtime)) {
    worker.register(spec.id, spec.version, async ({ job, spec: registered, signal }) => {
      const estimated = estimateMaximumCostMicrousd(registered)
      try {
        await store.recordCost({ tenantId: job.tenantId, jobId: job.id, runtime, estimatedMicrousd: estimated })
        const output = await executeTransformation(job, registered, signal)
        const retained = await objects.putJson(job.tenantId, `compute/${job.id}/result.json`, {
          jobId: job.id,
          contractId: registered.id,
          contractVersion: registered.version,
          imageDigest: registered.imageDigest,
          admission: "UNADMITTED",
          value: output.value,
        })
        await store.recordAudit({ tenantId: job.tenantId, actorId: workerId, serviceId: workerId, action: "compute.execute", resource: job.id, outcome: "succeeded", detail: { runtime, resultKey: retained.key, digest: retained.digest } })
        return { digest: retained.digest, observationIds: output.observationIds }
      } catch (error) {
        await store.recordAudit({ tenantId: job.tenantId, actorId: workerId, serviceId: workerId, action: "compute.execute", resource: job.id, outcome: "failed", detail: { runtime, error: error instanceof Error ? error.message : String(error) } })
        throw error
      }
    })
  }

  let stopping = false
  process.once("SIGTERM", () => { stopping = true })
  process.once("SIGINT", () => { stopping = true })
  try {
    while (!stopping) {
      const result = await worker.runOnce()
      if (result.status === "idle") await delay(integer(process.env.PILOT_WORKER_POLL_MS ?? "1000"))
    }
  } finally {
    await store.close()
  }
}

function runtimeKind(value: string | undefined): RuntimeKind {
  if (value === "node" || value === "python" || value === "rust" || value === "julia") return value
  throw new Error("PILOT_WORKER_RUNTIME must be node, python, rust, or julia.")
}

function imageDigests(env: NodeJS.ProcessEnv): Record<RuntimeKind, string> {
  const entries = { node: env.PILOT_NODE_IMAGE_DIGEST, python: env.PILOT_PYTHON_IMAGE_DIGEST, rust: env.PILOT_RUST_IMAGE_DIGEST, julia: env.PILOT_JULIA_IMAGE_DIGEST }
  for (const [runtime, digest] of Object.entries(entries)) if (!digest || !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw new Error(`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST is required.`)
  return entries as Record<RuntimeKind, string>
}

function integer(value: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 100) throw new Error("PILOT_WORKER_POLL_MS must be an integer of at least 100.")
  return parsed
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
