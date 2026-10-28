#!/usr/bin/env python3
"""Bound owned Docker copy streams and validate tar metadata before extraction."""
import argparse
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
import tempfile

MAX_ENTRIES = 4096
MAX_WORKSPACE = 768 * 1024 * 1024
DEFAULT_COPY = 288 * 1024 * 1024


def safe(name):
    path = PurePosixPath(name)
    return bool(name) and str(path) == name and not path.is_absolute() and '..' not in path.parts and len(name.encode()) <= 4096 and not any(ord(c) < 32 or c == '\\' or ord(c) == 127 for c in name)


def workspace_bytes(root):
    total = 0
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in dirs + files:
            if (Path(directory) / name).is_symlink():
                raise ValueError('Owned copy workspace contains a link')
        for name in files:
            p = Path(directory) / name
            if not p.is_file():
                raise ValueError('Owned copy workspace contains a special file')
            total += p.stat().st_size
            if total > MAX_WORKSPACE:
                raise ValueError('Owned copy workspace exceeds its byte bound')
    return total


def extract(archive, destination, maximum=DEFAULT_COPY, workspace=None):
    archive, destination = Path(archive), Path(destination)
    workspace = Path(workspace or destination.parent)
    if archive.is_symlink() or not archive.is_file() or archive.stat().st_size > maximum + 1024 * 1024:
        raise ValueError('Copy archive exceeds its stream bound or is not ordinary')
    if destination.exists() or destination.is_symlink() or not destination.parent.is_dir():
        raise ValueError('Copy destination must be fresh')
    if workspace.is_symlink() or not workspace.is_dir() or not destination.resolve().is_relative_to(workspace.resolve()):
        raise ValueError('Copy destination is outside its owned workspace')
    for parent in [destination.parent, *destination.parent.parents]:
        if parent == workspace.parent:
            break
        if parent.is_symlink():
            raise ValueError('Copy destination crosses a link')
    previous = workspace_bytes(workspace)
    records, names, roots, expanded = [], set(), set(), 0
    with tarfile.open(archive, 'r:') as bundle:
        # Validate the entire census before creating any payload path. In
        # particular, sparse/link metadata cannot bypass logical-byte limits.
        for member in bundle:
            if len(records) >= MAX_ENTRIES:
                raise ValueError('Copy archive entry count exceeds bound')
            name = member.name.rstrip('/') if member.isdir() else member.name
            if name.startswith('./'):
                name = name[2:]
            if not safe(name) or name in names:
                raise ValueError('Unsafe or duplicate copy archive path')
            if not (member.isfile() or member.isdir()) or member.issparse() or any(k.startswith('GNU.sparse') or k == 'SCHILY.realsize' for k in member.pax_headers):
                raise ValueError('Copy archive contains a link, sparse or special file')
            if member.size < 0 or member.size > maximum:
                raise ValueError('Copy archive expanded file exceeds bound')
            if member.isfile():
                expanded += member.size
            if expanded > maximum or previous + expanded > MAX_WORKSPACE:
                raise ValueError('Copy archive expanded/workspace bytes exceed bound')
            names.add(name)
            roots.add(name.split('/')[0])
            records.append((member, name))
        if not records or len(roots) != 1:
            raise ValueError('Copy archive must contain exactly one root')
        files = {name for member, name in records if member.isfile()}
        for _, name in records:
            if any(str(parent) in files for parent in PurePosixPath(name).parents if str(parent) != '.'):
                raise ValueError('Copy archive file is also a parent directory')
        staging = Path(tempfile.mkdtemp(prefix='.copy-', dir=destination.parent))
        try:
            directories = []
            for member, name in records:
                target = staging / name
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                    directories.append((target, member.mode & 0o777))
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                remaining = member.size
                with bundle.extractfile(member) as stream, target.open('xb') as out:
                    while remaining:
                        block = stream.read(min(1024 * 1024, remaining))
                        if not block:
                            raise ValueError('Copy archive payload is truncated')
                        out.write(block)
                        remaining -= len(block)
                target.chmod(member.mode & 0o777)
            for target, mode in sorted(directories, key=lambda item: len(item[0].parts), reverse=True):
                target.chmod(mode)
            (staging / next(iter(roots))).rename(destination)
        finally:
            for directory, dirs, _ in os.walk(staging):
                Path(directory).chmod(0o700)
                for name in dirs:
                    (Path(directory) / name).chmod(0o700)
            shutil.rmtree(staging)
    return {'files': len(files), 'entries': len(records), 'expandedBytes': expanded, 'streamBytes': archive.stat().st_size}


def copied(container, source, destination, maximum, workspace):
    destination = Path(destination)
    archive = destination.with_name(destination.name + '.tar')
    if archive.exists() or archive.is_symlink():
        raise ValueError('Copy archive destination must be fresh')
    env = dict(os.environ)
    for name in ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']:
        env.pop(name, None)
    process = subprocess.Popen(['docker', '--host', 'unix:///var/run/docker.sock', 'cp', container + ':' + source, '-'], env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        size = 0
        with archive.open('xb') as out:
            while block := process.stdout.read(1024 * 1024):
                size += len(block)
                if size > maximum + 1024 * 1024 or size + workspace_bytes(workspace) > MAX_WORKSPACE:
                    raise ValueError('Docker copy stream exceeds its byte bound')
                out.write(block)
        if process.wait(timeout=10):
            raise ValueError('Local Docker copy stream failed')
        return extract(archive, destination, maximum, workspace)
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        archive.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['copy', 'extract'])
    parser.add_argument('--archive')
    parser.add_argument('--container')
    parser.add_argument('--source')
    parser.add_argument('--destination', required=True)
    parser.add_argument('--maximum', type=int, default=DEFAULT_COPY)
    parser.add_argument('--workspace')
    args = parser.parse_args()
    if not 0 < args.maximum <= DEFAULT_COPY:
        raise SystemExit('Invalid bounded copy size')
    try:
        if args.operation == 'extract':
            result = extract(args.archive, args.destination, args.maximum, args.workspace)
        else:
            result = copied(args.container, args.source, args.destination, args.maximum, args.workspace or str(Path(args.destination).parent))
        print(json.dumps(result))
    except Exception as error:
        raise SystemExit('Bounded image copy refused: ' + (str(error) if isinstance(error, ValueError) else type(error).__name__))
