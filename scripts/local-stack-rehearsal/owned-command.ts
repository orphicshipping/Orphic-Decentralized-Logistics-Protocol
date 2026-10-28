/** Linux producer subprocess ownership. Docker daemon resources are reconciled
 * separately; only this runner's freshly detached CLI session is signalled. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';

type ProcessIdentity = { pid: number; group: number; session: number; state: string; start: string };
function processIdentity(pid: number): ProcessIdentity | null {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
    return { pid, state: fields[0], group: Number(fields[2]), session: Number(fields[3]), start: fields[19] };
  } catch (error) { if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return null; throw error; }
}
function livingMembers(group: number): ProcessIdentity[] {
  const members: ProcessIdentity[] = [];
  for (const name of fs.readdirSync('/proc')) if (/^[0-9]+$/.test(name)) {
    const identity = processIdentity(Number(name));
    if (identity?.group === group && identity.session === group && !['Z', 'X'].includes(identity.state)) members.push(identity);
  }
  return members;
}
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export type OwnedCommandOptions = { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; maxBufferBytes?: number; signal?: AbortSignal; terminationGraceMs?: number; terminationTimeoutMs?: number };
type Owned = { child: ChildProcess; identity: ProcessIdentity; verified: boolean; exited: boolean; closed: boolean; code: number | null; exitSignal: NodeJS.Signals | null; reason: Error | null; task?: Promise<{ stdout: Buffer; stderr: Buffer }>; grace: number; terminationTimeout: number };
export class OwnedCommandError extends Error {
  constructor(message: string, readonly stdout: Buffer, readonly stderr: string, readonly ownedProcessesQuiesced: boolean, readonly code: number | null = null) { super(message); this.name = 'OwnedCommandError'; }
}

export class OwnedCommandRunner {
  private readonly active = new Set<Owned>();
  private signalGroup(owned: Owned, signal: NodeJS.Signals) {
    assert.ok(owned.verified && owned.identity.group === owned.identity.pid && owned.identity.session === owned.identity.pid && owned.identity.pid !== process.pid, 'Refusing to signal an unverified or shared process group.');
    if (!livingMembers(owned.identity.group).length) return;
    const leader = processIdentity(owned.identity.pid);
    assert.ok(!leader || leader.start === owned.identity.start, 'Owned command leader identity changed; refusing to signal a reused PID.');
    try { process.kill(-owned.identity.group, signal); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  }
  private async terminate(owned: Owned) {
    assert.ok(owned.verified, 'Detached command ownership is unverified; cleanup publication is withheld.');
    // A successfully exited CLI can still have a same-session Compose plugin.
    // Zombies cannot create resources and are not waited on as living members;
    // Node's exit/close events reap the direct child, including a dead leader.
    if (livingMembers(owned.identity.group).length) {
      this.signalGroup(owned, 'SIGTERM');
      const graceEnd = performance.now() + owned.grace;
      while (livingMembers(owned.identity.group).length && performance.now() < graceEnd) await pause(20);
    }
    const end = performance.now() + owned.terminationTimeout;
    while (livingMembers(owned.identity.group).length && performance.now() < end) { this.signalGroup(owned, 'SIGKILL'); await pause(20); }
    while ((!owned.exited || !owned.closed) && performance.now() < end) await pause(10);
    assert.ok(owned.exited && owned.closed && livingMembers(owned.identity.group).length === 0, 'Owned command descendants or direct-child reaping did not settle within the termination bound.');
  }
  async run(program: string, args: readonly string[], options: OwnedCommandOptions = {}): Promise<{ stdout: Buffer; stderr: Buffer }> {
    assert.equal(process.platform, 'linux', 'Owned producer commands require Linux process/session inspection.');
    options.signal?.throwIfAborted();
    const timeout = options.timeoutMs ?? 120_000, maximum = options.maxBufferBytes ?? 16 * 1024 * 1024, grace = options.terminationGraceMs ?? 250, terminationTimeout = options.terminationTimeoutMs ?? 3_000;
    for (const [value, low, high] of [[timeout, 1, 3_600_000], [maximum, 1, 256 * 1024 * 1024], [grace, 0, 5_000], [terminationTimeout, 1, 10_000]]) assert.ok(Number.isSafeInteger(value) && value >= low && value <= high, 'Owned command bounds are invalid.');
    const child = spawn(program, [...args], { cwd: options.cwd, env: options.env, detached: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let spawnError: Error | null = null;
    const stdout: Buffer[] = [], stderr: Buffer[] = []; let stdoutBytes = 0, stderrBytes = 0;
    // Install listeners before yielding or inspecting a potentially fast exit.
    let owned: Owned | undefined;
    child.once('error', error => { spawnError = error; if (owned) { owned.reason ??= error; owned.exited = true; } });
    child.once('exit', (code, signal) => { if (owned) { owned.exited = true; owned.code = code; owned.exitSignal = signal; } });
    child.once('close', () => { if (owned) owned.closed = true; });
    if (!child.pid) {
      await new Promise<void>(resolve => child.once('close', resolve));
      throw new OwnedCommandError(String(spawnError ?? 'Command could not start.'), Buffer.alloc(0), '', true);
    }
    let captured: ProcessIdentity | null = null;
    try { captured = processIdentity(child.pid); } catch { /* Keep unverified ownership registered so cleanup fails closed. */ }
    const verified = !!captured && captured.group === child.pid && captured.session === child.pid && child.pid !== process.pid;
    const identity = { pid: child.pid, group: child.pid, session: child.pid, state: captured?.state ?? '?', start: captured?.start ?? '' };
    const ownershipError = verified ? null : new Error('Command detached session identity could not be verified.');
    owned = { child, identity, verified, exited: false, closed: false, code: null, exitSignal: null, reason: ownershipError, grace, terminationTimeout };
    const record = owned; this.active.add(record);
    const capture = (chunks: Buffer[], stream: 'stdout' | 'stderr', chunk: Buffer) => {
      const used = stream === 'stdout' ? stdoutBytes : stderrBytes, remaining = Math.max(0, maximum - used);
      if (remaining) chunks.push(chunk.subarray(0, remaining));
      if (stream === 'stdout') stdoutBytes += chunk.length; else stderrBytes += chunk.length;
      if (chunk.length > remaining) record.reason ??= new Error(`Owned command ${stream} exceeded its byte bound.`);
    };
    child.stdout!.on('data', (chunk: Buffer) => capture(stdout, 'stdout', chunk)); child.stderr!.on('data', (chunk: Buffer) => capture(stderr, 'stderr', chunk));
    const timer = setTimeout(() => { record.reason ??= new Error('Owned command deadline exceeded.'); }, timeout);
    const aborted = () => { record.reason ??= new Error('Owned command aborted.'); };
    options.signal?.addEventListener('abort', aborted, { once: true }); if (options.signal?.aborted) aborted();
    const task = (async () => {
      let quiesced = false;
      try {
        while (!record.exited && !record.reason) await pause(10);
        await this.terminate(record); quiesced = true;
        if (record.reason || record.code !== 0) throw record.reason ?? new Error(`Owned command exited with ${record.exitSignal ?? record.code}.`);
        return { stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
      } catch (error) { throw new OwnedCommandError(String((error as Error).message), Buffer.concat(stdout), Buffer.concat(stderr).toString('utf8'), quiesced, record.code); }
      finally { clearTimeout(timer); options.signal?.removeEventListener('abort', aborted); if (quiesced) this.active.delete(record); }
    })();
    record.task = task; void task.catch(() => {});
    return task;
  }
  /** Barrier before resource cleanup/publication, including failed prior runs. */
  async drain(): Promise<void> {
    for (const owned of this.active) owned.reason ??= new Error('Owned command stopped at producer cleanup barrier.');
    await Promise.allSettled([...this.active].map(owned => owned.task));
    for (const owned of this.active) { await this.terminate(owned); this.active.delete(owned); }
    assert.equal(this.active.size, 0, 'Producer CLI descendants remain; cleanup publication is withheld.');
  }
}
