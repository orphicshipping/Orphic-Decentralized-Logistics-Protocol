import path from "node:path"
import { fileURLToPath } from "node:url"

import { writeHandoffEvidence } from "../src/foundation/handoff"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const written = writeHandoffEvidence(repoRoot)
console.log(
  JSON.stringify(
    {
      protectedInputs: written.report.protectedInputCount,
      seams: written.seams.length,
      holds: written.review.filter((item) => item.hold).length,
      production: written.report.production,
    },
    null,
    2,
  ),
)
