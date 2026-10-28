import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

test('guarded Python ignores persistent user-site startup code and forces its isolation flag', () => {
  const executable = process.env.PILOT_PYTHON_BIN || 'python3'
  const version = JSON.parse(execFileSync(executable, ['-c', 'import json,sys;print(json.dumps(list(sys.version_info[:2])))'], { encoding: 'utf8', timeout: 15_000 })) as number[]
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-python-startup-'))
  try {
    const marker = path.join(root, 'startup-ran'), site = path.join(root, '.local', 'lib', `python${version.join('.')}`, 'site-packages')
    fs.mkdirSync(site, { recursive: true })
    fs.writeFileSync(path.join(site, 'usercustomize.py'), `open(${JSON.stringify(marker)},'w').write('benign-startup-marker')\n`)
    const code = 'import json,os,sys;print(json.dumps({"flag":os.getenv("PYTHONNOUSERSITE"),"noUserSite":sys.flags.no_user_site}))'
    const environment = { ...process.env, HOME: root, PYTHONNOUSERSITE: '' }
    const control = JSON.parse(execFileSync(executable, ['-c', code], { env: environment, encoding: 'utf8', timeout: 15_000 }))
    assert.equal(control.noUserSite, 0); assert.equal(fs.readFileSync(marker, 'utf8'), 'benign-startup-marker')
    fs.unlinkSync(marker)
    const kernelModuleUrl = pathToFileURL(path.resolve('src/pilot/node-kernel-process.ts')).href
    const program = `import { runTerminableJsonProcess } from ${JSON.stringify(kernelModuleUrl)};
const result=await runTerminableJsonProcess({file:${JSON.stringify(executable)},args:["-c",${JSON.stringify(code)}],input:{},signal:new AbortController().signal});console.log(JSON.stringify(result));`
    for (const inherited of ['', '0', '1']) {
      const result = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', program], {
        env: { ...environment, PYTHONNOUSERSITE: inherited }, encoding: 'utf8', timeout: 30_000,
      }))
      assert.equal(result.flag, '1'); assert.equal(result.noUserSite, 1)
      assert.equal(fs.existsSync(marker), false, 'A later guarded job must not run persistent user startup code.')
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
