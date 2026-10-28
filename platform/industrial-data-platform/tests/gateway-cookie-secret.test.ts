import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createCipheriv, randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const generator = fileURLToPath(new URL("../scripts/create-pilot-secrets.sh", import.meta.url))

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-cookie-secret-"))
  const secrets = path.join(root, "secrets"), client = path.join(root, "client-secret")
  // These are synthetic bytes. Shell metacharacters and a trailing LF must not
  // be evaluated, trimmed or encoded while copying the supplied client secret.
  fs.writeFileSync(client, "synthetic-client-$`'\"-credential\n", { mode: 0o600 })
  return { root, secrets, client }
}

function run(secrets: string, client: string, env: Partial<NodeJS.ProcessEnv> = {}) {
  return spawnSync("bash", [generator, secrets], {
    env: { ...process.env, PILOT_TWIN_OIDC_CLIENT_SECRET_FILE: client, ...env },
    encoding: "utf8", timeout: 20_000,
  })
}

function assertSuccess(result: ReturnType<typeof run>) {
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, "Secret setup must succeed without exposing secret bytes in a failed assertion.")
  assert.match(result.stdout, /Created missing pilot secret files/)
  assert.equal(result.stderr, "")
}

test("gateway generation writes a raw 32-byte AES key, retains base64 data keys and exact client bytes", () => {
  const { root, secrets, client } = fixture()
  try {
    const result = run(secrets, client); assertSuccess(result)
    const cookie = fs.readFileSync(path.join(secrets, "twin_cookie_secret"))
    assert.equal(cookie.length, 32, "The gateway file must contain raw key bytes, not base64 text or an appended line ending.")
    assert.doesNotThrow(() => createCipheriv("aes-256-gcm", cookie, Buffer.alloc(12)))
    assert.ok(fs.readFileSync(path.join(secrets, "twin_oidc_client_secret")).equals(fs.readFileSync(client)))
    for (const name of ["object_encryption_key", "backup_encryption_key"]) {
      const key = fs.readFileSync(path.join(secrets, name), "utf8")
      assert.match(key, /^[A-Za-z0-9+/]{43}=$/)
      assert.equal(Buffer.from(key, "base64").length, 32)
      assert.equal(result.stdout.includes(key) || result.stderr.includes(key), false)
    }
    assert.equal(fs.statSync(secrets).mode & 0o777, 0o700)
    for (const name of fs.readdirSync(secrets)) assert.equal(fs.statSync(path.join(secrets, name)).mode & 0o777, 0o644)
    const before = new Map(fs.readdirSync(secrets).map((name) => [name, fs.readFileSync(path.join(secrets, name))]))
    fs.writeFileSync(client, "replacement-must-not-rotate-the-client")
    assertSuccess(run(secrets, client))
    for (const [name, bytes] of before) assert.ok(fs.readFileSync(path.join(secrets, name)).equals(bytes), `Existing ${name} must remain byte-identical.`)
    assert.equal(fs.readdirSync(secrets).some((name) => name.startsWith(".twin-cookie-")), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test("accepted existing raw AES keys including NUL and LF are preserved without text conversion", () => {
  for (const length of [16, 24, 32]) {
    const { root, secrets, client } = fixture()
    try {
      fs.mkdirSync(secrets)
      const key = randomBytes(length); key[0] = 0; key[length - 1] = 10
      fs.writeFileSync(path.join(secrets, "twin_cookie_secret"), key)
      assertSuccess(run(secrets, client))
      assert.ok(fs.readFileSync(path.join(secrets, "twin_cookie_secret")).equals(key))
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  }
})

test("vendor-compatible existing URL-safe cookie encodings are preserved rather than rotated", () => {
  const { root, secrets, client } = fixture()
  try {
    fs.mkdirSync(secrets)
    const key = Buffer.alloc(32, 0xfb).toString("base64url") + "="
    fs.writeFileSync(path.join(secrets, "twin_cookie_secret"), key)
    assertSuccess(run(secrets, client))
    assert.equal(fs.readFileSync(path.join(secrets, "twin_cookie_secret"), "utf8"), key)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test("invalid existing cookie files fail before generating other secrets and never print or rewrite the key", () => {
  const invalid = [Buffer.alloc(0), Buffer.alloc(31, 0xa5), Buffer.alloc(33, 0xa5), Buffer.from(Buffer.alloc(32, 0xfb).toString("base64")), Buffer.from(Buffer.alloc(32, 0xfb).toString("base64") + "\n")]
  for (const key of invalid) {
    const { root, secrets, client } = fixture()
    try {
      fs.mkdirSync(secrets); fs.writeFileSync(path.join(secrets, "twin_cookie_secret"), key)
      const result = run(secrets, client)
      assert.equal(result.error, undefined)
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /twin_cookie_secret.*(invalid|16, 24, or 32)/i)
      assert.doesNotMatch(result.stdout, /Created missing pilot secret files/)
      assert.ok(fs.readFileSync(path.join(secrets, "twin_cookie_secret")).equals(key))
      assert.deepEqual(fs.readdirSync(secrets), ["twin_cookie_secret"])
      if (key.length) assert.equal(Buffer.from(result.stdout + result.stderr).includes(key), false)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  }
})

test("linked cookie paths are refused without following or replacing the target", () => {
  for (const exists of [true, false]) {
    const { root, secrets, client } = fixture()
    try {
      fs.mkdirSync(secrets)
      const outside = path.join(root, "outside"), key = randomBytes(32)
      if (exists) fs.writeFileSync(outside, key)
      fs.symlinkSync(outside, path.join(secrets, "twin_cookie_secret"))
      const result = run(secrets, client)
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /twin_cookie_secret.*(regular|symlink|invalid)/i)
      assert.doesNotMatch(result.stdout, /Created missing pilot secret files/)
      assert.ok(fs.lstatSync(path.join(secrets, "twin_cookie_secret")).isSymbolicLink())
      assert.equal(fs.existsSync(outside), exists)
      if (exists) assert.ok(fs.readFileSync(outside).equals(key))
      assert.deepEqual(fs.readdirSync(secrets), ["twin_cookie_secret"])
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  }
})

test("a concurrently created cookie path cannot redirect publication or produce a false success", () => {
  const { root, secrets, client } = fixture()
  try {
    const bin = path.join(root, "bin"), outside = path.join(root, "outside")
    fs.mkdirSync(bin); fs.mkdirSync(outside)
    // The entropy-provider boundary introduces a deterministic publication
    // race in the private fixture, without touching any real key directory.
    fs.writeFileSync(path.join(bin, "openssl"), "#!/usr/bin/env bash\nln -s \"$COOKIE_RACE_DIRECTORY\" \"$COOKIE_RACE_TARGET\"\nprintf '%032d' 1\n", { mode: 0o700 })
    const result = run(secrets, client, { PATH: `${bin}${path.delimiter}${process.env.PATH}`, COOKIE_RACE_DIRECTORY: outside, COOKIE_RACE_TARGET: path.join(secrets, "twin_cookie_secret") })
    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout, /Created missing pilot secret files/)
    assert.deepEqual(fs.readdirSync(outside), [], "No key may be published through a concurrent directory symlink.")
    assert.ok(fs.lstatSync(path.join(secrets, "twin_cookie_secret")).isSymbolicLink())
    assert.deepEqual(fs.readdirSync(secrets), ["twin_cookie_secret"], "Temporary key bytes must be removed on failed publication.")
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
