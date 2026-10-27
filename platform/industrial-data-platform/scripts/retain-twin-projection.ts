import fs from "node:fs"
import path from "node:path"

import { FoundationError } from "../src/foundation/canonical"
import { loadPilotConfig } from "../src/pilot/config"
import { PilotObjectStore } from "../src/pilot/object-store"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { createTwinProjection, type TwinProjectionInput } from "../src/twin/projection"

async function main(): Promise<void> {
  const file = process.argv[2]
  const actor = process.env.PILOT_TWIN_RETAINED_BY?.trim()
  if (!file || !actor) throw new FoundationError("twin-retain", "Usage: PILOT_TWIN_RETAINED_BY=<subject> npm run pilot:retain-twin -- <draft.json>")
  const draft = JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as Record<string, unknown>
  const projection = createTwinProjection(draft as TwinProjectionInput)
  const expectedTenant = process.env.PILOT_TENANT_ID?.trim()
  if (!expectedTenant || projection.tenantId !== expectedTenant) throw new FoundationError("tenant-mismatch", "The projection tenant must match PILOT_TENANT_ID.")
  const config = loadPilotConfig()
  const objects = new PilotObjectStore(config.objectStore)
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    const key = `twin/projections/${projection.projectionId}.json`
    const retained = await objects.putJson(projection.tenantId, key, projection)
    await store.recordAudit({ tenantId: projection.tenantId, actorId: actor, serviceId: config.serviceId, action: "twin.projection.retain", resource: `twin/projections/${projection.projectionId}`, outcome: "succeeded", detail: { projectionDigest: projection.projectionDigest, sourceDigest: projection.sourceDigest, authority: projection.authority, objectDigest: retained.digest } })
    process.stdout.write(`${JSON.stringify({ contract: projection.contract, tenantId: projection.tenantId, projectionId: projection.projectionId, projectionDigest: projection.projectionDigest, retained }, null, 2)}\n`)
  } finally {
    await store.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
