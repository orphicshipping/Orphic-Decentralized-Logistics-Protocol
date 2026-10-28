import importlib.machinery
import importlib.util
import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

loader = importlib.machinery.SourceFileLoader('controller', '/tmp/orphic-budget-build-bin-7b9a8363e3ff/docker')
spec = importlib.util.spec_from_loader(loader.name, loader)
controller = importlib.util.module_from_spec(spec)
loader.exec_module(controller)


class BuildControllerTests(unittest.TestCase):
    def test_only_one_canonical_target_is_admitted(self):
        self.assertEqual(controller.selected_build(['--host=x', 'compose', '-f', 'fixed.yml', 'build', 'app']), 'app')
        self.assertIsNone(controller.selected_build(['image', 'inspect', 'fixed']))
        for args in [['compose', 'build', 'unknown'], ['compose', 'build', 'app', 'worker-node'], ['compose', 'build', '--pull', 'app']]:
            with self.assertRaises(RuntimeError):
                controller.selected_build(args)

    def test_gc_selects_only_new_unused_unshared_leaves(self):
        with TemporaryDirectory() as directory:
            baseline = Path(directory) / 'baseline'
            baseline.write_text(json.dumps({'ID': 'old'}) + '\n')
            def row(identity, parents=None, shared=False, reclaimable=True):
                return {'ID': identity, 'Parents': parents, 'Reclaimable': reclaimable, 'Shared': shared, 'Type': 'regular'}
            rows = [row('old'), row('parent'), row('child', ['parent']), row('shared', shared=True), row('active', reclaimable=False)]
            selected = []
            def run(args, **_):
                identity = args[args.index('--filter') + 1].split('=', 1)[1]
                selected.append(identity)
                rows[:] = [r for r in rows if r['ID'] != identity]
                return type('Reply', (), {'returncode': 0, 'stdout': 'pure metadata stub', 'stderr': ''})()
            with patch.object(controller, 'BASELINE', baseline), patch.object(controller, 'cache', lambda: rows.copy()), patch.object(controller, 'capacity', lambda: 5 if selected else 0), patch.object(controller, 'event', lambda _: None), patch.object(controller.subprocess, 'run', run):
                controller.prune_owned(5)
            self.assertEqual(selected, ['child'])
            self.assertTrue({'old', 'parent', 'shared', 'active'}.issubset({r['ID'] for r in rows}))

    def test_low_disk_cancels_owned_child_and_cannot_report_success(self):
        class Process:
            pid = 123456789
            done = False
            def poll(self):
                return 130 if self.done else None
            def wait(self, timeout=None):
                self.done = True
                return 130
        signals = []; process = Process()
        def stop(pid, sig):
            signals.append((pid, sig)); process.done = True
        with patch.object(controller.subprocess, 'Popen', lambda *args, **kw: process), patch.object(controller, 'capacity', lambda: 0), patch.object(controller, 'event', lambda _: None), patch.object(controller.os, 'killpg', stop), patch.object(controller, 'owned_group_live', lambda identity: not process.done):
            self.assertEqual(controller.guarded_build(['compose', 'build', 'app']), 75)
        self.assertEqual(len(signals), 1)
        self.assertEqual(signals[0][0], Process.pid)

    def test_exact_previous_image_reuse_refuses_rebinding(self):
        with TemporaryDirectory() as directory:
            base = Path(directory); base.chmod(0o700)
            baseline = base / 'baseline'; baseline.write_text('{}\n')
            state = base / 'state.json'; head = controller.COMMIT + '0' * 33
            expected = 'sha256:' + 'a' * 64
            seed = base / 'seed'; seed.write_bytes(b'unit-document-only'); seed.chmod(0o400)
            settings = {key: None for key in controller.INPUTS}; settings.update({'tenantId': None, 'projectionId': 'current', 'npmRegistry': 'https://registry.npmjs.org/', 'npmReplaceRegistryHost': 'never'})
            state.write_text(json.dumps({'sourceCommit': head, 'release': controller.RELEASE, 'cacheBaselineSha256': hashlib.sha256(baseline.read_bytes()).hexdigest(), 'seedBuildLogSha256': hashlib.sha256(seed.read_bytes()).hexdigest(), 'buildSettings': settings, 'completed': {'app': {'imageId': expected, 'operation': 'actual-build-completed'}}}))
            def git(args, **_):
                return head + '\n' if 'rev-parse' in args else ''
            with patch.object(controller, 'ROOT', Path.cwd()), patch.object(controller, 'DIRECTORY', base), patch.object(controller, 'STATE', state), patch.object(controller, 'SEED', seed), patch.object(controller, 'BASELINE', baseline), patch.object(controller, 'event', lambda _: None), patch.object(controller.subprocess, 'check_output', git), patch.dict(os.environ, {'PILOT_RELEASE': controller.RELEASE, 'PILOT_BUILD_SOURCE_COMMIT': head}):
                with patch.object(controller, 'docker', lambda *args: json.dumps([{'Id': expected}])):
                    self.assertEqual(controller.main(['compose', 'build', 'app']), 0)
                with patch.dict(os.environ, {'PILOT_NPM_REGISTRY': 'https://different.invalid/'}), patch.object(controller, 'docker', lambda *args: json.dumps([{'Id': expected}])):
                    with self.assertRaises(AssertionError):
                        controller.main(['compose', 'build', 'app'])
                with patch.object(controller, 'docker', lambda *args: json.dumps([{'Id': 'sha256:' + 'b' * 64}])):
                    with self.assertRaises(AssertionError):
                        controller.main(['compose', 'build', 'app'])

    def test_cleanup_continues_after_leader_exits_until_group_stops(self):
        class Process:
            pid = 123456789
            def poll(self):
                return 0
            def wait(self, timeout=None):
                return 0
        signals = []; clock = [0]
        def tick():
            clock[0] += 20
            return clock[0]
        with patch.object(controller, 'owned_group_live', lambda _: len(signals) < 3), patch.object(controller.os, 'killpg', lambda pid, sig: signals.append(sig)), patch.object(controller.time, 'monotonic', tick):
            controller.terminate_owned(Process())
        self.assertEqual(signals, [controller.signal.SIGINT, controller.signal.SIGTERM, controller.signal.SIGKILL])

    def test_interrupt_cleans_owned_group_and_remains_non_success(self):
        class Process:
            pid = 123456789
            done = False
            def poll(self):
                return 130 if self.done else None
            def wait(self, timeout=None):
                self.done = True
                return 130
        process = Process(); signals = []
        def group(_):
            return not signals
        def interrupt():
            raise KeyboardInterrupt()
        with patch.object(controller.subprocess, 'Popen', lambda *args, **kw: process), patch.object(controller, 'capacity', interrupt), patch.object(controller, 'owned_group_live', group), patch.object(controller.os, 'killpg', lambda pid, sig: signals.append(sig)):
            with self.assertRaises(KeyboardInterrupt):
                controller.guarded_build(['compose', 'build', 'app'])
        self.assertEqual(signals, [controller.signal.SIGINT])
        self.assertTrue(process.done)


class PostSuccessReclaimTests(unittest.TestCase):
    def test_native_build_targets_address_kernels_without_retagging_supervisors(self):
        for runtime in ['python', 'rust', 'julia']:
            self.assertEqual(controller.selected_build(['compose', 'build', 'kernel-' + runtime]), 'kernel-' + runtime)
            self.assertEqual(controller.TARGETS['kernel-' + runtime], 'idp-pilot-worker-' + runtime)
            with self.assertRaises(RuntimeError):
                controller.selected_build(['compose', 'build', 'worker-' + runtime])

    def run_mocked_build(self, code):
        with TemporaryDirectory() as directory:
            base = Path(directory); base.chmod(0o700)
            baseline = base / 'baseline'; baseline.write_text('{}\n')
            seed = base / 'seed'; seed.write_bytes(b'PURE UNIT FIXTURE; NO EXECUTION'); seed.chmod(0o400)
            statefile = base / 'state.json'; head = controller.COMMIT + '0' * 33
            settings = {key: None for key in controller.INPUTS}
            settings.update({'tenantId': None, 'projectionId': 'current', 'npmRegistry': 'https://registry.npmjs.org/', 'npmReplaceRegistryHost': 'never'})
            initial = {'sourceCommit': head, 'release': controller.RELEASE, 'cacheBaselineSha256': hashlib.sha256(baseline.read_bytes()).hexdigest(), 'seedBuildLogSha256': hashlib.sha256(seed.read_bytes()).hexdigest(), 'buildSettings': settings, 'completed': {}}
            statefile.write_text(json.dumps(initial)); calls = []; events = []
            def git(args, **_): return head + '\n' if 'rev-parse' in args else ''
            with patch.object(controller, 'ROOT', Path.cwd()), patch.object(controller, 'DIRECTORY', base), patch.object(controller, 'STATE', statefile), patch.object(controller, 'SEED', seed), patch.object(controller, 'BASELINE', baseline), patch.object(controller, 'capacity', lambda: 9_000_000_000), patch.object(controller, 'prune_owned', lambda n: calls.append(n)), patch.object(controller, 'guarded_build', lambda _: code), patch.object(controller, 'event', events.append), patch.object(controller, 'docker', lambda *args: json.dumps([{'Id': 'sha256:' + 'a' * 64, 'Os': 'linux', 'Architecture': 'amd64'}])), patch.object(controller.subprocess, 'check_output', git), patch.dict(os.environ, {'PILOT_RELEASE': controller.RELEASE, 'PILOT_BUILD_SOURCE_COMMIT': head}, clear=True):
                result = controller.main(['compose', 'build', 'kernel-julia'])
            return result, calls, json.loads(statefile.read_text()), events

    def test_success_reclaims_all_eligible_new_cache_without_lowering_reserve(self):
        code, calls, state, events = self.run_mocked_build(0)
        self.assertEqual(code, 0)
        self.assertEqual(calls, [4_500_000_000, 12_000_000_000])
        self.assertEqual(controller.FLOOR, 2_000_000_000)
        self.assertEqual(state['completed']['kernel-julia']['imageId'], 'sha256:' + 'a' * 64)
        self.assertEqual(events[-1]['operation'], 'actual-build-completed')

    def test_failed_build_keeps_prior_cleanup_target_and_never_checkpoints_success(self):
        code, calls, state, events = self.run_mocked_build(75)
        self.assertEqual(code, 75)
        self.assertEqual(calls, [4_500_000_000, 4_500_000_000])
        self.assertEqual(state['completed'], {})
        self.assertFalse(any(e['operation'] == 'actual-build-completed' for e in events))

if __name__ == '__main__':
    unittest.main()
