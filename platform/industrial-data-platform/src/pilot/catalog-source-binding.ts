import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { economicCalculationSourceFiles } from "../scaling/economic-source"
import { readLocalReleaseBytes } from "./local-release-input"

export type CatalogSource = { id: string; version: string; entrypoint: string; sourceDigest: string }
export type CatalogSourceBinding = CatalogSource & {
  algorithm: "sha256-file.v1" | "sha256-sorted-path-inventory.v1"
  files: Array<{ path: string; sha256: string }>
}
const OWNER = "src/scaling/economic-source.ts"
const resolverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")

export function catalogSourcePath(file: string): string {
  assert.ok(typeof file === "string" && /^(src|python|rust|julia)\/[A-Za-z0-9._/-]+$/.test(file)
    && file.split("/").every(part => part && part !== "." && part !== ".."), "Invalid catalog runtime source binding.")
  return file
}

/** Resolve from the source owner's declaration, not caller-provided dependency
 * lists. Reproduce the worker's exact path ordering and JSON digest spelling. */
export function catalogSourceBindings(root: string, sources: readonly CatalogSource[]): CatalogSourceBinding[] {
  assert.ok(sources.length > 0 && sources.length <= 10_000, "A bounded nonempty catalog must qualify the runtime payload.")
  const seen = new Set<string>(), ownerBytes = readLocalReleaseBytes(path.join(resolverRoot, OWNER))
  return sources.map(source => {
    assert.ok(typeof source.id === "string" && typeof source.version === "string" && source.id.length > 0 && source.version.length > 0
      && /^[a-f0-9]{64}$/.test(source.sourceDigest), "Invalid catalog runtime source binding.")
    const identity = `${source.id}@${source.version}`
    assert.ok(!seen.has(identity), "Duplicate catalog runtime source binding."); seen.add(identity)
    catalogSourcePath(source.entrypoint)
    const composite = economicCalculationSourceFiles(source.id)
    const paths = composite ? [...composite].sort() : [source.entrypoint]
    assert.ok(paths.includes(source.entrypoint) && new Set(paths).size === paths.length, "Source declaration omits the entrypoint or repeats an input.")
    if (composite) assert.ok(readLocalReleaseBytes(path.join(root, OWNER)).equals(ownerBytes), "Calculation source owner differs from the running qualifier.")
    const files = paths.map(file => ({ path: catalogSourcePath(file), sha256: sha(readLocalReleaseBytes(path.join(root, file))) }))
    const actual = composite ? sha(JSON.stringify(files)) : files[0].sha256
    assert.equal(actual, source.sourceDigest, `The runtime source differs from the exact catalog binding: ${source.id}.`)
    return { id: source.id, version: source.version, entrypoint: source.entrypoint, sourceDigest: actual,
      algorithm: composite ? "sha256-sorted-path-inventory.v1" : "sha256-file.v1", files }
  })
}

/** The image only supplies bytes. Expected paths and digests come from the
 * host-qualified frozen catalog; no image-side code or success flags are trusted. */
export function catalogSourceImageProbe(bindings: readonly CatalogSourceBinding[], manifest: boolean, root = "/app"): string {
  const encoded = Buffer.from(JSON.stringify(bindings)).toString("base64")
  return `const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const root=${JSON.stringify(root)},expected=JSON.parse(Buffer.from("${encoded}","base64").toString("utf8"));
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function read(file){const target=path.join(root,file);if(fs.realpathSync(target)!==target)throw Error("Redirected catalog source");const descriptor=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const before=fs.fstatSync(descriptor),bytes=fs.readFileSync(descriptor),after=fs.fstatSync(descriptor),named=fs.lstatSync(target);if(!before.isFile()||before.size<1||before.size>67108864||bytes.length!==before.size||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||named.ino!==before.ino||named.dev!==before.dev)throw Error("Changed catalog source");return bytes;}finally{fs.closeSync(descriptor);}}
${manifest ? `const bundle=JSON.parse(read("runtime-bundle.json").toString("utf8"));const catalog=expected.map(({id,version,entrypoint,sourceDigest})=>({id,version,entrypoint,sourceDigest}));if(bundle.contract!=="pilot.standalone-bundle.v2"||bundle.developmentCorpusIncluded!==false||bundle.sourceClosure!=="exact-catalog-declared-source-bytes"||JSON.stringify(bundle.catalogSources)!==JSON.stringify(catalog)||JSON.stringify(bundle.sourceBindings)!==JSON.stringify(expected))throw Error("Runtime manifest differs from current catalog.");` : ""}
for(const source of expected){const files=source.files.map(file=>({path:file.path,sha256:sha(read(file.path))}));if(JSON.stringify(files)!==JSON.stringify(source.files))throw Error("Runtime retained source differs: "+source.id);const actual=source.algorithm==="sha256-file.v1"?files[0].sha256:sha(JSON.stringify(files));if(actual!==source.sourceDigest)throw Error("Runtime source identity differs: "+source.id);}
console.log(JSON.stringify({catalogMethods:expected.length,retainedSourceFiles:new Set(expected.flatMap(source=>source.files.map(file=>file.path))).size,exactSourceBytes:true,result:"passed"}));`
}
