#!/usr/bin/env python3
"""Select only immutable configuration for the reviewed, private VFS guard.

This does not build, qualify, reuse or publish an image or release lock.
"""
import ast
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys

root = Path(sys.argv[1]).resolve(strict=True)
backend = root / 'platform/industrial-data-platform'
head = subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip()
assert re.fullmatch(r'[a-f0-9]{40}', head)
assert not subprocess.check_output(['git', '-C', str(root), 'status', '--porcelain'], text=True).strip()
release = 'local-' + head[:12]
directory = Path('/tmp/orphic-budget-build-state-' + head[:12])
binary_directory = Path('/tmp/orphic-budget-build-bin-' + head[:12])
assert not directory.exists() and not binary_directory.exists(), 'Fresh epoch paths already exist.'
template = Path('/tmp/orphic-budget-build-max-template/docker')
baseline = Path('/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl')
sha = lambda value: hashlib.sha256(value).hexdigest()
before = template.read_text()
assert sha(template.read_bytes()) == 'c7ac86c25fe2888a97f95b18a41ac123f6ed99c9e5c89a0530563ac8abb647e3'
assert sha(baseline.read_bytes()) == '2c6dfc41c3ebd2ad5b320002e942921218528810d7177a30a87390e59fbabbeb'
assert stat.S_IMODE(baseline.stat().st_mode) == 0o400 and not baseline.is_symlink() and baseline.stat().st_nlink == 1
assert len({json.loads(line)['ID'] for line in baseline.read_text().splitlines()}) == 91
replacements = {
    "ROOT = Path('/tmp/orphic-unselected-build-source')": 'ROOT = Path(' + repr(str(backend)) + ')',
    "COMMIT = '0000000'": 'COMMIT = ' + repr(head),
    "RELEASE = 'unselected'": 'RELEASE = ' + repr(release),
    "DIRECTORY = Path('/tmp/orphic-unselected-build-state')": 'DIRECTORY = Path(' + repr(str(directory)) + ')',
}
after = before
for old, new in replacements.items():
    assert after.count(old) == 1
    after = after.replace(old, new)
def without_config(source):
    tree = ast.parse(source)
    tree.body = [node for node in tree.body if not (isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id in {'ROOT', 'COMMIT', 'RELEASE', 'DIRECTORY'})]
    return ast.dump(tree)
assert without_config(before) == without_config(after), 'Controller behavior changed.'
targets = ast.literal_eval(next(node.value for node in ast.parse(after).body if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'TARGETS'))
plan_script = 'import { BUILT_IMAGE_TARGETS } from "./src/pilot/release-image-map.ts"; console.log(JSON.stringify(Object.fromEntries(Object.values(BUILT_IMAGE_TARGETS).map(x=>[x.service,x.tag]))))'
actual_targets = json.loads(subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e', plan_script], cwd=backend, text=True))
assert actual_targets == targets and len(targets) == 10
settings_script = 'import { validateBuildImageInputs } from "./src/pilot/build-image-inputs.ts"; console.log(JSON.stringify(Object.fromEntries(Object.entries(validateBuildImageInputs(process.cwd(),{},()=>{throw Error("unexpected alias")}).references).map(([k,v])=>[k,v.reference]))))'
settings = json.loads(subprocess.check_output(['node', '--import', 'tsx', '--input-type=module', '-e', settings_script], cwd=backend, text=True))
assert len(settings) == 8
settings.update({'tenantId': 'pilot-huron-south', 'projectionId': 'current', 'npmRegistry': 'https://registry.npmjs.org/', 'npmReplaceRegistryHost': 'never'})
compose = (backend / 'deploy/pilot/compose.yml').read_text()
for key, value in settings.items():
    variable = {'tenantId': 'PILOT_TENANT_ID', 'projectionId': 'PILOT_TWIN_PROJECTION_ID', 'npmRegistry': 'PILOT_NPM_REGISTRY', 'npmReplaceRegistryHost': 'PILOT_NPM_REPLACE_REGISTRY_HOST'}.get(key, key)
    values = re.findall(r'\$\{' + variable + r':-([^}]+)\}', compose)
    assert values and set(values) == {value}, (variable, values)
directory.mkdir(mode=0o700)
binary_directory.mkdir(mode=0o700)
seed = directory / 'seed-build.log'
seed.write_text(json.dumps({'contract': 'orphic.fresh-build-selection.v1', 'sourceCommit': head, 'release': release, 'completedRoles': [], 'statement': 'No image execution, reuse or qualification is claimed by this fresh selection.'}, sort_keys=True) + '\n')
seed.chmod(0o400)
state = {'contract': 'orphic.local-partial-build-custody.v1', 'sourceCommit': head, 'release': release, 'cacheBaselineSha256': sha(baseline.read_bytes()), 'seedBuildLogSha256': sha(seed.read_bytes()), 'completed': {}, 'completeImageLock': False, 'scope': 'Fresh actual canonical builds only. No previous image identity reused. Runtime qualification pending.', 'buildSettings': settings}
state_path = directory / 'state.json'
state_path.write_text(json.dumps(state, indent=2) + '\n')
state_path.chmod(0o600)
controller = binary_directory / 'docker'
controller.write_text(after)
controller.chmod(0o700)
tests = Path('/tmp/orphic-budget-build-max-template-tests.py').read_text()
assert tests.count(str(template)) == 1
tests = tests.replace(str(template), str(controller))
tests_path = directory / 'controller-tests.py'
tests_path.write_text(tests)
tests_path.chmod(0o600)
configuration = {'contract': 'orphic.private-build-epoch-selection.v1', 'sourceCommit': head, 'sourceRoot': str(root), 'backendRoot': str(backend), 'release': release, 'template': str(template), 'templateSha256': sha(template.read_bytes()), 'controllerPath': str(controller), 'controllerSha256': sha(controller.read_bytes()), 'stateDirectory': str(directory), 'initialState': state, 'onlyChangedConstants': ['ROOT', 'COMMIT', 'RELEASE', 'DIRECTORY'], 'allOtherAstExact': True, 'buildTargetsMatchCanonicalSource': targets, 'seedBytes': seed.stat().st_size, 'seedMode': '0400', 'baselineUniqueIds': 91, 'scope': 'Configuration only; no images built, reused, relabelled, qualified or published.'}
config_path = directory / 'selection.json'
config_path.write_text(json.dumps(configuration, indent=2) + '\n')
config_path.chmod(0o600)
print(json.dumps({'configuration': str(config_path), 'controller': str(controller), 'sourceCommit': head, 'release': release, 'completedRoles': 0}))
