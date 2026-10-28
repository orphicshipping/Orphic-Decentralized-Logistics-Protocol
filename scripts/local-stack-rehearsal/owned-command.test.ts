import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { OwnedCommandError, OwnedCommandRunner } from './owned-command';

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function live(pid: number) {
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return !['Z', 'X'].includes(stat.slice(stat.lastIndexOf(')') + 2)[0]); } catch { return false; }
}
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-cli-test-')), ready = path.join(directory, 'ready.json'), resource = path.join(directory, 'fake-project-volume'), cleanupPublished = path.join(directory, 'cleanup-published');
  const plugin = path.join(directory, 'plugin.cjs'), leader = path.join(directory, 'leader.cjs');
  fs.writeFileSync(plugin, `const fs=require('node:fs');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(ready)},JSON.stringify({leader:process.ppid,plugin:process.pid}));const pending=setInterval(()=>{if(fs.existsSync(${JSON.stringify(cleanupPublished)})){clearInterval(pending);setTimeout(()=>fs.writeFileSync(${JSON.stringify(resource)},'private fake volume after published cleanup'),100)}},20);setInterval(()=>{},1000);`);
  fs.writeFileSync(leader, `const{spawn}=require('node:child_process'),fs=require('node:fs');spawn(process.execPath,[${JSON.stringify(plugin)}],{stdio:'ignore'});if(process.env.EARLY_EXIT==='true'){const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(ready)})){clearInterval(t);process.exit(0)}},5)}else setInterval(()=>{},1000);`);
  const inspect = async () => { const end = Date.now() + 5_000; while (!fs.existsSync(ready) && Date.now() < end) await pause(10); assert.ok(fs.existsSync(ready)); return JSON.parse(fs.readFileSync(ready, 'utf8')) as { leader: number; plugin: number }; };
  const close = () => { if (fs.existsSync(ready)) { const ids = JSON.parse(fs.readFileSync(ready, 'utf8')); for (const pid of [ids.plugin, ids.leader]) if (live(pid)) try { if (fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(directory)) process.kill(pid, 'SIGKILL'); } catch {} } fs.rmSync(directory, { recursive: true, force: true }); };
  return { directory, ready, resource, cleanupPublished, leader, inspect, close };
}

for (const mode of ['abort', 'timeout'] as const) test(`legacy direct CLI ${mode} reproduces a late private fake volume before the fix`, async () => {
  const f = fixture(), cancellation = new AbortController();
  try {
    const result = promisify(execFile)(process.execPath, [f.leader], { timeout: mode === 'timeout' ? 1_000 : 5_000, signal: cancellation.signal }).then(() => null, error => error);
    const ids = await f.inspect(); if (mode === 'abort') cancellation.abort();
    assert.ok(await result); assert.equal(live(ids.plugin), true, 'The baseline kills only the CLI leader.');
    assert.equal(fs.existsSync(f.resource), false); fs.writeFileSync(f.cleanupPublished, 'legacy cleanup claimed complete');
    const end = Date.now() + 3_000; while (!fs.existsSync(f.resource) && Date.now() < end) await pause(20);
    assert.ok(fs.existsSync(f.resource), 'The same-group fake plugin writes after the old command rejected.');
  } finally { f.close(); }
});

for (const mode of ['abort', 'timeout', 'leader-exit', 'drain'] as const) test(`owned CLI ${mode} settles same-group descendants before cleanup and preserves an unrelated control`, async () => {
  const f = fixture(), runner = new OwnedCommandRunner(), cancellation = new AbortController();
  const control = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { detached: true, stdio: 'ignore' });
  const controlExit = new Promise<void>(resolve => control.once('exit', () => resolve()));
  try {
    const pending = runner.run(process.execPath, [f.leader], { timeoutMs: mode === 'timeout' ? 1_000 : 5_000, terminationGraceMs: 50, signal: cancellation.signal, env: { ...process.env, EARLY_EXIT: String(mode === 'leader-exit') } }).then(value => ({ value }), error => ({ error }));
    const ids = await f.inspect();
    if (mode === 'abort') cancellation.abort(); if (mode === 'drain') await runner.drain();
    const result = await pending;
    if (mode === 'leader-exit') assert.ok('value' in result); else assert.ok('error' in result && result.error instanceof OwnedCommandError && result.error.ownedProcessesQuiesced);
    await runner.drain(); assert.equal(live(ids.leader), false); assert.equal(live(ids.plugin), false);
    assert.equal(live(control.pid!), true, 'Only the newly owned command group may be signalled.');
    fs.writeFileSync(f.cleanupPublished, 'owned cleanup complete');
    await pause(350); assert.equal(fs.existsSync(f.resource), false, 'No delayed private resource may appear after the command/cleanup barrier returned.');
  } finally { await runner.drain(); control.kill('SIGKILL'); await controlExit; f.close(); }
});

test('owned command output stays binary, bounds both pipes, rejects nonzero exits and refuses pre-aborted starts', async () => {
  const runner = new OwnedCommandRunner();
  const result = await runner.run(process.execPath, ['-e', 'process.stdout.write(Buffer.from([0,255,128,10]))']); assert.deepEqual(result.stdout, Buffer.from([0, 255, 128, 10]));
  for (const stream of ['stdout', 'stderr']) await assert.rejects(runner.run(process.execPath, ['-e', `process.${stream}.write(Buffer.alloc(65536));setInterval(()=>{},1000)`], { maxBufferBytes: 128 }), error => error instanceof OwnedCommandError && error.ownedProcessesQuiesced && error.stdout.length <= 128 && error.stderr.length <= 128);
  await assert.rejects(runner.run(process.execPath, ['-e', 'process.stderr.write("owned diagnostic");process.exit(42)']), /exited with 42/);
  await assert.rejects(runner.run(process.execPath, ['-e', 'process.stdout.write("retained crash proof");process.exit(137)']), error => error instanceof OwnedCommandError && error.code === 137 && error.stdout.toString() === 'retained crash proof' && error.ownedProcessesQuiesced);
  const abort = new AbortController(); abort.abort(); await assert.rejects(runner.run(process.execPath, ['-e', 'throw Error("must not execute")'], { signal: abort.signal }));
  await assert.rejects(runner.run('/does-not-exist-owned-command', [])); await runner.drain();
});
