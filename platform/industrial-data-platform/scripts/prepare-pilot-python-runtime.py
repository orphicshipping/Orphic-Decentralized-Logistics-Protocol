#!/usr/bin/env python3
"""Assemble the fixed CPython/STAC provider over a separately pinned CC rootfs.

This is a builder-only program. It copies real library bytes and their Debian
inventory; it never removes inventory from the destination base. It does not
package a general-purpose interactive Python development environment.
"""
from __future__ import annotations

import argparse
from collections import deque
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import sysconfig
import tempfile
from typing import Callable


PREFIX = PurePosixPath("/usr/local")
PYTHON = "python3.12"
DISTRIBUTIONS = {
    "annotated-types", "pydantic", "pydantic-core", "typing-extensions", "typing-inspection",
}
SITE_CONTENTS = {
    "annotated_types", "pydantic", "pydantic_core", "typing_extensions.py", "typing_inspection",
}
OMITTED_TOP_LEVEL = {"test", "tests", "ensurepip", "idlelib", "tkinter", "curses", "turtledemo", "__pycache__"}
OPTIONAL_EXTENSIONS = ("readline.", "_curses.", "_curses_panel.", "_tkinter.", "_uuid.", "_test", "_ctypes_test.", "_xxtestfuzz.")
PACKAGE = re.compile(r"^[a-z0-9][a-z0-9+.-]*$")
ARCH = re.compile(r"^[a-z0-9][a-z0-9-]*$")
LIBRARY_PATH = re.compile(r"^/(?:usr/(?:local/)?)?lib(?:64)?/[A-Za-z0-9_./:+-]+$")
Runner = Callable[[list[str]], subprocess.CompletedProcess[str]]


class BundleError(ValueError):
    """A source, library or inventory boundary could not be qualified."""


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def rooted_path(root: Path, absolute: str | PurePosixPath, *, missing_ok: bool = False) -> Path:
    """Resolve rootfs symlinks without following absolute links into the builder."""
    root = Path(root)
    if not root.is_absolute() or root.is_symlink() or not root.is_dir() or root.resolve() != root:
        raise BundleError("A rootfs must be an absolute real directory.")
    logical = PurePosixPath(absolute)
    if not logical.is_absolute() or "\x00" in str(logical) or len(str(logical)) > 4096:
        raise BundleError("A bounded absolute rootfs path is required.")
    pending = deque(logical.parts[1:])
    resolved: list[str] = []
    links = 0
    while pending:
        part = pending.popleft()
        if part in ("", "."):
            continue
        if part == "..":
            if not resolved:
                raise BundleError("A rootfs path attempts to escape its root.")
            resolved.pop()
            continue
        candidate = root.joinpath(*resolved, part)
        try:
            mode = candidate.lstat().st_mode
        except FileNotFoundError:
            if not missing_ok:
                raise BundleError(f"A required rootfs path is missing: {absolute}.") from None
            resolved.append(part)
            continue
        if stat.S_ISLNK(mode):
            links += 1
            if links > 40:
                raise BundleError("A rootfs symlink cycle exceeds its bound.")
            target = PurePosixPath(os.readlink(candidate))
            if target.is_absolute():
                resolved.clear()
                pending.extendleft(reversed(target.parts[1:]))
            else:
                pending.extendleft(reversed(target.parts))
        else:
            if pending and not stat.S_ISDIR(mode):
                raise BundleError("A rootfs dependency traverses a non-directory.")
            resolved.append(part)
    return root.joinpath(*resolved)


def control_fields(text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    previous: str | None = None
    for line in text.splitlines():
        if not line:
            continue
        if line[0].isspace():
            if previous is None:
                raise BundleError("Malformed Debian inventory continuation.")
            fields[previous] += "\n" + line
            continue
        if ": " not in line:
            raise BundleError("Malformed Debian inventory field.")
        key, value = line.split(": ", 1)
        if key in fields or not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*", key):
            raise BundleError("Ambiguous Debian inventory fields.")
        fields[key] = value
        previous = key
    return fields


def package_identity(text: str) -> tuple[str, str, str]:
    fields = control_fields(text)
    name, arch, version = (fields.get(key, "") for key in ("Package", "Architecture", "Version"))
    if not PACKAGE.fullmatch(name) or not ARCH.fullmatch(arch) or not version or any(c.isspace() for c in version):
        raise BundleError("A copied library requires exact Debian package, architecture and version.")
    if fields.get("Status", "install ok installed") != "install ok installed":
        raise BundleError("A copied library's package is not installed.")
    return name, arch, version


def base_inventory(root: Path) -> dict[tuple[str, str], str]:
    result: dict[tuple[str, str], str] = {}
    candidates: list[Path] = []
    status = rooted_path(root, "/var/lib/dpkg/status", missing_ok=True)
    if status.is_file():
        candidates.append(status)
    directory = rooted_path(root, "/var/lib/dpkg/status.d", missing_ok=True)
    if directory.is_dir():
        for file in sorted(directory.iterdir()):
            if file.name.endswith(".md5sums"):
                continue
            path = rooted_path(root, "/" + str(file.relative_to(root)))
            if path.is_file():
                candidates.append(path)
    for candidate in candidates:
        for paragraph in re.split(r"\n\s*\n", candidate.read_text(encoding="utf-8")):
            if not paragraph.strip():
                continue
            name, arch, version = package_identity(paragraph)
            key = (name, arch)
            if key in result and result[key] != version:
                raise BundleError("The runtime base has conflicting Debian inventory.")
            result[key] = version
    if not result:
        raise BundleError("The runtime base must retain its Debian package inventory.")
    return result


def parse_ldd(result: subprocess.CompletedProcess[str]) -> list[str]:
    if result.returncode != 0:
        raise BundleError("ELF dependency inspection failed.")
    if result.stderr.strip() and not all(
        re.fullmatch(r"ldd: warning: you do not have execution permission for .+", line)
        for line in result.stderr.strip().splitlines()
    ):
        raise BundleError("ELF dependency inspection emitted an unexpected diagnostic.")
    lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
    if lines == ["statically linked"]:
        return []
    if not lines:
        raise BundleError("ELF dependency inspection returned no qualification.")
    paths: set[str] = set()
    for line in lines:
        if re.fullmatch(r"linux-(?:vdso|gate)\.so\.\d+ \(0x[0-9a-fA-F]+\)", line):
            continue
        mapping = re.fullmatch(r"(?:[A-Za-z0-9_.+-]+ => )?(/[^\s]+) \(0x[0-9a-fA-F]+\)", line)
        if mapping is None:
            raise BundleError("ELF dependencies are missing, malformed or outside library roots.")
        path = PurePosixPath(mapping.group(1))
        # GNU ld expands $ORIGIN into paths such as /usr/local/bin/../lib.
        # Validate its lexical library destination, but retain the original
        # path so rooted_path subsequently resolves actual symlinks before any
        # source/base qualification. Blind normpath would erase that boundary.
        parts: list[str] = []
        for part in path.parts[1:]:
            if part == "..":
                if not parts:
                    raise BundleError("An ELF dependency path escapes its root.")
                parts.pop()
            elif part != ".":
                parts.append(part)
        if not LIBRARY_PATH.fullmatch("/" + "/".join(parts)):
            raise BundleError("ELF dependencies are missing, malformed or outside library roots.")
        paths.add(str(path))
    return sorted(paths)


def run_command(args: list[str]) -> subprocess.CompletedProcess[str]:
    if not args or args[0] not in {"ldd", "dpkg-query"}:
        raise BundleError("Only the fixed system dependency/inventory tools may run.")
    return subprocess.run(["/usr/bin/" + args[0], *args[1:]], capture_output=True, text=True,
                          timeout=30, check=False, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})


def library_package(source_root: Path, logical: str, command: Runner) -> tuple[str, str]:
    canonical = rooted_path(source_root, logical)
    paths = [str(canonical)]
    actual = str(source_root / logical.lstrip("/"))
    if actual not in paths:
        paths.append(actual)
    # usr-merge can leave dpkg's exact owner path in the alternate spelling.
    alternate = str(canonical.relative_to(source_root))
    if alternate.startswith("usr/lib/"):
        paths.append(str(source_root / alternate[4:]))
    for file in paths:
        result = command(["dpkg-query", "--search", file])
        if result.returncode != 0:
            continue
        owners = set()
        for line in result.stdout.splitlines():
            if ": " not in line:
                raise BundleError("Ambiguous Debian library ownership.")
            owner, _ = line.rsplit(": ", 1)
            if not re.fullmatch(r"[a-z0-9][a-z0-9+.-]*(?::[a-z0-9][a-z0-9-]*)?", owner):
                raise BundleError("Ambiguous Debian library ownership.")
            owners.add(owner)
        if len(owners) != 1:
            raise BundleError("A copied library requires one Debian package owner.")
        owner = owners.pop()
        metadata = command(["dpkg-query", "--status", owner])
        if metadata.returncode != 0:
            raise BundleError("A copied library's Debian inventory is unavailable.")
        name, arch, _ = package_identity(metadata.stdout)
        if owner not in (name, f"{name}:{arch}"):
            raise BundleError("Debian ownership and inventory disagree.")
        return owner, metadata.stdout.rstrip() + "\n"
    raise BundleError("A copied system library has no retained Debian owner.")


def library_copyright(source_root: Path, package: str, output: Path) -> dict[str, str]:
    if not PACKAGE.fullmatch(package):
        raise BundleError("A copied library requires a declared package copyright path.")
    requested = PurePosixPath("/usr/share/doc") / package / "copyright"
    source = rooted_path(source_root, requested)
    if not source.is_file() or not source.is_relative_to(source_root / "usr/share/doc"):
        raise BundleError("A copied library copyright must remain inside the documentation tree.")
    runtime = PurePosixPath("/usr/local/share/licenses/python-system") / package / "copyright"
    target = output / str(runtime).lstrip("/")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(0o644)
    digest = sha256(source)
    if sha256(target) != digest:
        raise BundleError("A copied library copyright changed during assembly.")
    return {"copyrightSourcePath": "/" + str(source.relative_to(source_root)),
            "copyrightRuntimePath": str(runtime), "copyrightSha256": digest}


def _inside_prefix(path: Path, source_root: Path) -> bool:
    return path.is_relative_to(source_root / "usr/local")


def _copy_file(source_root: Path, logical: PurePosixPath, output: Path) -> None:
    source = rooted_path(source_root, logical)
    if not source.is_file() or not _inside_prefix(source, source_root):
        raise BundleError("Selected provider files must remain inside the trusted prefix.")
    original = source_root / str(logical).lstrip("/")
    destination = output / str(logical).lstrip("/")
    destination.parent.mkdir(parents=True, exist_ok=True)
    if original.is_symlink():
        destination.symlink_to(os.readlink(original))
    else:
        shutil.copyfile(source, destination)
        destination.chmod(0o755 if source.stat().st_mode & 0o111 else 0o644)


def _copy_tree(source_root: Path, logical: PurePosixPath, output: Path, *, stdlib: bool = False) -> None:
    source = source_root / str(logical).lstrip("/")
    if source.is_symlink() or not source.is_dir():
        raise BundleError("Provider package directories must be real directories.")
    for entry in sorted(source.iterdir()):
        name = entry.name
        if name == "__pycache__" or name.endswith((".pyc", ".pyo")):
            continue
        if stdlib and (name in OMITTED_TOP_LEVEL or name == "site-packages" or name.startswith("config-")):
            continue
        if name in ("test", "tests") or name.startswith(OPTIONAL_EXTENSIONS):
            continue
        child = logical / name
        if entry.is_symlink():
            _copy_file(source_root, child, output)
        elif entry.is_dir():
            _copy_tree(source_root, child, output)
        elif entry.is_file():
            _copy_file(source_root, child, output)
        else:
            raise BundleError("Provider packages cannot contain special filesystem nodes.")


def _copy_site_packages(source_root: Path, output: Path) -> None:
    logical = PREFIX / "lib" / PYTHON / "site-packages"
    directory = source_root / str(logical).lstrip("/")
    if directory.is_symlink() or not directory.is_dir():
        raise BundleError("The fixed provider requires a real site-packages directory.")
    found = set()
    for entry in sorted(directory.iterdir()):
        if entry.name.endswith(".dist-info"):
            metadata = rooted_path(source_root, logical / entry.name / "METADATA")
            lines = metadata.read_text(encoding="utf-8").splitlines()
            names = [line[6:] for line in lines if line.startswith("Name: ")]
            if len(names) != 1:
                raise BundleError("Python distribution identity is ambiguous.")
            name = re.sub(r"[-_.]+", "-", names[0]).lower()
            if name in DISTRIBUTIONS:
                if name in found:
                    raise BundleError("Python distribution identity is duplicated.")
                found.add(name)
                _copy_tree(source_root, logical / entry.name, output)
            elif name not in {"pip", "setuptools", "wheel"}:
                raise BundleError("An undeclared Python distribution entered the fixed provider.")
        elif entry.name in SITE_CONTENTS:
            if entry.is_dir() and not entry.is_symlink():
                _copy_tree(source_root, logical / entry.name, output)
            else:
                _copy_file(source_root, logical / entry.name, output)
        elif entry.name not in {"pip", "setuptools", "wheel", "pkg_resources", "_distutils_hack", "distutils-precedence.pth", "__pycache__", "README.txt"}:
            raise BundleError("Undeclared site-package content entered the fixed provider.")
    if found != DISTRIBUTIONS or any(not (output / str(logical / name).lstrip("/")).exists() for name in SITE_CONTENTS):
        raise BundleError("The fixed Pydantic provider's complete declared dependencies are required.")


def _inventory_files(root: Path) -> list[dict[str, str]]:
    rows = []
    for file in sorted(root.rglob("*")):
        if file.is_symlink():
            rooted_path(root, "/" + str(file.relative_to(root)))
            rows.append({"path": "/" + str(file.relative_to(root)), "symlink": os.readlink(file)})
        elif file.is_file():
            rows.append({"path": "/" + str(file.relative_to(root)), "sha256": sha256(file)})
    return rows


def assemble_runtime(runtime_base: Path, output: Path, *, source_root: Path = Path("/"),
                     command: Runner = run_command, multiarch: str | None = None) -> dict[str, object]:
    source_root, runtime_base, output = Path(source_root), Path(runtime_base), Path(output)
    for root in (source_root, runtime_base):
        if not root.is_absolute() or root.is_symlink() or not root.is_dir() or root.resolve() != root:
            raise BundleError("Source and runtime-base roots must be absolute real directories.")
    if (not output.is_absolute() or ".." in output.parts or output.exists() or output.is_symlink()
            or not output.parent.is_dir() or output.parent.resolve() != output.parent):
        raise BundleError("The runtime output must be a fresh absolute path.")
    if output.is_relative_to(source_root / "usr/local") or output.is_relative_to(runtime_base):
        raise BundleError("The runtime output cannot overwrite its source or base.")
    packages = base_inventory(runtime_base)
    multiarch = multiarch or sysconfig.get_config_var("MULTIARCH")
    if not isinstance(multiarch, str) or not re.fullmatch(r"[A-Za-z0-9_-]+-linux-gnu", multiarch):
        raise BundleError("A declared GNU Linux multiarch directory is required.")
    staging = Path(tempfile.mkdtemp(prefix=".python-runtime-", dir=output.parent))
    try:
        for binary in ("node", PYTHON, "python3", "python"):
            logical = PREFIX / "bin" / binary
            source = source_root / str(logical).lstrip("/")
            if binary == "python" and not source.exists():
                continue
            if not rooted_path(source_root, logical).stat().st_mode & 0o111:
                raise BundleError("Selected provider executables must be executable in the source.")
            _copy_file(source_root, logical, staging)
        for library in sorted((source_root / "usr/local/lib").glob("libpython3.12.so*")):
            _copy_file(source_root, PREFIX / "lib" / library.name, staging)
        libpython = staging / "usr/local/lib/libpython3.12.so.1.0"
        if not libpython.is_file():
            raise BundleError("The exact CPython shared library is required.")
        _copy_tree(source_root, PREFIX / "lib" / PYTHON, staging, stdlib=True)
        _copy_site_packages(source_root, staging)
        alias = PurePosixPath("/usr/lib") / multiarch / libpython.name
        if rooted_path(runtime_base, alias, missing_ok=True).exists():
            raise BundleError("The CC runtime base unexpectedly supplies a competing CPython library.")
        link = staging / str(alias).lstrip("/")
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to("/usr/local/lib/" + libpython.name)

        pending = deque()
        for file in staging.joinpath("usr/local").rglob("*"):
            if file.is_file():
                with file.open("rb") as stream:
                    if stream.read(4) == b"\x7fELF":
                        pending.append("/" + str(file.relative_to(staging)))
        inspected: set[Path] = set()
        libraries: dict[str, dict[str, object]] = {}
        additions: dict[tuple[str, str], dict[str, str]] = {}
        while pending:
            logical = pending.popleft()
            source = rooted_path(source_root, logical)
            if source in inspected:
                continue
            inspected.add(source)
            for dependency in parse_ldd(command(["ldd", str(source)])):
                original = rooted_path(source_root, dependency)
                if not original.is_file():
                    raise BundleError("An ELF dependency is not a regular library file.")
                original_logical = "/" + str(original.relative_to(source_root))
                if not LIBRARY_PATH.fullmatch(original_logical):
                    raise BundleError("A dependency symlink escapes its allowed library roots.")
                with original.open("rb") as stream:
                    if stream.read(4) != b"\x7fELF":
                        raise BundleError("An ELF dependency does not contain ELF library bytes.")
                if original_logical.startswith("/usr/local/lib/"):
                    retained = rooted_path(staging, original_logical)
                    if not retained.is_file() or sha256(retained) != sha256(original):
                        raise BundleError("A required upstream-prefix library was not retained exactly.")
                    continue
                base_file = rooted_path(runtime_base, dependency, missing_ok=True)
                if base_file.exists():
                    if not base_file.is_file():
                        raise BundleError("A base library dependency is not a regular file.")
                    libraries[dependency] = {"requestedPath": dependency, "providedByBase": True,
                                             "baseSha256": sha256(base_file)}
                    continue
                destination = "/" + str(base_file.relative_to(runtime_base))
                if destination in libraries:
                    continue
                owner, metadata = library_package(source_root, dependency, command)
                name, arch, version = package_identity(metadata)
                if (name, arch) in packages and packages[(name, arch)] != version:
                    raise BundleError("A supplemented library conflicts with the runtime base package version.")
                output_file = staging / destination.lstrip("/")
                output_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(original, output_file)
                output_file.chmod(0o755 if original.stat().st_mode & 0o111 else 0o644)
                package_record = {"package": name, "architecture": arch, "version": version,
                                  "metadataSha256": hashlib.sha256(metadata.encode()).hexdigest()}
                if (name, arch) not in additions:
                    additions[(name, arch)] = {**package_record, **library_copyright(source_root, name, staging)}
                elif any(additions[(name, arch)][key] != value for key, value in package_record.items()):
                    raise BundleError("A copied library package changed during assembly.")
                if (name, arch) not in packages:
                    status_file = staging / "var/lib/dpkg/status.d" / f"orphic-python-{name}_{arch}"
                    status_file.parent.mkdir(parents=True, exist_ok=True)
                    status_file.write_text(metadata, encoding="utf-8")
                libraries[destination] = {"requestedPath": dependency, "runtimePath": destination,
                                          "sourcePath": "/" + str(original.relative_to(source_root)),
                                          "sha256": sha256(original), "providedByBase": False,
                                          "package": owner, "version": version}
                pending.append(dependency)
        retained = _inventory_files(staging)
        manifest = {
            "contract": "pilot.python-runtime-bundle.v1", "python": "3.12", "provider": "adapter.stac.pydantic",
            "scope": "Fixed noninteractive provider; not a general Python development environment.",
            "declaredDistributions": sorted(DISTRIBUTIONS), "prefixFiles": retained,
            "libraryDependencies": sorted(libraries.values(), key=lambda row: str(row["requestedPath"])),
            "supplementedPackages": sorted(additions.values(), key=lambda row: row["package"]),
            "basePackageInventorySha256": hashlib.sha256(json.dumps(
                sorted((name, arch, version) for (name, arch), version in packages.items()),
                separators=(",", ":"),
            ).encode()).hexdigest(),
            "libpythonLoaderAlias": str(alias),
            "omitted": ["package managers and ensurepip", "interactive readline/curses/Tkinter and optional system UUID extension",
                        "stdlib tests, development configuration, headers and bytecode caches"],
            "baseInventoryPreserved": True, "baseLibrariesOverwritten": False,
        }
        manifest_file = staging / "usr/local/share/orphic/python-runtime.json"
        manifest_file.parent.mkdir(parents=True, exist_ok=True)
        manifest_file.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        for directory, dirs, files in os.walk(staging, followlinks=False):
            Path(directory).chmod(0o755)
            for name in files:
                file = Path(directory) / name
                if not file.is_symlink():
                    file.chmod(0o755 if file.stat().st_mode & 0o111 else 0o644)
        staging.rename(output)
        return {"contract": manifest["contract"], "retainedFiles": len(retained),
                "extraLibraries": sum(not row["providedByBase"] for row in libraries.values()),
                "supplementedPackages": len(additions), "result": "passed"}
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime-base", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if sys.version_info[:2] != (3, 12):
        raise BundleError("The fixed provider assembler must run with its CPython 3.12 builder.")
    print(json.dumps(assemble_runtime(args.runtime_base, args.output), sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (BundleError, OSError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1) from None
