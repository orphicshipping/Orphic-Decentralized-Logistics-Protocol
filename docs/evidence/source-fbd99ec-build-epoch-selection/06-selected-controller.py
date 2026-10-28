#!/usr/bin/env python3
"""Local VFS build controller; delegates actual commands to the fixed Docker CLI.

Never prunes images/volumes or pre-existing cache. A completed same-source role
may be reused only by exact retained image ID. This is build custody, not runtime
qualification. The reviewed canonical build script still produces the full lock.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

REAL = '/tmp/orphic-release-bin/docker'
ROOT = Path('/workspace/orphic-release-fbd99ec/platform/industrial-data-platform')
COMMIT = 'fbd99ec4d2663c7e87e28a7fff8966a28a05e85f'
RELEASE = 'local-fbd99ec4d266'
DIRECTORY = Path('/tmp/orphic-budget-build-state-fbd99ec4d266')
STATE = DIRECTORY / 'state.json'
EVENTS = DIRECTORY / 'events.jsonl'
SEED = DIRECTORY / 'seed-build.log'
BASELINE = Path('/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl')
FLOOR = 2_000_000_000
READY = 4_500_000_000
TARGETS = {'app': 'idp-pilot-app', 'worker-node': 'idp-pilot-worker-node', 'kernel-python': 'idp-pilot-worker-python', 'kernel-rust': 'idp-pilot-worker-rust', 'kernel-julia': 'idp-pilot-worker-julia', 'twin': 'orphic-real-time-twin', 'twin-auth': 'idp-pilot-gateway', 'minio': 'idp-pilot-object', 'prometheus': 'idp-pilot-metrics', 'postgres': 'idp-pilot-postgres'}
INPUTS = ['PILOT_NODE_BASE_IMAGE', 'PILOT_PYTHON_BASE_IMAGE', 'PILOT_RUST_BASE_IMAGE', 'PILOT_JULIA_BASE_IMAGE', 'PILOT_RUNTIME_BASE_IMAGE', 'PILOT_GATEWAY_GO_IMAGE', 'TWIN_NODE_BASE_IMAGE', 'TWIN_NGINX_BASE_IMAGE']


def capacity():
    value = os.statvfs('/workspace')
    return value.f_bavail * value.f_frsize


def event(value):
    with EVENTS.open('a') as stream:
        stream.write(json.dumps({'at': time.time(), **value}) + '\n')


def docker(*args):
    return subprocess.check_output([REAL, *args], text=True)


def cache():
    return [json.loads(line) for line in docker('buildx', 'du', '--format', 'json').splitlines() if line.strip()]


def prune_owned(target):
    old = {row['ID'] for row in map(json.loads, BASELINE.read_text().splitlines())}
    attempted = set()
    for _ in range(96):
        if capacity() >= target:
            break
        rows = cache()
        parents = {parent for row in rows for parent in (row.get('Parents') or [])}
        allowed = [row for row in rows if row['ID'] not in old and row['Reclaimable'] and not row['Shared'] and row['ID'] not in parents and row['ID'] not in attempted]
        if not allowed:
            break
        selected = next((row for row in allowed if row['Type'] == 'regular'), allowed[0])
        identity = selected['ID']
        attempted.add(identity)
        before = capacity()
        result = subprocess.run([REAL, 'buildx', 'prune', '--all', '--filter', 'id=' + identity, '--force', '--verbose'], capture_output=True, text=True)
        remaining = {row['ID'] for row in cache()}
        assert old.issubset(remaining), 'Pre-existing cache identity disappeared.'
        event({'operation': 'owned-cache-prune', 'entry': selected, 'removed': identity not in remaining, 'exitCode': result.returncode, 'before': before, 'after': capacity()})
        if result.returncode:
            raise RuntimeError('Scoped cache cleanup failed.')


def save(state):
    temporary = DIRECTORY / ('state-' + str(os.getpid()) + '.json')
    with temporary.open('x') as stream:
        stream.write(json.dumps(state, indent=2) + '\n')
    temporary.chmod(0o600)
    temporary.replace(STATE)


def selected_build(args):
    if 'compose' not in args or 'build' not in args:
        return None
    index = args.index('build')
    if index + 2 != len(args) or args[index + 1] not in TARGETS:
        raise RuntimeError('Only one canonical named build target is supported.')
    return args[index + 1]


def owned_group_live(identity):
    try:
        os.killpg(identity, 0)
    except ProcessLookupError:
        return False
    # The CLI's new session also owns its plugins. A reaped leader alone is
    # insufficient; zombies cannot perform work and need not hold cancellation.
    for entry in Path('/proc').iterdir():
        if not entry.name.isdigit():
            continue
        try:
            values = (entry / 'stat').read_text().rsplit(') ', 1)[1].split()
        except FileNotFoundError:
            continue
        if int(values[2]) == identity and int(values[3]) == identity and values[0] not in ['Z', 'X']:
            return True
    return False


def terminate_owned(process):
    for sig, seconds in [(signal.SIGINT, 10), (signal.SIGTERM, 5), (signal.SIGKILL, 5)]:
        if owned_group_live(process.pid):
            try:
                os.killpg(process.pid, sig)
            except ProcessLookupError:
                pass
        until = time.monotonic() + seconds
        while owned_group_live(process.pid) and time.monotonic() < until:
            process.poll()
            time.sleep(0.1)
        if not owned_group_live(process.pid):
            process.wait(timeout=5)
            return
    raise RuntimeError('Owned build group did not terminate after SIGKILL.')


def guarded_build(args):
    process = None
    def interrupted(sig, _frame):
        raise InterruptedError('Owned build interrupted by signal ' + str(sig))
    previous = {sig: signal.signal(sig, interrupted) for sig in [signal.SIGINT, signal.SIGTERM]}
    try:
        process = subprocess.Popen([REAL, *args], start_new_session=True)
        while process.poll() is None:
            if capacity() < FLOOR:
                event({'operation': 'disk-reserve-cancel', 'freeBytes': capacity(), 'floorBytes': FLOOR, 'processGroup': process.pid})
                terminate_owned(process)
                return 75
            time.sleep(0.2)
        return process.wait()
    finally:
        # Do not let a second signal interrupt group termination/reaping.
        for sig in previous:
            signal.signal(sig, signal.SIG_IGN)
        try:
            if process is not None:
                terminate_owned(process)
        finally:
            for sig, handler in previous.items():
                signal.signal(sig, handler)


def main(args):
    service = selected_build(args)
    if service is None:
        os.execv(REAL, [REAL, *args])
    assert Path.cwd() == ROOT and os.environ.get('PILOT_RELEASE') == RELEASE
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    assert head.startswith(COMMIT) and os.environ.get('PILOT_BUILD_SOURCE_COMMIT') == head
    assert not subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True).strip()
    assert DIRECTORY.is_dir() and not DIRECTORY.is_symlink() and DIRECTORY.stat().st_mode & 0o077 == 0
    state = json.loads(STATE.read_text())
    assert state['sourceCommit'] == head and state['release'] == RELEASE
    assert hashlib.sha256(BASELINE.read_bytes()).hexdigest() == state['cacheBaselineSha256']
    assert SEED.is_file() and not SEED.is_symlink() and SEED.stat().st_nlink == 1 and SEED.stat().st_size < 16 * 1024 * 1024
    seed = SEED.read_bytes()
    assert hashlib.sha256(seed).hexdigest() == state['seedBuildLogSha256']
    settings = {key: os.environ.get(key) for key in INPUTS}
    settings.update({'tenantId': os.environ.get('PILOT_TENANT_ID'), 'projectionId': os.environ.get('PILOT_TWIN_PROJECTION_ID') or 'current', 'npmRegistry': os.environ.get('PILOT_NPM_REGISTRY') or 'https://registry.npmjs.org/', 'npmReplaceRegistryHost': os.environ.get('PILOT_NPM_REPLACE_REGISTRY_HOST') or 'never'})
    assert settings == state['buildSettings'], 'Build inputs differ from the retained same-source selection.'
    tag = TARGETS[service] + ':' + RELEASE
    previous = state['completed'].get(service)
    if previous:
        assert re.fullmatch(r'sha256:[a-f0-9]{64}', previous['imageId'])
        if previous['operation'] == 'completed-actual-build-before-reserve-cancel':
            assert ('writing image ' + previous['imageId']).encode() in seed and tag.encode() in seed
            assert previous['sourceCommit'] == head and previous['tag'] == tag
        else:
            assert previous['operation'] == 'actual-build-completed'
        inspected = json.loads(docker('image', 'inspect', tag))
        assert len(inspected) == 1 and inspected[0]['Id'] == previous['imageId']
        event({'operation': 'reuse-completed-same-source-build', 'service': service, 'imageId': previous['imageId'], 'qualification': 'UNQUALIFIED_RUNTIME'})
        print('Reused exact previously completed same-source build: ' + service, flush=True)
        return 0
    prune_owned(READY)
    if capacity() < READY:
        event({'operation': 'withhold-build-insufficient-reserve', 'service': service, 'freeBytes': capacity(), 'requiredBytes': READY})
        raise RuntimeError('Insufficient local VFS build reserve; no build started.')
    event({'operation': 'actual-build-start', 'service': service, 'freeBytes': capacity()})
    code = guarded_build(args)
    if code:
        event({'operation': 'actual-build-failed', 'service': service, 'exitCode': code, 'freeBytes': capacity()})
        prune_owned(READY)
        return code
    inspected = json.loads(docker('image', 'inspect', tag))
    assert len(inspected) == 1 and inspected[0]['Os'] == 'linux' and inspected[0]['Architecture'] == 'amd64'
    identity = inspected[0]['Id']
    assert re.fullmatch(r'sha256:[a-f0-9]{64}', identity)
    state['completed'][service] = {'imageId': identity, 'operation': 'actual-build-completed', 'at': time.time()}
    save(state)
    event({'operation': 'actual-build-completed', 'service': service, 'imageId': identity, 'freeBytes': capacity()})
    prune_owned(12_000_000_000)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        sys.stderr.write('The local bounded build controller refused the operation; inspect its private custody events.\n')
        sys.exit(2)
