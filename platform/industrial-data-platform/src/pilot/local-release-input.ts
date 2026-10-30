import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { parseStrictJson } from "./strict-json"

/** Descriptor-bound read: reject links, redirection, shared inodes and oversized input. */
export function readLocalReleaseBytes(file: string, maximum = 64 * 1024 * 1024): Buffer {
  const absolute = path.resolve(file)
  assert.equal(fs.realpathSync(absolute), absolute, "Retained inputs must not redirect through symlinks.")
  const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const before = fs.fstatSync(descriptor), named = fs.lstatSync(absolute)
    assert.ok(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= maximum && before.dev === named.dev && before.ino === named.ino, "Input must be a bounded ordinary unshared file.")
    const bytes = fs.readFileSync(descriptor), after = fs.fstatSync(descriptor), final = fs.lstatSync(absolute)
    assert.ok(bytes.length === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs && after.ctimeMs === before.ctimeMs && final.ino === before.ino && final.dev === before.dev && final.nlink === 1, "Input changed while retained.")
    return bytes
  } finally { fs.closeSync(descriptor) }
}

export function readLocalReleaseJson(file: string): unknown {
  return parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(readLocalReleaseBytes(file)))
}
