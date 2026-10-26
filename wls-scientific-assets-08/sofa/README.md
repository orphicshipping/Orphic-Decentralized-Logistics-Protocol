# SOFA C 2023-10-11 — portable engineering asset

This is a dependency source/build/test handoff, not a project implementation or
an assertion that the destination application is integrated. It contains the
original SOFA C source archive unchanged, the complete SOFA license, an offline
Python-standard-library build/check script, and a small real `iauDtdb` caller.
No repository wiring, global installation, network download, or deployment is
performed. This kit is not provided or endorsed by SOFA.

## Reproduce on Linux / WSL

Prerequisites already installed: Python 3.8+, GCC, GNU make, ar, libc development
headers and libm. Tools must be available on the standard `/bin:/usr/bin` path.
The script deliberately does not install missing prerequisites.

From this directory:

```sh
python3 test_guardrails.py
python3 build_and_check.py --output-parent /tmp
```

`--output-parent` must be an existing writable directory. Each invocation creates
a fresh private `sofa-build-*` child; it never reuses an existing source/build
folder. Save the JSON result printed to stdout. The indicated directory contains:

- `build-receipt.json`: platform/compiler, pinned source digest, library digest,
  commands, exit status, time bounds, logs, and smoke result.
- `sofa/20231011/c/src/libsofa_c.a`: local platform static library.
- `sofa/20231011/c/src/sofa.h` and `sofam.h`: original headers.
- `dtdb_smoke`, the standalone executable, and `command-*.log`.

The commands are `make -j2`, then **`make check`**, then compile/run the smoke
caller. Do not follow the upstream make output's suggestion to use `make test`:
that target has installation prerequisites. This kit never invokes `make test`,
`make install`, sudo, or any network command. Its subprocesses are time-bounded;
on timeout, the whole subprocess group is killed. Inherited make/compiler
settings are not accepted. This is not an OS-level sandbox against an attacker
who can replace the local toolchain or edit this kit.

Native Windows/MSVC is not implemented or verified. WSL instructions use the
Linux toolchain; this delivery was tested on Linux, not separately on WSL.
Rebuild on the intended platform rather than copying the Linux `.a` to another
ABI. Reproducible workflow and source pinning do not promise bit-identical
libraries across compilers/platforms.

## Source integrity and extraction

Bundled archive: `sofa_c-20231011.tar.gz`

SHA-256:
`d9c10833cae8b4d9361a0ffda31ec361fd1262362025bec4d4e51a880150ace2`

The archive was supplied from the previously downloaded official SOFA source.
This digest records the supplied bytes; it is not a newly independently verified
publisher signature or publisher checksum. The script has no hash-override
option: changed bytes are rejected before any output directory or build is made.
Use `--archive PATH` only to locate another copy of these exact bytes.

Extraction checks all members before writing; absolute paths, traversal, backslash
or drive-style paths, duplicate members, symlinks, hardlinks, and special files
are refused. Input and unpacked-size limits are enforced. Upstream source files
are never edited, and their license notices remain intact. `SOFA-LICENSE.txt` is
an unchanged copy of the archive's `sofa/20231011/c/doc/copyr.lis`.

## Numeric evidence and limits

`dtdb_smoke.c` calls the actual linked `iauDtdb`, not a surrogate model. Inputs,
reference value and tolerance come from upstream `src/t_sofa_c.c:t_dtdb`:

- Inputs: `(2448939.5, 0.123, 0.76543, 5.0123, 5525.242, 3190.0)`.
- Expected: `-0.1280368005936998991e-2` seconds.
- Absolute tolerance: `1e-15` seconds; non-finite output fails.

The caller is a separately marked harness with a diagnostic main, not a modified
SOFA function. License terms are reproduced in full in this distribution.

`evidence/` records the actual local Linux x86_64 / GCC 14.2.0 run:
`make check` reports `t_sofa_c validation successful`; smoke absolute error is
`3.47e-18` seconds, passing `1e-15`. Every build/check command exited zero.
The guardrail tests verify wrong-hash refusal before output creation, unsafe
archive rejection before writes, and ordinary-file extraction.

These checks demonstrate this asset builds and its official test suite and
reference smoke case pass locally. They do **not** validate the destination
application's time-scale conventions, units, leap-second data, interop, ABI,
packaging, CI, native Windows build, or end-to-end scientific result. The main
engineer must choose and verify those target-specific integration details.
No destination project files were changed by this asset build.
