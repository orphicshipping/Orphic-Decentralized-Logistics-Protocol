import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"

const database = process.env.CLOSURE_TEMPORAL_PG_URL
test("fixture cleanup preserves an active connection and drops only its generated database after closure", { skip: !database }, async () => {
  const url = new URL(database!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  const admin = new Pool({ connectionString: url.href }), name = `temporal_${randomUUID().replaceAll("-", "")}`
  await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
  const blocker = new Pool({ connectionString: url.href }), idleErrors: Error[] = []
  blocker.on("error", (error) => idleErrors.push(error))
  let closed = false
  try {
    await assert.rejects(dropLocalRehearsalDatabase(admin, "postgres"), /outside.*namespace/)
    await blocker.query("SELECT 1")
    const pendingDrop = dropLocalRehearsalDatabase(admin, name)
    // A forced DROP would terminate this real query with 57P01. Cleanup must
    // leave it alive, then finish after the client has explicitly closed.
    await blocker.query("SELECT pg_sleep(0.075)")
    assert.deepEqual(idleErrors, [])
    await blocker.end(); closed = true
    await pendingDrop
    assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [name])).rowCount, 0)
  } finally {
    if (!closed) await blocker.end()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
  }
})
