import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export type ReleaseSourceCheckout = { root: string; commit: string; commonDirectory: string }
function git(root: string, args: string[]): string {
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[key]
  return execFileSync("git", ["--no-replace-objects", "-C", root, ...args], { env, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] }).trim()
}

/** Shared qualification boundary. Git status alone trusts index hints and
 * cached stat data, so retained bytes are compared with unreplaced Git blobs. */
export function captureCleanReleaseSource(directory: string): ReleaseSourceCheckout {
  const root = fs.realpathSync(git(directory, ["rev-parse", "--show-toplevel"]))
  assert.equal(git(root, ["status", "--porcelain"]), "", "Application and rehearsal checkouts must remain clean.")
  for (const entry of git(root, ["ls-files", "-v", "-z"]).split("\0").filter(Boolean)) assert.equal(entry[0], "H", "Qualification checkouts must not hide tracked files with index flags.")
  const algorithm = git(root, ["rev-parse", "--show-object-format"])
  assert.ok(algorithm === "sha1" || algorithm === "sha256", "Unsupported Git object format.")
  for (const entry of git(root, ["ls-tree", "-r", "-z", "HEAD"]).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t"), [mode, type, expected] = entry.slice(0, tab).split(" ")
    assert.equal(type, "blob", "Qualification checkouts must contain retained source rather than unverified submodules.")
    const file = path.join(root, entry.slice(tab + 1)), stat = fs.lstatSync(file)
    let bytes: Buffer
    if (mode === "120000") {
      assert.ok(stat.isSymbolicLink(), "A tracked source link changed type.")
      bytes = fs.readlinkSync(file, { encoding: "buffer" })
    } else {
      assert.ok(stat.isFile() && !stat.isSymbolicLink(), "A tracked source file changed type.")
      assert.equal(fs.realpathSync(file), file, "Tracked source must not pass through a redirected directory.")
      assert.equal(Boolean(stat.mode & 0o111), mode === "100755", "Tracked source executable permissions changed.")
      bytes = fs.readFileSync(file)
    }
    const actual: string = createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
    assert.equal(actual, expected, "Tracked source bytes must match the committed Git blobs.")
  }
  return { root, commit: git(root, ["rev-parse", "HEAD"]), commonDirectory: fs.realpathSync(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])) }
}

export function assertReleaseSourceUnchanged(original: ReleaseSourceCheckout): void {
  assert.deepEqual(captureCleanReleaseSource(original.root), original, "A qualification checkout changed during execution.")
}
