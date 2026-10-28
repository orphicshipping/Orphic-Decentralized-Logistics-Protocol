import fs from "node:fs"
import path from "node:path"
import { canonical } from "../src/foundation/canonical"
import { readCompleteReleaseLock } from "../src/pilot/release-lock-file"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { parseStrictJson } from "../src/pilot/strict-json"
import { bindRestoreReleaseCustody } from "../src/pilot/restore-release-custody"

function read(file: string, maximum = 64 * 1024 * 1024) {
  file = path.resolve(file)
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync(file) !== file || stat.size < 2 || stat.size > maximum) throw new Error("Restore custody input is linked or outside its byte bound.")
  return parseStrictJson(fs.readFileSync(file, "utf8"))
}
const [operation, ...args] = process.argv.slice(2), root = process.cwd(), source = captureCleanReleaseSource(root), release = readCompleteReleaseLock(root)
if (release.lock.source.commit !== source.commit) throw new Error("Restore source differs from its image lock.")
if (operation === "capture" && args.length === 0) {
  console.log(JSON.stringify({ sourceCommit: source.commit, imageLockSha256: release.sha256, images: release.lock.images }))
} else if (operation === "assert-source" && args.length === 2) {
  if (args[0] !== source.commit || args[1] !== release.sha256) throw new Error("Restore source or image lock changed after execution.")
} else if (operation === "create" && args.length === 4) {
  const expected = read(args[3], 65_536)
  if (canonical(expected) !== canonical({ sourceCommit: source.commit, imageLockSha256: release.sha256, images: release.lock.images })) throw new Error("Restore source or image lock changed during execution.")
  const receipt = bindRestoreReleaseCustody({ component: read(args[0]), database: read(args[1]), results: read(args[2]), lock: release.lock, imageLockSha256: release.sha256 })
  assertReleaseSourceUnchanged(source)
  if (readCompleteReleaseLock(root).sha256 !== release.sha256) throw new Error("Restore lock changed during final custody construction.")
  console.log(JSON.stringify(receipt))
} else throw new Error("Supply a fixed restore custody capture, create or assert-source operation.")
