import importlib.util
import io
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('bounded_copy', Path(__file__).with_name('bounded-image-copy.py'))
copy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(copy)


class CopyBoundsTests(unittest.TestCase):
    def test_sparse_logical_gigabytes_are_refused_before_extraction(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            candidate = root / 'candidate'
            with candidate.open('wb') as output:
                output.truncate(5 * 1024 ** 3)
            archive = root / 'sparse.tar'
            subprocess.run(['tar', '--sparse', '-cf', str(archive), '-C', str(root), 'candidate'], check=True)
            self.assertLess(archive.stat().st_size, 1024 * 1024)
            workspace = root / 'owned'
            workspace.mkdir()
            with self.assertRaisesRegex(ValueError, 'sparse|expanded'):
                copy.extract(archive, workspace / 'refused', 1024 * 1024, workspace)
            self.assertEqual(list(workspace.iterdir()), [])

    def test_traversal_links_special_duplicate_and_expanded_size_are_refused(self):
        for kind in ['traversal', 'symlink', 'hardlink', 'fifo', 'duplicate', 'large']:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                archive = root / 'candidate.tar'
                with tarfile.open(archive, 'w') as bundle:
                    entry = tarfile.TarInfo('../outside' if kind == 'traversal' else 'root/file')
                    if kind == 'symlink':
                        entry.type = tarfile.SYMTYPE
                        entry.linkname = '/etc/passwd'
                    elif kind == 'hardlink':
                        entry.type = tarfile.LNKTYPE
                        entry.linkname = '../../outside'
                    elif kind == 'fifo':
                        entry.type = tarfile.FIFOTYPE
                    else:
                        entry.size = 2048 if kind == 'large' else 1
                    bundle.addfile(entry, io.BytesIO(b'x' * entry.size) if entry.isfile() else None)
                    if kind == 'duplicate':
                        bundle.addfile(entry, io.BytesIO(b'x'))
                workspace = root / 'owned'
                workspace.mkdir()
                with self.assertRaises(ValueError):
                    copy.extract(archive, workspace / 'refused', 1024, workspace)
                self.assertEqual(list(workspace.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
