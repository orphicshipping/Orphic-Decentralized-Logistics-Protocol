#!/usr/bin/env python3
"""Fetch or verify pinned spatial-dependency artifacts.

Verification only. This script does not install libraries, load kernels,
or qualify a transformation. de440s.bsp is not listed: its pin was not
supplied. --skip-planetary is accepted and changes nothing until that
record exists.
"""

import argparse
import hashlib
import os
import tempfile
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, HTTPSHandler, build_opener

ARTIFACTS = [
    {
        "file": "sofa_c-20231011.tar.gz",
        "url": "https://www.iausofa.org/s/sofa_c-20231011tar.gz",
        "final_url": "https://static1.squarespace.com/static/68caa251ae552a6213e8764b/t/68d3f1e498fb781111a023da/1758720484117/sofa_c-20231011.tar.gz",
        "bytes": 3055571,
        "sha256": "d9c10833cae8b4d9361a0ffda31ec361fd1262362025bec4d4e51a880150ace2",
    },
    {
        "file": "tai-utc.dat",
        "url": "https://maia.usno.navy.mil/ser7/tai-utc.dat",
        "final_url": "https://maia.usno.navy.mil/ser7/tai-utc.dat",
        "bytes": 3321,
        "sha256": "3524e1ae34d67e858873a89e59983bbc5bd100221da898e796c1b36036a310c3",
    },
    {
        "file": "usno-leap-second-announcement.html",
        "url": "https://maia.usno.navy.mil/products/leap-second",
        "final_url": "https://maia.usno.navy.mil/products/leap-second",
        "bytes": 4644,
        "sha256": "3cd1c85b58a7d5dcf4c86ec68775ced36c29e8df27d15bfec61c4ef884beac9a",
    },
]

ALLOWED_HOSTS = frozenset({urlparse(a["url"]).hostname for a in ARTIFACTS}
                          | {urlparse(a["final_url"]).hostname for a in ARTIFACTS})


class CheckedRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlparse(newurl)
        if parsed.scheme != "https" or parsed.hostname not in ALLOWED_HOSTS:
            raise ValueError("Unapproved redirect: " + newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def valid(path, record):
    if path.is_symlink() or not path.is_file():
        return False
    if path.stat().st_size != record["bytes"]:
        return False
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest() == record["sha256"]


def fetch(record, destination, opener):
    target = destination / record["file"]
    if target.exists() or target.is_symlink():
        if valid(target, record):
            return "already verified"
        raise ValueError("Existing file differs; preserved without overwrite: " + str(target))
    fd, name = tempfile.mkstemp(prefix=".download-", dir=destination)
    temp = Path(name)
    try:
        with os.fdopen(fd, "wb") as output:
            with opener.open(record["url"], timeout=60) as response:
                parsed = urlparse(response.url)
                if parsed.scheme != "https" or parsed.hostname not in ALLOWED_HOSTS:
                    raise ValueError("Unapproved response URL")
                count = 0
                while True:
                    block = response.read(1024 * 1024)
                    if not block:
                        break
                    count += len(block)
                    if count > record["bytes"]:
                        raise ValueError("Size differs from pinned snapshot")
                    output.write(block)
        if not valid(temp, record):
            raise ValueError("SHA-256 or size differs; do not repin automatically")
        # Exclusive creation refuses existing files, including races and symlinks.
        # A partial target from an interrupted copy stays unverified and is never reused.
        with target.open("xb") as output, temp.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                output.write(block)
        if not valid(target, record):
            raise ValueError("Post-write verification failed")
        return "downloaded and verified"
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path("artifacts/spatial-dependencies"))
    parser.add_argument("--verify-only", action="store_true", help="No network and no writes")
    parser.add_argument("--skip-planetary", action="store_true", help="Omit optional DE440s SPK when that pin exists")
    args = parser.parse_args()
    records = [item for item in ARTIFACTS if not (args.skip_planetary and item["file"] == "de440s.bsp")]
    if not args.verify_only:
        args.dest.mkdir(parents=True, exist_ok=True)
    opener = build_opener(HTTPSHandler(), CheckedRedirect())
    failures = 0
    for record in records:
        try:
            if args.verify_only:
                if not valid(args.dest / record["file"], record):
                    raise ValueError("Missing or different artifact")
                result = "verified"
            else:
                result = fetch(record, args.dest, opener)
            print("OK", record["file"], result)
        except Exception as error:
            failures += 1
            print("FAILED", record["file"], str(error))
    print("Artifact verification only; no installation, integration or qualification.")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
