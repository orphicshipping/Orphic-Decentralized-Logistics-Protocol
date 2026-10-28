#!/usr/bin/env python3
"""Bootstrap a byte-verified, portable read-only Go SDK named build context."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import ssl
import tarfile
import tempfile
import urllib.request

GO_VERSION = "go1.26.10"
SDK_URL = "https://go.dev/dl/go1.26.10.linux-amd64.tar.gz"
ARCHIVE_SHA256 = "ccfe7ae822d2c2f41f4fe7c956199967a4dac22d0ee0d2b2bfdb440aab3b20c5"
FILE_MANIFEST_SHA256 = "432550818391e1c9c5a0635c965855550047c98d4a63f14aade3220532ffbf12"
FILE_COUNT = 15045


def digest_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(data)
    return digest.hexdigest()


def safe_name(name):
    p = PurePosixPath(name)
    return bool(name) and not p.is_absolute() and str(p) == name and ".." not in p.parts and not any(c in name for c in "\\\0\r\n")


def verify_context(root, expected_manifest=FILE_MANIFEST_SHA256, expected_count=FILE_COUNT):
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise ValueError("SDK context must be a real directory")
    manifest = root / ".orphic-sdk.sha256"
    if manifest.is_symlink() or digest_file(manifest) != expected_manifest:
        raise ValueError("SDK file manifest does not match the approved archive")
    expected = {".orphic-sdk.sha256", ".orphic-sdk.json"}
    for line in manifest.read_text().splitlines():
        checksum, name = line.split("  ", 1)
        if not safe_name(name) or name in expected or len(checksum) != 64:
            raise ValueError("Unsafe or duplicate SDK manifest record")
        expected.add(name)
    if len(expected) != expected_count + 2:
        raise ValueError("SDK file count differs from the approved archive")
    actual = set()
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in dirs + files:
            p = Path(directory) / name
            if p.is_symlink():
                raise ValueError("SDK context contains a symlink")
        for name in files:
            p = Path(directory) / name
            if not p.is_file():
                raise ValueError("SDK context contains a nonregular file")
            actual.add(p.relative_to(root).as_posix())
    if actual != expected:
        raise ValueError("SDK context has missing or unrecorded files")
    for line in manifest.read_text().splitlines():
        checksum, name = line.split("  ", 1)
        if digest_file(root / name) != checksum:
            raise ValueError("SDK file differs from the approved archive")
    return {"contextPath": str(root.resolve()), "goVersion": GO_VERSION, "archiveSha256": ARCHIVE_SHA256, "fileManifestSha256": expected_manifest, "fileCount": expected_count}


def extract_verified(archive, target, archive_sha=ARCHIVE_SHA256, manifest_sha=FILE_MANIFEST_SHA256, file_count=FILE_COUNT):
    target = Path(target)
    if target.exists() or target.is_symlink():
        raise ValueError("Extraction target must not already exist")
    if digest_file(archive) != archive_sha:
        raise ValueError("SDK archive checksum failed before extraction")
    target.mkdir(parents=True, mode=0o755)
    records = []
    try:
        with tarfile.open(archive, "r:gz") as bundle:
            seen = set()
            for member in bundle:
                if member.name.rstrip("/") == "go" and member.isdir():
                    continue
                if not member.name.startswith("go/"):
                    raise ValueError("Unexpected SDK archive root")
                name = member.name[3:].rstrip("/")
                if not name and member.isdir():
                    continue
                if not safe_name(name) or name in seen:
                    raise ValueError("Unsafe or duplicate SDK archive path")
                seen.add(name)
                destination = target / name
                if member.isdir():
                    destination.mkdir(parents=True, exist_ok=True)
                    destination.chmod(0o755)
                elif member.isfile():
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    with bundle.extractfile(member) as source, destination.open("xb") as output:
                        shutil.copyfileobj(source, output, 1024 * 1024)
                    destination.chmod(0o555 if member.mode & 0o111 else 0o444)
                    records.append((name, digest_file(destination)))
                else:
                    raise ValueError("SDK symlinks, hardlinks and special files are forbidden")
        manifest = "".join(f"{checksum}  {name}\n" for name, checksum in sorted(records)).encode()
        if hashlib.sha256(manifest).hexdigest() != manifest_sha or len(records) != file_count:
            raise ValueError("SDK extracted tree differs from its approved file manifest")
        (target / ".orphic-sdk.sha256").write_bytes(manifest)
        (target / ".orphic-sdk.json").write_text(json.dumps({"contract": "orphic.go-sdk-context.v1", "url": SDK_URL, "archiveSha256": archive_sha, "fileManifestSha256": manifest_sha, "goVersion": GO_VERSION}, indent=2) + "\n")
        for directory, _, _ in os.walk(target):
            Path(directory).chmod(0o755)
        (target / ".orphic-sdk.sha256").chmod(0o444)
        (target / ".orphic-sdk.json").chmod(0o444)
        return verify_context(target, manifest_sha, file_count)
    except Exception:
        shutil.rmtree(target)
        raise


def ensure_sdk(target):
    target = Path(target).absolute()
    if target.exists() or target.is_symlink():
        return verify_context(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="orphic-sdk-download-", dir=target.parent) as directory:
        archive = Path(directory) / "sdk.tar.gz"
        context = ssl.create_default_context()
        extra_ca = os.environ.get("NODE_EXTRA_CA_CERTS")
        if extra_ca:
            context.load_verify_locations(extra_ca)
        with urllib.request.urlopen(SDK_URL, timeout=60, context=context) as source, archive.open("wb") as output:
            size = 0
            while data := source.read(1024 * 1024):
                size += len(data)
                if size > 80 * 1024 * 1024:
                    raise ValueError("SDK archive exceeds the fixed download bound")
                output.write(data)
        temporary = Path(directory) / "context"
        extract_verified(archive, temporary)
        temporary.rename(target)
    return verify_context(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", default=str(Path(tempfile.gettempdir()) / "orphic-service-go1.26.10-ccfe7ae822d2"))
    args = parser.parse_args()
    try:
        print(json.dumps(ensure_sdk(args.output), sort_keys=True))
    except Exception as error:
        # Do not reflect proxy configuration, credentials, downloaded content or
        # arbitrary URLs from a transport exception into build logs.
        raise SystemExit("Go SDK preparation failed: " + (str(error) if isinstance(error, ValueError) else type(error).__name__))
