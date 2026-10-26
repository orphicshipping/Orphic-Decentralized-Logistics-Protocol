import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import { pipeline } from "node:stream/promises"

type Manifest = { contract: "pilot.encrypted-backup.v1"; algorithm: "aes-256-gcm"; iv: string; tag: string; plaintextSha256: string; ciphertextSha256: string }

async function main() {
  const [operation, input, output, keyFile] = process.argv.slice(2)
  if (!operation || !input || !output || !keyFile) throw new Error("Usage: pilot-crypt.ts encrypt|decrypt INPUT OUTPUT KEY_FILE")
  const key = Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "base64")
  if (key.length !== 32) throw new Error("The backup encryption key must decode to 32 bytes.")
  if (operation === "encrypt") return encrypt(input, output, key)
  if (operation === "decrypt") return decrypt(input, output, key)
  throw new Error("Operation must be encrypt or decrypt.")
}

async function encrypt(input: string, output: string, key: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  await pipeline(fs.createReadStream(input), cipher, fs.createWriteStream(output, { mode: 0o600 }))
  const manifest: Manifest = {
    contract: "pilot.encrypted-backup.v1",
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    plaintextSha256: await digest(input),
    ciphertextSha256: await digest(output),
  }
  fs.writeFileSync(`${output}.json`, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
}

async function decrypt(input: string, output: string, key: Buffer) {
  const manifest = JSON.parse(fs.readFileSync(`${input}.json`, "utf8")) as Manifest
  if (manifest.contract !== "pilot.encrypted-backup.v1" || manifest.algorithm !== "aes-256-gcm" || await digest(input) !== manifest.ciphertextSha256) throw new Error("The encrypted backup manifest is invalid.")
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(manifest.iv, "base64"))
  decipher.setAuthTag(Buffer.from(manifest.tag, "base64"))
  await pipeline(fs.createReadStream(input), decipher, fs.createWriteStream(output, { mode: 0o600 }))
  if (await digest(output) !== manifest.plaintextSha256) throw new Error("The restored backup failed plaintext digest verification.")
}

async function digest(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
