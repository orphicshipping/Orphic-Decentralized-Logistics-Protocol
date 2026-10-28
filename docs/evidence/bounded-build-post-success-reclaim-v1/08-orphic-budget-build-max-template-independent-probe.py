import ast
import copy
import hashlib
import importlib.machinery
import importlib.util
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

PRIOR = Path('/tmp/orphic-budget-build-bin-15be755-r2/docker')
TEMPLATE = Path('/tmp/orphic-budget-build-max-template/docker')
AUTHOR = Path('/tmp/orphic-budget-build-max-template-tests.py')
OLD_TESTS = Path('/tmp/orphic-15be755-r2-controller-author-tests.py')
BASELINE = Path('/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl')
sha = lambda b: hashlib.sha256(b).hexdigest()
original = {str(p): sha(p.read_bytes()) for p in [PRIOR, TEMPLATE, AUTHOR, OLD_TESTS, BASELINE, Path('/tmp/orphic-15be755-cache-transition-independent-review.json'), Path('/tmp/orphic-15be755-cache-transition-independent-artifact-list.json')]}
assert original[str(PRIOR)] == 'c25a321f6d1487652fcf7a7e2e266d85c398be638f314374a1902ee33ac295ca'
assert original[str(TEMPLATE)] == 'c7ac86c25fe2888a97f95b18a41ac123f6ed99c9e5c89a0530563ac8abb647e3'
assert original[str(BASELINE)] == '2c6dfc41c3ebd2ad5b320002e942921218528810d7177a30a87390e59fbabbeb'
old_tree, tree = ast.parse(PRIOR.read_text()), ast.parse(TEMPLATE.read_text())
dump = lambda node: ast.dump(node, include_attributes=False)
assignments = lambda t: {n.targets[0].id: n for n in t.body if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)}
old_assign, new_assign = assignments(old_tree), assignments(tree)
changed_globals = [name for name in old_assign if dump(old_assign[name]) != dump(new_assign[name])]
assert set(changed_globals) == {'ROOT', 'COMMIT', 'RELEASE', 'DIRECTORY', 'TARGETS'}
old_targets, new_targets = ast.literal_eval(old_assign['TARGETS'].value), ast.literal_eval(new_assign['TARGETS'].value)
expected = dict(old_targets)
for runtime in ['python', 'rust', 'julia']:
    expected['kernel-' + runtime] = expected.pop('worker-' + runtime)
assert new_targets == expected and len(new_targets) == 10
functions = lambda t: {n.name: n for n in t.body if isinstance(n, ast.FunctionDef)}
old_fns, new_fns = functions(old_tree), functions(tree)
assert old_fns.keys() == new_fns.keys()
assert [name for name in old_fns if dump(old_fns[name]) != dump(new_fns[name])] == ['main']
old_main, new_main = old_fns['main'], new_fns['main']
assert isinstance(new_main.body[-2], ast.Expr)
call = new_main.body[-2].value
assert isinstance(call, ast.Call) and isinstance(call.func, ast.Name) and call.func.id == 'prune_owned' and len(call.args) == 1 and not call.keywords
assert ast.literal_eval(call.args[0]) == 12_000_000_000
normalized = copy.deepcopy(tree)
for n, node in enumerate(normalized.body):
    if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id in changed_globals:
        normalized.body[n] = copy.deepcopy(old_assign[node.targets[0].id])
    if isinstance(node, ast.FunctionDef) and node.name == 'main':
        node.body[-2] = copy.deepcopy(old_main.body[-2])
assert dump(normalized) == dump(old_tree)
class_node = lambda t: next(n for n in t.body if isinstance(n, ast.ClassDef) and n.name == 'BuildControllerTests')
assert dump(class_node(ast.parse(AUTHOR.read_text()))) == dump(class_node(ast.parse(OLD_TESTS.read_text())))
assert len([n for n in class_node(ast.parse(AUTHOR.read_text())).body if isinstance(n, ast.FunctionDef) and n.name.startswith('test_')]) == 6
baseline = [json.loads(line) for line in BASELINE.read_text().splitlines()]
old_ids = {row['ID'] for row in baseline}
assert len(old_ids) == len(baseline) == 91
stat = BASELINE.lstat()
assert BASELINE.is_file() and not BASELINE.is_symlink() and stat.st_nlink == 1 and stat.st_mode & 0o777 == 0o400

blocked = []
def audit(event, args):
    if event.startswith('subprocess.') or event in ['os.system', 'os.exec', 'os.posix_spawn', 'os.fork', 'os.kill', 'os.killpg', 'socket.connect', 'socket.bind']:
        blocked.append(event)
        raise AssertionError('Forbidden real process/network/signal operation: ' + event)
sys.addaudithook(audit)
loader = importlib.machinery.SourceFileLoader('max_controller_author_tests', str(AUTHOR))
spec = importlib.util.spec_from_loader(loader.name, loader)
author = importlib.util.module_from_spec(spec)
loader.exec_module(author)
controller = author.controller
assert controller.ROOT == Path('/tmp/orphic-unselected-build-source') and controller.COMMIT == '0000000' and controller.RELEASE == 'unselected' and controller.DIRECTORY == Path('/tmp/orphic-unselected-build-state')
assert controller.FLOOR == 2_000_000_000 and controller.READY == 4_500_000_000

class IndependentCases(unittest.TestCase):
    def test_unreachable_success_target_exhausts_only_owned_unused_unshared_leaves(self):
        def row(identity, parents=None, shared=False, reclaimable=True):
            return {'ID': identity, 'Parents': parents, 'Shared': shared, 'Reclaimable': reclaimable, 'Type': 'regular'}
        rows = [row(identity) for identity in old_ids] + [row('new-parent'), row('new-child', ['new-parent']), row('new-shared', shared=True), row('new-in-use', reclaimable=False)]
        selected = []
        def run(args, **_):
            identity = args[args.index('--filter') + 1].removeprefix('id=')
            self.assertEqual(args, [controller.REAL, 'buildx', 'prune', '--all', '--filter', 'id=' + identity, '--force', '--verbose'])
            self.assertIn(identity, ['new-child', 'new-parent'])
            selected.append(identity)
            rows[:] = [r for r in rows if r['ID'] != identity]
            return type('Result', (), {'returncode': 0})()
        with patch.object(controller, 'cache', lambda: copy.deepcopy(rows)), patch.object(controller, 'capacity', lambda: 0), patch.object(controller, 'event', lambda _: None), patch.object(controller.subprocess, 'run', run):
            controller.prune_owned(12_000_000_000)
        self.assertEqual(selected, ['new-child', 'new-parent'])
        self.assertEqual({r['ID'] for r in rows}, old_ids | {'new-shared', 'new-in-use'})

    def test_unremoved_leaf_is_attempted_once_even_below_unreachable_target(self):
        rows = [{'ID': identity, 'Parents': None, 'Shared': False, 'Reclaimable': True, 'Type': 'regular'} for identity in old_ids | {'new-unremoved'}]
        selected = []
        def run(args, **_):
            selected.append(args[args.index('--filter') + 1])
            return type('Result', (), {'returncode': 0})()
        with patch.object(controller, 'cache', lambda: copy.deepcopy(rows)), patch.object(controller, 'capacity', lambda: 0), patch.object(controller, 'event', lambda _: None), patch.object(controller.subprocess, 'run', run):
            controller.prune_owned(12_000_000_000)
        self.assertEqual(selected, ['id=new-unremoved'])

    def test_insufficient_ready_reserve_never_starts_or_checkpoints_a_build(self):
        with TemporaryDirectory() as directory:
            base = Path(directory); base.chmod(0o700)
            baseline = base / 'baseline'; baseline.write_text('{}\n')
            seed = base / 'seed'; seed.write_bytes(b'PURE TEST ONLY'); seed.chmod(0o400)
            statefile = base / 'state.json'; head = '0' * 40
            settings = {key: None for key in controller.INPUTS}
            settings.update({'tenantId': None, 'projectionId': 'current', 'npmRegistry': 'https://registry.npmjs.org/', 'npmReplaceRegistryHost': 'never'})
            state = {'sourceCommit': head, 'release': controller.RELEASE, 'cacheBaselineSha256': sha(baseline.read_bytes()), 'seedBuildLogSha256': sha(seed.read_bytes()), 'buildSettings': settings, 'completed': {}}
            statefile.write_text(json.dumps(state)); calls = []; events = []
            with patch.object(controller, 'ROOT', Path.cwd()), patch.object(controller, 'DIRECTORY', base), patch.object(controller, 'STATE', statefile), patch.object(controller, 'SEED', seed), patch.object(controller, 'BASELINE', baseline), patch.object(controller, 'capacity', lambda: 4_499_999_999), patch.object(controller, 'prune_owned', calls.append), patch.object(controller, 'event', events.append), patch.object(controller, 'guarded_build', lambda _: self.fail('Build must not start')), patch.object(controller, 'docker', lambda *_: self.fail('Image inspection must not occur')), patch.object(controller.subprocess, 'check_output', lambda args, **_: head if 'rev-parse' in args else ''), patch.dict(os.environ, {'PILOT_RELEASE': controller.RELEASE, 'PILOT_BUILD_SOURCE_COMMIT': head}, clear=True):
                with self.assertRaisesRegex(RuntimeError, 'Insufficient'):
                    controller.main(['compose', 'build', 'kernel-julia'])
            self.assertEqual(calls, [4_500_000_000]); self.assertEqual(events[-1]['operation'], 'withhold-build-insufficient-reserve')
            self.assertEqual(json.loads(statefile.read_text()), state)

    def test_unselected_template_refuses_a_build_before_any_process_or_prune(self):
        self.assertNotEqual(Path.cwd(), controller.ROOT)
        with patch.object(controller, 'prune_owned', lambda _: self.fail('No pruning')), patch.object(controller, 'guarded_build', lambda _: self.fail('No build')):
            with self.assertRaises(AssertionError):
                controller.main(['compose', 'build', 'app'])

suite = unittest.TestSuite([unittest.defaultTestLoader.loadTestsFromModule(author), unittest.defaultTestLoader.loadTestsFromTestCase(IndependentCases)])
result = unittest.TextTestRunner(verbosity=2).run(suite)
assert result.wasSuccessful() and result.testsRun == 13 and not result.skipped
assert not blocked, blocked
for p, expected in original.items():
    assert sha(Path(p).read_bytes()) == expected, p
report = {'contract': 'orphic.private-build-max-template-independent-pure-evidence.v1', 'result': 'passed', 'changedGlobalAssignments': changed_globals, 'changedFunction': 'main', 'onlyFunctionChange': 'Final success prune_owned argument READY -> 12000000000; all other AST unchanged', 'functionCount': len(old_fns), 'originalSixTestMethodsAstUnchanged': True, 'authorTestsPassed': 9, 'additionalIndependentTestsPassed': 4, 'skipped': 0, 'protectedBaselineCount': 91, 'protectedBaselineSha256': original[str(BASELINE)], 'allReviewedInputHashesUnchanged': True, 'forbiddenRealProcessNetworkSignalAttempts': blocked, 'activeEpochSelected': False, 'dockerInvoked': False, 'pruningPerformed': False, 'nativeBuildExecuted': False, 'serviceDatabaseGpuNetworkAccessed': False}
Path('/tmp/orphic-budget-build-max-template-independent-evidence.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
