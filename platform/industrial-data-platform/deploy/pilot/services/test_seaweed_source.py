import hashlib
import importlib.util
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('seaweed_source', Path(__file__).with_name('ensure-seaweed-source.py'))
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


class SeaweedSourceTests(unittest.TestCase):
    def test_parent_paths_links_and_changed_archive_are_not_source(self):
        for name in ['../outside', '/absolute', 'dir/../x', 'bad\\name', 'bad\nname']:
            self.assertFalse(source.safe(name))
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / 'wrong.tar.gz'
            archive.write_bytes(b'unqualified source')
            with self.assertRaisesRegex(ValueError, 'pinned upstream'):
                source.extract(archive, Path(directory) / 'never-extracted')
            self.assertFalse((Path(directory) / 'never-extracted').exists())

    def test_only_explicit_authenticated_replacement_survives_and_census_refuses_extras(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            retained = root / 'retained'
            retained.mkdir()
            original = b'original source\r\n'
            replacement = b'retained replacement\r\n'
            (retained / 'replacement').write_bytes(replacement)
            (retained / 'patch').write_bytes(b'explicit reviewed patch')
            records = {'files': [{'path': 'main.go', 'bytes': len(original), 'sha256': hashlib.sha256(original).hexdigest()}]}
            (retained / 'upstream-files.json').write_text(json.dumps(records))
            profile = {'sourceArchiveBytes': 0, 'sourceArchiveSha256': '', 'archivePrefix': 'upstream', 'upstreamFileCount': 1, 'upstreamFileManifestSha256': hashlib.sha256((retained / 'upstream-files.json').read_bytes()).hexdigest(), 'patchPath': 'patch', 'patchSha256': hashlib.sha256((retained / 'patch').read_bytes()).hexdigest(), 'version': 'internal', 'patches': [{'path': 'main.go', 'beforeSha256': hashlib.sha256(original).hexdigest(), 'afterSha256': hashlib.sha256(replacement).hexdigest(), 'retainedPath': 'replacement'}]}
            original_file = root / 'main.go'
            original_file.write_bytes(original)
            archive = root / 'archive.tar.gz'
            with tarfile.open(archive, 'w:gz') as bundle:
                bundle.add(original_file, arcname='upstream/main.go')
            profile['sourceArchiveBytes'] = archive.stat().st_size
            profile['sourceArchiveSha256'] = hashlib.sha256(archive.read_bytes()).hexdigest()
            (retained / 'source.json').write_text(json.dumps(profile))
            target = root / 'source'
            with patch.object(source, 'ROOT', retained), patch.object(source, 'PROFILE', retained / 'source.json'):
                self.assertEqual(source.extract(archive, target)['files'], 1)
                self.assertEqual((target / 'main.go').read_bytes(), replacement)
                (target / 'extra.go').write_text('unreviewed source')
                with self.assertRaisesRegex(ValueError, 'extra'):
                    source.verify_context(target)
                (target / 'extra.go').unlink()
                (target / 'main.go').unlink()
                (target / 'main.go').symlink_to('/etc/passwd')
                with self.assertRaisesRegex(ValueError, 'link'):
                    source.verify_context(target)


if __name__ == '__main__':
    unittest.main()
