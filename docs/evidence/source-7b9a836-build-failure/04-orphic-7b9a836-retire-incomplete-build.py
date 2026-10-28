from pathlib import Path
import datetime
import hashlib
import importlib.machinery
import importlib.util
import json
import subprocess

docker = '/tmp/orphic-release-bin/docker'
epoch = Path('/tmp/orphic-budget-build-state-7b9a8363e3ff')
root = Path('/workspace/orphic-release-7b9a836')
def query(args):
    return subprocess.check_output([docker, '--host=unix:///var/run/docker.sock', *args], text=True).strip()
def image_ids():
    return set(query(['image', 'ls', '--quiet', '--no-trunc']).splitlines())
def volume_names():
    return set(query(['volume', 'ls', '--format', '{{.Name}}']).splitlines())
prebuild = json.loads(Path('/tmp/orphic-7b9a836-prebuild-inventory.json').read_text())
state_bytes = (epoch / 'state.json').read_bytes()
state = json.loads(state_bytes)
assert state['sourceCommit'] == '7b9a8363e3ffc018677941b3433ed1add43a2261'
assert state['completeImageLock'] is False and set(state['completed']) == {'app', 'worker-node', 'kernel-python', 'kernel-rust'}
assert not (root / 'platform/industrial-data-platform/deploy/pilot/image-lock.json').exists()
assert not subprocess.check_output(['git', '-C', str(root), 'status', '--porcelain'], text=True).strip()
assert volume_names() == set(prebuild['protectedVolumeNames'])
assert set(query(['ps', '--all', '--quiet', '--no-trunc']).splitlines()) == set(prebuild['containerIds'])
before_images = image_ids()
baseline_images = set(prebuild['imageIds'])
assert baseline_images <= before_images
tags = {'app': 'idp-pilot-app', 'worker-node': 'idp-pilot-worker-node', 'kernel-python': 'idp-pilot-worker-python', 'kernel-rust': 'idp-pilot-worker-rust'}
selected = []
for role, entry in state['completed'].items():
    identity = entry['imageId']
    assert identity not in baseline_images and entry['operation'] == 'actual-build-completed'
    tag = tags[role] + ':' + state['release']
    inspected = json.loads(query(['image', 'inspect', identity]))
    assert len(inspected) == 1 and inspected[0]['Id'] == identity
    assert inspected[0]['RepoTags'] == [tag] and not inspected[0].get('RepoDigests')
    assert query(['ps', '--all', '--filter', 'ancestor=' + identity, '--quiet']) == ''
    selected.append({'role': role, 'imageId': identity, 'tag': tag, 'os': inspected[0]['Os'], 'architecture': inspected[0]['Architecture'], 'sizeBytes': inspected[0]['Size']})
assert {item['imageId'] for item in selected} == before_images - baseline_images
record = {'contract': 'orphic.incomplete-source-image-retirement.v1', 'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'sourceCommit': state['sourceCommit'], 'release': state['release'], 'reason': 'Julia payload trusted-CA setup failed before package preparation because the pinned Node slim build stage has no system CA update tools. No complete lock was published.', 'originalBuildState': state, 'originalBuildStateSha256': hashlib.sha256(state_bytes).hexdigest(), 'images': selected, 'steps': [], 'completeImageLock': False, 'productionAuthorized': False}
report = Path('/tmp/orphic-7b9a836-incomplete-image-retirement.json')
assert not report.exists() and not (epoch / 'epoch-closed.json').exists()
def save():
    report.write_text(json.dumps(record, indent=2) + '\n')
    report.chmod(0o600)
save()
for item in selected:
    before = image_ids()
    query(['image', 'rm', item['tag']])
    after = image_ids()
    assert after == before - {item['imageId']}
    assert baseline_images <= after and volume_names() == set(prebuild['protectedVolumeNames'])
    assert set(query(['ps', '--all', '--quiet', '--no-trunc']).splitlines()) == set(prebuild['containerIds'])
    record['steps'].append({'role': item['role'], 'removedExactImage': item['imageId'], 'allBaselineImagesContainersAndVolumesPreserved': True})
    save()
controller = Path('/tmp/orphic-budget-build-bin-7b9a8363e3ff/docker')
assert hashlib.sha256(controller.read_bytes()).hexdigest() == 'b60982a750af07d652f72a8394ec31202b480dd134a942661480cb10f1d05f07'
loader = importlib.machinery.SourceFileLoader('retired_epoch_guard', str(controller))
spec = importlib.util.spec_from_loader(loader.name, loader)
module = importlib.util.module_from_spec(spec)
loader.exec_module(module)
# The reviewed function selects only new unused unshared leaves. No build is
# running, and every original protected cache/image/container/volume survives.
module.prune_owned(12_000_000_000)
assert image_ids() == baseline_images
assert volume_names() == set(prebuild['protectedVolumeNames'])
remaining_cache = {item['ID'] for item in map(json.loads, query(['buildx', 'du', '--format', 'json']).splitlines())}
assert set(prebuild['protectedBuildCacheIds']) <= remaining_cache
record.update({'result': 'passed', 'allFourUnqualifiedImagesRetired': True, 'protectedImagesPreserved': len(baseline_images), 'protectedVolumesPreserved': len(prebuild['protectedVolumeNames']), 'protectedCacheIdsPreserved': len(prebuild['protectedBuildCacheIds']), 'qualification': 'No image/runtime/Julia/composed/recovery qualification claimed.'})
save()
(epoch / 'epoch-closed.json').write_text(json.dumps({'sourceCommit': state['sourceCommit'], 'release': state['release'], 'closed': True, 'reason': record['reason'], 'completeImageLock': False, 'retirementReport': str(report), 'retirementSha256': hashlib.sha256(report.read_bytes()).hexdigest()}, indent=2) + '\n')
(epoch / 'epoch-closed.json').chmod(0o600)
print(json.dumps({'result': 'passed', 'retiredUnqualifiedImages': len(selected), 'preservedVolumes': len(prebuild['protectedVolumeNames']), 'preservedCacheIds': len(prebuild['protectedBuildCacheIds']), 'epochClosed': True}))
