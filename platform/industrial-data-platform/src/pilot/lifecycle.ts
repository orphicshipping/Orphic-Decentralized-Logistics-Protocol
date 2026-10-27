export class PilotLifecycle {
  private draining = false

  beginDrain(): void {
    this.draining = true
  }

  isDraining(): boolean {
    return this.draining
  }
}

type PilotProcessState = {
  lifecycle: PilotLifecycle
  installed: boolean
}

const stateKey = Symbol.for("orphic.pilot.process-lifecycle")
const processGlobal = globalThis as typeof globalThis & { [stateKey]?: PilotProcessState }
const state = processGlobal[stateKey] ?? { lifecycle: new PilotLifecycle(), installed: false }
processGlobal[stateKey] = state

if (!state.installed) {
  state.installed = true
  const beginDrain = () => {
    state.lifecycle.beginDrain()
    const timer = setTimeout(() => process.exit(0), drainMilliseconds(process.env.PILOT_APP_DRAIN_MS))
    timer.unref()
  }
  process.once("SIGTERM", beginDrain)
  process.once("SIGINT", beginDrain)
}

export function isPilotDraining(): boolean {
  return state.lifecycle.isDraining()
}

function drainMilliseconds(value: string | undefined): number {
  const parsed = Number(value ?? "20000")
  return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 60_000 ? parsed : 20_000
}
