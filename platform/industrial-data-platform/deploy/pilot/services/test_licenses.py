import base64
import hashlib
import importlib.util
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location("licenses", Path(__file__).with_name("collect-go-licenses.py"))
licenses = importlib.util.module_from_spec(spec)
spec.loader.exec_module(licenses)


class LicenseTests(unittest.TestCase):
    def test_upstream_dual_license_names_are_retained_without_guessing(self):
        self.assertTrue(licenses.is_notice("LICENSE_APACHE"))
        self.assertTrue(licenses.is_notice("nested/LICENSE_MIT"))
        self.assertTrue(licenses.is_notice("COPYING_LESSER"))
        self.assertFalse(licenses.is_notice("license.go"))

    def archive(self, directory, files):
        target = Path(directory) / "module.zip"
        with zipfile.ZipFile(target, "w") as bundle:
            for name, data in files:
                bundle.writestr("example.com/m@v1.0.0/" + name, data)
        # Independent direct expression for the published Go h1 archive format.
        text = "".join(hashlib.sha256(data).hexdigest() + "  example.com/m@v1.0.0/" + name + "\n" for name, data in sorted(files))
        checksum = "h1:" + base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()
        return target, checksum

    def test_authenticated_notice_bytes_survive_without_implementation_code(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, checksum = self.archive(directory, [("LICENSE", b"Exact license\r\n"), ("nested/NOTICE.txt", b"Notice bytes\n"), ("main.go", b"package implementation")])
            notices = licenses.inspect_zip(archive, "example.com/m", "v1.0.0", checksum)
            self.assertEqual([(name, data) for name, data, _ in notices], [("LICENSE", b"Exact license\r\n"), ("nested/NOTICE.txt", b"Notice bytes\n")])
            with self.assertRaisesRegex(ValueError, "h1 checksum"):
                licenses.inspect_zip(archive, "example.com/m", "v1.0.0", "h1:" + "0" * 44)

    def test_missing_license_fails_without_inventing_content(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, checksum = self.archive(directory, [("main.go", b"package implementation")])
            with self.assertRaisesRegex(ValueError, "No upstream license"):
                licenses.inspect_zip(archive, "example.com/m", "v1.0.0", checksum)

    def test_retention_resumes_exact_readonly_notices_and_refuses_drift(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, checksum = self.archive(directory, [("LICENSE", b"Exact notice\r\n")])
            destination = Path(directory) / "notices"
            entry = {"Path": "example.com/m", "Version": "v1.0.0", "Sum": checksum}
            with patch.object(licenses, "module_zip", return_value=archive):
                original = licenses.retain_module(entry, destination, "unused")
                self.assertEqual(licenses.retain_module(entry, destination, "unused"), original)
                target = destination / original["notices"][0]["path"]
                target.chmod(0o644)
                target.write_bytes(b"changed bytes")
                with self.assertRaisesRegex(ValueError, "differs"):
                    licenses.retain_module(entry, destination, "unused")

    def test_transport_failure_never_deletes_another_callers_partial(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory) / "example.com/m/@v"
            parent.mkdir(parents=True)
            existing = parent / "v1.0.0.partial"
            existing.write_bytes(b"another active caller")
            with patch.object(licenses.urllib.request, "urlopen", side_effect=OSError("bounded fixture transport failure")):
                with self.assertRaises(OSError):
                    licenses.module_zip("example.com/m", "v1.0.0", directory)
            self.assertEqual(existing.read_bytes(), b"another active caller")
            self.assertEqual(sorted(p.name for p in parent.iterdir()), ["v1.0.0.partial"])

    def test_module_prefix_traversal_and_links_are_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            archive, checksum = self.archive(directory, [("../outside", b"bad"), ("LICENSE", b"license")])
            with self.assertRaisesRegex(ValueError, "unsafe path"):
                licenses.inspect_zip(archive, "example.com/m", "v1.0.0", checksum)
            archive, checksum = self.archive(directory, [("LICENSE", b"license")])
            with self.assertRaisesRegex(ValueError, "prefix"):
                licenses.inspect_zip(archive, "other.invalid/m", "v1.0.0", checksum)
            with zipfile.ZipFile(archive, "a") as bundle:
                link = zipfile.ZipInfo("example.com/m@v1.0.0/link")
                link.create_system = 3
                link.external_attr = (stat.S_IFLNK | 0o777) << 16
                bundle.writestr(link, "/etc/passwd")
            with self.assertRaisesRegex(ValueError, "link or special"):
                licenses.inspect_zip(archive, "example.com/m", "v1.0.0", checksum)


if __name__ == "__main__":
    unittest.main()
