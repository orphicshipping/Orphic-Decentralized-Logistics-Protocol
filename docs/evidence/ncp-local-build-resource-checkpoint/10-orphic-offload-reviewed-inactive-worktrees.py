from pathlib import Path
import datetime, hashlib, json, os, shutil, stat, subprocess

workspace = Path('/workspace')
destination = Path('/tmp/orphic-inactive-source-cache-20261028')
names = ['orphic-release-julia', 'orphic-release-7b9a836', 'orphic-julia-guardian-reuse', 'orphic-node-supervisor-boundary', 'orphic-producer-command-lifecycle', 'orphic-julia-build-trust', 'orphic-qualification-optimize-gate']
record = {'contract': 'orphic.verified-inactive-worktree-offload.v1', 'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'scope': 'Only exact clean inactive source worktrees; primary and current frozen source, all containers/images/volumes and Docker cache untouched.', 'directories': []}
report = Path('/tmp/orphic-inactive-source-offload-ncp.json')
assert not report.exists()
def git(directory, *args):
    return subprocess.check_output(['git', '-C', str(directory), *args], text=True).strip()
def census(directory):
    rows = []
    def visit(folder):
        for file in sorted(folder.iterdir()):
            info = file.lstat(); row = {'file': str(file.relative_to(directory)), 'mode': stat.S_IMODE(info.st_mode)}
            if file.is_symlink(): row.update({'kind': 'link', 'target': os.readlink(file)})
            elif file.is_dir(): row['kind'] = 'directory'
            else:
                assert file.is_file() and info.st_nlink == 1, str(file)
                row.update({'kind': 'file', 'bytes': info.st_size, 'sha256': hashlib.sha256(file.read_bytes()).hexdigest()})
            rows.append(row)
            if row['kind'] == 'directory': visit(file)
    visit(directory)
    return rows
def free_bytes(folder):
    value = os.statvfs(folder); return value.f_bavail * value.f_frsize
record['rootFreeBefore'] = free_bytes(workspace)
record['scratchFreeBefore'] = free_bytes(destination)
for name in names:
    source = workspace / name; target = destination / name
    assert source.is_dir() and not source.is_symlink() and not target.exists(), name
    assert git(source, 'status', '--porcelain') == '', name
    head = git(source, 'rev-parse', 'HEAD'); before = census(source)
    required = sum(row.get('bytes', 0) for row in before)
    assert free_bytes(destination) > required + 400_000_000
    shutil.copytree(source, target, symlinks=True, copy_function=shutil.copy2)
    assert before == census(target), name
    assert git(source, 'status', '--porcelain') == '' and git(target, 'rev-parse', 'HEAD') == head
    subprocess.run(['git', '-C', '/workspace/orphic-real-time-system', 'worktree', 'repair', str(target)], check=True, capture_output=True, text=True)
    assert git(target, 'status', '--porcelain') == ''
    shutil.rmtree(source)
    source.symlink_to(target, target_is_directory=True)
    assert before == census(target) and git(source, 'rev-parse', 'HEAD') == head and git(source, 'status', '--porcelain') == ''
    manifest = destination / (name + '-offload-census.json')
    manifest.write_text(json.dumps(before, sort_keys=True, separators=(',', ':')) + '\n'); manifest.chmod(0o600)
    record['directories'].append({'original': str(source), 'retained': str(target), 'sourceCommit': head, 'filesAndDirectories': len(before), 'fileBytes': required, 'sourceModesBytesAndLinksVerifiedBeforeAndAfter': True, 'censusSha256': hashlib.sha256(manifest.read_bytes()).hexdigest()})
    report.write_text(json.dumps(record, indent=2) + '\n'); report.chmod(0o600)
record.update({'result': 'passed', 'rootFreeAfter': free_bytes(workspace), 'scratchFreeAfter': free_bytes(destination)})
report.write_text(json.dumps(record, indent=2) + '\n')
print(json.dumps({'result': record['result'], 'verifiedWorktrees': len(record['directories']), 'rootBytesRecovered': record['rootFreeAfter'] - record['rootFreeBefore'], 'scratchFreeBytes': record['scratchFreeAfter']}))
