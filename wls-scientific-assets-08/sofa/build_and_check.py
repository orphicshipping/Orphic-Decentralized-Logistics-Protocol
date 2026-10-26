#!/usr/bin/env python3
"""Offline SOFA asset builder; creates only a new output directory. Python 3.8+."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import platform
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time

PIN = 'd9c10833cae8b4d9361a0ffda31ec361fd1262362025bec4d4e51a880150ace2'
HERE = Path(__file__).resolve().parent


def digest(data):
    return hashlib.sha256(data).hexdigest()


def extract_safe(data, root):
    """Validate entire tar before writing, rejecting links/devices/unsafe names."""
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        members = archive.getmembers()
        if len(members) > 4096 or sum(m.size for m in members) > 64 * 1024 * 1024:
            raise ValueError('Archive exceeds extraction budget')
        seen = set()
        for member in members:
            name = member.name.rstrip('/')
            parts = name.split('/')
            if (not name or name.startswith('/') or '\\' in name or ':' in name
                    or any(p in ('', '.', '..') for p in parts)
                    or not (member.isdir() or member.isfile())
                    or name in seen or member.size < 0):
                raise ValueError('Unsafe archive member: ' + repr(member.name))
            seen.add(name)
            destination = root.joinpath(*PurePosixPath(name).parts)
            if root.resolve() not in destination.resolve().parents:
                raise ValueError('Archive escapes destination')
        for member in members:
            destination = root.joinpath(*PurePosixPath(member.name).parts)
            if member.isdir():
                destination.mkdir(parents=True, exist_ok=True)
            else:
                destination.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, destination.open('xb') as target:
                    shutil.copyfileobj(source, target)


def run_command(command, cwd, output, receipt, timeout):
    entry = {'argv': command, 'cwd': str(cwd), 'timeout_seconds': timeout}
    receipt['commands'].append(entry)
    log = output / ('command-%02d.log' % len(receipt['commands']))
    entry['log'] = log.name
    # Avoid inherited MAKEFLAGS/LD_PRELOAD/compiler overrides; use installed tools.
    env = {'PATH': os.defpath, 'HOME': str(output), 'LC_ALL': 'C',
           'TMPDIR': str(output / 'tmp')}
    started = time.monotonic()
    with log.open('wb') as stream:
        process = subprocess.Popen(command, cwd=str(cwd), env=env,
                                   stdout=stream, stderr=subprocess.STDOUT,
                                   start_new_session=True)
        try:
            entry['exit_code'] = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            entry['timed_out'] = True
            entry['exit_code'] = process.returncode
            raise RuntimeError('Command timed out: ' + repr(command))
        finally:
            entry['elapsed_seconds'] = round(time.monotonic() - started, 3)
    if entry['exit_code'] != 0:
        raise RuntimeError('Command failed; see ' + str(log))
    return log.read_text(errors='replace')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, default=HERE / 'sofa_c-20231011.tar.gz')
    parser.add_argument('--output-parent', type=Path, default=Path(tempfile.gettempdir()))
    args = parser.parse_args()
    if os.name != 'posix':
        parser.error('Use Linux or WSL; native Windows execution is not supported by this script')
    if args.archive.stat().st_size > 16 * 1024 * 1024:
        parser.error('Archive exceeds input budget')
    data = args.archive.read_bytes()
    actual = digest(data)
    if actual != PIN:
        parser.error('SHA-256 mismatch; refusing extraction/build: ' + actual)
    parent = args.output_parent.resolve(strict=True)
    output = Path(tempfile.mkdtemp(prefix='sofa-build-', dir=str(parent)))
    (output / 'tmp').mkdir()
    receipt = {'status': 'running', 'source_file': args.archive.name,
               'source_sha256': actual, 'expected_source_sha256': PIN,
               'platform': platform.platform(), 'machine': platform.machine(),
               'python': sys.version, 'commands': [],
               'scope': 'Local asset build only; no target-project integration evidence'}
    result = 1
    try:
        extract_safe(data, output)
        src = output / 'sofa/20231011/c/src'
        receipt['compiler_version'] = run_command(['gcc', '--version'], src, output, receipt, 10)
        run_command(['make', '-j2'], src, output, receipt, 300)
        run_command(['make', 'check'], src, output, receipt, 120)
        library = src / 'libsofa_c.a'
        receipt['library'] = str(library)
        receipt['library_sha256'] = digest(library.read_bytes())
        smoke = output / 'dtdb_smoke.c'
        shutil.copyfile(HERE / 'dtdb_smoke.c', smoke)
        receipt['smoke_source_sha256'] = digest(smoke.read_bytes())
        run_command(['gcc', '-std=c99', '-Wall', '-Wextra', '-pedantic',
                     '-I', str(src), str(smoke), str(library), '-lm',
                     '-o', str(output / 'dtdb_smoke')], output, output, receipt, 30)
        receipt['smoke_output'] = run_command([str(output / 'dtdb_smoke')], output, output, receipt, 10)
        receipt['status'] = 'passed'
        result = 0
    except Exception as exc:
        receipt['status'] = 'failed'
        receipt['error'] = str(exc)
    finally:
        (output / 'build-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
        print(json.dumps({'status': receipt['status'], 'output': str(output),
                          'receipt': str(output / 'build-receipt.json')}))
    return result


if __name__ == '__main__':
    sys.exit(main())
