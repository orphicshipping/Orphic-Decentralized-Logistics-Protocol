import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('gateway_build', ROOT / 'ensure-gateway-build.py')
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class GatewayBuildCustody(unittest.TestCase):
    def test_retained_source_and_tooling_match_qualified_profile(self):
        self.assertEqual(build.verify_source()['version'], 'v7.15.5-orphic.2')

    def test_paths_refuse_escape_and_control_characters(self):
        for name in ['../secret', '/secret', 'nested/../../secret', 'a/../b', 'a\\b', 'a\nb']:
            self.assertFalse(build.safe(name), name)
        self.assertTrue(build.safe('share/licenses/oauth2-proxy/LICENSE'))

    def test_artifacts_reject_changed_missing_extra_and_symlinked_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            artifact = root / 'payload'
            artifact.mkdir()
            file = artifact / 'file'
            file.write_text('exact bytes')
            (root / 'build-files.json').write_text(json.dumps({'files': [{'path': 'file', 'bytes': file.stat().st_size, 'sha256': build.digest(file)}]}))
            old_root, old_verify = build.ROOT, build.verify_source
            build.ROOT = root
            build.verify_source = lambda: {'version': 'test', 'binarySha256': 'test', 'sourceManifestSha256': 'test', 'buildMethod': 'test', 'artifactFileManifestSha256': build.digest(root / 'build-files.json')}
            try:
                self.assertEqual(build.verify_context(artifact)['version'], 'test')
                file.write_text('changed')
                with self.assertRaisesRegex(ValueError, 'bytes differ'):
                    build.verify_context(artifact)
                file.unlink()
                with self.assertRaisesRegex(ValueError, 'missing or extra'):
                    build.verify_context(artifact)
                file.write_text('exact bytes')
                (artifact / 'extra').write_text('extra')
                with self.assertRaisesRegex(ValueError, 'missing or extra'):
                    build.verify_context(artifact)
                (artifact / 'extra').unlink()
                outside = root / 'outside'
                outside.write_text('exact bytes')
                file.unlink()
                file.symlink_to(outside)
                with self.assertRaisesRegex(ValueError, 'symlink'):
                    build.verify_context(artifact)
            finally:
                build.ROOT, build.verify_source = old_root, old_verify


if __name__ == '__main__':
    unittest.main()
