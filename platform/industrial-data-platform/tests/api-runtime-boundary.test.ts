import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import ts from "typescript"
import { repoRoot } from "./support"

const forbidden = ["runtime-handlers.ts", "julia-covariance.ts", "node-kernel-process.ts", "process-guardian.ts", "kernel-executor.ts"]
  .map(file => path.join(repoRoot, "src/pilot", file))
const configFile = ts.readConfigFile(path.join(repoRoot, "tsconfig.json"), ts.sys.readFile)
const options = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot).options

/** Follow emitted local imports, exports and fixed dynamic imports, including
 * their transitive edges. Type-only edges disappear before bundling. */
function runtimeGraph(roots: string[]) {
  const seen = new Set<string>(), builtins = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
    const edge = (name: string) => {
      if (name.startsWith("node:")) { builtins.add(name); return }
      const resolved = ts.resolveModuleName(name, file, options, ts.sys).resolvedModule?.resolvedFileName
      if (resolved && resolved.startsWith(path.join(repoRoot, "src") + path.sep)) visit(resolved)
    }
    const walk = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const clause = node.importClause
        const names = clause?.namedBindings
        const allNamedTypes = names && ts.isNamedImports(names) && names.elements.length > 0 && names.elements.every(item => item.isTypeOnly)
        if (!clause?.isTypeOnly && !(allNamedTypes && !clause?.name)) edge(node.moduleSpecifier.text)
      } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const allTypes = node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every(item => item.isTypeOnly)
        if (!allTypes) edge(node.moduleSpecifier.text)
      } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])
        && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require")) edge(node.arguments[0].text)
      ts.forEachChild(node, walk)
    }
    walk(source)
  }
  roots.forEach(visit)
  return { seen, builtins }
}
function apiRoutes(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => item.isDirectory() ? apiRoutes(path.join(directory, item.name)) : item.name === "route.ts" ? [path.join(directory, item.name)] : [])
}

test("all pilot API routes and pure output/catalog graphs exclude worker execution dependencies", () => {
  const routes = apiRoutes(path.join(repoRoot, "src/app/api/pilot"))
  for (const endpoint of ["compute", "instruments", "acquisition", "workflows"]) assert.ok(routes.includes(path.join(repoRoot, "src/app/api/pilot", endpoint, "route.ts")))
  for (const root of [...routes, path.join(repoRoot, "src/scaling/catalog.ts"), path.join(repoRoot, "src/pilot/runtime-output.ts")]) {
    const graph = runtimeGraph([root])
    for (const file of forbidden) assert.equal(graph.seen.has(file), false, `${path.relative(repoRoot, root)} imports worker execution ${path.relative(repoRoot, file)}`)
  }
  for (const file of ["src/scaling/catalog.ts", "src/pilot/runtime-output.ts", "src/pilot/julia-covariance-contract.ts"]) {
    assert.equal(runtimeGraph([path.join(repoRoot, file)]).builtins.has("node:child_process"), false, `${file} imports a process launcher`)
  }
})

test("actual catalog and corridor imports succeed when loading every native execution module is refused", () => {
  const probe = `
    const assert = require('node:assert/strict'), path = require('node:path'), Module = require('node:module');
    const blocked = new Set(${JSON.stringify(forbidden)}), original = Module._load;
    Module._load = function(request, parent, main) {
      const selected = Module._resolveFilename(request, parent, main);
      assert.equal(blocked.has(selected), false, 'API attempted to load worker execution: ' + selected);
      return Reflect.apply(original, this, [request, parent, main]);
    };
    const { scalingTransformationCatalog } = require('./src/scaling/catalog.ts');
    const catalog = scalingTransformationCatalog(process.cwd());
    assert.equal(catalog.length, 108); assert.equal(new Set(catalog.map(item => item.id)).size, 108);
    assert.equal(require('./src/capabilities/catalog.ts').capabilityCatalog(catalog).definitions.length, 107);
    require('./src/pilot/corridor-workflow-broker.ts'); require('./src/pilot/runtime-output.ts');
    for (const file of blocked) assert.equal(Object.hasOwn(require.cache, file), false);
    console.log('pure-api-imports:108-implementations/107-capabilities');
  `
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "-e", probe], { cwd: repoRoot, encoding: "utf8", timeout: 20_000 })
  assert.equal(stdout.trim(), "pure-api-imports:108-implementations/107-capabilities")
})
