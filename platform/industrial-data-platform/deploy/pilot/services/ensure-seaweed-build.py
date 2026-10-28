#!/usr/bin/env python3
"""Reproduce the qualified internal Seaweed executable with a byte-verified Go SDK.

Compilation uses host Go tools with fixed source/toolchain identities and flags;
application source is never executed by the host builder. Go test execution is
isolated in the pinned Alpine container. This is not an inline Docker build.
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

ROOT = Path(__file__).parent
SOURCE = ROOT / 'seaweed'
TEST_IMAGE = 'postgres:16-alpine@sha256:0cefaabd882e42bcb2a2f3dc56d3ce4770560ba62fd7f197f1a2e008fd5731ab'
TEST_IMAGE_ID = 'sha256:6a2e324ebe59af6031c4c1cd96c1d5072c2ebc36563d2196365e43b8297c062d'
RESERVE = int(2.8 * 1024 ** 3)
SEAWEED_TESTS = '^Test(Discovery|UpdateSigningKeys|CheckGrpcAdminPeer|ConfigWithoutIdentitiesDeniesAnonymous|NoConfigKeepsAnonymousAllowed|RecordedKeyIsTheVerifiedKeyForSigV4Header|RecordedKeyIsEmptyWhenTheSignatureFails|ValidateRoleSessionName)'


def helper(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def verify_context(root):
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Seaweed build context must be a real directory')
    profile = json.loads((SOURCE / 'build.json').read_text())
    manifest = json.loads((SOURCE / 'build-files.json').read_text())
    if digest(SOURCE / 'build-files.json') != profile['artifactFileManifestSha256']:
        raise ValueError('Retained artifact census changed')
    files = manifest['files']
    expected = {entry['path'] for entry in files}
    if len(expected) != len(files):
        raise ValueError('Repeated artifact file identity')
    actual = set()
    for directory, dirs, names in os.walk(root, followlinks=False):
        for name in dirs + names:
            if (Path(directory) / name).is_symlink():
                raise ValueError('Build context contains a link')
        for name in names:
            p = Path(directory) / name
            if not p.is_file():
                raise ValueError('Build context contains a special file')
            actual.add(p.relative_to(root).as_posix())
    if actual != expected:
        raise ValueError('Seaweed build context has missing or extra files')
    safe = helper('ensure-seaweed-source').safe
    for entry in files:
        if not safe(entry['path']):
            raise ValueError('Unsafe artifact path')
        p = root / entry['path']
        if p.stat().st_size != entry['bytes'] or digest(p) != entry['sha256']:
            raise ValueError('Artifact differs from its exact qualified payload: ' + entry['path'])
    if digest(root / 'bin/weed') != profile['binarySha256']:
        raise ValueError('Internal Seaweed executable hash changed')
    return {'contextPath': str(root.resolve()), 'version': profile['version'], 'binarySha256': profile['binarySha256'], 'sourceManifestSha256': profile['sourceManifestSha256'], 'patchSha256': profile['patchSha256'], 'artifactFileManifestSha256': profile['artifactFileManifestSha256'], 'buildMethod': profile['buildMethod']}


def environment(sdk, modules, cache, work):
    env = {key: value for key, value in os.environ.items() if key in ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_DIR', 'LANG']}
    env.update({'PATH': str(sdk / 'bin') + ':/usr/bin:/bin', 'HOME': str(cache.parent / 'orphic-seaweed-home'), 'CGO_ENABLED': '0', 'GOTOOLCHAIN': 'local', 'GOWORK': 'off', 'GOENV': 'off', 'GOOS': 'linux', 'GOARCH': 'amd64', 'GOAMD64': 'v1', 'GOMAXPROCS': '2', 'GOFLAGS': '-mod=readonly', 'GOEXPERIMENT': '', 'GOPRIVATE': '', 'GONOPROXY': '', 'GONOSUMDB': '', 'GOINSECURE': '', 'GOPROXY': 'https://proxy.golang.org', 'GOSUMDB': 'sum.golang.org', 'GOPATH': str(cache.parent / 'orphic-seaweed-gopath'), 'GOMODCACHE': str(modules), 'GOCACHE': str(cache), 'GOTMPDIR': str(work), 'SSL_CERT_FILE': '/etc/ssl/certs/ca-certificates.crt'})
    return env


def guarded(command, cwd, env, log, watched, timeout=1800):
    for directory in watched:
        if shutil.disk_usage(directory).free < RESERVE:
            raise ValueError('Insufficient guarded disk reserve before compilation')
    with Path(log).open('wb') as output:
        process = subprocess.Popen(command, cwd=cwd, env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        deadline = time.monotonic() + timeout
        try:
            while process.poll() is None:
                if time.monotonic() >= deadline or any(shutil.disk_usage(directory).free < RESERVE for directory in watched):
                    raise ValueError('Owned compiler stopped at its resource/deadline guard')
                time.sleep(1)
        except BaseException:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            raise
    if process.returncode:
        raise ValueError('Qualified source build command failed; inspect the private build log: ' + str(log))


def docker_arguments(arguments):
    env = dict(os.environ)
    for key in ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']:
        env.pop(key, None)
    return ['docker', '--host', 'unix:///var/run/docker.sock'] + arguments, env


def run_isolated_tests(source, sdk, modules, cache, work, logs):
    cmd, docker_env = docker_arguments(['image', 'inspect', TEST_IMAGE])
    inspected = json.loads(subprocess.run(cmd, env=docker_env, check=True, capture_output=True, text=True).stdout)
    if len(inspected) != 1 or inspected[0]['Id'] != TEST_IMAGE_ID:
        raise ValueError('Isolated test image differs from its pinned identity')
    tests = [
        ('jose-upstream-fix', 'github.com/go-jose/go-jose/v4', '/modules/github.com/go-jose/go-jose/v4@v4.1.6', '^TestRsaKeyChecks$', 90),
        ('jose-blackbox-regression', str((SOURCE / 'regression/rsa_jwk_test.go').resolve()), '/regression', '^TestRejectOversizedRSAJWK$', 90),
        ('seaweed-oidc', './weed/iam/oidc', '/source/weed/iam/oidc', SEAWEED_TESTS, 120),
        ('seaweed-security', './weed/security', '/source/weed/security', SEAWEED_TESTS, 120),
        ('seaweed-s3-auth', './weed/s3api', '/source/weed/s3api', SEAWEED_TESTS, 120),
    ]
    env = environment(sdk, modules, cache, work)
    env['GOPROXY'] = 'off'
    # Compile tests with the same verified tools, trimpath settings and cache
    # paths as the executable. `go test -c` never executes application/test init.
    # Only the resulting static test executable runs in the isolated container.
    for name, package, directory, pattern, seconds in tests:
        with tempfile.TemporaryDirectory(prefix='orphic-seaweed-test-bin-', dir=work) as private:
            binary = Path(private) / 'test'
            command = [str(sdk / 'bin/go'), 'test', '-c', '-p', '2', '-trimpath', '-o', str(binary), package]
            guarded(command, source, env, logs / (name + '-compile.log'), [cache, work], timeout=600)
            owned = 'orphic-seaweed-test-' + uuid.uuid4().hex[:18]
            args = ['run', '--rm', '--name', owned, '--network', 'none', '--read-only', '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--cpus', '2', '--pids-limit', '256', '--memory', '4g', '--tmpfs', '/tmp:rw,nosuid,nodev,size=128m,uid=1000,gid=1000', '--env', 'GOMAXPROCS=2', '--env', 'HOME=/tmp']
            for key in ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']:
                args += ['--env', key + '=']
            args += ['--env', 'NO_PROXY=*', '--env', 'no_proxy=*']
            for host, target in [(source, '/source'), (modules, '/modules'), (SOURCE / 'regression', '/regression'), (binary, '/test')]:
                args += ['--mount', 'type=bind,src=' + str(host.resolve()) + ',dst=' + target + ',readonly']
            args += ['--workdir', directory, '--entrypoint', '/test', TEST_IMAGE_ID, '-test.run=' + pattern, '-test.timeout=' + str(seconds) + 's', '-test.count=1']
            command, docker_env = docker_arguments(args)
            try:
                guarded(command, source, docker_env, logs / (name + '.log'), [cache, work], timeout=seconds + 30)
            finally:
                cleanup, cleanup_env = docker_arguments(['rm', '-f', '--volumes', owned])
                removed = subprocess.run(cleanup, env=cleanup_env, capture_output=True, text=True, timeout=30)
                if removed.returncode and 'No such container' not in removed.stderr:
                    raise ValueError('Owned isolated test container cleanup failed')
    return {'imageId': TEST_IMAGE_ID, 'network': 'none', 'cpus': 2, 'user': '1000:1000', 'testCompilation': 'verified host SDK; go test -c -trimpath; no source execution on host', 'testExecution': 'static test executable in isolated pinned Alpine container', 'tests': [name for name, _, _, _, _ in tests], 'result': 'passed'}


def ensure(target):
    target = Path(target)
    if target.exists():
        return verify_context(target)
    profile = json.loads((SOURCE / 'build.json').read_text())
    source_helper, sdk_helper = helper('ensure-seaweed-source'), helper('ensure-go-sdk')
    source = Path(source_helper.ensure(Path(tempfile.gettempdir()) / 'orphic-seaweed-4.50-orphic.1')['contextPath'])
    # Invoke the SDK's own complete bootstrap/verification CLI; its immutable
    # tar and 15,045-file manifest are checked before any Go tool is executed.
    sdk_result = subprocess.run(['python3', str(ROOT / 'ensure-go-sdk.py')], check=True, capture_output=True, text=True)
    sdk = Path(json.loads(sdk_result.stdout)['contextPath'])
    sdk_helper.verify_context(sdk)
    cache = Path(tempfile.gettempdir()) / 'orphic-seaweed-go-cache'
    modules = Path(tempfile.gettempdir()) / 'orphic-seaweed-module-cache'
    work = Path(os.environ.get('PILOT_SEAWEED_BUILD_WORK_ROOT', str(Path(tempfile.gettempdir()) / 'orphic-seaweed-build-work')))
    logs = Path(tempfile.mkdtemp(prefix='orphic-seaweed-build-logs-'))
    for directory in [cache, modules, work, target.parent]:
        directory.mkdir(parents=True, exist_ok=True)
    env = environment(sdk, modules, cache, work)
    go = str(sdk / 'bin/go')
    for name, args in [('load-runtime', ['list', '-deps', './weed']), ('load-tests', ['list', '-deps', '-test', './weed/iam/oidc', './weed/security', './weed/s3api', 'github.com/go-jose/go-jose/v4']), ('verify-modules', ['mod', 'verify'])]:
        guarded([go] + args, source, env, logs / (name + '.log'), [cache, work], timeout=600)
    with tempfile.TemporaryDirectory(prefix='orphic-seaweed-artifact-', dir=target.parent) as staging:
        staging = Path(staging)
        (staging / 'bin').mkdir()
        env['GOPROXY'] = 'off'
        command = [go, 'build', '-p', '2', '-trimpath', '-buildvcs=false', '-ldflags=' + profile['ldflags'], '-o', str(staging / 'bin/weed'), './weed']
        guarded(command, source, env, logs / 'compile.log', [cache, work])
        if digest(staging / 'bin/weed') != profile['binarySha256']:
            raise ValueError('Recompiled executable differs from the qualified exact toolchain/source output')
        run_isolated_tests(source, sdk, modules, cache, work, logs)
        # Non-executable custody/notice files come from their retained exact source
        # census; no unverified module content or host compiler is copied.
        for entry in json.loads((SOURCE / 'build-files.json').read_text())['files']:
            if entry['path'] == 'bin/weed':
                continue
            original = ROOT / entry['retainedPath']
            if original.is_symlink() or digest(original) != entry['sha256']:
                raise ValueError('Retained artifact custody/notice bytes changed')
            destination = staging / entry['path']
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, destination)
            destination.chmod(0o444)
        for directory, _, _ in os.walk(staging):
            Path(directory).chmod(0o755)
        (staging / 'bin/weed').chmod(0o555)
        verify_context(staging)
        staging.rename(target)
    return verify_context(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(Path(tempfile.gettempdir()) / 'orphic-seaweed-build-4.50-orphic.1'))
    args = parser.parse_args()
    print(json.dumps(ensure(args.cache)))
