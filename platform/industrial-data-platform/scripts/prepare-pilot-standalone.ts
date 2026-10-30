import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { catalogSourceBindings, type CatalogSource } from "../src/pilot/catalog-source-binding"
import { readLocalReleaseBytes } from "../src/pilot/local-release-input"

const allowed = new Set([".next", "node_modules", "package.json", "server.js", "src", "python", "rust", "julia", "public", "runtime-bundle.json"])
const required = ["server.js", "package.json", ".next/server", ".next/required-server-files.json"]

/** Next 15 Turbopack traces dynamic fixture readers across the development
 * corpus. Select the production API payload in the builder, before it enters
 * any final-image layer; keep the source repository and fixture pages intact. */
export function prepareStandaloneBundle(directory: string, sources: readonly CatalogSource[], sourceRoot?: string) {
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The standalone bundle must be a real generated directory.")
  const root = fs.realpathSync(directory)
  const manifestPath = path.join(root, "runtime-bundle.json")
  function checkManifestDestination() {
    const destination = fs.lstatSync(manifestPath, { throwIfNoEntry: false })
    if (destination && (!destination.isFile() || destination.isSymbolicLink() || destination.nlink !== 1)) {
      throw new Error("Runtime manifest must be an ordinary unshared file, never a symbolic link.")
    }
  }
  checkManifestDestination()
  function inside(relative: string): string {
    const candidate = path.resolve(root, relative)
    const real = fs.realpathSync(candidate)
    if (!real.startsWith(`${root}${path.sep}`)) throw new Error("A runtime bundle dependency escapes the generated directory.")
    return candidate
  }
  for (const file of required) inside(file)
  // Qualify all inputs before pruning or copying. A trace omission may be filled
  // from frozen source; a traced file with different bytes is never overwritten.
  const from = sourceRoot ? fs.realpathSync(sourceRoot) : root
  const bindings = catalogSourceBindings(from, sources)
  const retained = new Map(bindings.flatMap(binding => binding.files.map(file => [file.path, readLocalReleaseBytes(path.join(from, file.path))] as const)))
  const missing: string[] = []
  for (const [file, bytes] of retained) {
    let parent = root
    for (const part of file.split("/").slice(0, -1)) {
      parent = path.join(parent, part)
      if (fs.existsSync(parent) && (!fs.lstatSync(parent).isDirectory() || fs.lstatSync(parent).isSymbolicLink())) throw new Error("Runtime source parent escapes the generated directory.")
    }
    const target = path.join(root, file)
    if (!fs.existsSync(target) && !fs.lstatSync(target, { throwIfNoEntry: false })) missing.push(file)
    else if (!readLocalReleaseBytes(inside(file)).equals(bytes)) {
      throw new Error(`The runtime source differs from the exact catalog binding: ${file}.`)
    }
  }
  for (const file of missing) {
    const target = path.join(root, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, retained.get(file)!, { flag: "wx", mode: 0o644 })
  }
  catalogSourceBindings(root, sources)
  const removed = fs.readdirSync(root).filter(name => !allowed.has(name)).sort()
  for (const name of removed) fs.rmSync(path.join(root, name), { recursive: true, force: true })
  const manifest = {
    contract: "pilot.standalone-bundle.v2", allowedTopLevel: [...allowed].sort(),
    catalogSources: sources.map(({ id, version, entrypoint, sourceDigest }) => ({ id, version, entrypoint, sourceDigest })),
    sourceBindings: bindings, sourceClosure: "exact-catalog-declared-source-bytes", developmentCorpusIncluded: false,
  }
  // Publish through a new inode. Even a destination replaced after checking
  // cannot make rename follow a symlink or write through a shared hardlink.
  const temporary = path.join(root, `.runtime-bundle-${randomUUID()}.tmp`)
  const descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o644)
  try {
    fs.writeFileSync(descriptor, `${JSON.stringify(manifest, null, 2)}\n`)
    fs.fsyncSync(descriptor)
    checkManifestDestination()
    fs.renameSync(temporary, manifestPath)
  } finally {
    fs.closeSync(descriptor)
    fs.rmSync(temporary, { force: true })
  }
  return { contract: manifest.contract, catalogMethods: sources.length, removedTopLevel: removed, result: "passed" }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/prepare-pilot-standalone.ts")) {
  try {
    console.log(JSON.stringify(prepareStandaloneBundle(path.join(process.cwd(), ".next/standalone"), scalingTransformationCatalog(process.cwd()), process.cwd())))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1
  }
}
