import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('seaweed_build', Path(__file__).with_name('ensure-seaweed-build.py'))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class ArtifactCustodyTests(unittest.TestCase):
    def test_exact_qualified_artifact_refuses_mutation_links_and_extra_payloads(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            retained = directory / 'retained'
            retained.mkdir()
            context = directory / 'context'
            (context / 'bin').mkdir(parents=True)
            binary = context / 'bin/weed'
            binary.write_bytes(b'qualified artifact fixture')
            checksum = hashlib.sha256(binary.read_bytes()).hexdigest()
            census = {'files': [{'path': 'bin/weed', 'bytes': binary.stat().st_size, 'sha256': checksum}]}
            (retained / 'build-files.json').write_text(json.dumps(census))
            profile = {'artifactFileManifestSha256': hashlib.sha256((retained / 'build-files.json').read_bytes()).hexdigest(), 'binarySha256': checksum, 'version': 'internal-test', 'sourceManifestSha256': '1' * 64, 'patchSha256': '2' * 64, 'buildMethod': 'verified-official-host-go-sdk'}
            (retained / 'build.json').write_text(json.dumps(profile))
            with patch.object(build, 'SOURCE', retained):
                self.assertEqual(build.verify_context(context)['binarySha256'], checksum)
                binary.write_bytes(b'substitute')
                with self.assertRaisesRegex(ValueError, 'differs'):
                    build.verify_context(context)
                binary.write_bytes(b'qualified artifact fixture')
                extra = context / 'unreviewed-tool'
                extra.write_text('extra executable')
                with self.assertRaisesRegex(ValueError, 'extra'):
                    build.verify_context(context)
                extra.unlink()
                binary.unlink()
                binary.symlink_to('/etc/passwd')
                with self.assertRaisesRegex(ValueError, 'link'):
                    build.verify_context(context)


if __name__ == '__main__':
    unittest.main()
