import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const GUARDIAN_FILES = ["orphic-process-guardian", "orphic-process-guardian.manifest.json"]
export const guardianSha256 = bytes => createHash("sha256").update(bytes).digest("hex")

export function readGuardianFile(file, maximum) {
  const before = fs.lstatSync(file)
  if (!before.isFile() || before.isSymbolicLink()) throw new Error("Guardian input is not an ordinary file.")
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > maximum || (stat.mode & 0o7022)) throw new Error("Unsafe guardian file.")
    const buffer = Buffer.alloc(maximum + 1)
    let count = 0, received
    while (count <= maximum && (received = fs.readSync(fd, buffer, count, maximum + 1 - count, null)) > 0) count += received
    const bytes = buffer.subarray(0, count)
    if (bytes.length !== stat.size || bytes.length > maximum || fs.fstatSync(fd).size !== stat.size) throw new Error("Guardian file changed during bounded read.")
    return bytes
  } finally { fs.closeSync(fd) }
}

function verifyElf(binary) {
  if (binary.length < 64 || !binary.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])) || binary[4] !== 2 || binary[5] !== 1 || binary.readUInt16LE(18) !== 62 || ![2, 3].includes(binary.readUInt16LE(16))) throw new Error("Guardian is not a Linux AMD64 ELF executable.")
  const start = binary.readBigUInt64LE(32), size = binary.readUInt16LE(54), count = binary.readUInt16LE(56)
  if (start > BigInt(binary.length) || size < 56 || count < 1 || count > 64 || Number(start) + size * count > binary.length) throw new Error("Malformed guardian ELF program table.")
  const interpreters = []
  for (let n = 0; n < count; n++) {
    const offset = Number(start) + n * size
    if (binary.readUInt32LE(offset) !== 3) continue
    const file = binary.readBigUInt64LE(offset + 8), length = binary.readBigUInt64LE(offset + 32)
    if (file > BigInt(binary.length) || length > 128n || file + length > BigInt(binary.length)) throw new Error("Malformed guardian ELF interpreter.")
    interpreters.push(binary.subarray(Number(file), Number(file + length)).toString("utf8"))
  }
  if (interpreters.length !== 1 || interpreters[0] !== "/lib64/ld-linux-x86-64.so.2\0") throw new Error("Unexpected guardian ELF interpreter.")
}

export function verifyGuardianBytes(binary, manifest, source, expectedBinarySha256) {
  const sourceSha256 = guardianSha256(source), binarySha256 = guardianSha256(binary)
  if (!/^[a-f0-9]{64}$/.test(expectedBinarySha256) || binarySha256 !== expectedBinarySha256) throw new Error("Guardian binary differs from its selected immutable-image receipt.")
  const expected = Buffer.from(`${JSON.stringify({ contract: "pilot.process-guardian.v1", sourceSha256, binarySha256 })}\n`)
  if (!manifest.equals(expected)) throw new Error("Guardian manifest does not bind the exact source and binary bytes.")
  verifyElf(binary)
  return { sourceSha256, binarySha256, manifestSha256: guardianSha256(manifest), binaryBytes: binary.length }
}

export function verifyGuardianContext(directory, sourceFile, expectedBinarySha256) {
  const stat = fs.lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink() || JSON.stringify(fs.readdirSync(directory).sort()) !== JSON.stringify([...GUARDIAN_FILES].sort())) throw new Error("Guardian context must contain exactly two ordinary files.")
  const binaryFile = path.join(directory, GUARDIAN_FILES[0])
  if (!(fs.lstatSync(binaryFile).mode & 0o111)) throw new Error("Guardian executable permission is missing.")
  return verifyGuardianBytes(readGuardianFile(binaryFile, 1024 * 1024), readGuardianFile(path.join(directory, GUARDIAN_FILES[1]), 4096), readGuardianFile(sourceFile, 1024 * 1024), expectedBinarySha256)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 5) throw new Error("Supply the owned guardian context, source and selected binary digest.")
  verifyGuardianContext(...process.argv.slice(2))
}
