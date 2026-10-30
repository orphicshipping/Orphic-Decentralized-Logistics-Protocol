import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import test from "node:test"
import { prepareStandaloneBundle } from "../scripts/prepare-pilot-standalone"

function fixture(run: (directory: string, source: { id: string; version: string; entrypoint: string; sourceDigest: string }) => void) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-runtime-bundle-"))
  try {
    for (const folder of [".next/server", "node_modules", "src/science"]) fs.mkdirSync(path.join(directory, folder), { recursive: true })
    for (const file of ["server.js", "package.json", ".next/required-server-files.json"]) fs.writeFileSync(path.join(directory, file), "{}")
    const entrypoint = "src/science/kernel.ts", bytes = "export const measuredZero = 0\n"
    fs.writeFileSync(path.join(directory, entrypoint), bytes)
    run(directory, { id: "science.test", version: "1", entrypoint, sourceDigest: createHash("sha256").update(bytes).digest("hex") })
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}

test("runtime payload excludes development and unknown corpus while preserving exact catalog source bytes", () => fixture((directory, source) => {
  for (const name of ["docs", "tests", "evidence", "unexpected-customer-corpus"]) { fs.mkdirSync(path.join(directory, name)); fs.writeFileSync(path.join(directory, name, "private.txt"), "not part of a runtime") }
  fs.writeFileSync(path.join(directory, "AGENTS.md"), "development scope")
  const result = prepareStandaloneBundle(directory, [source])
  assert.equal(result.catalogMethods, 1)
  assert.deepEqual(result.removedTopLevel, ["AGENTS.md", "docs", "evidence", "tests", "unexpected-customer-corpus"])
  assert.equal(fs.readFileSync(path.join(directory, source.entrypoint), "utf8"), "export const measuredZero = 0\n")
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "runtime-bundle.json"), "utf8")).developmentCorpusIncluded, false)
  assert.deepEqual(prepareStandaloneBundle(directory, [source]).removedTopLevel, [])
}))

test("a changed or missing catalog kernel blocks packaging before any development corpus is removed", () => fixture((directory, source) => {
  fs.mkdirSync(path.join(directory, "docs"))
  fs.writeFileSync(path.join(directory, source.entrypoint), "forged source")
  assert.throws(() => prepareStandaloneBundle(directory, [source]), /differs/)
  assert.equal(fs.existsSync(path.join(directory, "docs")), true)
  fs.unlinkSync(path.join(directory, source.entrypoint))
  assert.throws(() => prepareStandaloneBundle(directory, [source]), /ENOENT/)
}))

test("generated-root and runtime-source symlinks cannot redirect packaging into another directory", () => fixture((directory, source) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-outside-bundle-"))
  try {
    const file = path.join(outside, "retained-source.txt"); fs.writeFileSync(file, "outside source")
    const alias = path.join(outside, "alias"); fs.symlinkSync(directory, alias, "dir")
    assert.throws(() => prepareStandaloneBundle(alias, [source]), /real generated directory/)
    fs.unlinkSync(path.join(directory, source.entrypoint)); fs.symlinkSync(file, path.join(directory, source.entrypoint))
    assert.throws(() => prepareStandaloneBundle(directory, [source]), /escapes|redirect through symlinks/)
    assert.equal(fs.readFileSync(file, "utf8"), "outside source")
  } finally { fs.rmSync(outside, { recursive: true, force: true }) }
}))

test("unsafe source selectors and an unbound catalog are refused", () => fixture((directory, source) => {
  assert.throws(() => prepareStandaloneBundle(directory, []), /nonempty/)
  for (const entrypoint of ["../kernel.ts", "src/../package.json", "/tmp/kernel.ts"]) assert.throws(() => prepareStandaloneBundle(directory, [{ ...source, entrypoint }]), /Invalid/)
}))

test("linked manifest destinations are refused before pruning without creating or changing outside files", () => {
  for (const attack of ["dangling-symlink", "symlink", "hardlink", "directory"] as const) fixture((directory, source) => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-outside-manifest-"))
    try {
      const target = path.join(outside, "protected.json"), destination = path.join(directory, "runtime-bundle.json")
      fs.mkdirSync(path.join(directory, "docs"))
      if (attack !== "dangling-symlink") fs.writeFileSync(target, "outside bytes")
      if (attack === "hardlink") fs.linkSync(target, destination)
      else if (attack === "directory") fs.mkdirSync(destination)
      else fs.symlinkSync(target, destination)
      assert.throws(() => prepareStandaloneBundle(directory, [source]), /ordinary unshared file/)
      assert.equal(fs.existsSync(path.join(directory, "docs")), true)
      if (attack === "dangling-symlink") assert.equal(fs.existsSync(target), false)
      else assert.equal(fs.readFileSync(target, "utf8"), "outside bytes")
      assert.equal(fs.readdirSync(directory).some(name => name.startsWith(".runtime-bundle-")), false)
    } finally { fs.rmSync(outside, { recursive: true, force: true }) }
  })
})
