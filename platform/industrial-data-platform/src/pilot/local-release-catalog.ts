import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { capabilityCatalog } from "../capabilities/catalog"
import { canonical } from "../foundation/canonical"
import { scalingTransformationCatalog } from "../scaling/catalog"
import { catalogSourceBindings, type CatalogSourceBinding } from "./catalog-source-binding"
import { readLocalReleaseBytes } from "./local-release-input"
import { JULIA_COVARIANCE_FILES } from "./julia-covariance-contract"

const PREFIX = "platform/industrial-data-platform/"
export const localCatalogQualifierRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..")
export type LocalEngineeringProfileV2 = {
  contract: "pilot.local-engineering-requirements.v2"
  catalog: Array<{
    id: string; version: string; sourceDigest: string; sourceFile: string; runtime: "node" | "python" | "rust" | "julia"
    sourceBinding: Pick<CatalogSourceBinding, "algorithm" | "files">
  }>
  catalogDefinitions: number
  recoveryScope: "synthetic-seed" | "actual-locked-workers"
}
export type RetainedCatalogSource = { file: string; sha256: string; bytes: number }
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

/** Enumerate the trusted resolver's local import closure, including type imports.
 * The application is read as data; its JavaScript is never loaded or executed.
 * Unknown dynamic import expressions require an explicit verifier update. */
function catalogResolverFiles(): string[] {
  const root = path.join(localCatalogQualifierRoot, PREFIX), seen = new Set<string>()
  function walk(file: string) {
    if (seen.has(file)) return
    assert.ok(seen.size < 1024, "Catalog resolver closure exceeds its bound."); seen.add(file)
    const source = ts.createSourceFile(file, new TextDecoder("utf-8", { fatal: true }).decode(readLocalReleaseBytes(path.join(root, file))), ts.ScriptTarget.Latest, true)
    function dependency(value: ts.Expression | ts.TypeNode | undefined) {
      if (!value) return
      if (ts.isLiteralTypeNode(value)) { dependency(value.literal); return }
      assert.ok(ts.isStringLiteralLike(value), "Catalog resolver imports must be literal retained references.")
      const specifier = value.text
      assert.ok(!specifier.startsWith("/") && !specifier.startsWith("@/"), "Catalog resolver cannot use unbound absolute/alias imports.")
      if (!specifier.startsWith(".")) return // external providers are bound by the exact package manifests below
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
      assert.ok(!base.startsWith("../"), "Catalog resolver import escapes the selected application.")
      const candidates = path.posix.extname(base) ? [base] : [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]
      const found = candidates.filter(candidate => fs.existsSync(path.join(root, candidate)))
      assert.equal(found.length, 1, "Catalog resolver import is missing or ambiguous.")
      walk(found[0])
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) dependency(node.moduleSpecifier)
      else if (ts.isImportTypeNode(node)) dependency(node.argument)
      else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) dependency(node.moduleReference.expression)
      else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
        assert.equal(node.arguments.length, 1, "Unknown catalog resolver loading convention."); dependency(node.arguments[0])
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  walk("src/scaling/catalog.ts"); walk("src/capabilities/catalog.ts")
  return [...seen, "package.json", "package-lock.json"].sort()
}

/** Requirements v2 cover the entire current source catalog. Every resolver
 * input must equal this attester's reviewed source before its declarations are
 * used; receipt counts or caller-chosen passing subsets cannot define coverage. */
export function deriveLocalEngineeringProfile(applicationRoot: string, recoveryScope: LocalEngineeringProfileV2["recoveryScope"]) {
  assert.ok(recoveryScope === "actual-locked-workers" || recoveryScope === "synthetic-seed", "Unknown recovery scope.")
  const root = fs.realpathSync(applicationRoot), backend = path.join(root, PREFIX), files = new Map<string, RetainedCatalogSource>()
  const retain = (relative: string) => {
    const file = PREFIX + relative
    const bytes = readLocalReleaseBytes(path.join(root, file)), digest = sha(bytes), prior = files.get(file)
    if (prior) assert.equal(prior.sha256, digest, "Catalog source changed while deriving requirements.")
    else files.set(file, { file, sha256: digest, bytes: bytes.length })
    return bytes
  }
  for (const file of new Set([...catalogResolverFiles(), ...Object.values(JULIA_COVARIANCE_FILES)])) {
    assert.ok(retain(file).equals(readLocalReleaseBytes(path.join(localCatalogQualifierRoot, PREFIX, file))), "Selected application catalog resolver differs from the running attester.")
  }
  const specs = scalingTransformationCatalog(backend), bindings = catalogSourceBindings(backend, specs)
  const catalog = specs.map((spec, index) => {
    const binding = bindings[index]
    for (const input of binding.files) assert.equal(sha(retain(input.path)), input.sha256, "Retained catalog input changed.")
    return { id: spec.id, version: spec.version, sourceDigest: spec.sourceDigest, sourceFile: PREFIX + spec.entrypoint, runtime: spec.runtime,
      sourceBinding: { algorithm: binding.algorithm, files: binding.files } }
  }).sort((a, b) => `${a.id}@${a.version}` < `${b.id}@${b.version}` ? -1 : 1)
  const profile: LocalEngineeringProfileV2 = { contract: "pilot.local-engineering-requirements.v2", catalog,
    catalogDefinitions: capabilityCatalog(specs).definitions.length, recoveryScope }
  assert.equal(new Set(catalog.map(item => item.runtime)).size, 4, "Requirements must cover all four worker runtimes.")
  for (const file of files.values()) assert.equal(sha(readLocalReleaseBytes(path.join(root, file.file))), file.sha256, "Catalog source changed while deriving requirements.")
  return { profile, files: [...files.values()].sort((a, b) => a.file < b.file ? -1 : 1) }
}

export function qualifyLocalEngineeringProfile(value: unknown, applicationRoot: string, attesterRoot: string) {
  assert.equal(fs.realpathSync(attesterRoot), localCatalogQualifierRoot, "Requirements v2 must use the executing attester's selected checkout.")
  assert.ok(value && typeof value === "object" && !Array.isArray(value), "Expected a requirements document.")
  const supplied = value as LocalEngineeringProfileV2
  const expected = deriveLocalEngineeringProfile(applicationRoot, supplied.recoveryScope)
  assert.equal(canonical(supplied), canonical(expected.profile), "Requirements differ from the complete frozen catalog and its exact retained source inputs.")
  return expected
}
