import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { MAX_RELEASE_LOCK_BYTES } from "./release-image-map"
import { validateCompleteReleaseLock } from "./release-inventory"
import { parseStrictJson } from "./strict-json"

export function readCompleteReleaseLock(root: string) {
  const file = path.resolve(root, "deploy/pilot/image-lock.json"), stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 2 || stat.size > MAX_RELEASE_LOCK_BYTES || fs.realpathSync(file) !== file) throw new Error("Release lock is linked, nonordinary or outside its byte bound.")
  const bytes = fs.readFileSync(file)
  return { file, sha256: createHash("sha256").update(bytes).digest("hex"), lock: validateCompleteReleaseLock(parseStrictJson(bytes.toString("utf8"))) }
}
