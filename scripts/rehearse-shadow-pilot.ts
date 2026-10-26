import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"

import { runShadowPilot } from "../src/pilot/shadow"

function main(): void {
  const at = new Date().toISOString()
  const decision = runShadowPilot({
    runId: `synthetic-huron-south-${at.replace(/[:.]/g, "-")}`,
    tenantId: "pilot-huron-south",
    corridor: "huron-south",
    commodity: "PE-HD-4360",
    sourceObservationIds: ["obs-synthetic-rate", "obs-synthetic-capacity", "obs-synthetic-disruption"],
    candidateMarginUsd: 125,
    approvals: [],
    at,
  })
  if (decision.operationalDecision !== "HELD" || decision.executed || decision.admission !== "UNADMITTED") {
    throw new Error("The synthetic shadow rehearsal crossed its authority boundary.")
  }
  const root = process.cwd()
  const evidence = {
    contract: "pilot.synthetic-shadow-rehearsal.v1",
    generatedAt: at,
    sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    fixture: { corridor: "huron-south", commodity: "PE-HD-4360", sourceKind: "synthetic" },
    decision,
    customerDelivered: false,
    result: "passed",
  }
  const outputPath = path.resolve(root, process.argv[2] || "evidence/pilot-shadow-rehearsal.json")
  fs.writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify({ contract: evidence.contract, outputPath, result: evidence.result }))
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
