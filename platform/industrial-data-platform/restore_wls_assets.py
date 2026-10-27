#!/usr/bin/env python3
"""Restore the embedded package offline; never execute the restored contents."""
import base64, hashlib, io, os, stat, sys, zipfile
from pathlib import Path, PurePosixPath
EXPECTED = "af33b10f2fde70bb1052a8eaf78dcb6eb2239752645d4eb6327c01d347b192a5"
START = "<!-- WLS_ASSET_PAYLOAD_START -->"
END = "<!-- WLS_ASSET_PAYLOAD_END -->"
if len(sys.argv) != 3:
    raise SystemExit("Usage: python3 restore_wls_assets.py ASSET.md NEW_OUTPUT_DIRECTORY")
source = Path(sys.argv[1])
target = Path(sys.argv[2])
if source.stat().st_size > 10 * 1024 * 1024:
    raise SystemExit("Markdown exceeds bounded input size")
text = source.read_text(encoding="utf-8")
# Markers must be on their own lines, so quoted script constants are not selected.
a = "\n" + START + "\n```base64\n"
c = "\n```\n" + END
if text.count(a) != 1 or text.count(c) != 1:
    raise SystemExit("Missing or repeated payload delimiters")
payload = text.split(a,1)[1].split(c,1)[0]
raw = base64.b64decode("".join(payload.split()), validate=True)
if hashlib.sha256(raw).hexdigest() != EXPECTED:
    raise SystemExit("Embedded package SHA-256 mismatch")
with zipfile.ZipFile(io.BytesIO(raw)) as archive:
    members = archive.infolist()
    if len(members) > 100 or sum(x.file_size for x in members) > 64 * 1024 * 1024:
        raise SystemExit("Package exceeds extraction bounds")
    seen = set()
    for item in members:
        name = item.filename
        parts = name.split("/")
        mode = item.external_attr >> 16
        if (not name or name.startswith("/") or "\\" in name or ":" in name
                or any(p in ("", ".", "..") for p in parts)
                or name in seen or item.is_dir()
                or stat.S_ISLNK(mode)
                or (stat.S_IFMT(mode) not in (0,stat.S_IFREG))):
            raise SystemExit("Unsafe package member: " + repr(name))
        seen.add(name)
    if archive.testzip() is not None:
        raise SystemExit("Package CRC failure")
    # Refuses an existing directory/symlink. Failed extraction is retained for diagnosis.
    target.mkdir(parents=False, exist_ok=False)
    for item in members:
        path = target.joinpath(*PurePosixPath(item.filename).parts)
        path.parent.mkdir(parents=True,exist_ok=True)
        with path.open("xb") as out:
            out.write(archive.read(item))
print("Restored", len(members), "files into", str(target))
print("Verified package SHA-256:", EXPECTED)
print("Nothing installed or executed. Read CL-20261025-ASSETS-08.md next.")
