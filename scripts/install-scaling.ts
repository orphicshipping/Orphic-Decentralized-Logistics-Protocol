import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore, SCALE_SCHEMA, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"

async function main() {
  const databaseUrl = process.env.SCALE_DATABASE_URL
  if (!databaseUrl) throw new Error("SCALE_DATABASE_URL is required.")

  const store = new PostgresComputeStore(databaseUrl)
  try {
    await store.install()
    const registered = []
    for (const spec of scalingTransformationCatalog(process.cwd())) {
      const result = await store.registerTransformation(spec)
      registered.push({ id: spec.id, version: spec.version, duplicate: result.duplicate, sourceDigest: spec.sourceDigest })
    }

    const quotaValues = [process.env.SCALE_MAX_QUEUED, process.env.SCALE_MAX_ACTIVE, process.env.SCALE_MAX_PAYLOAD_BYTES]
    const hasAnyQuota = quotaValues.some((value) => value != null)
    const hasAllQuota = quotaValues.every((value) => value != null)
    if (hasAnyQuota && (!hasAllQuota || !process.env.SCALE_TENANT_ID)) {
      throw new Error("SCALE_TENANT_ID and all three SCALE_MAX_* values are required when configuring a tenant quota.")
    }

    let quota = null
    if (hasAllQuota && process.env.SCALE_TENANT_ID) {
      quota = await store.setQuota({
        tenantId: process.env.SCALE_TENANT_ID,
        maxQueued: integer("SCALE_MAX_QUEUED", process.env.SCALE_MAX_QUEUED),
        maxActive: integer("SCALE_MAX_ACTIVE", process.env.SCALE_MAX_ACTIVE),
        maxPayloadBytes: integer("SCALE_MAX_PAYLOAD_BYTES", process.env.SCALE_MAX_PAYLOAD_BYTES),
      })
    }

    console.log(JSON.stringify({ schema: SCALE_SCHEMA, version: SCALE_SCHEMA_VERSION, registered, quota, authority: "append-only-journal", production: "NO-GO" }, null, 2))
  } finally {
    await store.close()
  }
}

function integer(name: string, raw: string | undefined): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`)
  return value
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
