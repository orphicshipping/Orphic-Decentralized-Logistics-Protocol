#!/usr/bin/env python3
"""Build the verified PROJ and SOFA sources into a local prefix.

The cache is verified before anything is extracted. System packages are not
installed. National datum shifts are not run. The Vallado archive is a Visual
Studio tree and is not built here; satellite.js remains the SGP4 runtime.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "artifacts" / "spatial-dependencies"
BUILD = ROOT / "artifacts" / "spatial-build"
SRC = BUILD / "src"
PREFIX = BUILD / "prefix"
FETCH = ROOT / "tools" / "fetch_spatial_dependencies.py"


def run(command, cwd):
    print("+", " ".join(command), flush=True)
    subprocess.run(command, cwd=cwd, check=True)


def main():
    verify = subprocess.run(
        [sys.executable, str(FETCH), "--verify-only", "--dest", str(CACHE)],
        check=False,
    )
    if verify.returncode != 0:
        print("Refusing to build: artifact verification failed.", file=sys.stderr)
        return verify.returncode
    SRC.mkdir(parents=True, exist_ok=True)
    sofa_src = SRC / "sofa" / "20231011" / "c" / "src"
    if not sofa_src.is_dir():
        run(["tar", "-xzf", str(CACHE / "sofa_c-20231011.tar.gz"), "-C", str(SRC)], ROOT)
    proj_src = SRC / "proj-9.9.0"
    if not proj_src.is_dir():
        run(["tar", "-xzf", str(CACHE / "proj-9.9.0.tar.gz"), "-C", str(SRC)], ROOT)
    run(["make", "-j", str(os.cpu_count() or 2)], sofa_src)
    bin_dir = BUILD / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    sofa_tool = bin_dir / "sofa-dtdb"
    sofa_c2t = bin_dir / "sofa-c2t"
    run(
        [
            "gcc",
            "-O2",
            "-I",
            str(sofa_src),
            "-o",
            str(sofa_tool),
            str(ROOT / "tools" / "sofa_dtdb.c"),
            str(sofa_src / "libsofa_c.a"),
            "-lm",
        ],
        ROOT,
    )
    run(
        [
            "gcc",
            "-O2",
            "-I",
            str(sofa_src),
            "-o",
            str(sofa_c2t),
            str(ROOT / "tools" / "sofa_c2t.c"),
            str(sofa_src / "libsofa_c.a"),
            "-lm",
        ],
        ROOT,
    )
    proj_prefix = PREFIX / "proj"
    proj_build = BUILD / "proj-build"
    link_dir = BUILD / "liblink"
    link_dir.mkdir(parents=True, exist_ok=True)
    stdlib = link_dir / "libstdc++.so"
    if not stdlib.exists():
        stdlib.symlink_to("/usr/lib/x86_64-linux-gnu/libstdc++.so.6")
    os.environ["LIBRARY_PATH"] = str(link_dir) + os.pathsep + os.environ.get("LIBRARY_PATH", "")
    if not (proj_prefix / "bin" / "projinfo").is_file():
        if proj_build.exists():
            run(["rm", "-rf", str(proj_build)], ROOT)
        run(
            [
                "cmake",
                "-S",
                str(proj_src),
                "-B",
                str(proj_build),
                "-DCMAKE_C_COMPILER=gcc",
                "-DCMAKE_CXX_COMPILER=g++",
                "-DCMAKE_BUILD_TYPE=Release",
                f"-DCMAKE_INSTALL_PREFIX={proj_prefix}",
                "-DBUILD_TESTING=OFF",
                "-DENABLE_TIFF=ON",
                "-DENABLE_CURL=OFF",
                "-DBUILD_PROJSYNC=OFF",
                "-DBUILD_SHARED_LIBS=ON",
            ],
            ROOT,
        )
        run(["cmake", "--build", str(proj_build), "-j", str(os.cpu_count() or 2)], ROOT)
        run(["cmake", "--install", str(proj_build)], ROOT)
    proj_banner = subprocess.run([str(proj_prefix / "bin" / "proj")], check=False, capture_output=True, text=True)
    version = (proj_banner.stdout + proj_banner.stderr).strip().splitlines()[0]
    if "9.9.0" not in version:
        print("Built PROJ version is not 9.9.0:", version, file=sys.stderr)
        return 1
    sample = subprocess.check_output(
        [str(sofa_tool), "2451545.0", "0", "0.5", "0", "0", "0"],
        text=True,
    )
    if "model=iauDtdb" not in sample or "qualified=false" not in sample:
        print("SOFA tool did not identify iauDtdb.", file=sys.stderr)
        return 1
    receipt = {
        "verifiedBeforeBuild": True,
        "transformationsQualified": False,
        "nationalDatumExecuted": False,
        "systemInstall": False,
        "proj": {
            "version": "9.9.0",
            "banner": version,
            "prefix": str(proj_prefix),
            "source": "proj-9.9.0.tar.gz",
            "built": True,
        },
        "sofa": {
            "version": "20231011",
            "tool": str(sofa_tool),
            "library": str(sofa_src / "libsofa_c.a"),
            "model": "iauDtdb",
            "built": True,
        },
        "sgp4Reference": {
            "built": False,
            "reason": "AIAA-2006-6753.zip is a Visual Studio tree. satellite.js remains the TEME runtime.",
        },
        "spice": {"built": False, "reason": "The SPICE toolkit is not in the pinned set. de440s.bsp is not loaded."},
    }
    (BUILD / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print("Built pinned PROJ 9.9.0 and SOFA 20231011. No transformation was qualified.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as error:
        print("Build failed:", error, file=sys.stderr)
        raise SystemExit(error.returncode or 1)
