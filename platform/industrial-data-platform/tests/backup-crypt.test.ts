import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import test from "node:test"
import { decrypt, encrypt } from "../scripts/pilot-crypt"

test("backup round-trip authenticates exact bytes, protects outputs and removes temporary plaintext", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "backup-crypt-test-"))
  try {
    const input = path.join(root, "input"), output = path.join(root, "backup"), restored = path.join(root, "restored"), key = randomBytes(32)
    const original = randomBytes(100_000); fs.writeFileSync(input, original)
    await encrypt(input, output, key); await decrypt(output, restored, key)
    assert.deepEqual(fs.readFileSync(restored), original)
    await assert.rejects(encrypt(input, output, key), /already exists/)
    await assert.rejects(decrypt(output, restored, key), /already exists/)
    assert.equal(fs.readdirSync(root).some((name) => name.startsWith(".backup-")), false)
    assert.equal(fs.statSync(restored).mode & 0o077, 0)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test("failed GCM authentication and false plaintext digests never publish plaintext", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "backup-crypt-negative-"))
  try {
    const input = path.join(root, "input"), output = path.join(root, "backup"), restored = path.join(root, "restored"), key = randomBytes(32)
    fs.writeFileSync(input, randomBytes(100_000)); await encrypt(input, output, key)
    await assert.rejects(decrypt(output, restored, randomBytes(32)))
    assert.equal(fs.existsSync(restored), false)
    const manifest = JSON.parse(fs.readFileSync(`${output}.json`, "utf8")), bytes = fs.readFileSync(output)
    const tampered = Buffer.from(bytes); tampered[0] ^= 1; fs.writeFileSync(output, tampered)
    // Even when an attacker recomputes the unauthenticated file hash, GCM must reject.
    fs.writeFileSync(`${output}.json`, JSON.stringify({ ...manifest, ciphertextSha256: createHash("sha256").update(tampered).digest("hex") }))
    await assert.rejects(decrypt(output, restored, key)); assert.equal(fs.existsSync(restored), false)
    fs.writeFileSync(output, bytes); fs.writeFileSync(`${output}.json`, JSON.stringify({ ...manifest, plaintextSha256: "0".repeat(64) }))
    await assert.rejects(decrypt(output, restored, key), /plaintext digest/)
    assert.equal(fs.existsSync(restored), false)
    assert.equal(fs.readdirSync(root).some((name) => name.startsWith(".backup-")), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test("ambiguous, oversized and redirected manifests fail before publishing a restore", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "backup-manifest-test-"))
  try {
    const input = path.join(root, "input"), output = path.join(root, "backup"), restored = path.join(root, "restored"), key = randomBytes(32)
    fs.writeFileSync(input, "synthetic recovery data"); await encrypt(input, output, key)
    const metadata = `${output}.json`, valid = fs.readFileSync(metadata, "utf8")
    for (const invalid of [valid.replace('{', '{"algorithm":"aes-256-gcm",'), " ".repeat(16_385), "null", "[]", valid.replace('"aes-256-gcm"', '"unknown"')]) {
      fs.writeFileSync(metadata, invalid)
      await assert.rejects(decrypt(output, restored, key))
      assert.equal(fs.existsSync(restored), false)
    }
    fs.unlinkSync(metadata); fs.writeFileSync(path.join(root, "redirect"), valid); fs.symlinkSync(path.join(root, "redirect"), metadata)
    await assert.rejects(decrypt(output, restored, key), /manifest file/)
    assert.equal(fs.existsSync(restored), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
