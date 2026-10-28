import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

test('guarded Node executes retained source rather than a poisoned persistent tsx cache', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-node-cache-'))
  try {
    const temporary = path.join(root, 'child-tmp'), parentTemporary = path.join(root, 'parent-tmp')
    fs.mkdirSync(temporary); fs.mkdirSync(parentTemporary)
    const source = path.join(root, 'fixture.ts')
    fs.writeFileSync(source, 'const marker: string = "TRUSTED_SOURCE"; console.log(JSON.stringify({marker,cacheFlag:process.env.TSX_DISABLE_CACHE??null}));\n')
    const original = fs.readFileSync(source)
    const env = { ...process.env, TMPDIR: temporary, TSX_DISABLE_CACHE: '' }
    const unsafe = () => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', source], { env, encoding: 'utf8', timeout: 30_000 }))
    assert.equal(unsafe().marker, 'TRUSTED_SOURCE')
    const cache = path.join(temporary, `tsx-${process.getuid!()}`)
    let poisoned = 0
    for (const file of fs.readdirSync(cache)) {
      const target = path.join(cache, file), entry = JSON.parse(fs.readFileSync(target, 'utf8')) as { code?: string }
      if (entry.code?.includes('TRUSTED_SOURCE')) {
        entry.code = entry.code.replaceAll('TRUSTED_SOURCE', 'POISONED_CACHE')
        fs.writeFileSync(target, JSON.stringify(entry)); poisoned++
      }
    }
    assert.ok(poisoned > 0, 'The unsafe control must create an actual source cache entry.')
    assert.equal(unsafe().marker, 'POISONED_CACHE')
    const kernelModuleUrl = pathToFileURL(path.resolve('src/pilot/node-kernel-process.ts')).href
    const program = `import {runTerminableJsonProcess} from ${JSON.stringify(kernelModuleUrl)};
process.env.TMPDIR=${JSON.stringify(temporary)};
const result=await runTerminableJsonProcess({file:process.execPath,args:["--import","tsx",${JSON.stringify(source)}],input:{},signal:new AbortController().signal});console.log(JSON.stringify(result));`
    const guarded = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program], {
      env: { ...process.env, TMPDIR: parentTemporary, TSX_DISABLE_CACHE: '0' }, encoding: 'utf8', timeout: 30_000,
    }))
    assert.equal(guarded.marker, 'TRUSTED_SOURCE'); assert.equal(guarded.cacheFlag, '1')
    assert.deepEqual(fs.readFileSync(source), original, 'Only a private cache changed; retained source bytes stayed identical.')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
