import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore, SCALE_SCHEMA, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import type { RuntimeKind } from "../src/scaling/contracts"
import { loadPilotConfig } from "../src/pilot/config"

async function main() {
  const config = loadPilotConfig()
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    await store.install()
    const digests = imageDigests(process.env)
    const registered = []
    const workerBindings = []
    for (const spec of pilotTransformationCatalog(process.cwd(), digests)) {
      const result = await store.registerTransformation(spec)
      workerBindings.push(result.spec)
      registered.push({ id: spec.id, version: spec.version, runtime: spec.runtime, imageDigest: spec.imageDigest, duplicate: result.duplicate })
    }
    await store.replaceWorkerContractBindings(workerBindings)
    const tenantId = required("PILOT_TENANT_ID")
    await store.setQuota({
      tenantId,
      maxQueued: integer("PILOT_MAX_QUEUED"),
      maxActive: integer("PILOT_MAX_ACTIVE"),
      maxPayloadBytes: integer("PILOT_MAX_PAYLOAD_BYTES"),
    })
    await store.setBudget(tenantId, integer("PILOT_MONTHLY_BUDGET_MICROUSD"))
    await store.recordAudit({ tenantId, actorId: "deployment", serviceId: config.serviceId, action: "pilot.install", resource: SCALE_SCHEMA, outcome: "succeeded", detail: { schemaVersion: SCALE_SCHEMA_VERSION, transformations: registered } })
    console.log(JSON.stringify({ schema: SCALE_SCHEMA, version: SCALE_SCHEMA_VERSION, tenantId, registered, authority: "append-only-journal", mode: "shadow" }, null, 2))
  } finally {
    await store.close()
  }
}

function imageDigests(env: NodeJS.ProcessEnv): Record<RuntimeKind, string> {
  return {
    node: digest(env.PILOT_NODE_IMAGE_DIGEST, "PILOT_NODE_IMAGE_DIGEST"),
    python: digest(env.PILOT_PYTHON_IMAGE_DIGEST, "PILOT_PYTHON_IMAGE_DIGEST"),
    rust: digest(env.PILOT_RUST_IMAGE_DIGEST, "PILOT_RUST_IMAGE_DIGEST"),
    julia: digest(env.PILOT_JULIA_IMAGE_DIGEST, "PILOT_JULIA_IMAGE_DIGEST"),
  }
}

function digest(value: string | undefined, name: string): string {
  if (!value || !/^sha256:[a-f0-9]{64}$/i.test(value)) throw new Error(`${name} must be an immutable sha256 image digest.`)
  return value.toLowerCase()
}

function integer(name: string): number {
  const value = Number(required(name))
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`)
  return value
}

function required(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required.`)
  return value
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
