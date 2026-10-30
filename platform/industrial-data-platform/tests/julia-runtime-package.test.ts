import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  inventoryJuliaTree, JULIA_DEPOT_OMISSIONS, JULIA_DOCKERFILE_FRONTEND, JULIA_RUNTIME_SOURCE,
  JULIA_VENDOR_OMISSIONS, juliaRuntimeVerificationProgram, prepareJuliaRuntime, verifyJuliaRuntime,
} from "../scripts/julia-runtime-package.mjs"

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "julia-runtime-package-")), vendor = path.join(root, "vendor"), depot = path.join(root, "depot"), receiptFile = path.join(root, "receipt.json")
  function write(directory: string, relative: string, text = `retained:${relative}\n`) {
    const file = path.join(directory, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o644 })
  }
  for (const file of ["LICENSE.md", "bin/julia", "lib/libjulia.so.1.13.2", "lib/julia/sys.so", "share/julia/compiled/v1.13/fixture.ji",
    "share/julia/base/docs/Docs.jl", "share/julia/base/JuliaSyntax/LICENSE.md", "share/julia/base/JuliaSyntax/src/JuliaSyntax.jl",
    "share/julia/stdlib/v1.13/Tar/LICENSE", "share/julia/stdlib/v1.13/Tar/src/Tar.jl", "share/julia/stdlib/v1.13/Test/src/Test.jl",
    "share/julia/test-neighbor/Manifest.toml", "share/julia/base/JuliaSyntax/docs-neighbor/Manifest.toml"]) write(vendor, file)
  for (const file of ["packages/PrecompileTools/QUxvR/LICENSE", "packages/PrecompileTools/QUxvR/Project.toml", "packages/PrecompileTools/QUxvR/src/PrecompileTools.jl",
    "packages/PrecompileTools/QUxvR/test/retained.jl", "compiled/v1.13/PrecompileTools/fixture.ji"]) write(depot, file)
  fs.chmodSync(path.join(vendor, "bin/julia"), 0o755)
  fs.symlinkSync("libjulia.so.1.13.2", path.join(vendor, "lib/libjulia.so"))
  for (const [directory, omissions] of [[vendor, JULIA_VENDOR_OMISSIONS], [depot, JULIA_DEPOT_OMISSIONS]] as const) {
    for (const relative of omissions) {
      write(directory, `${relative}/Manifest.toml`, "upstream development-only environment\n")
      write(directory, `${relative}/nested/fixture.jl`)
      write(directory, `${relative}/.hidden`)
    }
  }
  function prepare() {
    const receipt = prepareJuliaRuntime(vendor, depot, receiptFile)
    const runtime = path.join(root, "runtime")
    fs.cpSync(vendor, runtime, { recursive: true, verbatimSymlinks: true })
    for (const relative of JULIA_VENDOR_OMISSIONS) fs.rmSync(path.join(runtime, relative), { recursive: true })
    return { receipt, runtime }
  }
  return { root, vendor, depot, receiptFile, write, prepare, close: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test("runtime packaging retains byte/mode/link/license custody and omits complete development trees", () => {
  const f = fixture()
  try {
    const originalVendor = inventoryJuliaTree(f.vendor), originalDepot = inventoryJuliaTree(f.depot)
    const { receipt, runtime } = f.prepare()
    assert.equal(receipt.sourceImage, JULIA_RUNTIME_SOURCE); assert.equal(receipt.dockerfileFrontend, JULIA_DOCKERFILE_FRONTEND)
    assert.deepEqual(inventoryJuliaTree(f.vendor), originalVendor, "The complete vendor build mount remains unchanged.")
    assert.deepEqual(receipt.omissions.vendor.map((row: { path: string }) => row.path), JULIA_VENDOR_OMISSIONS)
    assert.deepEqual(receipt.omissions.depot.map((row: { path: string }) => row.path), JULIA_DEPOT_OMISSIONS)
    for (const row of [...receipt.omissions.vendor, ...receipt.omissions.depot]) {
      assert.equal(row.entries, 4); assert.ok(row.bytes > 0); assert.match(row.treeSha256, /^[a-f0-9]{64}$/)
    }
    const retainedDepot = originalDepot.filter((row: { path: string }) => !JULIA_DEPOT_OMISSIONS.some(relative => row.path === relative || row.path.startsWith(`${relative}/`)))
    assert.deepEqual(receipt.retained.depot, retainedDepot)
    for (const relative of JULIA_DEPOT_OMISSIONS) assert.equal(fs.existsSync(path.join(f.depot, relative)), false)
    const verified = verifyJuliaRuntime(runtime, f.depot, receipt)
    assert.equal(verified.runtimeBytesAndLicensesVerified, true); assert.equal(verified.retainedLicenses, 4)
    assert.ok(fs.existsSync(path.join(runtime, "share/julia/stdlib/v1.13/Test/src/Test.jl")))
    assert.ok(fs.existsSync(path.join(runtime, "share/julia/base/docs/Docs.jl")))
    assert.ok(fs.existsSync(path.join(runtime, "share/julia/test-neighbor/Manifest.toml")))
    assert.deepEqual(JSON.parse(fs.readFileSync(f.receiptFile, "utf8")), receipt)
  } finally { f.close() }
})

test("the independently supplied image verifier runs without trusting an in-image checker", () => {
  const f = fixture()
  try {
    const { runtime } = f.prepare()
    const run = () => spawnSync(process.execPath, ["-e", juliaRuntimeVerificationProgram(runtime, f.depot, f.receiptFile)], { encoding: "utf8", timeout: 10_000 })
    const passed = run(); assert.equal(passed.status, 0, passed.stderr)
    assert.equal(JSON.parse(passed.stdout).runtimeBytesAndLicensesVerified, true)
    f.write(runtime, "share/julia/test/nested/unexpected.jl")
    const failed = run(); assert.notEqual(failed.status, 0); assert.match(failed.stderr, /development tree remains/)
    assert.equal(failed.stdout, "")
  } finally { f.close() }
})

for (const mutate of ["library-bytes", "mode", "link", "extra-file", "lost-license", "depot-source"] as const) test(`retained ${mutate} mutation fails independent runtime verification`, () => {
  const f = fixture()
  try {
    const { receipt, runtime } = f.prepare()
    if (mutate === "library-bytes") fs.writeFileSync(path.join(runtime, "lib/julia/sys.so"), "substituted runtime bytes")
    if (mutate === "mode") fs.chmodSync(path.join(runtime, "bin/julia"), 0o644)
    if (mutate === "link") { fs.unlinkSync(path.join(runtime, "lib/libjulia.so")); fs.symlinkSync("julia/sys.so", path.join(runtime, "lib/libjulia.so")) }
    if (mutate === "extra-file") f.write(runtime, "lib/extra.so")
    if (mutate === "lost-license") fs.unlinkSync(path.join(runtime, "share/julia/base/JuliaSyntax/LICENSE.md"))
    if (mutate === "depot-source") f.write(f.depot, "packages/PrecompileTools/QUxvR/src/PrecompileTools.jl", "changed\n")
    assert.throws(() => verifyJuliaRuntime(runtime, f.depot, receipt), /runtime bytes, modes, ownership or links differ/)
  } finally { f.close() }
})

test("licenses or unexpected development-tree shape fail before any package deletion", () => {
  for (const mutation of ["license", "directory-link", "missing-environment", "missing-runtime"] as const) {
    const f = fixture()
    try {
      const omitted = path.join(f.vendor, JULIA_VENDOR_OMISSIONS[0])
      if (mutation === "license") f.write(omitted, "nested/LICENSE.txt", "Additional license must survive packaging.\n")
      if (mutation === "directory-link") { fs.renameSync(omitted, `${omitted}-original`); fs.symlinkSync(`${omitted}-original`, omitted) }
      if (mutation === "missing-environment") fs.unlinkSync(path.join(omitted, "Manifest.toml"))
      if (mutation === "missing-runtime") fs.unlinkSync(path.join(f.vendor, "lib/julia/sys.so"))
      assert.throws(() => prepareJuliaRuntime(f.vendor, f.depot, f.receiptFile), /licensing material|ordinary directory|environment is absent|Required Julia runtime/)
      assert.equal(fs.existsSync(path.join(f.depot, JULIA_DEPOT_OMISSIONS[0], "Manifest.toml")), true)
      assert.equal(fs.existsSync(f.receiptFile), false)
    } finally { f.close() }
  }
})

test("source/frontend substitution, expanded omissions and changed license inventory are refused", () => {
  const f = fixture()
  try {
    const { receipt, runtime } = f.prepare()
    for (const field of ["sourceImage", "dockerfileFrontend"] as const) {
      assert.throws(() => verifyJuliaRuntime(runtime, f.depot, { ...receipt, [field]: "unreviewed:latest" }), /identity differs/)
    }
    assert.throws(() => verifyJuliaRuntime(runtime, f.depot, { ...receipt, omissions: { ...receipt.omissions, vendor: [{ path: "lib" }] } }), /omission policy differs/)
    const missingCustody = structuredClone(receipt); missingCustody.omissions.vendor[0].treeSha256 = ""
    assert.throws(() => verifyJuliaRuntime(runtime, f.depot, missingCustody), /custody receipt is incomplete/)
    assert.throws(() => verifyJuliaRuntime(runtime, f.depot, { ...receipt, licenses: { ...receipt.licenses, vendor: [] } }), /license inventory differs/)
    const redirect = path.join(f.root, "redirect"); fs.symlinkSync(runtime, redirect)
    assert.throws(() => verifyJuliaRuntime(redirect, f.depot, receipt), /ordinary directory/)
  } finally { f.close() }
})

test("the pinned frontend filters only the reviewed vendor subtrees in the final copy", () => {
  const dockerfile = fs.readFileSync("deploy/pilot/workers/Dockerfile.julia", "utf8")
  assert.equal(dockerfile.split("\n")[0], `# syntax=${JULIA_DOCKERFILE_FRONTEND}`)
  assert.ok(dockerfile.includes(`ARG JULIA_IMAGE=${JULIA_RUNTIME_SOURCE}`))
  const final = dockerfile.slice(dockerfile.lastIndexOf("FROM ${RUNTIME_IMAGE}"))
  const copies = final.split("\n").filter(line => line.startsWith("COPY "))
  assert.equal(copies.length, 2)
  assert.equal(copies[0], "COPY --from=payload /runtime-rootfs/ /")
  assert.equal(copies[1], `COPY --from=julia_source ${JULIA_VENDOR_OMISSIONS.map(relative => `--exclude=${relative}`).join(" ")} /usr/local/julia /usr/local/julia`)
  assert.doesNotMatch(final, /^RUN |--link|--exclude=.*(?:\*|Manifest)/m)
  assert.ok(dockerfile.indexOf("node /context/scripts/julia-runtime-package.mjs") > dockerfile.lastIndexOf("Pkg.precompile()"))
  assert.ok(dockerfile.indexOf("node /context/scripts/julia-runtime-package.mjs") > dockerfile.indexOf("chmod -R a=rX /app /opt/julia-depot"))
  const gate = fs.readFileSync("scripts/verify-pilot-image-content.ts", "utf8")
  assert.match(gate, /runNode\(image, juliaRuntimeVerificationProgram\(\), "10002:10002"\)/)
})
