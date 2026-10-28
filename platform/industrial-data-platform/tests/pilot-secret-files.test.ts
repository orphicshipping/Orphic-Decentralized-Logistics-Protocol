import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const generator = fileURLToPath(new URL("../scripts/create-pilot-secrets.sh", import.meta.url))
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-secret-files-")), secrets = path.join(root, "secrets"), client = path.join(root, "client")
  fs.mkdirSync(secrets, { mode: 0o700 }); fs.writeFileSync(client, "synthetic-client-for-local-file-custody", { mode: 0o600 })
  const run = () => spawnSync("bash", [generator, secrets], { env: { ...process.env, PILOT_TWIN_OIDC_CLIENT_SECRET_FILE: client }, timeout: 30_000, encoding: "utf8" })
  return { root, secrets, run }
}

test("secret setup refuses dangling, existing and hardlinked destinations before touching any other keys", () => {
  for (const kind of ["dangling", "symlink", "hardlink"]) {
    const f = fixture(), outside = path.join(f.root, "outside"), key = path.join(f.secrets, "object_access_key")
    try {
      if (kind !== "dangling") fs.writeFileSync(outside, "outside-bytes-must-survive", { mode: 0o600 })
      if (kind === "hardlink") fs.linkSync(outside, key); else fs.symlinkSync(outside, key)
      const result = f.run()
      assert.notEqual(result.status, 0); assert.match(result.stderr, /ordinary|regular|symlink|link/)
      assert.deepEqual(fs.readdirSync(f.secrets), ["object_access_key"])
      assert.equal(fs.existsSync(outside), kind !== "dangling")
      if (kind !== "dangling") { assert.equal(fs.readFileSync(outside, "utf8"), "outside-bytes-must-survive"); assert.equal(fs.statSync(outside).mode & 0o777, 0o600) }
      assert.equal(result.stdout.includes("outside-bytes-must-survive") || result.stderr.includes("outside-bytes-must-survive"), false)
    } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
  }
})

test("secret directory symlinks and linked parents cannot redirect directory creation or permission changes", () => {
  for (const child of [false, true]) {
    const f = fixture(), outside = path.join(f.root, "outside"), alias = path.join(f.root, "alias")
    try {
      fs.mkdirSync(outside, { mode: 0o755 }); fs.chmodSync(outside, 0o755); fs.symlinkSync(outside, alias)
      const result = spawnSync("bash", [generator, child ? path.join(alias, "new-secrets") : alias], { env: process.env, encoding: "utf8", timeout: 5000 })
      assert.notEqual(result.status, 0); assert.deepEqual(fs.readdirSync(outside), []); assert.equal(fs.statSync(outside).mode & 0o777, 0o755)
    } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
  }
})

test("secret setup preserves unrelated hardlink bytes and permissions while named keys remain container-readable", () => {
  const f = fixture(), outside = path.join(f.root, "outside")
  try {
    fs.writeFileSync(outside, "unrelated-private-data", { mode: 0o600 }); fs.linkSync(outside, path.join(f.secrets, "unrelated-user-file"))
    const result = f.run(); assert.equal(result.status, 0, "Secret generation failed; credential bytes are deliberately excluded from this assertion.")
    assert.equal(fs.statSync(outside).mode & 0o777, 0o600); assert.equal(fs.readFileSync(outside, "utf8"), "unrelated-private-data")
    assert.equal(fs.statSync(path.join(f.secrets, "object_server_identity")).mode & 0o777, 0o644)
    assert.equal(fs.readdirSync(f.secrets).some(name => name.startsWith(".pilot-secret-")), false)
  } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
})

test("existing database URL/password drift rejects without rotating credentials or generating missing keys", () => {
  const f = fixture()
  try {
    assert.equal(f.run().status, 0)
    const password = path.join(f.secrets, "postgres_api_password"), url = path.join(f.secrets, "postgres_api_url")
    const originalUrl = fs.readFileSync(url), changedPassword = "synthetic-explicit-migration-needed"
    fs.writeFileSync(password, changedPassword); fs.unlinkSync(path.join(f.secrets, "metrics_token"))
    const before = fs.readdirSync(f.secrets).sort(), result = f.run()
    assert.notEqual(result.status, 0); assert.match(result.stderr, /database URL and password differ/)
    assert.deepEqual(fs.readdirSync(f.secrets).sort(), before); assert.ok(fs.readFileSync(url).equals(originalUrl)); assert.equal(fs.readFileSync(password, "utf8"), changedPassword)
    assert.equal(result.stdout.includes(changedPassword) || result.stderr.includes(changedPassword), false)
    const malformed = new URL(originalUrl.toString()); malformed.password = "%malformed-credential"; fs.writeFileSync(url, malformed.toString())
    const invalid = f.run(); assert.notEqual(invalid.status, 0); assert.match(invalid.stderr, /invalid credential encoding/)
    assert.equal(invalid.stdout.includes(malformed.toString()) || invalid.stderr.includes(malformed.toString()), false)
    assert.deepEqual(fs.readdirSync(f.secrets).sort(), before)
  } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
})

test("supplied database password punctuation stays exact through URL encoding and repeated setup", () => {
  const f = fixture(), password = "synthetic-:@/?#%$`'\"-punctuation"
  try {
    fs.writeFileSync(path.join(f.secrets, "postgres_api_password"), password, { mode: 0o600 })
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = f.run(); assert.equal(result.status, 0, "Setup must retain exact supplied credentials without exposing them in an assertion.")
      const url = new URL(fs.readFileSync(path.join(f.secrets, "postgres_api_url"), "utf8"))
      assert.equal(decodeURIComponent(url.password), password); assert.equal(url.hostname, "postgres"); assert.equal(url.pathname, "/pilot")
      assert.equal(result.stdout.includes(password) || result.stderr.includes(password), false)
    }
    assert.equal(fs.readFileSync(path.join(f.secrets, "postgres_api_password"), "utf8"), password)
  } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
})

test("one normalized directory receives both shell-generated and helper-published secrets", () => {
  const f = fixture(), actual = path.join(f.root, "actual"), alias = path.join(f.root, "link")
  try {
    fs.mkdirSync(path.join(actual, "inner"), { recursive: true }); fs.mkdirSync(path.join(actual, "secrets")); fs.symlinkSync(path.join(actual, "inner"), alias)
    const client = path.join(f.root, "client")
    const result = spawnSync("bash", [generator, `${alias}/../secrets`], { env: { ...process.env, PILOT_TWIN_OIDC_CLIENT_SECRET_FILE: client }, timeout: 30_000, encoding: "utf8" })
    assert.equal(result.status, 0)
    for (const name of ["twin_cookie_secret", "twin_oidc_client_secret", "object_server_identity", "postgres_api_url"]) assert.ok(fs.statSync(path.join(f.secrets, name)).isFile())
    assert.deepEqual(fs.readdirSync(path.join(actual, "secrets")), [])
  } finally { fs.rmSync(f.root, { recursive: true, force: true }) }
})
