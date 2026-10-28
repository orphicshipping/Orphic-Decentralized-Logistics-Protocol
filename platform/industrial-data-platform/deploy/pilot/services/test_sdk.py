import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("ensure_sdk", Path(__file__).with_name("ensure-go-sdk.py"))
sdk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sdk)


class SDKTests(unittest.TestCase):
    def fixture(self, directory, extra=None):
        archive = Path(directory) / "sdk.tar.gz"
        with tarfile.open(archive, "w:gz") as bundle:
            root = tarfile.TarInfo("go")
            root.type = tarfile.DIRTYPE
            bundle.addfile(root)
            info = tarfile.TarInfo("go/bin/go")
            info.mode = 0o755
            payload = b"fixed compiler bytes\n"
            info.size = len(payload)
            bundle.addfile(info, io.BytesIO(payload))
            if extra:
                bundle.addfile(extra)
        manifest = hashlib.sha256(payload).hexdigest() + "  bin/go\n"
        return archive, sdk.digest_file(archive), hashlib.sha256(manifest.encode()).hexdigest()

    def test_exact_sdk_bytes_permissions_and_complete_cache_custody(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, checksum, manifest = self.fixture(directory)
            target = Path(directory) / "context"
            sdk.extract_verified(archive, target, checksum, manifest, 1)
            self.assertEqual((target / "bin/go").read_bytes(), b"fixed compiler bytes\n")
            self.assertEqual((target / "bin/go").stat().st_mode & 0o777, 0o555)
            self.assertEqual(sdk.verify_context(target, manifest, 1)["fileCount"], 1)
            (target / "unrecorded.go").write_text("untrusted code")
            with self.assertRaisesRegex(ValueError, "unrecorded"):
                sdk.verify_context(target, manifest, 1)
            (target / "unrecorded.go").unlink()
            (target / "bin/go").chmod(0o644)
            (target / "bin/go").write_bytes(b"changed compiler bytes\n")
            with self.assertRaisesRegex(ValueError, "differs"):
                sdk.verify_context(target, manifest, 1)

    def test_wrong_archive_never_extracts(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, _, manifest = self.fixture(directory)
            target = Path(directory) / "context"
            with self.assertRaisesRegex(ValueError, "checksum"):
                sdk.extract_verified(archive, target, "0" * 64, manifest, 1)
            self.assertFalse(target.exists())

    def test_links_and_traversal_are_refused_before_they_escape(self):
        for name, kind in [("go/../outside", tarfile.REGTYPE), ("go/link", tarfile.SYMTYPE), ("go/hard", tarfile.LNKTYPE)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                info = tarfile.TarInfo(name)
                info.type, info.linkname = kind, "/etc/passwd"
                archive, checksum, manifest = self.fixture(directory, info)
                target = Path(directory) / "context"
                with self.assertRaises(ValueError):
                    sdk.extract_verified(archive, target, checksum, manifest, 1)
                self.assertFalse(target.exists())
                self.assertFalse((Path(directory) / "outside").exists())


if __name__ == "__main__":
    unittest.main()
