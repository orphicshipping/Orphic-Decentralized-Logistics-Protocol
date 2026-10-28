import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
// The production entrypoint uses only Node builtins; its exports support a
// non-privileged filesystem qualification without granting a test root access.
import { initializePilotVolume } from '../scripts/initialize-pilot-volumes.mjs'

function fixture() { return fs.mkdtempSync(path.join(os.tmpdir(), 'pilot-volume-init-')) }
test('journal initialization preserves existing history and blob bytes and is repeatable', () => {
  const root = fixture(), touched: Array<[string, number, number]> = []
  try {
    fs.mkdirSync(path.join(root, 'blobs')); fs.writeFileSync(path.join(root, 'blobs', 'retained'), 'encrypted-bytes')
    fs.writeFileSync(path.join(root, 'journal.jsonl'), '{"existing":true}\n')
    for (let n = 0; n < 2; n++) assert.equal(initializePilotVolume('journal', { root, setOwner: (...args: [string, number, number]) => touched.push(args) }).entries, 4)
    assert.equal(fs.readFileSync(path.join(root, 'journal.jsonl'), 'utf8'), '{"existing":true}\n')
    assert.equal(fs.readFileSync(path.join(root, 'blobs', 'retained'), 'utf8'), 'encrypted-bytes')
    assert.ok(touched.every(([, uid, gid]) => uid === 10001 && gid === 10001))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
test('journal symlinks and special paths are refused before ownership can follow them', () => {
  const root = fixture(); let writes = 0
  try {
    fs.mkdirSync(path.join(root, 'blobs')); fs.writeFileSync(path.join(root, 'outside'), 'unchanged')
    fs.symlinkSync('../outside', path.join(root, 'blobs', 'link'))
    assert.throws(() => initializePilotVolume('journal', { root, setOwner: () => writes++ }), /ordinary files/)
    assert.equal(writes, 0); assert.equal(fs.readFileSync(path.join(root, 'outside'), 'utf8'), 'unchanged')
    fs.unlinkSync(path.join(root, 'blobs', 'link')); fs.unlinkSync(path.join(root, 'journal.jsonl'))
    fs.symlinkSync('outside', path.join(root, 'journal.jsonl'))
    assert.throws(() => initializePilotVolume('journal', { root, setOwner: () => writes++ }), /ordinary files/)
    assert.equal(writes, 0)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
test('socket volumes establish all fixed identities and reject a linked member before changes', () => {
  const root = fixture(), touched: Array<[string, number, number]> = []
  try {
    for (const name of ['node', 'python', 'rust', 'julia']) fs.mkdirSync(path.join(root, name), { mode: 0o700 })
    assert.equal(initializePilotVolume('kernel-sockets', { root, setOwner: (...args: [string, number, number]) => touched.push(args) }).entries, 4)
    assert.ok(touched.every(([file, uid, gid]) => uid === 0 && gid === 0 && (fs.statSync(file).mode & 0o777) === 0o755))
    fs.rmdirSync(path.join(root, 'julia')); fs.symlinkSync('node', path.join(root, 'julia')); touched.length = 0
    assert.throws(() => initializePilotVolume('kernel-sockets', { root, setOwner: () => touched.push(['bad', 0, 0]) }), /ordinary files/)
    assert.equal(touched.length, 0)
    assert.throws(() => initializePilotVolume('other', { root }), /Unknown/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
