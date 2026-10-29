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
  cleanups?: Set<() => Promise<void>>
}

const stateKey = Symbol.for("orphic.pilot.process-lifecycle")
const processGlobal = globalThis as typeof globalThis & { [stateKey]?: PilotProcessState }
const state = processGlobal[stateKey] ?? { lifecycle: new PilotLifecycle(), installed: false }
processGlobal[stateKey] = state
state.cleanups ??= new Set()

if (!state.installed) {
  state.installed = true
  const beginDrain = () => {
    if (state.lifecycle.isDraining()) return
    state.lifecycle.beginDrain()
    for (const cleanup of state.cleanups!) void Promise.resolve().then(cleanup).catch(() => undefined)
    const timer = setTimeout(() => process.exit(0), drainMilliseconds(process.env.PILOT_APP_DRAIN_MS))
    timer.unref()
  }
  process.once("SIGTERM", beginDrain)
  process.once("SIGINT", beginDrain)
}

export function isPilotDraining(): boolean {
  return state.lifecycle.isDraining()
}

export function registerPilotDrainCleanup(cleanup: () => Promise<void>): void {
  if (state.lifecycle.isDraining()) void Promise.resolve().then(cleanup).catch(() => undefined)
  else state.cleanups!.add(cleanup)
}

function drainMilliseconds(value: string | undefined): number {
  const parsed = Number(value ?? "20000")
  return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 60_000 ? parsed : 20_000
}
