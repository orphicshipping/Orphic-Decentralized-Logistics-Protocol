import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { pipeline } from "node:stream/promises"
import { parseStrictJson } from "../src/pilot/strict-json"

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

export async function encrypt(input: string, output: string, key: Buffer) {
  if (key.length !== 32) throw new Error("Backup encryption requires a 32-byte key.")
  if (fs.existsSync(output) || fs.existsSync(`${output}.json`)) throw new Error("Backup output already exists.")
  const scratch = fs.mkdtempSync(path.join(path.dirname(path.resolve(output)), ".backup-encrypt-"))
  const temporary = path.join(scratch, "ciphertext")
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", key, iv)
    await pipeline(fs.createReadStream(input), cipher, fs.createWriteStream(temporary, { mode: 0o600, flags: "wx" }))
    const manifest: Manifest = {
      contract: "pilot.encrypted-backup.v1",
      algorithm: "aes-256-gcm",
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      plaintextSha256: await digest(input),
      ciphertextSha256: await digest(temporary),
    }
    const metadata = path.join(scratch, "manifest.json")
    fs.writeFileSync(metadata, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: "wx" })
    fs.linkSync(temporary, output)
    try { fs.linkSync(metadata, `${output}.json`) } catch (error) {
      if (fs.statSync(output).ino === fs.statSync(temporary).ino) fs.unlinkSync(output)
      throw error
    }
  } finally { fs.rmSync(scratch, { recursive: true, force: true }) }
}

export async function decrypt(input: string, output: string, key: Buffer) {
  if (key.length !== 32) throw new Error("Backup decryption requires a 32-byte key.")
  if (fs.existsSync(output)) throw new Error("Restore output already exists.")
  const metadata = fs.lstatSync(`${input}.json`)
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 16_384) throw new Error("Invalid backup manifest file.")
  const manifest = parseStrictJson(fs.readFileSync(`${input}.json`, "utf8")) as Manifest
  if (!manifest || Array.isArray(manifest) || Object.keys(manifest).sort().join(",") !== "algorithm,ciphertextSha256,contract,iv,plaintextSha256,tag"
    || manifest.contract !== "pilot.encrypted-backup.v1" || manifest.algorithm !== "aes-256-gcm"
    || !/^[a-f0-9]{64}$/.test(manifest.plaintextSha256) || !/^[a-f0-9]{64}$/.test(manifest.ciphertextSha256)
    || typeof manifest.iv !== "string" || typeof manifest.tag !== "string"
    || Buffer.from(manifest.iv, "base64").length !== 12 || Buffer.from(manifest.iv, "base64").toString("base64") !== manifest.iv
    || Buffer.from(manifest.tag, "base64").length !== 16 || Buffer.from(manifest.tag, "base64").toString("base64") !== manifest.tag
    || await digest(input) !== manifest.ciphertextSha256) throw new Error("The encrypted backup manifest is invalid.")
  const scratch = fs.mkdtempSync(path.join(path.dirname(path.resolve(output)), ".backup-decrypt-"))
  const temporary = path.join(scratch, "plaintext")
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(manifest.iv, "base64"))
    decipher.setAuthTag(Buffer.from(manifest.tag, "base64"))
    await pipeline(fs.createReadStream(input), decipher, fs.createWriteStream(temporary, { mode: 0o600, flags: "wx" }))
    if (await digest(temporary) !== manifest.plaintextSha256) throw new Error("The restored backup failed plaintext digest verification.")
    fs.linkSync(temporary, output)
  } finally { fs.rmSync(scratch, { recursive: true, force: true }) }
}

async function digest(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
