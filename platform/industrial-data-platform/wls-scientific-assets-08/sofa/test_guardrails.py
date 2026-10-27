#!/usr/bin/env python3
"""Offline refusal-path tests; positive real build is build_and_check.py."""
import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
import build_and_check as builder


class Guardrails(unittest.TestCase):
    def test_wrong_hash_refuses_before_output(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / 'wrong.tar.gz'
            archive.write_bytes(b'not the pinned source')
            before = set(root.iterdir())
            result = subprocess.run([sys.executable, str(builder.HERE / 'build_and_check.py'),
                                     '--archive', str(archive), '--output-parent', str(root)],
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 2)
            self.assertIn('SHA-256 mismatch', result.stderr)
            self.assertEqual(before, set(root.iterdir()))

    def test_unsafe_members_refused_before_writes(self):
        for name, kind in [('../escape', tarfile.REGTYPE),
                           ('/absolute', tarfile.REGTYPE),
                           ('folder/link', tarfile.SYMTYPE),
                           ('folder/hardlink', tarfile.LNKTYPE),
                           ('folder/device', tarfile.CHRTYPE),
                           ('C:/drive', tarfile.REGTYPE),
                           ('folder\\escape', tarfile.REGTYPE)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                buffer = io.BytesIO()
                with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
                    good = tarfile.TarInfo('good')
                    archive.addfile(good, io.BytesIO(b''))
                    bad = tarfile.TarInfo(name)
                    bad.type = kind
                    bad.linkname = '../../outside'
                    archive.addfile(bad, io.BytesIO(b''))
                with self.assertRaises(ValueError):
                    builder.extract_safe(buffer.getvalue(), root)
                self.assertEqual(list(root.iterdir()), [])

    def test_regular_file_extracts(self):
        with tempfile.TemporaryDirectory() as temp:
            buffer = io.BytesIO()
            with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
                member = tarfile.TarInfo('folder/value.txt')
                member.size = 2
                archive.addfile(member, io.BytesIO(b'ok'))
            builder.extract_safe(buffer.getvalue(), Path(temp))
            self.assertEqual((Path(temp) / 'folder/value.txt').read_bytes(), b'ok')


if __name__ == '__main__':
    unittest.main(verbosity=2)
