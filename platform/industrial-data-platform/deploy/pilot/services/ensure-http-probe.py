#!/usr/bin/env python3
"""Prepare the test-only fixed-loopback static Go probe, never a runtime layer."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).parent
SOURCE = ROOT / 'http-probe'


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def definition():
    profile = json.loads((SOURCE / 'build.json').read_text())
    for entry in profile['sourceFiles']:
        p = SOURCE / entry['path']
        if Path(entry['path']).name != entry['path'] or p.is_symlink() or digest(p) != entry['sha256']:
            raise ValueError('Fixed HTTP probe source changed')
    if profile['linkedThirdPartyModules'] != 0 or profile['goVersion'] != 'go1.26.10' or profile['cgoEnabled'] is not False:
        raise ValueError('Fixed HTTP probe target/dependency policy changed')
    return profile


def verify_context(root):
    root = Path(root)
    profile = definition()
    if root.is_symlink() or not root.is_dir() or {p.name for p in root.iterdir()} != {'probe', 'build.json'}:
        raise ValueError('Fixed HTTP probe cache has missing or extra files')
    for name in ['probe', 'build.json']:
        if (root / name).is_symlink() or not (root / name).is_file():
            raise ValueError('Fixed HTTP probe cache contains a link or special file')
    if (root / 'build.json').read_bytes() != (SOURCE / 'build.json').read_bytes() or (root / 'probe').stat().st_size != profile['binaryBytes'] or digest(root / 'probe') != profile['binarySha256']:
        raise ValueError('Fixed HTTP probe cache differs from qualified bytes')
    return {'binaryPath': str((root / 'probe').resolve()), 'binarySha256': profile['binarySha256'], 'sourceBuildSha256': digest(SOURCE / 'build.json'), 'goVersion': profile['goVersion'], 'sdkArchiveSha256': profile['sdkArchiveSha256'], 'sdkFileManifestSha256': profile['sdkFileManifestSha256'], 'linkedThirdPartyModules': 0, 'testOnly': True}


def ensure(root):
    root = Path(root)
    profile = definition()
    if root.exists():
        return verify_context(root)
    prepared = subprocess.run(['python3', str(ROOT / 'ensure-go-sdk.py')], check=True, capture_output=True, text=True)
    sdk_result = json.loads(prepared.stdout)
    if sdk_result['archiveSha256'] != profile['sdkArchiveSha256'] or sdk_result['fileManifestSha256'] != profile['sdkFileManifestSha256'] or sdk_result['fileCount'] != 15045:
        raise ValueError('Fixed HTTP probe SDK identity changed')
    sdk = Path(sdk_result['contextPath'])
    root.parent.mkdir(parents=True, exist_ok=True)
    env = {'PATH': str(sdk / 'bin') + ':/usr/bin:/bin', 'HOME': '/tmp', 'CGO_ENABLED': '0', 'GOTOOLCHAIN': 'local', 'GOWORK': 'off', 'GOENV': 'off', 'GOOS': 'linux', 'GOARCH': 'amd64', 'GOAMD64': 'v1', 'GOMAXPROCS': '2', 'GOFLAGS': '-mod=readonly', 'GOPROXY': 'off', 'GOSUMDB': 'off', 'GOEXPERIMENT': '', 'GOCACHE': str(Path(tempfile.gettempdir()) / 'orphic-seaweed-go-cache')}
    with tempfile.TemporaryDirectory(prefix='orphic-http-probe-build-', dir=root.parent) as directory:
        directory = Path(directory)
        subprocess.run([str(sdk / 'bin/go'), 'build', '-p', '2', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', str(directory / 'probe'), '.'], cwd=SOURCE, env=env, check=True, stdout=subprocess.DEVNULL, timeout=180)
        info = json.loads(subprocess.run([str(sdk / 'bin/go'), 'version', '-m', '-json', str(directory / 'probe')], env=env, check=True, capture_output=True, text=True).stdout)
        if info != profile['buildInfo'] or info.get('Deps') or info['GoVersion'] != 'go1.26.10':
            raise ValueError('Recompiled fixed HTTP probe has unexpected toolchain/dependencies')
        (directory / 'probe').chmod(0o555)
        (directory / 'build.json').write_bytes((SOURCE / 'build.json').read_bytes())
        verify_context(directory)
        directory.rename(root)
    return verify_context(root)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(Path(tempfile.gettempdir()) / 'orphic-fixed-http-probe'))
    args = parser.parse_args()
    print(json.dumps(ensure(args.cache)))
