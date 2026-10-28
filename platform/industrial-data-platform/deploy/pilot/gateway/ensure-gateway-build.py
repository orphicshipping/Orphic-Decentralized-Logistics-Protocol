#!/usr/bin/env python3
"""Build the exact gateway payload using a fully verified SDK and isolated tests.

The host executes only verified Go compiler tools. Application/test init and the
qualification helper execute in the pinned, networkless Alpine test container.
The default Dockerfile consumes the resulting authenticated named context.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parents[2] / 'vendor/oauth2-proxy'
TEST_IMAGE = 'sha256:6a2e324ebe59af6031c4c1cd96c1d5072c2ebc36563d2196365e43b8297c062d'
TEST_REFERENCE = 'postgres:16-alpine@sha256:0cefaabd882e42bcb2a2f3dc56d3ce4770560ba62fd7f197f1a2e008fd5731ab'
RESERVE = int(2.5 * 1024 ** 3)


def digest(p):
    with Path(p).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def safe(name):
    from pathlib import PurePosixPath
    p = PurePosixPath(name)
    return bool(name) and not p.is_absolute() and str(p) == name and '..' not in p.parts and not any(c in name for c in "\\\0\r\n")


def census(root):
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Context root must be a real directory')
    result = set()
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in dirs + files:
            if (Path(directory) / name).is_symlink():
                raise ValueError('Context contains a symlink')
        for name in files:
            p = Path(directory) / name
            if not p.is_file():
                raise ValueError('Context contains a special file')
            result.add(p.relative_to(root).as_posix())
    return result


def verify_source(source=SOURCE):
    source = Path(source)
    manifest = json.loads((source / 'orphic-source.json').read_text())
    expected = {'orphic-source.json'}
    for item in manifest['files']:
        name = item['path']
        if not safe(name) or name in expected:
            raise ValueError('Unsafe/repeated gateway source identity')
        expected.add(name)
        if digest(source / name) != item['sha256']:
            raise ValueError('Gateway source differs from its retained manifest')
    if census(source) != expected:
        raise ValueError('Gateway source closure differs')
    profile = json.loads((ROOT / 'build.json').read_text())
    if digest(source / 'orphic-source.json') != profile['sourceManifestSha256']:
        raise ValueError('Gateway source manifest differs from qualified source')
    for name, checksum in profile['tooling'].items():
        if not safe(name) or digest(ROOT / name) != checksum:
            raise ValueError('Gateway build tooling differs from qualified source')
    records = json.loads((ROOT / 'build-files.json').read_text())
    if digest(ROOT / 'build-files.json') != profile['artifactFileManifestSha256']:
        raise ValueError('Gateway artifact manifest differs')
    retained = set()
    for item in records['files']:
        if item['path'] == 'bin/oauth2-proxy':
            continue
        name = item.get('retainedPath', '')
        if not safe(name) or not name.startswith('retained/') or name in retained:
            raise ValueError('Unsafe/repeated retained gateway identity')
        retained.add(name)
        p = ROOT / name
        if digest(p) != item['sha256'] or p.stat().st_size != item['bytes']:
            raise ValueError('Retained gateway custody bytes changed')
    if census(ROOT / 'retained') != {name[len('retained/'):] for name in retained}:
        raise ValueError('Retained gateway custody closure differs')
    return profile


def verify_context(root):
    root = Path(root)
    profile = verify_source()
    records = json.loads((ROOT / 'build-files.json').read_text())
    if digest(ROOT / 'build-files.json') != profile['artifactFileManifestSha256']:
        raise ValueError('Gateway artifact manifest differs')
    expected = set()
    for item in records['files']:
        name = item['path']
        if not safe(name) or name in expected:
            raise ValueError('Unsafe/repeated gateway artifact identity')
        expected.add(name)
    if census(root) != expected:
        raise ValueError('Gateway context has missing or extra files')
    for item in records['files']:
        p = root / item['path']
        if digest(p) != item['sha256'] or p.stat().st_size != item['bytes']:
            raise ValueError('Gateway artifact bytes differ: ' + item['path'])
    return {'contextPath': str(root.resolve()), 'version': profile['version'], 'binarySha256': profile['binarySha256'], 'sourceManifestSha256': profile['sourceManifestSha256'], 'artifactFileManifestSha256': profile['artifactFileManifestSha256'], 'buildMethod': profile['buildMethod']}


def docker(args):
    env = dict(os.environ)
    for key in ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']:
        env.pop(key, None)
    return ['docker', '--host', 'unix:///var/run/docker.sock'] + args, env


def guarded(cmd, cwd, env, log, watched, timeout=900):
    if any(shutil.disk_usage(p).free < RESERVE for p in watched):
        raise ValueError('Insufficient guarded build disk reserve')
    with Path(log).open('wb') as output:
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        deadline = time.monotonic() + timeout
        try:
            while proc.poll() is None:
                if time.monotonic() >= deadline or any(shutil.disk_usage(p).free < RESERVE for p in watched):
                    raise ValueError('Owned gateway build stopped at its disk/deadline guard')
                time.sleep(1)
        except BaseException:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
            raise
    if proc.returncode:
        raise ValueError('Gateway build command failed; inspect ' + str(log))


def isolated(binary, mounts, cwd, args, log, watched):
    owned = 'orphic-gateway-build-' + uuid.uuid4().hex[:16]
    command = ['run', '--rm', '--name', owned, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--cpus', '2', '--memory', '1g', '--pids-limit', '128', '--user', '1000:1000', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,mode=1777']
    for key, value in {'GOMAXPROCS': '2', 'HOME': '/tmp', 'CGO_ENABLED': '0', 'GOTOOLCHAIN': 'local', 'GOWORK': 'off', 'GOENV': 'off', 'GOPROXY': 'off', 'GOSUMDB': 'off', 'GOFLAGS': '-mod=readonly', 'GOCACHE': '/tmp/gocache', 'GOOS': 'linux', 'GOARCH': 'amd64'}.items():
        command += ['--env', key + '=' + value]
    for key in ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']:
        command += ['--env', key + '=']
    for host, target, writable in mounts:
        command += ['--mount', 'type=bind,src=' + str(Path(host).resolve()) + ',dst=' + target + ('' if writable else ',readonly')]
    command += ['--workdir', cwd, '--entrypoint', binary, TEST_IMAGE] + args
    cmd, env = docker(command)
    try:
        guarded(cmd, ROOT, env, log, watched, timeout=240)
    finally:
        cmd, env = docker(['rm', '-fv', owned])
        removed = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=30)
        if removed.returncode and 'No such container' not in removed.stderr:
            raise ValueError('Owned gateway test container cleanup failed')


def ensure(target, sdk_helper, cache, modules, work):
    target, cache, modules, work = map(Path, [target, cache, modules, work])
    if target.exists() or target.is_symlink():
        return verify_context(target)
    profile = verify_source()
    spec = importlib.util.spec_from_file_location('gateway_sdk', sdk_helper)
    sdk_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sdk_module)
    sdk = Path(sdk_module.ensure_sdk(Path(tempfile.gettempdir()) / 'orphic-service-go1.26.10-ccfe7ae822d2')['contextPath'])
    sdk_module.verify_context(sdk)  # Verify every one of the 15,045 files before any compiler execution.
    for p in [target.parent, cache, modules, work]:
        p.mkdir(parents=True, exist_ok=True)
    logs = Path(tempfile.mkdtemp(prefix='orphic-gateway-build-logs-'))
    env = {k: v for k, v in os.environ.items() if k in ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR']}
    env.update({'PATH': str(sdk / 'bin') + ':/usr/bin:/bin', 'HOME': str(work), 'CGO_ENABLED': '0', 'GOTOOLCHAIN': 'local', 'GOWORK': 'off', 'GOENV': 'off', 'GOOS': 'linux', 'GOARCH': 'amd64', 'GOAMD64': 'v1', 'GOMAXPROCS': '2', 'GOFLAGS': '-mod=readonly', 'GOPROXY': 'https://proxy.golang.org', 'GOSUMDB': 'sum.golang.org', 'GOPATH': str(work / 'gopath'), 'GOMODCACHE': str(modules), 'GOCACHE': str(cache), 'GOTMPDIR': str(work)})
    go = str(sdk / 'bin/go')
    for name, args in [('download', ['mod', 'download']), ('verify', ['mod', 'verify'])]:
        guarded([go] + args, SOURCE, env, logs / (name + '.log'), [ROOT, cache, work])
    env['GOPROXY'] = 'off'
    cmd, denv = docker(['image', 'inspect', TEST_REFERENCE])
    actual = json.loads(subprocess.run(cmd, env=denv, check=True, capture_output=True, text=True).stdout)
    if len(actual) != 1 or actual[0]['Id'] != TEST_IMAGE:
        raise ValueError('Pinned gateway test image identity differs')
    with tempfile.TemporaryDirectory(prefix='orphic-gateway-build-', dir=target.parent) as temporary:
        staging = Path(temporary)
        (staging / 'bin').mkdir()
        command = [go, 'build', '-p', '2', '-trimpath', '-buildvcs=false', '-ldflags=' + profile['ldflags'], '-o', str(staging / 'bin/oauth2-proxy'), '.']
        guarded(command, SOURCE, env, logs / 'compile.log', [ROOT, cache, work])
        if digest(staging / 'bin/oauth2-proxy') != profile['binarySha256']:
            raise ValueError('Compiled gateway differs from exact qualified output')
        # Test binaries execute only in the isolated pinned image; never on host.
        tests = [('helper', [str(ROOT / 'build-helper.go'), str(ROOT / 'build-helper_test.go')], ''), ('persistence', ['./pkg/sessions/persistence'], ''), ('providers', ['./providers'], 'TestLoginGov|TestOrphicRejectOversizedRSAJWK'), ('oidc', ['./pkg/providers/oidc'], '')]
        for name, packages, pattern in tests:
            test = work / (name + '-' + uuid.uuid4().hex + '.test')
            try:
                guarded([go, 'test', '-c', '-p', '2', '-trimpath', '-o', str(test)] + packages, SOURCE, env, logs / (name + '-compile.log'), [ROOT, cache, work])
                isolated('/test', [(test, '/test', False), (SOURCE, '/source', False)], '/source', ['-test.count=1', '-test.timeout=180s', '-test.run=' + pattern], logs / (name + '.log'), [ROOT, cache, work])
            finally:
                test.unlink(missing_ok=True)
        # Retained metadata and all upstream notice bytes are checksum-bound;
        # no executable or compiler from an unverified host is copied.
        for item in json.loads((ROOT / 'build-files.json').read_text())['files']:
            if item['path'] == 'bin/oauth2-proxy':
                continue
            original = ROOT / item['retainedPath']
            if original.is_symlink() or digest(original) != item['sha256']:
                raise ValueError('Retained gateway custody bytes changed')
            destination = staging / item['path']
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, destination)
            destination.chmod(0o444)
        for directory, _, _ in os.walk(staging):
            Path(directory).chmod(0o755)
        (staging / 'bin/oauth2-proxy').chmod(0o555)
        verify_context(staging)
        staging.rename(target)
    return verify_context(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(Path(tempfile.gettempdir()) / 'orphic-gateway-build-v7.15.5-orphic.2'))
    parser.add_argument('--sdk-helper', default=str(ROOT.parent / 'services/ensure-go-sdk.py'))
    parser.add_argument('--go-cache', default=str(Path(tempfile.gettempdir()) / 'orphic-gateway-source-build/gocache'))
    parser.add_argument('--modules', default=str(Path(tempfile.gettempdir()) / 'orphic-gateway-source-build/gomodcache'))
    parser.add_argument('--work', default=str(Path(tempfile.gettempdir()) / 'orphic-gateway-compile-work'))
    args = parser.parse_args()
    print(json.dumps(ensure(args.cache, args.sdk_helper, args.go_cache, args.modules, args.work), sort_keys=True))
