import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

const script = path.resolve("scripts/prepare-local-object-identity.mjs")
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-object-identity-")), directory = path.join(root, "secrets")
  fs.mkdirSync(directory, { mode: 0o700 })
  const keys = { accessKey: "test-application-access-key", secretKey: "test-application-secret-value" }
  fs.writeFileSync(path.join(directory, "object_access_key"), `${keys.accessKey}\n`, { mode: 0o600 })
  fs.writeFileSync(path.join(directory, "object_secret_key"), `${keys.secretKey}\n`, { mode: 0o600 })
  return { root, directory, keys, destination: path.join(directory, "object_server_identity"),
    run: (bucket = "pilot-evidence") => spawnSync(process.execPath, [script, directory, bucket], { encoding: "utf8", timeout: 10_000 }),
    close: () => fs.rmSync(root, { recursive: true, force: true }) }
}
test("local object identity scopes existing credentials to one bucket and preserves repeated generation byte-for-byte", () => {
  const f = fixture()
  try {
    const first = f.run(); assert.equal(first.status, 0, first.stderr)
    assert.equal(first.stdout.includes(f.keys.accessKey), false); assert.equal(first.stdout.includes(f.keys.secretKey), false)
    const bytes = fs.readFileSync(f.destination), value = JSON.parse(bytes.toString())
    assert.deepEqual(value.identities[0].actions, ["Admin:pilot-evidence"])
    assert.deepEqual(value.identities[0].credentials, [f.keys])
    const inode = fs.statSync(f.destination).ino
    assert.equal(f.run().status, 0); assert.deepEqual(fs.readFileSync(f.destination), bytes); assert.equal(fs.statSync(f.destination).ino, inode)
    const formatted = `${JSON.stringify({ identities: [{ actions: value.identities[0].actions, credentials: value.identities[0].credentials, name: value.identities[0].name }] }, null, 2)}\n`
    fs.writeFileSync(f.destination, formatted); assert.equal(f.run().status, 0); assert.equal(fs.readFileSync(f.destination, "utf8"), formatted)
  } finally { f.close() }
})
test("credential, bucket or privilege drift is refused without rotating keys or disclosing their values", () => {
  const f = fixture()
  try {
    assert.equal(f.run().status, 0)
    const original = fs.readFileSync(f.destination)
    for (const mode of ["key", "bucket", "privilege"]) {
      const value = JSON.parse(original.toString())
      if (mode === "key") value.identities[0].credentials[0].secretKey = "unconfigured-secret-test"
      if (mode === "privilege") value.identities[0].actions = ["Admin"]
      fs.writeFileSync(f.destination, JSON.stringify(value))
      const before = fs.readFileSync(f.destination), result = f.run(mode === "bucket" ? "other-bucket" : "pilot-evidence")
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readFileSync(f.destination), before)
      assert.equal(`${result.stdout}${result.stderr}`.includes(f.keys.secretKey), false)
      assert.equal(fs.readFileSync(path.join(f.directory, "object_secret_key"), "utf8"), `${f.keys.secretKey}\n`)
    }
  } finally { f.close() }
})
test("linked identities and unsafe bucket selectors cannot overwrite another file", () => {
  for (const mode of ["symlink", "broken-symlink", "hardlink"] as const) {
    const f = fixture()
    try {
      const protectedFile = path.join(f.root, "protected")
      if (mode !== "broken-symlink") fs.writeFileSync(protectedFile, "protected-test-data")
      if (mode === "hardlink") fs.linkSync(protectedFile, f.destination)
      else fs.symlinkSync(protectedFile, f.destination)
      assert.notEqual(f.run().status, 0)
      if (mode === "broken-symlink") assert.equal(fs.existsSync(protectedFile), false)
      else assert.equal(fs.readFileSync(protectedFile, "utf8"), "protected-test-data")
    } finally { f.close() }
  }
  const f = fixture()
  try {
    for (const bucket of ["*", "Admin:other", "../bucket", "bucket/*", "UPPER", "a..b", "127.0.0.1", ""]) assert.notEqual(f.run(bucket).status, 0)
    assert.equal(fs.existsSync(f.destination), false)
  } finally { f.close() }
})
