#!/usr/bin/env python3
"""Prepare exact Seaweed 4.50 source plus the retained JOSE security patch."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import ssl
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).parent / 'seaweed'
PROFILE = ROOT / 'source.json'


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def safe(name):
    p = PurePosixPath(name)
    return bool(name) and str(p) == name and not p.is_absolute() and '..' not in p.parts and not any(c in name for c in '\\\0\r\n')


def definitions():
    profile_bytes = PROFILE.read_bytes()
    profile = json.loads(profile_bytes)
    original = ROOT / 'upstream-files.json'
    if digest(original) != profile['upstreamFileManifestSha256'] or digest(ROOT / profile['patchPath']) != profile['patchSha256']:
        raise ValueError('Retained Seaweed manifest or patch changed')
    records = json.loads(original.read_text())['files']
    if len(records) != profile['upstreamFileCount'] or len({x['path'] for x in records}) != len(records):
        raise ValueError('Seaweed source census differs')
    expected = {}
    for entry in records:
        if not safe(entry['path']):
            raise ValueError('Unsafe retained Seaweed source path')
        expected[entry['path']] = entry['sha256']
    for patch in profile['patches']:
        if not safe(patch['path']) or not safe(patch['retainedPath']) or expected.get(patch['path']) != patch['beforeSha256']:
            raise ValueError('Patch does not target an exact original source file')
        retained = ROOT / patch['retainedPath']
        if retained.is_symlink() or digest(retained) != patch['afterSha256']:
            raise ValueError('Patched source differs from its retained bytes')
        expected[patch['path']] = patch['afterSha256']
    manifest = ''.join(checksum + '  ' + name + '\n' for name, checksum in sorted(expected.items())).encode()
    return profile, profile_bytes, expected, manifest


def verify_context(root):
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Seaweed source context must be a real directory')
    profile, encoded, expected, manifest = definitions()
    actual = set()
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in dirs + files:
            if (Path(directory) / name).is_symlink():
                raise ValueError('Seaweed source context contains a link')
        for name in files:
            p = Path(directory) / name
            if not p.is_file():
                raise ValueError('Seaweed source context contains a special file')
            actual.add(p.relative_to(root).as_posix())
    if actual != set(expected) | {'.orphic-source.json', '.orphic-source.sha256'}:
        raise ValueError('Seaweed source context has missing or extra files')
    if (root / '.orphic-source.json').read_bytes() != encoded or (root / '.orphic-source.sha256').read_bytes() != manifest:
        raise ValueError('Seaweed source custody changed')
    for name, checksum in expected.items():
        if digest(root / name) != checksum:
            raise ValueError('Seaweed source file differs: ' + name)
    return {'contextPath': str(root.resolve()), 'sourceManifestSha256': hashlib.sha256(encoded).hexdigest(), 'fileManifestSha256': hashlib.sha256(manifest).hexdigest(), 'patchSha256': profile['patchSha256'], 'files': len(expected), 'version': profile['version']}


def extract(archive, target):
    profile, encoded, expected, manifest = definitions()
    archive, target = Path(archive), Path(target)
    if archive.is_symlink() or archive.stat().st_size != profile['sourceArchiveBytes'] or digest(archive) != profile['sourceArchiveSha256']:
        raise ValueError('Seaweed archive does not match the pinned upstream content')
    if target.exists() or target.is_symlink():
        raise ValueError('Source extraction destination must be fresh')
    original = {x['path']: x for x in json.loads((ROOT / 'upstream-files.json').read_text())['files']}
    target.mkdir(parents=True)
    seen = set()
    try:
        with tarfile.open(archive) as bundle:
            members = bundle.getmembers()
            if len(members) > 10000 or sum(x.size for x in members) > 300 * 1024 * 1024:
                raise ValueError('Seaweed source archive exceeds fixed extraction bounds')
            prefix = profile['archivePrefix']
            for member in members:
                if member.name == prefix and member.isdir():
                    continue
                if not member.name.startswith(prefix + '/'):
                    raise ValueError('Unexpected source archive root')
                name = member.name[len(prefix) + 1:].rstrip('/')
                if not safe(name) or name in seen or not (member.isdir() or member.isfile()):
                    raise ValueError('Unsafe source archive member or link')
                seen.add(name)
                if member.isdir():
                    continue
                entry = original.get(name)
                if not entry or member.size != entry['bytes']:
                    raise ValueError('Unrecorded source archive file')
                output = target / name
                output.parent.mkdir(parents=True, exist_ok=True)
                with bundle.extractfile(member) as source, output.open('xb') as out:
                    while block := source.read(1024 * 1024):
                        out.write(block)
                output.chmod(0o555 if member.mode & 0o111 else 0o444)
                if digest(output) != entry['sha256']:
                    raise ValueError('Original source archive file checksum differs')
        for patch in profile['patches']:
            p = target / patch['path']
            p.chmod(0o644)
            p.write_bytes((ROOT / patch['retainedPath']).read_bytes())
            p.chmod(0o444)
        (target / '.orphic-source.json').write_bytes(encoded)
        (target / '.orphic-source.sha256').write_bytes(manifest)
        return verify_context(target)
    except Exception:
        # Only this fresh private extraction tree is removable.
        import shutil
        shutil.rmtree(target)
        raise


def ensure(target, archive=None):
    target = Path(target)
    if target.exists():
        return verify_context(target)
    profile, _, _, _ = definitions()
    if archive:
        return extract(archive, target)
    context = ssl.create_default_context()
    extra = os.environ.get('NODE_EXTRA_CA_CERTS')
    if extra:
        context.load_verify_locations(extra)
    with tempfile.TemporaryDirectory(prefix='orphic-seaweed-download-') as directory:
        archive = Path(directory) / 'upstream.tar.gz'
        with urllib.request.urlopen(profile['sourceUrl'], context=context, timeout=90) as response, archive.open('xb') as out:
            size = 0
            while block := response.read(1024 * 1024):
                size += len(block)
                if size > profile['sourceArchiveBytes']:
                    raise ValueError('Source download exceeds the exact archive size')
                out.write(block)
        return extract(archive, target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', default=str(Path(tempfile.gettempdir()) / 'orphic-seaweed-4.50-orphic.1'))
    parser.add_argument('--archive')
    args = parser.parse_args()
    print(json.dumps(ensure(args.cache, args.archive)))
