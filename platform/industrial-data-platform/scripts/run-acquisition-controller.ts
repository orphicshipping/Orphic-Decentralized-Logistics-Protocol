import { writeFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { startAcquisitionFixture } from "../src/pilot/acquisition-fixture"
import { AcquisitionController, loadAcquisitionControllerConfig } from "../src/pilot/acquisition-controller"

const cancellation = new AbortController()
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => cancellation.abort(new Error("Acquisition controller stopped.")))
async function main() {
  let fixture: Awaited<ReturnType<typeof startAcquisitionFixture>> | null = null
  try {
    const localFixture = process.env.PILOT_ACQUISITION_BUILTIN_FIXTURE === "true" ? (() => {
      if (process.env.PILOT_LOCAL_REHEARSAL !== "true" || process.env.PILOT_ACQUISITION_SYNTHETIC !== "true") throw new Error("The synthetic fixture is local only.")
      return startAcquisitionFixture(0)
    })() : null
    fixture = localFixture ? await localFixture : null
    const config = loadAcquisitionControllerConfig({ ...process.env, ...(fixture ? { PILOT_ACQUISITION_SYNTHETIC_URL: fixture.endpoint } : {}) }), controller = new AcquisitionController(config, { progress: async state => { await writeFile("/tmp/acquisition-health.json", JSON.stringify({ checkedAt: Date.now(), state }), { mode: 0o600 }) } })
    while (!cancellation.signal.aborted) {
      try {
        const result = await controller.runOnce(cancellation.signal)
        await writeFile("/tmp/acquisition-health.json", JSON.stringify({ checkedAt: Date.now(), state: result.state }), { mode: 0o600 })
        console.log(JSON.stringify({ contract: "pilot.acquisition-controller-event.v1", state: result.state, ...(result.reason ? { reason: result.reason } : {}) }))
      } catch {
        if (cancellation.signal.aborted) break
        // Never emit token material, source documents or raw HTTP/SDK errors.
        console.error(JSON.stringify({ contract: "pilot.acquisition-controller-event.v1", state: "boundary-unavailable" }))
      }
      try { await delay(config.pollMs, undefined, { signal: cancellation.signal }) } catch { break }
    }
  } finally { await fixture?.close() }
}
main().catch(() => { console.error("Acquisition controller configuration failed closed."); process.exitCode = 1 })
