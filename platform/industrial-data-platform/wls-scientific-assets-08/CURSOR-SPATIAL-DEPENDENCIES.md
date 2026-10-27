# Cursor handoff: pinned spatial dependencies

This replaces the unsupported multipart ZIP attachment workflow. This is a text document with a complete Python downloader embedded below. Do not attach the binary .001–.008 pieces to Cursor chat.

## Instruction to give Cursor

Read this document in the project. Inspect the existing repository instructions and working tree first; preserve all existing work. Save the embedded Python program as `tools/fetch_spatial_dependencies.py` only if that path is unused; otherwise choose a new path without replacing the existing file. The script is self-contained and uses only the Python 3.9+ standard library.

Run it in the already-authorized development environment with the explicit destination `artifacts/spatial-dependencies`. Keep this downloaded cache outside version control using the project's existing artifact policy; do not change access permissions or upload the blobs elsewhere. Do not install software, extract/run downloaded code, create credentials, fetch live receiver data, push, deploy, or relax existing holds as part of this handoff.

Commands (use `python` in an environment where it identifies Python 3.9+, or `python3` as appropriate):

```text
python tools/fetch_spatial_dependencies.py --dest artifacts/spatial-dependencies
python tools/fetch_spatial_dependencies.py --verify-only --dest artifacts/spatial-dependencies
```

`--skip-planetary` omits the optional DE440s kernel. By default, all 15 artifacts are included. No package installation is performed.

If a destination file exists with different content, preserve it and report the conflict. If an upstream file differs from the pinned SHA-256 or size, stop that artifact, report expected versus actual state, and do not silently update the pin. Continue independent artifacts. Dynamic EOP series and announcement pages can legitimately change; that needs a new reviewed snapshot, not disabling verification. Exit code 0 means selected bytes verified, not platform qualification.

Report the exact destination, successful/missing artifacts, and any hash or network failure. Do not mark transformations implemented simply because their dependencies downloaded.

## Scope and compatibility

Included: PROJ9.9.0 source; SOFA2023-10-11 C source; Vallado/CelesTrak SGP4 source/tests; four versioned Canadian geoid/height/velocity grids; Earth orientation series and format; NAIF leap-second kernel; TAI–UTC history; USNO leap confirmation snapshot; optional DE440s SPK and its summary.

Canadian grids deliberately preserve their actual v6/v7 references. They are not current NAD83(CSRS)v8 artifacts, and the v6 geoid cannot automatically be chained with a v7 velocity model. Missing realization/epoch compatibility must refuse the operation.

SOFA plus appropriate EOP/time handling does not require SPICE for terrestrial/celestial conversion. SGP4 does not require a planetary SPK. DE440s is not an Earth-orientation kernel. Epoch-specific Galileo/GPS broadcast GGTO records, receiver permission, independent survey checkpoints and local-frame ties are not supplied here. Admission policy, production identity and remote custody remain separate blockers.

## Verification of this handoff

The program's verify-only mode successfully checked all 15 previously downloaded artifacts locally. Independent offline mocked checks also passed download/reuse, mismatch preservation, short/oversize/hash rejection, temporary cleanup, symlink refusal and unsafe redirect rejection. The downloaded source packages were not executed. That does not guarantee that mutable upstream URLs will still serve the same bytes when Cursor runs this script.

## Complete downloader

Save the following block verbatim as the Python file described above. It contains the source URLs, expected sizes and hashes, so no separate JSON attachment is required.

```python
#!/usr/bin/env python3
"""Download pinned public artifacts; never install, extract, or execute them."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlparse
from urllib.request import HTTPSHandler, HTTPRedirectHandler, build_opener

ARTIFACTS = json.loads(r'''
[
  {
    "file": "proj-9.9.0.tar.gz",
    "url": "https://download.osgeo.org/proj/proj-9.9.0.tar.gz",
    "final_url": "https://download.osgeo.org/proj/proj-9.9.0.tar.gz",
    "bytes": 6048023,
    "sha256": "791a0610547eeabb17006cfd49cdbd2034f3240f47ed5e88a1031811f4e2bcf3"
  },
  {
    "file": "ca_nrc_CGG2013an83.tif",
    "url": "https://cdn.proj.org/ca_nrc_CGG2013an83.tif",
    "final_url": "https://cdn.proj.org/ca_nrc_CGG2013an83.tif",
    "bytes": 11031336,
    "sha256": "a129e9e9b023bb5c7133b3a91e41f1d528892fc28e99dcecb251cd71292968cb"
  },
  {
    "file": "ca_nrc_HT2_2010v70.tif",
    "url": "https://cdn.proj.org/ca_nrc_HT2_2010v70.tif",
    "final_url": "https://cdn.proj.org/ca_nrc_HT2_2010v70.tif",
    "bytes": 2825243,
    "sha256": "5033fa377cb734a99a849b11bf6f8e99ec998b131224969f00f22f966456b773"
  },
  {
    "file": "ca_nrc_NAD83v70VG.tif",
    "url": "https://cdn.proj.org/ca_nrc_NAD83v70VG.tif",
    "final_url": "https://cdn.proj.org/ca_nrc_NAD83v70VG.tif",
    "bytes": 1110006,
    "sha256": "bfa4f958bd8ff287736fd2595bb524d874de88e6fa0670846abdb8394ab7587b"
  },
  {
    "file": "finals2000A.all",
    "url": "https://maia.usno.navy.mil/ser7/finals2000A.all",
    "final_url": "https://maia.usno.navy.mil/ser7/finals2000A.all",
    "bytes": 3773912,
    "sha256": "95a61292c957fa74ed624bd4f7a84b1b984077e412b43ed39b99e092f38de9da"
  },
  {
    "file": "readme.finals2000A",
    "url": "https://maia.usno.navy.mil/ser7/readme.finals2000A",
    "final_url": "https://maia.usno.navy.mil/ser7/readme.finals2000A",
    "bytes": 1830,
    "sha256": "3efb2c610012360391aed5c057489ff74539b78494a66b7f9b342d1843db9254"
  },
  {
    "file": "AIAA-2006-6753.zip",
    "url": "https://celestrak.org/publications/AIAA/2006-6753/AIAA-2006-6753.zip",
    "final_url": "https://celestrak.org/publications/AIAA/2006-6753/AIAA-2006-6753.zip",
    "bytes": 1248284,
    "sha256": "3642043b706c76be87cf012db3f22e04da6b80498d00f515e51879e0ffadc115"
  },
  {
    "file": "naif0012.tls",
    "url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls",
    "final_url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls",
    "bytes": 5257,
    "sha256": "678e32bdb5a744117a467cd9601cd6b373f0e9bc9bbde1371d5eee39600a039b"
  },
  {
    "file": "ca_nrc_README.txt",
    "url": "https://cdn.proj.org/ca_nrc_README.txt",
    "final_url": "https://cdn.proj.org/ca_nrc_README.txt",
    "bytes": 19922,
    "sha256": "35d787e3b4b1895ce71f62c2bd162744918397c5230ebbfcbae991fe4b2eeaef"
  },
  {
    "file": "ca_nrc_HT2_2010v70_CGG2013a.tif",
    "url": "https://cdn.proj.org/ca_nrc_HT2_2010v70_CGG2013a.tif",
    "final_url": "https://cdn.proj.org/ca_nrc_HT2_2010v70_CGG2013a.tif",
    "bytes": 2187252,
    "sha256": "6f1f405626f6b132d42b84584f31cadb88e038026ca692b5b3a61cd82fb92e11"
  },
  {
    "file": "de440s.bsp",
    "url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp",
    "final_url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp",
    "bytes": 32726016,
    "sha256": "c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2"
  },
  {
    "file": "planetary_summaries.txt",
    "url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/aa_summaries.txt",
    "final_url": "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/aa_summaries.txt",
    "bytes": 12911,
    "sha256": "2b34f045b63731a6a315a83b1e2f240dd208a4b5a19ee3419be0573485c15f87"
  },
  {
    "file": "sofa_c-20231011.tar.gz",
    "url": "https://www.iausofa.org/s/sofa_c-20231011tar.gz",
    "final_url": "https://static1.squarespace.com/static/68caa251ae552a6213e8764b/t/68d3f1e498fb781111a023da/1758720484117/sofa_c-20231011.tar.gz",
    "bytes": 3055571,
    "sha256": "d9c10833cae8b4d9361a0ffda31ec361fd1262362025bec4d4e51a880150ace2"
  },
  {
    "file": "tai-utc.dat",
    "url": "https://maia.usno.navy.mil/ser7/tai-utc.dat",
    "final_url": "https://maia.usno.navy.mil/ser7/tai-utc.dat",
    "bytes": 3321,
    "sha256": "3524e1ae34d67e858873a89e59983bbc5bd100221da898e796c1b36036a310c3"
  },
  {
    "file": "usno-leap-second-announcement.html",
    "url": "https://maia.usno.navy.mil/products/leap-second",
    "final_url": "https://maia.usno.navy.mil/products/leap-second",
    "bytes": 4644,
    "sha256": "3cd1c85b58a7d5dcf4c86ec68775ced36c29e8df27d15bfec61c4ef884beac9a"
  }
]
''')

ALLOWED_HOSTS = frozenset({urlparse(a['url']).hostname for a in ARTIFACTS} |
                          {urlparse(a['final_url']).hostname for a in ARTIFACTS})

class CheckedRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlparse(newurl)
        if parsed.scheme != 'https' or parsed.hostname not in ALLOWED_HOSTS:
            raise ValueError('Unapproved redirect: ' + newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def valid(path, record):
    if path.is_symlink() or not path.is_file():
        return False
    if path.stat().st_size != record['bytes']:
        return False
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest() == record['sha256']

def fetch(record, destination, opener):
    target = destination / record['file']
    if target.exists() or target.is_symlink():
        if valid(target, record):
            return 'already verified'
        raise ValueError('Existing file differs; preserved without overwrite: ' + str(target))
    fd, name = tempfile.mkstemp(prefix='.download-', dir=destination)
    temp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as output:
            with opener.open(record['url'], timeout=60) as response:
                parsed = urlparse(response.url)
                if parsed.scheme != 'https' or parsed.hostname not in ALLOWED_HOSTS:
                    raise ValueError('Unapproved response URL')
                count = 0
                while True:
                    block = response.read(1024 * 1024)
                    if not block:
                        break
                    count += len(block)
                    if count > record['bytes']:
                        raise ValueError('Size differs from pinned snapshot')
                    output.write(block)
        if not valid(temp, record):
            raise ValueError('SHA-256 or size differs; do not repin automatically')
        # Exclusive creation refuses existing files, including races/symlinks.
        # If interrupted during copy, a partial target stays unverified and must
        # be explicitly inspected/removed before retrying. It is never reused.
        with target.open('xb') as output, temp.open('rb') as source:
            for block in iter(lambda: source.read(1024 * 1024), b''):
                output.write(block)
        if not valid(target, record):
            raise ValueError('Post-write verification failed')
        return 'downloaded and verified'
    finally:
        temp.unlink(missing_ok=True)

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--dest', type=Path, default=Path('artifacts/spatial-dependencies'))
    ap.add_argument('--verify-only', action='store_true', help='No network and no writes')
    ap.add_argument('--skip-planetary', action='store_true', help='Omit optional DE440s SPK')
    args = ap.parse_args()
    records = [a for a in ARTIFACTS if not (args.skip_planetary and a['file'] == 'de440s.bsp')]
    if not args.verify_only:
        args.dest.mkdir(parents=True, exist_ok=True)
    opener = build_opener(HTTPSHandler(), CheckedRedirect())
    failures = 0
    for record in records:
        try:
            if args.verify_only:
                if not valid(args.dest / record['file'], record):
                    raise ValueError('Missing or different artifact')
                result = 'verified'
            else:
                result = fetch(record, args.dest, opener)
            print('OK', record['file'], result)
        except Exception as error:
            failures += 1
            print('FAILED', record['file'], str(error))
    print('Artifact verification only; no installation, integration or qualification.')
    return 1 if failures else 0

if __name__ == '__main__':
    raise SystemExit(main())

```
