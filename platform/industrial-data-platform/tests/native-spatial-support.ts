import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"

import { readSpatialBuild } from "../src/platform/spatial-build"

/** Optional native cases skip explicitly; required qualification must execute. */
export function nativeSpatialTestRoot(
  context: Pick<TestContext, "skip">,
  defaultRoot: string,
  needs: { c2t?: boolean } = {},
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const flag = environment.ORPHIC_NATIVE_TEST
  if (flag !== undefined && !["", "0", "false", "1", "true"].includes(flag)) {
    throw new Error("ORPHIC_NATIVE_TEST must be true/1 or false/0.")
  }
  const root = environment.ORPHIC_SPATIAL_TEST_ROOT ?? defaultRoot
  if (!path.isAbsolute(root)) throw new Error("ORPHIC_SPATIAL_TEST_ROOT must be absolute.")
  const build = readSpatialBuild(root)
  const missing = !build
    ? "Pinned local SOFA/PROJ spatial build is absent."
    : needs.c2t && !fs.existsSync(build.sofa.tool.replace(/sofa-dtdb$/, "sofa-c2t"))
      ? "The pinned local SOFA C2t06a executable is absent."
      : null
  if (!missing) return root
  if (flag === "true" || flag === "1") throw new Error(`${missing} ORPHIC_NATIVE_TEST requires actual native execution.`)
  context.skip(`${missing} Set ORPHIC_NATIVE_TEST=true to require execution.`)
  return null
}
