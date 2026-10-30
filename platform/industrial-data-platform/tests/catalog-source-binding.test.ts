import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { economicCalculationDigest, economicCalculationSourceFiles } from "../src/scaling/economic-source"
import { catalogSourceBindings, catalogSourceImageProbe } from "../src/pilot/catalog-source-binding"
import { deriveLocalEngineeringProfile, localCatalogQualifierRoot, qualifyLocalEngineeringProfile } from "../src/pilot/local-release-catalog"
import { prepareStandaloneBundle } from "../scripts/prepare-pilot-standalone"

const backend = path.join(localCatalogQualifierRoot, "platform/industrial-data-platform")
const catalog = scalingTransformationCatalog(backend)
const bindings = catalogSourceBindings(backend, catalog)
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")
const derived = deriveLocalEngineeringProfile(localCatalogQualifierRoot, "actual-locked-workers")
function temporary(run: (root: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-catalog-custody-"))
  try { run(root) } finally { fs.rmSync(root, { recursive: true, force: true }) }
}
function copy(file: string, from: string, to: string) {
  fs.mkdirSync(path.dirname(path.join(to, file)), { recursive: true })
  fs.copyFileSync(path.join(from, file), path.join(to, file))
}
function bundle(root: string) {
  for (const file of ["server.js", "package.json", ".next/required-server-files.json"]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), "{}")
  }
  fs.mkdirSync(path.join(root, ".next/server"), { recursive: true })
  fs.mkdirSync(path.join(root, "docs")); fs.writeFileSync(path.join(root, "docs/private.txt"), "must be excluded")
}
function probe(root: string, manifest = true) {
  return JSON.parse(execFileSync(process.execPath, ["--eval", catalogSourceImageProbe(bindings, manifest, root)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 }))
}

test("the current 119-binding catalog reproduces all 16 source-owner composite digests without changing their algorithm", () => {
  assert.equal(catalog.length, 119)
  assert.equal(bindings.filter(binding => binding.algorithm === "sha256-sorted-path-inventory.v1").length, 16)
  for (const binding of bindings) {
    const declared = economicCalculationSourceFiles(binding.id)
    if (declared) {
      assert.deepEqual(binding.files.map(file => file.path), [...declared].sort())
      assert.equal(binding.sourceDigest, sha(JSON.stringify(binding.files)))
      assert.equal(economicCalculationDigest(backend, binding.id), binding.sourceDigest)
      assert.notEqual(binding.sourceDigest, sha(fs.readFileSync(path.join(backend, binding.entrypoint))))
      const original = [...declared]; (declared as string[]).pop()
      assert.deepEqual(economicCalculationSourceFiles(binding.id), original, "Accessor must not expose mutable runtime declarations")
    } else assert.equal(binding.sourceDigest, sha(fs.readFileSync(path.join(backend, binding.entrypoint))))
  }
})

test("actual current-catalog packaging copies every declared calculation input and the exact image probe validates all 119 bindings", () => temporary(root => {
  bundle(root)
  // A Next trace containing only entrypoints omits economic-contract.ts; the
  // packaging stage must copy the full retained declaration, not waive its hash.
  for (const spec of catalog) copy(spec.entrypoint, backend, root)
  assert.equal(fs.existsSync(path.join(root, "src/logistics/economic-contract.ts")), false)
  const result = prepareStandaloneBundle(root, catalog, backend)
  assert.equal(result.catalogMethods, 119); assert.equal(result.contract, "pilot.standalone-bundle.v2")
  assert.equal(fs.existsSync(path.join(root, "docs")), false)
  for (const binding of bindings) for (const file of binding.files) assert.equal(sha(fs.readFileSync(path.join(root, file.path))), file.sha256)
  assert.equal(probe(root).catalogMethods, 119)
  assert.equal(probe(root, false).catalogMethods, 119, "Worker images use the same byte verifier without an app bundle manifest")
}))

test("packaging refuses changed traced bytes before pruning or overwriting", () => temporary(root => {
  bundle(root)
  const file = "src/logistics/economic-contract.ts"
  copy(file, backend, root); fs.appendFileSync(path.join(root, file), "\n// changed retained dependency\n")
  assert.throws(() => prepareStandaloneBundle(root, catalog, backend), /differs/)
  assert.ok(fs.existsSync(path.join(root, "docs/private.txt")))
  assert.match(fs.readFileSync(path.join(root, file), "utf8"), /changed retained dependency/)
  assert.equal(fs.existsSync(path.join(root, "runtime-bundle.json")), false)
}))

test("complete image verification refuses missing, changed, same-count substituted and symlinked inputs or fabricated manifests", () => {
  for (const attack of ["missing", "changed", "substitution", "owner", "manifest", "symlink"] as const) temporary(root => {
    bundle(root); prepareStandaloneBundle(root, catalog, backend)
    const file = path.join(root, "src/logistics/economic-contract.ts")
    if (attack === "missing") fs.unlinkSync(file)
    if (attack === "changed") fs.appendFileSync(file, "\n// changed\n")
    if (attack === "substitution") fs.renameSync(file, path.join(root, "src/logistics/substitute.ts"))
    if (attack === "owner") fs.appendFileSync(path.join(root, "src/scaling/economic-source.ts"), "\n// substituted source owner\n")
    if (attack === "symlink") { fs.unlinkSync(file); fs.symlinkSync(path.join(backend, "src/logistics/economic-contract.ts"), file) }
    if (attack === "manifest") {
      const name = path.join(root, "runtime-bundle.json"), value = JSON.parse(fs.readFileSync(name, "utf8"))
      value.sourceBindings[0].files[0].path = "src/logistics/substitute.ts"; fs.writeFileSync(name, JSON.stringify(value))
    }
    assert.throws(() => probe(root), Error, attack)
  })
})

test("source-owner substitution cannot be legitimized by recomputing a caller-supplied composite digest", () => temporary(root => {
  for (const file of new Set(bindings.flatMap(binding => binding.files.map(input => input.path)))) copy(file, backend, root)
  fs.appendFileSync(path.join(root, "src/scaling/economic-source.ts"), "\n// pretend this owner names fewer inputs\n")
  const forged = catalog.map(spec => ({ ...spec, sourceDigest: economicCalculationDigest(root, spec.id) ?? spec.sourceDigest }))
  assert.throws(() => catalogSourceBindings(root, forged), /source owner differs/)
}))

test("requirements v2 independently qualify the full current catalog, all four runtimes and all retained resolver inputs", () => {
  const { profile, files } = qualifyLocalEngineeringProfile(derived.profile, localCatalogQualifierRoot, localCatalogQualifierRoot)
  assert.equal(profile.catalog.length, 119); assert.equal(profile.catalogDefinitions, 118)
  assert.deepEqual([...new Set(profile.catalog.map(row => row.runtime))].sort(), ["julia", "node", "python", "rust"])
  for (const file of ["src/scaling/catalog.ts", "src/scaling/economic-source.ts", "src/pilot/operations-compute.ts", "src/logistics/economic-contract.ts", "src/logistics/finite-game-validation.ts", "src/capabilities/catalog.ts", "package-lock.json", "julia/covariance/Manifest.toml"]) {
    assert.ok(files.some(row => row.file === `platform/industrial-data-platform/${file}`), file)
  }
})

test("requirements v2 refuse subsets, missing constituents, same-count substitutions, wrong digests/algorithms/runtimes and forged definition counts", () => {
  const actions: Array<(value: typeof derived.profile) => void> = [
    value => { value.catalog = value.catalog.filter(row => row.sourceBinding.algorithm === "sha256-file.v1") },
    value => { value.catalog[0].id = "caller.selected-replacement" },
    value => { value.catalog[0].sourceFile = value.catalog[1].sourceFile },
    value => { value.catalog[0].sourceDigest = "f".repeat(64) },
    value => { value.catalog[0].runtime = "julia" },
    value => { value.catalogDefinitions-- },
    value => { value.catalog.push(value.catalog[0]) },
    value => { value.catalog.find(row => row.sourceBinding.algorithm !== "sha256-file.v1")!.sourceBinding.files.pop() },
    value => { value.catalog.find(row => row.sourceBinding.algorithm !== "sha256-file.v1")!.sourceBinding.algorithm = "sha256-file.v1" },
    value => { value.catalog[0].sourceBinding.files[0].sha256 = "a".repeat(64) },
    value => { value.catalog[0].sourceBinding.files[0].path = "../outside.ts" },
  ]
  for (const attack of actions) {
    const changed = structuredClone(derived.profile); attack(changed)
    assert.throws(() => qualifyLocalEngineeringProfile(changed, localCatalogQualifierRoot, localCatalogQualifierRoot), /Requirements differ/)
  }
})

test("requirements bind actual selected application bytes, reject altered/missing resolver and dependency files, and cannot relabel an attester", () => {
  for (const attack of ["missing", "dependency", "owner", "catalog", "definitions", "lock", "model", "symlink"] as const) temporary(root => {
    for (const file of derived.files) copy(file.file, localCatalogQualifierRoot, root)
    const changed = attack === "dependency" ? "src/logistics/economic-contract.ts" : attack === "owner" ? "src/scaling/economic-source.ts" : attack === "definitions" ? "src/capabilities/catalog.ts" : attack === "lock" ? "package-lock.json" : attack === "model" ? "julia/covariance/Manifest.toml" : "src/scaling/catalog.ts"
    const file = path.join(root, "platform/industrial-data-platform", changed)
    if (attack === "missing") fs.unlinkSync(file)
    else if (attack === "symlink") { fs.unlinkSync(file); fs.symlinkSync(path.join(backend, changed), file) }
    else fs.appendFileSync(file, "\n// altered retained source\n")
    assert.throws(() => qualifyLocalEngineeringProfile(derived.profile, root, localCatalogQualifierRoot), Error, attack)
  })
  temporary(root => assert.throws(() => qualifyLocalEngineeringProfile(derived.profile, localCatalogQualifierRoot, root), /executing attester/))
})
