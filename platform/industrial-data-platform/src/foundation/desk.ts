import fs from "node:fs"
import path from "node:path"

import { Foundation } from "./foundation"
import { deskPayload } from "./http"
import { preparePolyethylene, profileClock } from "./qualification"
import { requireFixtureDesk } from "./fixture-policy"

const globalKey = Symbol.for("huron.desk")

type Slot = { foundation?: Foundation }

function slot(): Slot {
  const g = globalThis as typeof globalThis & { [key: symbol]: Slot }
  if (!g[globalKey]) g[globalKey] = {}
  return g[globalKey]
}

export function deskRoot(): string {
  return path.join(process.cwd(), "data", "desk")
}

export function getDesk(): Foundation {
  requireFixtureDesk()
  const current = slot()
  if (current.foundation) return current.foundation
  const root = deskRoot()
  fs.mkdirSync(root, { recursive: true })
  const foundation = new Foundation({
    root,
    facadePath: path.join(process.cwd(), "governance/policy-owner.json"),
    repoRoot: process.cwd(),
    clock: profileClock,
  })
  try {
    if (foundation.head().seq === 0) preparePolyethylene(foundation)
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true })
    throw error
  }
  current.foundation = foundation
  return foundation
}

export function resetDesk(): Foundation {
  requireFixtureDesk()
  fs.rmSync(path.join(process.cwd(), "data"), { recursive: true, force: true })
  slot().foundation = undefined
  return getDesk()
}

export function loadDeskView() {
  return deskPayload(getDesk())
}
