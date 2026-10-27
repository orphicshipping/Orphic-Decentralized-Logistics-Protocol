# WLS Assets 08 — START HERE (all files below 4 MB)

This delivery replaces the oversized self-contained Markdown. **All four attachments are `.md`, and each is smaller than 4,000,000 bytes.** The three payload files jointly contain the complete 37-file scientific asset package. They are not `.zip.001` files and do not require an archive-joining application.

## Required files

- `WLS-ASSETS-08-00-START-HERE.md` (this guide)
- `WLS-ASSETS-08-PAYLOAD-01-OF-03.md`
- `WLS-ASSETS-08-PAYLOAD-02-OF-03.md`
- `WLS-ASSETS-08-PAYLOAD-03-OF-03.md`

Save all four full attachments in the same workspace folder. A preview or the older 11,595-byte `CL-20261025-ASSETS-08.md` is not a payload. Do not use the prior single-file restorer; it expects different delimiters.

## Exact offline reconstruction

1. Copy the Python block below into `restore_wls_md_parts.py` in that folder.
2. Run with Python 3:

```sh
python3 restore_wls_md_parts.py . wls-scientific-assets-08
```

3. The output directory must not already exist. The script verifies all three segment sizes/hashes, the full archive hash and ZIP CRC, validates paths and restores 37 files. It does not install or execute restored code and does not overwrite an existing project.
4. Read `wls-scientific-assets-08/CL-20261025-ASSETS-08.md` for the main engineer's handoff. Preserve working SOFA/PROJ integrations; import missing assets rather than overwriting the target tree.

Expected restored original archive: 5,405,134 bytes; SHA-256 `af33b10f2fde70bb1052a8eaf78dcb6eb2239752645d4eb6327c01d347b192a5`.

The actual historical GAGP gzip is `ggto/BRDC00IGS_R_20240840000_01D_MN.rnx.gz`, SHA-256 `87fa896ac43d48504318b603d5d6b926c4e4790b11b1605a2a3c864de18617df`; its provenance and verification JSON files are included. The package also includes unchanged SOFA source/licence, tested offline build helpers, EOP bytes and extractor, tests and receipts.

Historical GGTO is not a current operational correction. No receiver, survey control point, operational validity interval, qualified frame conversion or hosted CI result is fabricated. Production remains NO-GO. Source/asset checks do not establish target integration.

## Multi-file restoration script

```python
#!/usr/bin/env python3
"""Restore the embedded package offline; never execute the restored contents."""
import base64, hashlib, io, os, stat, sys, zipfile
from pathlib import Path, PurePosixPath
EXPECTED = "af33b10f2fde70bb1052a8eaf78dcb6eb2239752645d4eb6327c01d347b192a5"
START = "<!-- WLS_ASSET_PAYLOAD_START -->"
END = "<!-- WLS_ASSET_PAYLOAD_END -->"
if len(sys.argv) != 3:
    raise SystemExit("Usage: python3 restore_wls_md_parts.py PARTS_DIRECTORY NEW_OUTPUT_DIRECTORY")
folder = Path(sys.argv[1])
target = Path(sys.argv[2])
PARTS = [('WLS-ASSETS-08-PAYLOAD-01-OF-03.md', '614befd9b79bce0bb82b7655766af3c7f30da17a39fe4a8bede0c14cca76a636', 2000000), ('WLS-ASSETS-08-PAYLOAD-02-OF-03.md', '3850ee5f4d52d80e4e2e31264db80261acef837572e2daf8a458c4d84cf38950', 2000000), ('WLS-ASSETS-08-PAYLOAD-03-OF-03.md', 'e2f0e7a2b64647633b19934653a18a146ddade786937eff0e2f767e7eae91204', 1405134)]
chunks = []
for name, expected_hash, expected_bytes in PARTS:
    file = folder / name
    if file.stat().st_size >= 4_000_000:
        raise SystemExit("Oversized payload: " + name)
    text = file.read_text(encoding="utf-8")
    begin = "\n<!-- WLS_PART_START -->\n```base64\n"
    end = "\n```\n<!-- WLS_PART_END -->"
    if text.count(begin) != 1 or text.count(end) != 1:
        raise SystemExit("Missing/repeated delimiters: " + name)
    encoded = text.split(begin,1)[1].split(end,1)[0]
    chunk = base64.b64decode("".join(encoded.split()), validate=True)
    if len(chunk) != expected_bytes or hashlib.sha256(chunk).hexdigest() != expected_hash:
        raise SystemExit("Segment size/hash mismatch: " + name)
    chunks.append(chunk)
raw = b"".join(chunks)
if len(raw) != 5405134 or hashlib.sha256(raw).hexdigest() != EXPECTED:
    raise SystemExit("Reconstructed archive size/hash mismatch")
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
```
