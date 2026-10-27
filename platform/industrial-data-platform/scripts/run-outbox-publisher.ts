import fs from "node:fs"
import path from "node:path"

import { Journal } from "../src/foundation/journal"
import { loadPilotConfig } from "../src/pilot/config"
import { PostgresComputeStore } from "../src/scaling/postgres"

async function main() {
  const config = loadPilotConfig()
  const publisherId = config.serviceId
  const ledgerRoot = process.env.LEDGER_ROOT?.trim()
  if (!ledgerRoot) throw new Error("LEDGER_ROOT is required.")
  fs.mkdirSync(ledgerRoot, { recursive: true })
  const journal = new Journal(path.resolve(ledgerRoot))
  const store = new PostgresComputeStore(config.databaseUrl)
  let stopping = false
  process.once("SIGTERM", () => { stopping = true })
  process.once("SIGINT", () => { stopping = true })
  try {
    while (!stopping) {
      const events = await store.leaseOutbox(publisherId, { limit: 50 })
      for (const event of events) {
        const alreadyAppended = journal.read().some((entry) => entry.type === "compute.result.unadmitted" && entry.body.eventId === event.id)
        if (!alreadyAppended) {
          journal.append("compute.result.unadmitted", { eventId: event.id, tenantId: event.tenantId, jobId: event.jobId, topic: event.topic, payload: event.payload, admission: "UNADMITTED" }, new Date().toISOString())
        }
        await store.markPublished(event.id, publisherId)
        await store.recordAudit({ tenantId: event.tenantId, actorId: publisherId, serviceId: publisherId, action: "outbox.publish", resource: event.id, outcome: "succeeded", detail: { journalType: "compute.result.unadmitted", duplicateAppendAvoided: alreadyAppended } })
      }
      if (!events.length) await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
  } finally {
    await store.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
