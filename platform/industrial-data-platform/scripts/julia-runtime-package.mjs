import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const JULIA_RUNTIME_SOURCE = "julia:1.13.2-trixie@sha256:76f69113719a53d3b5b4fc57fb33e6a112b28ab81b7bdcdb7af1dd7fbfa73f0e"
export const JULIA_DOCKERFILE_FRONTEND = "docker/dockerfile:1.19.0@sha256:b6afd42430b15f2d2a4c5a02b919e98a525b785b1aaff16747d2f623364e39b6"
export const JULIA_VENDOR_OMISSIONS = Object.freeze([
  "share/julia/base/JuliaSyntax/docs",
  "share/julia/stdlib/v1.13/Tar/test",
  "share/julia/test",
])
export const JULIA_DEPOT_OMISSIONS = Object.freeze(["packages/PrecompileTools/QUxvR/docs"])
const contract = "pilot.julia-runtime-package.v1"
const notice = /^(?:licen[cs]e|copying|copyright|notice|authors)(?:[._-]|$)/i
const contains = (relative, roots) => roots.some(root => relative === root || relative.startsWith(`${root}/`))
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")

function fileDigest(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const hash = createHash("sha256"), buffer = Buffer.alloc(64 * 1024)
    let count
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count))
    return hash.digest("hex")
  } finally { fs.closeSync(fd) }
}

// Inventory ordinary files, directories and literal link targets. Never follow
// a package link, flatten permissions, or load a development environment.
export function inventoryJuliaTree(root, omitted = []) {
  if (!fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) throw new Error("Julia inventory root must be an ordinary directory.")
  const entries = []
  function visit(relative) {
    if (contains(relative, omitted)) return
    const file = path.join(root, relative), stat = fs.lstatSync(file)
    const row = { path: relative, mode: stat.mode & 0o7777, uid: stat.uid, gid: stat.gid }
    if (stat.isSymbolicLink()) entries.push({ ...row, type: "symlink", target: fs.readlinkSync(file) })
    else if (stat.isFile()) entries.push({ ...row, type: "file", bytes: stat.size, sha256: fileDigest(file) })
    else if (stat.isDirectory()) {
      entries.push({ ...row, type: "directory" })
      for (const name of fs.readdirSync(file).sort()) visit(`${relative}/${name}`)
    } else throw new Error(`Unexpected Julia filesystem entry: ${relative}`)
    if (entries.length > 30_000) throw new Error("Julia inventory exceeds its entry budget.")
  }
  for (const name of fs.readdirSync(root).sort()) visit(name)
  return entries
}

function omissionReceipt(root, relative) {
  const directory = path.join(root, relative), stat = fs.lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Julia omission is not an ordinary directory: ${relative}`)
  const entries = inventoryJuliaTree(directory)
  if (!entries.some(entry => entry.path === "Manifest.toml" || entry.path.endsWith("/Manifest.toml"))) throw new Error(`Expected upstream development environment is absent: ${relative}`)
  if (entries.some(entry => notice.test(path.basename(entry.path)))) throw new Error(`Omission would discard upstream licensing material: ${relative}`)
  return { path: relative, entries: entries.length, bytes: entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0), treeSha256: sha256(JSON.stringify(entries)) }
}

function assertRuntimeFiles(vendor, depot) {
  const required = [
    [vendor, ["LICENSE.md", "bin/julia", "lib/libjulia.so.1.13.2", "lib/julia/sys.so", "share/julia/base/docs/Docs.jl",
      "share/julia/base/JuliaSyntax/LICENSE.md", "share/julia/base/JuliaSyntax/src/JuliaSyntax.jl",
      "share/julia/stdlib/v1.13/Tar/LICENSE", "share/julia/stdlib/v1.13/Tar/src/Tar.jl", "share/julia/stdlib/v1.13/Test/src/Test.jl"]],
    [depot, ["packages/PrecompileTools/QUxvR/LICENSE", "packages/PrecompileTools/QUxvR/Project.toml", "packages/PrecompileTools/QUxvR/src/PrecompileTools.jl"]],
  ]
  for (const [entries, paths] of required) for (const file of paths) {
    if (!entries.some(entry => entry.path === file && entry.type === "file" && entry.bytes > 0)) throw new Error(`Required Julia runtime or license file is absent: ${file}`)
  }
}

export function prepareJuliaRuntime(vendorRoot, depotRoot, output) {
  const omittedVendor = JULIA_VENDOR_OMISSIONS.map(relative => omissionReceipt(vendorRoot, relative))
  const omittedDepot = JULIA_DEPOT_OMISSIONS.map(relative => omissionReceipt(depotRoot, relative))
  const vendor = inventoryJuliaTree(vendorRoot, JULIA_VENDOR_OMISSIONS)
  const depot = inventoryJuliaTree(depotRoot, JULIA_DEPOT_OMISSIONS)
  assertRuntimeFiles(vendor, depot)
  // The vendor tree is mounted read-only and filtered only by the final COPY.
  // Package documentation is removed after instantiate/precompile, in the same
  // payload RUN, so no discarded corpus is introduced into a runtime layer.
  for (const relative of JULIA_DEPOT_OMISSIONS) fs.rmSync(path.join(depotRoot, relative), { recursive: true })
  const receipt = {
    contract, sourceImage: JULIA_RUNTIME_SOURCE, dockerfileFrontend: JULIA_DOCKERFILE_FRONTEND,
    omissions: { vendor: omittedVendor, depot: omittedDepot },
    retained: { vendor, depot },
    licenses: { vendor: vendor.filter(entry => notice.test(path.basename(entry.path))).map(entry => entry.path), depot: depot.filter(entry => notice.test(path.basename(entry.path))).map(entry => entry.path) },
  }
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, `${JSON.stringify(receipt)}\n`, { flag: "wx", mode: 0o444 })
  return receipt
}

export function verifyJuliaRuntime(vendorRoot, depotRoot, receipt) {
  if (receipt.contract !== contract || receipt.sourceImage !== JULIA_RUNTIME_SOURCE || receipt.dockerfileFrontend !== JULIA_DOCKERFILE_FRONTEND) throw new Error("Julia runtime source or packaging identity differs.")
  const expected = { vendor: JULIA_VENDOR_OMISSIONS, depot: JULIA_DEPOT_OMISSIONS }
  for (const [kind, root] of [["vendor", vendorRoot], ["depot", depotRoot]]) {
    if (JSON.stringify(receipt.omissions?.[kind]?.map(entry => entry.path)) !== JSON.stringify(expected[kind])) throw new Error("Julia omission policy differs.")
    for (const entry of receipt.omissions[kind]) {
      if (!Number.isSafeInteger(entry.entries) || entry.entries < 1 || entry.entries > 30_000 || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || !/^[a-f0-9]{64}$/.test(entry.treeSha256)) throw new Error("Julia omission custody receipt is incomplete.")
    }
    for (const relative of expected[kind]) {
      try { fs.lstatSync(path.join(root, relative)) } catch (error) { if (error.code === "ENOENT") continue; throw error }
      throw new Error(`Upstream development tree remains in the Julia runtime: ${relative}`)
    }
    const actual = inventoryJuliaTree(root)
    if (JSON.stringify(actual) !== JSON.stringify(receipt.retained?.[kind])) throw new Error(`Julia ${kind} runtime bytes, modes, ownership or links differ from the retained source inventory.`)
    const licenses = actual.filter(entry => notice.test(path.basename(entry.path))).map(entry => entry.path)
    if (JSON.stringify(licenses) !== JSON.stringify(receipt.licenses?.[kind])) throw new Error("Julia license inventory differs.")
  }
  assertRuntimeFiles(receipt.retained.vendor, receipt.retained.depot)
  return { contract, sourceImage: receipt.sourceImage, dockerfileFrontend: receipt.dockerfileFrontend,
    retainedEntries: receipt.retained.vendor.length + receipt.retained.depot.length,
    retainedLicenses: receipt.licenses.vendor.length + receipt.licenses.depot.length,
    omittedTrees: [...JULIA_VENDOR_OMISSIONS, ...JULIA_DEPOT_OMISSIONS], runtimeBytesAndLicensesVerified: true }
}

// The image gate supplies this verifier from its clean source checkout, rather
// than trusting executable validation code inside the image being checked.
export function juliaRuntimeVerificationProgram(vendorRoot = "/usr/local/julia", depotRoot = "/opt/julia-depot", receiptPath = "/usr/local/share/orphic/julia-runtime.json") {
  const moduleUrl = `data:text/javascript;base64,${fs.readFileSync(fileURLToPath(import.meta.url)).toString("base64")}`
  return `(async()=>{const fs=require("node:fs"),file=${JSON.stringify(receiptPath)},stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>4*1024*1024)throw Error("Invalid Julia packaging receipt.");const checker=await import(${JSON.stringify(moduleUrl)});console.log(JSON.stringify(checker.verifyJuliaRuntime(${JSON.stringify(vendorRoot)},${JSON.stringify(depotRoot)},JSON.parse(fs.readFileSync(file,"utf8")))));})().catch(error=>{console.error(error.message);process.exitCode=1;})`
}

if (import.meta.url.startsWith("file:") && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 5) throw new Error("Supply the read-only Julia prefix, prepared depot and new receipt path.")
  prepareJuliaRuntime(...process.argv.slice(2))
}
