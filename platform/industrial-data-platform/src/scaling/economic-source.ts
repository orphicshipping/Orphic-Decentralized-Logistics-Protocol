import fs from "node:fs"
import path from "node:path"
import { sha256 } from "../foundation/canonical"

const COMMON = ["src/scaling/economic-source.ts", "src/logistics/economic-contract.ts", "src/foundation/canonical.ts"]
const GAME = ["src/logistics/finite-game.ts", "src/logistics/finite-game-validation.ts"]
const FILES: Readonly<Record<string, readonly string[]>> = {
  "logistics.polymer-transfer": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/domain-evidence.ts", "src/logistics/polymer-transfer.ts"],
  "logistics.domain-freight-brokerage": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/domain-evidence.ts", "src/logistics/domain-freight-brokerage.ts"],
  "logistics.oversize-dossier": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/domain-evidence.ts", "src/logistics/oversize-dossier.ts"],
  "logistics.physical-economy": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/domain-evidence.ts", "src/logistics/physical-economy.ts"],

  "logistics.material-genealogy": [...COMMON, "src/logistics/material-genealogy.ts"],
  "logistics.supplier-dossier": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/supplier-dossier.ts"],
  "logistics.equipment-review": [...COMMON, "src/logistics/material-genealogy.ts", "src/logistics/equipment-review.ts"],
  "logistics.action-reconciliation": [...COMMON, "src/logistics/action-reconciliation.ts"],
  "measurement.calibrated-window": ["src/scaling/economic-source.ts", "src/foundation/canonical.ts", "src/scientific/calibrated-window.ts", "src/scientific/measurement-instrumentation.ts"],
  "logistics.shipment-exception": [...COMMON, "src/logistics/shipment-exception.ts"],
  "logistics.shipment-exception-evaluation": [...COMMON, "src/logistics/shipment-exception.ts", "src/logistics/shipment-exception-evaluation.ts"],
  "simulation.finite-game": [...COMMON, ...GAME],
  "simulation.policy-replay": [...COMMON, "src/logistics/policy-replay.ts"],
  "logistics.economic-scenario": [...COMMON, ...GAME, "src/logistics/economic-scenario.ts", "src/logistics/molding-readiness.ts", "src/logistics/resin-shipment.ts"],
  "logistics.shipment-state": [...COMMON, "src/logistics/operational-records.ts"],
  "logistics.financial-reconciliation": [...COMMON, "src/logistics/operational-records.ts"],
}

/** Qualification tools use the same declared inputs as the worker digest.
 * Return a copy so a verifier cannot mutate the runtime's source declaration. */
export function economicCalculationSourceFiles(id: string): readonly string[] | null {
  return Object.hasOwn(FILES, id) ? [...FILES[id]] : null
}

/** Calculation dependencies are fixed source paths, never request paths or code.
 * Runtime/interface identity is still separately bound by spec/image contracts. */
export function economicCalculationDigest(repoRoot: string, id: string): string | null {
  const files = Object.hasOwn(FILES, id) ? FILES[id] : null
  if (!files) return null
  return sha256(JSON.stringify([...files].sort().map(file => {
    const absolute = path.join(repoRoot, file)
    const stat = fs.lstatSync(absolute)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Economic calculation source must be a regular retained source file.")
    return { path: file, sha256: sha256(fs.readFileSync(absolute)) }
  })))
}
