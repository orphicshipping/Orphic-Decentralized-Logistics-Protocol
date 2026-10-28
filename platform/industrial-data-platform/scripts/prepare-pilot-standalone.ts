import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { scalingTransformationCatalog } from "../src/scaling/catalog"

type KernelSource = { id: string; version: string; entrypoint: string; sourceDigest: string }
const allowed = new Set([".next", "node_modules", "package.json", "server.js", "src", "python", "rust", "julia", "public", "runtime-bundle.json"])
const required = ["server.js", "package.json", ".next/server", ".next/required-server-files.json"]

/** Next 15 Turbopack traces dynamic fixture readers across the development
 * corpus. Select the production API payload in the builder, before it enters
 * any final-image layer; keep the source repository and fixture pages intact. */
export function prepareStandaloneBundle(directory: string, sources: readonly KernelSource[]) {
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The standalone bundle must be a real generated directory.")
  const root = fs.realpathSync(directory)
  function inside(relative: string): string {
    const candidate = path.resolve(root, relative)
    const real = fs.realpathSync(candidate)
    if (!real.startsWith(`${root}${path.sep}`)) throw new Error("A runtime bundle dependency escapes the generated directory.")
    return candidate
  }
  for (const file of required) inside(file)
  if (sources.length < 1 || sources.length > 10_000) throw new Error("A bounded nonempty catalog must qualify the runtime payload.")
  for (const source of sources) {
    if (!/^(src|python|rust|julia)\/[A-Za-z0-9._/-]+$/.test(source.entrypoint)
      || source.entrypoint.split("/").some(part => part === "." || part === "..")
      || !/^[a-f0-9]{64}$/.test(source.sourceDigest)) throw new Error("Invalid catalog runtime source binding.")
    const file = inside(source.entrypoint)
    if (!fs.statSync(file).isFile() || createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== source.sourceDigest) {
      throw new Error(`The runtime source differs from the exact catalog binding: ${source.id}.`)
    }
  }
  const removed = fs.readdirSync(root).filter(name => !allowed.has(name)).sort()
  for (const name of removed) fs.rmSync(path.join(root, name), { recursive: true, force: true })
  const manifest = {
    contract: "pilot.standalone-bundle.v1", allowedTopLevel: [...allowed].sort(),
    catalogSources: sources.map(({ id, version, entrypoint, sourceDigest }) => ({ id, version, entrypoint, sourceDigest })),
    sourceClosure: "exact-catalog-entrypoint-bytes", developmentCorpusIncluded: false,
  }
  const manifestPath = path.join(root, "runtime-bundle.json")
  if (fs.existsSync(manifestPath) && fs.lstatSync(manifestPath).isSymbolicLink()) throw new Error("Runtime manifest cannot be a symbolic link.")
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 })
  return { contract: manifest.contract, catalogMethods: sources.length, removedTopLevel: removed, result: "passed" }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/prepare-pilot-standalone.ts")) {
  try {
    console.log(JSON.stringify(prepareStandaloneBundle(path.join(process.cwd(), ".next/standalone"), scalingTransformationCatalog(process.cwd()))))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1
  }
}
