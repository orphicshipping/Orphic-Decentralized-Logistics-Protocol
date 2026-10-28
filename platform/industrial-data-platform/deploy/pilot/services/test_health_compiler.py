import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('compiler', Path(__file__).with_name('ensure-health-compiler.py'))
compiler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compiler)


class CompilerContextTests(unittest.TestCase):
    def test_exact_closure_refuses_changed_extra_and_linked_packages(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package = root / 'gcc-1-r0.apk'
            package.write_bytes(b'authenticated bytes')
            profile = {'packages': [{'name': package.name, 'bytes': package.stat().st_size, 'sha256': hashlib.sha256(package.read_bytes()).hexdigest()}]}
            self.assertEqual(compiler.verify(root, profile)['packages'], 1)
            package.write_bytes(b'changed bytes')
            with self.assertRaisesRegex(ValueError, 'differs'):
                compiler.verify(root, profile)
            package.write_bytes(b'authenticated bytes')
            extra = root / 'extra.apk'
            extra.write_bytes(b'extra')
            with self.assertRaisesRegex(ValueError, 'extra'):
                compiler.verify(root, profile)
            extra.unlink()
            package.unlink()
            package.symlink_to('/etc/passwd')
            with self.assertRaisesRegex(ValueError, 'differs'):
                compiler.verify(root, profile)


if __name__ == '__main__':
    unittest.main()
