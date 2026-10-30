import { writeFile, rename, readFile, rm } from "node:fs/promises"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { collectAlertFeedOnce, dispatchAlertOnce, loadAlertControllerConfig } from "../src/pilot/alert-controller"
const stop = new AbortController()
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => stop.abort())
const healthFile = process.env.PILOT_ALERT_HEALTH_FILE ?? "/tmp/alert-health.json"
async function health(state: string) {
  if (!path.isAbsolute(healthFile)) throw Error("Absolute alert health path required")
  const temporary = `${healthFile}.${process.pid}.tmp`
  try {
    await writeFile(temporary, JSON.stringify({ checkedAt: Date.now(), state }), { flag: "wx", mode: 0o600 })
    await rename(temporary, healthFile)
  } finally { await rm(temporary, { force: true }) }
}
async function main() {
  if (process.argv[2] === "--health-check") {
    const value = JSON.parse(await readFile(healthFile, "utf8"))
    if (!Number.isSafeInteger(value.checkedAt) || value.checkedAt > Date.now() || Date.now() - value.checkedAt > 30_000 || !["idle", "UNKNOWN", "ACKNOWLEDGED"].includes(value.state)) throw Error("Alert loop is not ready")
    return
  }
  const config = loadAlertControllerConfig(), feed = process.env.PILOT_ALERT_FEED_FILE
  while (!stop.signal.aborted) {
    try {
      if (feed) await collectAlertFeedOnce(config, feed, stop.signal)
      const result = await dispatchAlertOnce(config, stop.signal)
      await health(result.state)
      console.log(JSON.stringify({ contract: "pilot.alert-controller-event.v1", ...result }))
    } catch {
      if (!stop.signal.aborted) {
        await health("boundary-unavailable")
        console.error(JSON.stringify({ contract: "pilot.alert-controller-event.v1", state: "boundary-unavailable" }))
      }
    }
    try { await delay(config.pollMs, undefined, { signal: stop.signal }) } catch { break }
  }
  await health("stopped")
}
main().catch(() => { console.error("Alert controller configuration or supervision failed closed."); process.exitCode = 1 })
