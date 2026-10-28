import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/prepare-pilot-python-runtime.py"
SPEC = importlib.util.spec_from_file_location("prepare_pilot_python_runtime", SCRIPT)
bundle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bundle)


def completed(stdout="", code=0, stderr=""):
    return subprocess.CompletedProcess([], code, stdout, stderr)


def status(name="libexample1", version="1.2-3", arch="amd64"):
    return f"Package: {name}\nStatus: install ok installed\nArchitecture: {arch}\nVersion: {version}\nDescription: fixture package\n"


class Fixture:
    def __init__(self, parent):
        self.source = parent / "source"
        self.base = parent / "base"
        self.output = parent / "output"
        self.source.mkdir()
        self.base.mkdir()
        self.prefix = self.source / "usr/local"
        self.stdlib = self.prefix / "lib/python3.12"
        self.site = self.stdlib / "site-packages"
        self.site.mkdir(parents=True)
        self.write_source("/usr/local/bin/node", b"\x7fELFnode-source")
        self.write_source("/usr/local/bin/python3.12", b"\x7fELFpython-source")
        (self.prefix / "bin/node").chmod(0o700)
        (self.prefix / "bin/python3.12").chmod(0o700)
        (self.prefix / "bin/python3").symlink_to("python3.12")
        (self.prefix / "bin/python").symlink_to("python3")
        self.write_source("/usr/local/lib/libpython3.12.so.1.0", b"\x7fELFlibpython-source")
        (self.prefix / "lib/libpython3.12.so").symlink_to("libpython3.12.so.1.0")
        self.write_source("/usr/local/lib/python3.12/json/__init__.py", b"JSON_SOURCE = True\n")
        self.write_source("/usr/local/lib/python3.12/lib-dynload/_datetime.fixture.so", b"\x7fELFdatetime-source")
        self.write_source("/usr/local/lib/python3.12/site-packages/pydantic_core/_core.fixture.so", b"\x7fELFpydantic-source")
        for name in bundle.SITE_CONTENTS:
            if name.endswith(".py"):
                self.write_source("/usr/local/lib/python3.12/site-packages/" + name, b"TYPING = True\n")
            else:
                self.write_source("/usr/local/lib/python3.12/site-packages/" + name + "/__init__.py", b"PACKAGE = True\n")
        for name in bundle.DISTRIBUTIONS:
            directory = self.site / (name.replace("-", "_") + "-1.0.dist-info")
            directory.mkdir()
            (directory / "METADATA").write_text("Metadata-Version: 2.4\nName: " + name + "\nVersion: 1.0\n")
        inventory = self.base / "var/lib/dpkg/status.d"
        inventory.mkdir(parents=True)
        (inventory / "libc6").write_text(status("libc6", "2.41-1"))
        (inventory / "libc6.md5sums").write_text("ignored package checksum sidecar\n")
        self.base_library = self.base / "usr/lib/x86_64-linux-gnu/libc.so.6"
        self.base_library.parent.mkdir(parents=True)
        self.base_library.write_bytes(b"qualified-base-libc-bytes")
        (self.base / "lib").symlink_to("/usr/lib")
        self.source_library = self.write_source("/usr/lib/x86_64-linux-gnu/libc.so.6", b"\x7fELFdifferent-builder-libc-bytes")
        (self.source / "lib").symlink_to("/usr/lib")
        self.extra = self.write_source("/usr/lib/x86_64-linux-gnu/libexample.so.1.2", b"\x7fELFextra-shared-library")
        (self.extra.parent / "libexample.so.1").symlink_to("libexample.so.1.2")
        self.copyright = self.write_source("/usr/share/doc/libexample1/copyright", b"Upstream example library copyright\nLicense: preserved verbatim\n")
        self.metadata = status()
        self.owner = "libexample1:amd64"
        self.dependencies = "/lib/x86_64-linux-gnu/libexample.so.1"
        self.calls = []

    def write_source(self, path, data):
        file = self.source / path.lstrip("/")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        file.chmod(0o600)
        return file

    def command(self, args):
        self.calls.append(args)
        if args[0] == "ldd":
            if Path(args[1]).name.startswith("_tkinter."):
                return completed("linux-vdso.so.1 (0xabcd)\nlibtk8.6.so => not found\nlibtcl8.6.so => not found\nlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x1234)\n")
            if args[1] == str(self.extra):
                return completed("libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x1234)\n")
            if args[1] == str(self.prefix / "bin/python3.12"):
                return completed("libpython3.12.so.1.0 => /usr/local/bin/../lib/libpython3.12.so.1.0 (0xabcd)\nlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x5678)\n")
            return completed("linux-vdso.so.1 (0xabcd)\nlibexample.so.1 => " + self.dependencies + " (0x1234)\nlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x5678)\n")
        if args[:2] == ["dpkg-query", "--search"]:
            if self.owner is None:
                return completed(code=1)
            return completed(self.owner + ": " + args[2] + "\n")
        if args[:2] == ["dpkg-query", "--status"]:
            return completed(self.metadata)
        raise AssertionError("Unexpected command: " + repr(args))

    def assemble(self):
        return bundle.assemble_runtime(self.base, self.output, source_root=self.source,
                                       command=self.command, multiarch="x86_64-linux-gnu")


class RuntimeBundleTests(unittest.TestCase):
    def test_rooted_links_remain_inside_selected_root_and_missing_paths_keep_base_usrmerge(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "usr/lib").mkdir(parents=True)
            (root / "usr/lib/existing").write_bytes(b"base")
            (root / "lib").symlink_to("/usr/lib")
            (root / "relative").symlink_to("lib/existing")
            self.assertEqual(bundle.rooted_path(root, "/relative"), root / "usr/lib/existing")
            self.assertEqual(bundle.rooted_path(root, "/lib/new.so", missing_ok=True), root / "usr/lib/new.so")
            (root / "escape").symlink_to("../../outside")
            with self.assertRaisesRegex(bundle.BundleError, "escape"):
                bundle.rooted_path(root, "/escape", missing_ok=True)
            (root / "cycle").symlink_to("cycle")
            with self.assertRaisesRegex(bundle.BundleError, "cycle"):
                bundle.rooted_path(root, "/cycle")

    def test_dependency_inspection_accepts_real_loader_shapes_and_refuses_ambiguous_or_missing_paths(self):
        self.assertEqual(bundle.parse_ldd(completed("linux-vdso.so.1 (0xabcd)\nlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x1234)\n/lib64/ld-linux-x86-64.so.2 (0x4567)\n")), ["/lib/x86_64-linux-gnu/libc.so.6", "/lib64/ld-linux-x86-64.so.2"])
        self.assertEqual(bundle.parse_ldd(completed("statically linked\n")), [])
        self.assertEqual(bundle.parse_ldd(completed("libpython3.12.so.1.0 => /usr/local/lib/libpython3.12.so.1.0 (0x1234)\n")), ["/usr/local/lib/libpython3.12.so.1.0"])
        for result in [completed("libbad.so => not found\n"), completed(""), completed("/tmp/unreviewed.so (0x123)"), completed("/lib/../tmp/escape.so (0x123)"), completed("unexpected diagnostic"), completed("statically linked", 1), completed("statically linked", 0, "loader error")]:
            with self.subTest(result=result):
                with self.assertRaises(bundle.BundleError):
                    bundle.parse_ldd(result)

    def test_actual_cpython_origin_path_remains_unmodified_until_rooted_resolution(self):
        actual_shape = "\tlinux-vdso.so.1 (0x00007f3c178fc000)\n\tlibpython3.12.so.1.0 => /usr/local/bin/../lib/libpython3.12.so.1.0 (0x00007f3c1729a000)\n\tlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x00007f3c170a4000)\n\tlibm.so.6 => /lib/x86_64-linux-gnu/libm.so.6 (0x00007f3c16fb4000)\n\t/lib64/ld-linux-x86-64.so.2 (0x00007f3c178fe000)\n"
        self.assertIn("/usr/local/bin/../lib/libpython3.12.so.1.0", bundle.parse_ldd(completed(actual_shape)))
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            fixture.assemble()
            manifest = json.loads((fixture.output / "usr/local/share/orphic/python-runtime.json").read_text())
            self.assertEqual([row["package"] for row in manifest["supplementedPackages"]], ["libexample1"])
            self.assertEqual((fixture.output / "usr/local/lib/libpython3.12.so.1.0").read_bytes(), b"\x7fELFlibpython-source")

    def test_unused_gui_and_curses_code_is_omitted_instead_of_accepting_missing_dependencies(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            paths = ["/usr/local/lib/python3.12/lib-dynload/_tkinter.fixture.so",
                     "/usr/local/lib/python3.12/tkinter/__init__.py",
                     "/usr/local/lib/python3.12/curses/__init__.py"]
            for path in paths:
                fixture.write_source(path, b"\x7fELFunused-interactive-component")
            fixture.assemble()
            for path in paths:
                self.assertFalse((fixture.output / path.lstrip("/")).exists())
            self.assertFalse(any(Path(call[1]).name.startswith("_tkinter.") for call in fixture.calls if call[0] == "ldd"))

    def test_bundle_retains_exact_provider_bytes_missing_library_inventory_and_readable_modes(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            unwanted = [
                "/usr/local/bin/pip3", "/usr/local/lib/node_modules/npm/index.js", "/usr/local/include/python3.12/Python.h",
                "/usr/local/lib/python3.12/ensurepip/__init__.py", "/usr/local/lib/python3.12/test/test_json.py",
                "/usr/local/lib/python3.12/lib-dynload/readline.fixture.so", "/usr/local/lib/python3.12/lib-dynload/_curses.fixture.so",
                "/usr/local/lib/python3.12/lib-dynload/_uuid.fixture.so", "/usr/local/lib/python3.12/__pycache__/json.pyc",
            ]
            for file in unwanted:
                fixture.write_source(file, b"not-a-fixed-provider-dependency")
            fixture.write_source("/usr/local/lib/python3.12/site-packages/pip/__init__.py", b"installer")
            fixture.write_source("/usr/local/lib/python3.12/site-packages/pip-25.dist-info/METADATA", b"Name: pip\nVersion: 25\n")
            original_base = fixture.base_library.read_bytes()
            result = fixture.assemble()
            self.assertEqual(result["result"], "passed")
            self.assertEqual(result["extraLibraries"], 1)
            self.assertEqual(result["supplementedPackages"], 1)
            for file in unwanted:
                self.assertFalse((fixture.output / file.lstrip("/")).exists(), file)
            self.assertFalse((fixture.output / "usr/local/lib/python3.12/site-packages/pip").exists())
            self.assertEqual((fixture.output / "usr/local/bin/node").read_bytes(), b"\x7fELFnode-source")
            self.assertEqual((fixture.output / "usr/local/lib/python3.12/site-packages/pydantic_core/_core.fixture.so").read_bytes(), b"\x7fELFpydantic-source")
            self.assertEqual((fixture.output / "usr/lib/x86_64-linux-gnu/libexample.so.1").read_bytes(), fixture.extra.read_bytes())
            self.assertEqual((fixture.output / "var/lib/dpkg/status.d/orphic-python-libexample1_amd64").read_text(), fixture.metadata)
            self.assertEqual((fixture.output / "usr/local/share/licenses/python-system/libexample1/copyright").read_bytes(), fixture.copyright.read_bytes())
            self.assertFalse((fixture.output / "usr/lib/x86_64-linux-gnu/libc.so.6").exists())
            self.assertEqual(fixture.base_library.read_bytes(), original_base)
            alias = "/usr/lib/x86_64-linux-gnu/libpython3.12.so.1.0"
            self.assertEqual(bundle.rooted_path(fixture.output, alias).read_bytes(), b"\x7fELFlibpython-source")
            manifest = json.loads((fixture.output / "usr/local/share/orphic/python-runtime.json").read_text())
            self.assertEqual(manifest["declaredDistributions"], sorted(bundle.DISTRIBUTIONS))
            library = next(row for row in manifest["libraryDependencies"] if row.get("package") == fixture.owner)
            self.assertEqual(library["sha256"], hashlib.sha256(fixture.extra.read_bytes()).hexdigest())
            self.assertEqual(manifest["supplementedPackages"][0]["metadataSha256"], hashlib.sha256(fixture.metadata.encode()).hexdigest())
            self.assertEqual(manifest["supplementedPackages"][0]["copyrightSourcePath"], "/usr/share/doc/libexample1/copyright")
            self.assertEqual(manifest["supplementedPackages"][0]["copyrightSha256"], hashlib.sha256(fixture.copyright.read_bytes()).hexdigest())
            for file in fixture.output.rglob("*"):
                if not file.is_symlink():
                    self.assertEqual(stat.S_IMODE(file.stat().st_mode) & 0o044, 0o044, str(file))
                    if file.is_dir():
                        self.assertEqual(stat.S_IMODE(file.stat().st_mode) & 0o111, 0o111)

    def test_package_version_conflicts_fail_without_publishing_a_partial_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            (fixture.base / "var/lib/dpkg/status.d/libexample1").write_text(status(version="0.9-1"))
            with self.assertRaisesRegex(bundle.BundleError, "conflicts"):
                fixture.assemble()
            self.assertFalse(fixture.output.exists())
            self.assertEqual(list(Path(directory).glob(".python-runtime-*")), [])

    def test_copyright_nested_relative_documentation_links_preserve_actual_source_and_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            original = fixture.copyright.read_bytes()
            shared = fixture.write_source("/usr/share/doc/libexample-common/notes/copyright", original)
            fixture.copyright.unlink()
            fixture.copyright.parent.rmdir()
            fixture.copyright.parent.symlink_to("libexample-common", target_is_directory=True)
            (shared.parent.parent / "copyright").symlink_to("notes/copyright")
            fixture.assemble()
            manifest = json.loads((fixture.output / "usr/local/share/orphic/python-runtime.json").read_text())
            entry = manifest["supplementedPackages"][0]
            self.assertEqual(entry["copyrightSourcePath"], "/usr/share/doc/libexample-common/notes/copyright")
            self.assertEqual((fixture.output / entry["copyrightRuntimePath"].lstrip("/")).read_bytes(), original)

    def test_missing_or_escaping_package_copyright_prevents_bundle_publication(self):
        for kind in ["missing", "escaping-link"]:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                fixture = Fixture(Path(directory))
                fixture.copyright.unlink()
                if kind == "escaping-link":
                    fixture.write_source("/etc/not-a-library-notice", b"sensitive fixture data")
                    fixture.copyright.symlink_to("/etc/not-a-library-notice")
                with self.assertRaises(bundle.BundleError):
                    fixture.assemble()
                self.assertFalse(fixture.output.exists())
                self.assertEqual(list(Path(directory).glob(".python-runtime-*")), [])

    def test_copied_libraries_without_owner_or_installed_inventory_are_refused(self):
        for kind in ["unowned", "wrong-owner", "uninstalled"]:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                fixture = Fixture(Path(directory))
                if kind == "unowned":
                    fixture.owner = None
                elif kind == "wrong-owner":
                    fixture.metadata = status(name="different-package")
                else:
                    fixture.metadata = fixture.metadata.replace("install ok installed", "deinstall ok config-files")
                with self.assertRaises(bundle.BundleError):
                    fixture.assemble()
                self.assertFalse(fixture.output.exists())

    def test_source_symlink_outside_provider_prefix_cannot_copy_a_secret(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            secret = fixture.write_source("/etc/not-a-runtime-source", b"sensitive-fixture")
            (fixture.site / "pydantic/escape.py").symlink_to("/etc/not-a-runtime-source")
            with self.assertRaisesRegex(bundle.BundleError, "trusted prefix"):
                fixture.assemble()
            self.assertFalse(fixture.output.exists())
            self.assertEqual(secret.read_bytes(), b"sensitive-fixture")

    def test_library_symlinks_cannot_relabel_files_outside_library_roots(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Fixture(Path(directory))
            fixture.write_source("/etc/secret", b"\x7fELFnot-a-library-source")
            (fixture.extra.parent / "libexample.so.1").unlink()
            (fixture.extra.parent / "libexample.so.1").symlink_to("/etc/secret")
            with self.assertRaisesRegex(bundle.BundleError, "library roots"):
                fixture.assemble()
            self.assertFalse(fixture.output.exists())

    def test_undeclared_distributions_missing_dependencies_and_unsafe_output_are_refused(self):
        for kind in ["unknown-distribution", "missing-distribution", "outside-library", "missing-library", "output-symlink", "output-traversal", "nonexecutable-node"]:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                fixture = Fixture(Path(directory))
                if kind == "unknown-distribution":
                    fixture.write_source("/usr/local/lib/python3.12/site-packages/unreviewed-1.dist-info/METADATA", b"Name: unreviewed\nVersion: 1\n")
                elif kind == "missing-distribution":
                    (fixture.site / "pydantic-1.0.dist-info/METADATA").unlink()
                elif kind == "outside-library":
                    fixture.dependencies = "/tmp/undeclared.so"
                elif kind == "missing-library":
                    fixture.extra.unlink()
                elif kind == "output-symlink":
                    fixture.output.symlink_to(fixture.base, target_is_directory=True)
                elif kind == "output-traversal":
                    fixture.output = Path(directory) / "source/usr/local/../../new-output"
                else:
                    (fixture.prefix / "bin/node").chmod(0o600)
                with self.assertRaises((bundle.BundleError, FileNotFoundError)):
                    fixture.assemble()
                self.assertFalse((fixture.base / "usr/local/share/orphic/python-runtime.json").exists())

    def test_missing_or_conflicting_base_inventory_cannot_be_hidden(self):
        for kind in ["missing", "conflicting"]:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                fixture = Fixture(Path(directory))
                if kind == "missing":
                    (fixture.base / "var/lib/dpkg/status.d/libc6").unlink()
                else:
                    (fixture.base / "var/lib/dpkg/status.d/duplicate-libc").write_text(status("libc6", "2.40-1"))
                with self.assertRaises(bundle.BundleError):
                    fixture.assemble()
                self.assertFalse(fixture.output.exists())


if __name__ == "__main__":
    unittest.main()
