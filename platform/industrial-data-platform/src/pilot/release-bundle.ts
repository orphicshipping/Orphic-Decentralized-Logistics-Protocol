/** Generated deployment artifacts: image env + overlay first, commit lock last.
 * This is not a three-file transaction. Preflight checks every binding and
 * refuses an interrupted/mixed set; no application data is changed here.
 */
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { renderReleaseImageEnvironment, renderReleaseOverlay } from "./release-readiness"
import { validateCompleteReleaseLock } from "./release-inventory"

function sourceCheck(validate: () => void): void {
  const result: unknown = validate()
  if (result && typeof (result as { then?: unknown }).then === "function") {
    void Promise.resolve(result).catch(() => {})
    throw new Error("Release source validation must complete synchronously.")
  }
}

export function publishGeneratedReleaseBundle(root: string, rawLock: unknown, validateSource: () => void): void {
  sourceCheck(validateSource)
  const lock = validateCompleteReleaseLock(rawLock), deployment = path.join(root, "deploy/pilot")
  for (const directory of [root, path.join(root, "deploy"), deployment]) {
    const stat = fs.lstatSync(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== path.resolve(directory)) throw new Error("Generated release directory is linked or not ordinary.")
  }
  const reports = path.join(deployment, "reports")
  if (!fs.existsSync(reports)) fs.mkdirSync(reports, { mode: 0o700 })
  if (!fs.lstatSync(reports).isDirectory() || fs.lstatSync(reports).isSymbolicLink()) throw new Error("Release staging directory is unsafe.")
  if (fs.lstatSync(reports).mode & 0o022) throw new Error("Release staging directory permits untrusted writes.")
  const content: [string, string][] = [
    [".image-digests.env", renderReleaseImageEnvironment(lock.images)],
    ["compose.images.yml", renderReleaseOverlay(lock.images)],
    ["image-lock.json", `${JSON.stringify(lock, null, 2)}\n`],
  ]
  const gitEnvironment = { ...process.env }
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete gitEnvironment[name]
  for (const [name] of content) {
    const relative = `deploy/pilot/${name}`
    execFileSync("git", ["check-ignore", "--no-index", "--quiet", relative], { cwd: root, env: gitEnvironment, stdio: "pipe" })
    try { const stat = fs.lstatSync(path.join(deployment, name)); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Existing release artifact is linked or not ordinary.") }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  }
  const staging = fs.mkdtempSync(path.join(reports, ".release-bundle-")); fs.chmodSync(staging, 0o700)
  try {
    for (const [name, text] of content) fs.writeFileSync(path.join(staging, name), text, { mode: 0o600, flag: "wx" })
    sourceCheck(validateSource)
    for (const [name] of content) {
      try { const stat = fs.lstatSync(path.join(deployment, name)); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Release destination changed to an unsafe entry.") }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
      fs.renameSync(path.join(staging, name), path.join(deployment, name))
    }
    sourceCheck(validateSource)
  } finally { fs.rmSync(staging, { recursive: true, force: true }) }
}
