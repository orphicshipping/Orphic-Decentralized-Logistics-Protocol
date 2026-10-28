#!/usr/bin/env python3
"""Prepare the exact APK closure for the named health_compiler build context."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import ssl
import tempfile
import urllib.request

PROFILE = Path(__file__).with_name('health-compiler.json')


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def verify(root, profile):
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Compiler context must be a real directory')
    expected = {entry['name'] for entry in profile['packages']}
    if {p.name for p in root.iterdir()} != expected:
        raise ValueError('Compiler context has missing or extra entries')
    for entry in profile['packages']:
        name = entry['name']
        if Path(name).name != name or not name.endswith('.apk'):
            raise ValueError('Unsafe compiler package name')
        target = root / name
        if target.is_symlink() or not target.is_file() or target.stat().st_size != entry['bytes'] or digest(target) != entry['sha256']:
            raise ValueError('Compiler package differs from the retained exact closure')
    return {'contextPath': str(root.resolve()), 'packages': len(expected), 'profileSha256': digest(PROFILE)}


def ensure(root, profile):
    root = Path(root)
    if root.exists():
        return verify(root, profile)
    root.parent.mkdir(parents=True, exist_ok=True)
    context = ssl.create_default_context()
    extra = os.environ.get('NODE_EXTRA_CA_CERTS')
    if extra:
        context.load_verify_locations(extra)
    with tempfile.TemporaryDirectory(prefix='orphic-health-compiler-', dir=root.parent) as staging:
        staging = Path(staging)
        for entry in profile['packages']:
            url = entry['url']
            if url != profile['repository'] + '/x86_64/' + entry['name']:
                raise ValueError('Compiler package URL differs from the fixed official repository')
            with urllib.request.urlopen(url, context=context, timeout=60) as response, (staging / entry['name']).open('xb') as output:
                size = 0
                while block := response.read(1024 * 1024):
                    size += len(block)
                    if size > entry['bytes']:
                        raise ValueError('Compiler package exceeds its retained size')
                    output.write(block)
            (staging / entry['name']).chmod(0o444)
        verify(staging, profile)
        staging.rename(root)
    return verify(root, profile)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(Path(tempfile.gettempdir()) / 'orphic-health-compiler-apks'))
    args = parser.parse_args()
    print(json.dumps(ensure(args.cache, json.loads(PROFILE.read_text()))))
