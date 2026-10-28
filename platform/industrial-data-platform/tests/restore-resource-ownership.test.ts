import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const script = fs.readFileSync(path.resolve('scripts/pilot-restore-rehearsal.sh'), 'utf8')
const functions = script.slice(script.indexOf('write_ownership() {'), script.indexOf("\ntrap 'cleanup || true' EXIT"))
const creators = script.slice(script.indexOf('network_created=true\ndocker network create'), script.indexOf('\nready=false'))
const owner = 'a'.repeat(32), postgres = `idp-pilot-restore-pg-${owner}`, network = `idp-pilot-restore-${owner}`, image = `sha256:${'b'.repeat(64)}`

// This interpreter models only private fixture JSON resources. It never invokes
// Docker, a database, a network client or any application/native runtime.
const fakeDocker = String.raw`
const fs=require('node:fs'),file=process.argv[2],a=process.argv.slice(3),s=JSON.parse(fs.readFileSync(file));s.calls.push(a);
const out=x=>process.stdout.write(x);const save=()=>fs.writeFileSync(file,JSON.stringify(s));
if(a[0]==='ps'){if(s.container)out(s.container.id)}
else if(a[0]==='inspect'){out(s.container.owner+' /'+s.container.name+' '+s.container.image)}
else if(a[0]==='rm'){if(!s.failRemove)s.container=null;else{save();process.exit(19)}}
else if(a[0]==='network'&&a[1]==='ls'){if(s.network)out(s.network.id)}
else if(a[0]==='network'&&a[1]==='inspect'){out(s.network.owner+' '+s.network.name+' true')}
else if(a[0]==='network'&&a[1]==='rm'){if(!s.failRemove)s.network=null;else{save();process.exit(19)}}
else if(a[0]==='network'&&a[1]==='create'){if(s.network){save();process.exit(17)}s.network={id:'cccccccccccc',name:a.at(-1),owner:a[a.indexOf('--label')+1].split('=')[1]};if(s.failAfterCreate==='network'){save();process.exit(18)}}
else if(a[0]==='run'){if(s.container){save();process.exit(17)}s.container={id:'dddddddddddd',name:a[a.indexOf('--name')+1],owner:a[a.indexOf('--label')+1].split('=')[1],image:a.at(-1)};if(s.failAfterCreate==='container'){save();process.exit(18)}}
else throw Error('Unexpected private fake command '+JSON.stringify(a));save();
`

function runFixture(options: { failAfterCreate?: string; foreignContainer?: boolean; foreignNetwork?: boolean; failRemove?: boolean }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-owned-intent-')), work = path.join(root, 'work'), control = path.join(root, 'control'), ownership = path.join(root, 'ownership.json'), state = path.join(root, 'state.json'), fake = path.join(root, 'fake-docker.cjs')
  fs.mkdirSync(work, { mode: 0o700 }); fs.mkdirSync(control, { mode: 0o700 }); fs.writeFileSync(fake, fakeDocker)
  fs.writeFileSync(state, JSON.stringify({ calls: [], failAfterCreate: options.failAfterCreate, failRemove: options.failRemove, container: options.foreignContainer ? { id: 'eeeeeeeeeeee', name: postgres, owner: 'foreign-owner', image } : null, network: options.foreignNetwork ? { id: 'ffffffffffff', name: network, owner: 'foreign-owner' } : null, unrelatedControl: 'untouched' }))
  const code = `set -euo pipefail
restore_id=${owner}
postgres_container=${postgres}
restore_network=${network}
postgres_image=${image}
ownership_file=${JSON.stringify(ownership)}
work=${JSON.stringify(work)}
control=${JSON.stringify(control)}
postgres_started=false
network_created=false
docker(){ ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} ${JSON.stringify(state)} "$@"; }
${functions}
trap 'cleanup || true' EXIT
write_ownership false
${creators}
cleanup
trap - EXIT
`
  const result = spawnSync('bash', ['-c', code], { encoding: 'utf8', timeout: 10_000 })
  return { root, work, control, ownership, state: JSON.parse(fs.readFileSync(state, 'utf8')), result, close: () => fs.rmSync(root, { recursive: true, force: true }) }
}

for (const phase of ['network', 'container']) test(`pre-create ${phase} intent reconciles a creator failure after private fake resource acceptance`, () => {
  const f = runFixture({ failAfterCreate: phase })
  try {
    assert.notEqual(f.result.status, 0); assert.equal(f.state.container, null); assert.equal(f.state.network, null)
    assert.equal(f.state.unrelatedControl, 'untouched'); assert.equal(JSON.parse(fs.readFileSync(f.ownership, 'utf8')).cleanupCompleted, true)
    assert.equal(fs.existsSync(f.work), false); assert.equal(fs.existsSync(f.control), false)
    if (phase === 'container') assert.ok(f.state.calls.some((args: string[]) => args[0] === 'rm' && args.includes('--volumes')))
  } finally { f.close() }
})

test('restore ownership collision preserves the foreign container and private failure witness', () => {
  const f = runFixture({ foreignContainer: true })
  try {
    assert.notEqual(f.result.status, 0); assert.equal(f.state.container.owner, 'foreign-owner'); assert.equal(f.state.network, null)
    assert.equal(f.state.calls.some((args: string[]) => args[0] === 'rm'), false)
    assert.equal(JSON.parse(fs.readFileSync(f.ownership, 'utf8')).cleanupCompleted, false)
    assert.equal(fs.existsSync(f.work), true); assert.equal(fs.existsSync(f.control), true)
  } finally { f.close() }
})

test('restore ownership collision preserves a foreign network instead of removing it after a failed create', () => {
  const f = runFixture({ foreignNetwork: true })
  try {
    assert.notEqual(f.result.status, 0); assert.equal(f.state.network.owner, 'foreign-owner'); assert.equal(f.state.container, null)
    assert.equal(f.state.calls.some((args: string[]) => args[0] === 'network' && args[1] === 'rm'), false)
    assert.equal(JSON.parse(fs.readFileSync(f.ownership, 'utf8')).cleanupCompleted, false)
    assert.equal(fs.existsSync(f.work), true); assert.equal(fs.existsSync(f.control), true)
  } finally { f.close() }
})

test('failed owned removal retains its exact resource identities and private scratch instead of reporting cleanup', () => {
  const f = runFixture({ failRemove: true })
  try {
    assert.notEqual(f.result.status, 0); assert.ok(f.state.container && f.state.network)
    const value = JSON.parse(fs.readFileSync(f.ownership, 'utf8')); assert.equal(value.postgresContainer, postgres); assert.equal(value.network, network); assert.equal(value.cleanupCompleted, false)
    assert.equal(fs.existsSync(f.work), true); assert.equal(fs.existsSync(f.control), true)
  } finally { f.close() }
})
