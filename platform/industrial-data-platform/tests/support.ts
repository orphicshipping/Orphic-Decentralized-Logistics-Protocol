import path from "node:path"
import { fileURLToPath } from "node:url"

import { Foundation, type FoundationOptions } from "../src/foundation/foundation"
import { profileClock } from "../src/foundation/qualification"

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

export function foundation(
  root: string,
  overrides: Partial<FoundationOptions> = {},
): Foundation {
  let n = 0
  return new Foundation({
    root,
    facadePath: path.join(repoRoot, "governance/policy-owner.json"),
    repoRoot,
    clock: profileClock,
    id: (prefix: string) => `${prefix}_${(n += 1).toString(36)}`,
    ...overrides,
  })
}
