import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { Foundation } from "../src/foundation/foundation"
import { LOCAL, profileClock } from "../src/foundation/qualification"
import { qualifyPortfolio } from "../src/platform/pipeline"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const root = process.env.PORTFOLIO_ROOT
  ? path.resolve(process.env.PORTFOLIO_ROOT)
  : path.join(repoRoot, "data", "source-qualification")

const fx = new Foundation({
  root,
  facadePath: path.join(repoRoot, "governance/policy-owner.json"),
  repoRoot,
  clock: profileClock,
})

async function main() {
  const report = await qualifyPortfolio(fx)
  if (fx.fold().sessions.has(LOCAL.tokens.ada)) {
    fx.publishUntilCurrent(LOCAL.tokens.ada)
  }
  fs.mkdirSync(path.join(repoRoot, "evidence"), { recursive: true })
  fs.writeFileSync(
    path.join(repoRoot, "evidence/ingestion-matrix.json"),
    `${JSON.stringify({ ...report, ledgerRoot: path.basename(root), executedAt: fx.now() }, null, 2)}\n`,
  )
  const qualified = report.runs.filter((run) => run.acquisition === "qualified" || run.acquisition === "existing")
  const blocked = report.runs.filter((run) => run.acquisition === "blocked")
  console.log(
    JSON.stringify(
      {
        denominator: report.denominator,
        programOf21: report.programOf21,
        qualified: qualified.map((run) => ({
          id: run.id,
          candidates: run.candidateCount,
          digest: run.contentDigest,
          repeat: run.repeat,
        })),
        blocked: blocked.length,
        failed: report.runs.filter((run) => run.acquisition === "failed").map((run) => ({ id: run.id, note: run.note })),
        production: report.production,
      },
      null,
      2,
    ),
  )
}

main()
