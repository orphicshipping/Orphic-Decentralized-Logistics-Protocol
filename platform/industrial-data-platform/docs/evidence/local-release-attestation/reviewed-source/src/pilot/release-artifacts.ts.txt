import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

type ReleaseEvidenceOptions = {
  root: string; release: string; kind: string; evidence: unknown; output?: string
  validateSource: () => void
}

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function ordinaryParents(file: string): void {
  const directory = path.dirname(file), root = path.parse(directory).root
  let current = root
  for (const member of path.relative(root, directory).split(path.sep).filter(Boolean)) {
    current = path.join(current, member)
    let stat: fs.Stats
    try { stat = fs.lstatSync(current) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Release evidence parents must be ordinary directories, without symlink redirection.")
  }
}

function missingTarget(file: string): void {
  try { fs.lstatSync(file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  throw new Error("Release evidence output already exists; linked, nonregular and existing targets are never replaced.")
}

function sourceCheck(validateSource: () => void): void {
  const value: unknown = validateSource()
  if (value && typeof (value as { then?: unknown }).then === "function") {
    void Promise.resolve(value).catch(() => {})
    throw new Error("Release evidence source validation must complete synchronously.")
  }
}

/** Publish only fresh engineering receipts. Source validation belongs to the
 * caller and is mandatory before and after publication; a failed final check
 * removes this run's newly created receipt, never an existing user's file. */
export function publishReleaseEvidence(options: ReleaseEvidenceOptions): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(options.release) || options.release.includes("..")) throw new Error("Invalid bounded release name.")
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(options.kind)) throw new Error("Invalid bounded release evidence kind.")
  if (options.output !== undefined && (typeof options.output !== "string" || !options.output.trim())) throw new Error("Release evidence output must name a fresh file.")
  const root = fs.realpathSync(path.resolve(options.root))
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"]) delete env[key]
  const git = (directory: string, ...args: string[]) => {
    const result = spawnSync("git", ["--no-replace-objects", "-C", directory, ...args], { env, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] })
    if (result.error || result.signal || result.status === null) throw new Error("Unable to determine release artifact repository policy.")
    return result
  }
  const top = git(root, "rev-parse", "--show-toplevel")
  if (top.status !== 0) throw new Error("Release evidence requires a repository source root.")
  const repository = fs.realpathSync(top.stdout.trim())
  if (!inside(repository, root)) throw new Error("Release evidence source root must belong to its selected repository.")
  const file = path.resolve(root, options.output ?? path.join("deploy/pilot/reports", options.release, `${options.kind}-${randomUUID()}.json`))
  ordinaryParents(file)
  missingTarget(file)
  const allowedOutput = () => {
    if (!inside(repository, file)) return
    const relative = path.relative(repository, file)
    const tracked = git(repository, "--literal-pathspecs", "ls-files", "--error-unmatch", "--", relative)
    if (tracked.status === 0) throw new Error("Release evidence cannot replace a tracked repository file.")
    if (tracked.status !== 1) throw new Error("Unable to determine release artifact tracking policy.")
    const ignored = git(repository, "check-ignore", "--quiet", "--no-index", "--", relative)
    if (ignored.status !== 0) throw new Error("Release evidence inside the repository must use an ignored output path.")
  }
  allowedOutput()
  const serialized = JSON.stringify(options.evidence, null, 2)
  if (serialized === undefined) throw new Error("Release evidence must be JSON serializable.")
  sourceCheck(options.validateSource)
  ordinaryParents(file)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  ordinaryParents(file)
  allowedOutput()
  let descriptor: number | null = null, created: fs.Stats | null = null
  try {
    descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
    created = fs.fstatSync(descriptor)
    fs.writeFileSync(descriptor, `${serialized}\n`, "utf8")
    fs.fsyncSync(descriptor)
    fs.closeSync(descriptor); descriptor = null
    sourceCheck(options.validateSource)
    ordinaryParents(file)
    const final = fs.lstatSync(file)
    if (!final.isFile() || final.isSymbolicLink() || final.dev !== created.dev || final.ino !== created.ino || fs.readFileSync(file, "utf8") !== `${serialized}\n`) throw new Error("Release evidence target changed during publication.")
    return file
  } catch (error) {
    if (descriptor !== null) { fs.closeSync(descriptor); descriptor = null }
    if (created) {
      try {
        const current = fs.lstatSync(file)
        if (current.isFile() && !current.isSymbolicLink() && current.dev === created.dev && current.ino === created.ino) fs.unlinkSync(file)
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") throw new AggregateError([error, cleanupError], "Release evidence failed and its fresh receipt could not be removed.")
      }
    }
    throw error
  }
}
