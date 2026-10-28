#!/usr/bin/env python3
"""Retain notices from checksum-authenticated Go module ZIPs, never code."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import ssl
import stat
import tempfile
import urllib.parse
import urllib.request
import zipfile

MAX_ZIP = 500 * 1024 * 1024  # Go's published module ZIP size ceiling.
MAX_UNCOMPRESSED = 500 * 1024 * 1024
MAX_NOTICE = 4 * 1024 * 1024


def hash_file(path):
    result = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(data)
    return result.hexdigest()


def escaped(value):
    if not re.fullmatch(r"[A-Za-z0-9_./+~!@-]+", value) or ".." in value.split("/"):
        raise ValueError("Unsafe Go module identity")
    return "".join("!" + c.lower() if c.isupper() else c for c in value)


def safe_relative(value):
    p = PurePosixPath(value)
    return bool(value) and not p.is_absolute() and str(p) == value and ".." not in p.parts and not any(c in value for c in "\\\0\r\n")


def is_notice(relative):
    parts = PurePosixPath(relative).parts
    name = parts[-1].lower()
    if name.endswith((".go", ".c", ".h", ".js", ".ts", ".py", ".rs")):
        return False
    if any(p.lower() in ["licenses", "licenses.d"] for p in parts[:-1]):
        return True
    for prefix in ["license", "licence", "copying", "notice", "copyright", "authors", "patents"]:
        if name == prefix or any(name.startswith(prefix + separator) for separator in [".", "-", "_"]):
            return True
    return False


def inspect_zip(archive, module_path, version, expected_sum, allow_missing_notice=False):
    prefix = module_path + "@" + version + "/"
    if not expected_sum.startswith("h1:"):
        raise ValueError("Linked module lacks its authenticated Go checksum")
    with zipfile.ZipFile(archive) as bundle:
        entries = bundle.infolist()
        files = [entry for entry in entries if not entry.is_dir()]
        if len(files) > 100000 or sum(entry.file_size for entry in files) > MAX_UNCOMPRESSED:
            raise ValueError("Go module ZIP exceeds its extraction/hash bound")
        names = set()
        for entry in entries:
            if not entry.filename.startswith(prefix):
                raise ValueError("Go module ZIP has the wrong module/version prefix")
            relative = entry.filename[len(prefix):].rstrip("/")
            if relative and not safe_relative(relative):
                raise ValueError("Go module ZIP has an unsafe path")
            if entry.filename in names:
                raise ValueError("Go module ZIP repeats an entry")
            names.add(entry.filename)
            mode = entry.external_attr >> 16
            if stat.S_ISLNK(mode) or stat.S_IFMT(mode) not in [0, stat.S_IFREG, stat.S_IFDIR]:
                raise ValueError("Go module ZIP contains a link or special file")
        aggregate = hashlib.sha256()
        notices = []
        for entry in sorted(files, key=lambda entry: entry.filename):
            digest = hashlib.sha256()
            relative = entry.filename[len(prefix):]
            keep = is_notice(relative)
            if keep and entry.file_size > MAX_NOTICE:
                raise ValueError("License/notice exceeds the retained-notice bound")
            data = bytearray() if keep else None
            with bundle.open(entry) as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(block)
                    if keep:
                        data.extend(block)
            aggregate.update((digest.hexdigest() + "  " + entry.filename + "\n").encode("utf8"))
            if keep:
                notices.append((relative, bytes(data), digest.hexdigest()))
        actual = "h1:" + base64.b64encode(aggregate.digest()).decode()
        if actual != expected_sum:
            raise ValueError("Go module ZIP does not match the linked binary's h1 checksum")
        if not notices and not allow_missing_notice:
            raise ValueError("No upstream license/notice exists in the authenticated module ZIP")
        return notices


def module_zip(module_path, version, cache):
    escaped_path, escaped_version = escaped(module_path), escaped(version)
    target = Path(cache) / escaped_path / "@v" / (escaped_version + ".zip")
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        if target.is_symlink() or not target.is_file():
            raise ValueError("Module cache entry must be a regular file")
        return target
    existing = Path("/tmp/orphic-gateway-source-build/gomodcache/cache/download") / escaped_path / "@v" / (escaped_version + ".zip")
    if existing.is_file() and not existing.is_symlink():
        return existing  # Its contents are still authenticated below.
    context = ssl.create_default_context()
    extra_ca = os.environ.get("NODE_EXTRA_CA_CERTS")
    if extra_ca:
        context.load_verify_locations(extra_ca)
    url = "https://proxy.golang.org/" + urllib.parse.quote(escaped_path, safe="/!") + "/@v/" + urllib.parse.quote(escaped_version, safe="!") + ".zip"
    temporary = None
    try:
        # Each invocation owns a unique staging path. Never unlink a partial
        # file belonging to another concurrent cache reader/downloader.
        with tempfile.NamedTemporaryFile(prefix=target.name + ".", suffix=".partial", dir=target.parent, delete=False) as output:
            temporary = Path(output.name)
            with urllib.request.urlopen(url, timeout=45, context=context) as source:
                size = 0
                while data := source.read(1024 * 1024):
                    size += len(data)
                    if size > MAX_ZIP:
                        raise ValueError("Downloaded module ZIP exceeds its fixed bound")
                    output.write(data)
        try:
            os.link(temporary, target)  # Atomic publication without overwriting.
        except FileExistsError:
            if target.is_symlink() or not target.is_file():
                raise ValueError("Concurrent module cache entry is not a regular file")
        return target
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def retain_module(entry, destination, cache):
    if entry.get("Replace"):
        raise ValueError("Replaced Go modules need an explicit reviewed source rule")
    module_path, version, checksum = entry["Path"], entry["Version"], entry.get("Sum", "")
    rule_file = Path(__file__).with_name("license-parents.json")
    rules = json.loads(rule_file.read_text()) if rule_file.is_file() else {}
    parent_rule = rules.get(module_path + "@" + version)
    try:
        archive = module_zip(module_path, version, cache)
        notices = inspect_zip(archive, module_path, version, checksum, allow_missing_notice=parent_rule is not None)
    except Exception as error:
        raise ValueError(f"{module_path}@{version}: {type(error).__name__}: {error}") from error
    parent_used = False
    if not notices:
        if not parent_rule or not safe_relative(parent_rule["retainedPath"]) or not safe_relative(parent_rule["sourcePath"]):
            raise ValueError("Missing notice has no reviewed exact parent-repository license")
        source = Path(__file__).parent / parent_rule["retainedPath"]
        if source.is_symlink() or hash_file(source) != parent_rule["sha256"]:
            raise ValueError("Retained parent-repository license checksum differs")
        notices = [(parent_rule["sourcePath"], source.read_bytes(), parent_rule["sha256"])]
        parent_used = True
    identity = module_path + "@" + version
    if not safe_relative(identity):
        raise ValueError("Module identity cannot name a retained license directory")
    retained = []
    for relative, data, digest in notices:
        output = Path(destination) / "modules" / identity / relative
        output.parent.mkdir(parents=True, exist_ok=True)
        if output.is_symlink() or output.exists() and not output.is_file():
            raise ValueError("Retained notice path is not a regular file")
        if output.exists():
            if hash_file(output) != digest:
                raise ValueError("Existing retained notice differs from its authenticated source")
        else:
            with output.open("xb") as target:
                target.write(data)
        output.chmod(0o444)
        retained.append({"path": output.relative_to(destination).as_posix(), "sourcePath": relative, "sha256": digest})
    result = {"path": module_path, "version": version, "sum": checksum, "zipSha256": hash_file(archive), "sourceUrl": "https://proxy.golang.org/" + escaped(module_path) + "/@v/" + escaped(version) + ".zip", "notices": retained}
    if parent_used:
        result["parentRepositoryNotice"] = parent_rule
    return result


def json_values(data):
    decoder = json.JSONDecoder()
    values = []
    while data.strip():
        data = data.lstrip()
        value, end = decoder.raw_decode(data)
        values.append(value)
        data = data[end:]
    return values


def collect(buildinfo, destination, cache):
    groups = {"object": [], "metrics": [], "postgres": []}
    for info in json_values(Path(buildinfo).read_text()):
        name = info["Path"]
        role = "object" if name == "github.com/seaweedfs/seaweedfs/weed" else "metrics" if name.startswith("github.com/prometheus/prometheus/cmd/") else "postgres" if name == "github.com/tianon/gosu" else None
        if role is None:
            raise ValueError("Unreviewed binary in module custody input")
        groups[role].append(info)
    for role, binaries in groups.items():
        if not binaries:
            continue
        output = Path(destination) / role
        output.mkdir(parents=True, exist_ok=True)
        unique = {}
        for info in binaries:
            for entry in info.get("Deps", []):
                key = (entry["Path"], entry["Version"])
                if key in unique and unique[key] != entry:
                    raise ValueError("Conflicting checksum for the same linked module")
                unique[key] = entry
        entries = [unique[key] for key in sorted(unique)]
        # Two bounded I/O/hash workers respect the shared native-test CPU budget.
        with ThreadPoolExecutor(max_workers=2) as executor:
            modules = list(executor.map(lambda entry: retain_module(entry, output, cache), entries))
        manifest = {"contract": "orphic.vendor-go-license-custody.v1", "role": role, "binaries": binaries, "modules": modules, "limits": "Covers linked Go module license/notice bytes authenticated by their binary h1 sums. Original primary notices and Go standard-library notices are retained separately; this is engineering custody, not a legal opinion."}
        (output / "modules.json").write_text(json.dumps(manifest, indent=2) + "\n")
        print(json.dumps({"role": role, "modules": len(modules), "notices": sum(len(entry["notices"]) for entry in modules)}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--buildinfo", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--cache", default=str(Path(tempfile.gettempdir()) / "orphic-vendor-module-zips"))
    args = parser.parse_args()
    collect(args.buildinfo, args.output, args.cache)
