import fs from "node:fs"
import path from "node:path"

import { REPOSITORY_MAP } from "../architecture/construction"
import { FoundationError } from "../foundation/canonical"

/**
 * The four sibling systems stay outside this tree.
 * A probe records that. It does not vendor, mock, or call them.
 */

export function probeSibling(repoRoot: string, name: string) {
  const known = REPOSITORY_MAP.find((item) => item.disposition === "not-integrated" && item.name === name)
  if (!known) {
    throw new FoundationError("not-integrated", "That name is not one of the four sibling systems, and nothing else is integrated from here.")
  }
  const treePresent = fs.existsSync(path.join(repoRoot, "vendor", known.name))
  return {
    name: known.name,
    reference: known.reference,
    disposition: "not-integrated" as const,
    integrated: false as const,
    treePresent,
    cesiumInstalled: false as const,
  }
}

export function dispatchSibling(name: string): never {
  throw new FoundationError(
    "not-integrated",
    `${name} is not integrated. This workspace does not forward a call, and the God's Eye View pin is not a Cesium engine checkout.`,
  )
}
