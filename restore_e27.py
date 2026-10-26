import base64, gzip, hashlib, sys
from pathlib import Path
if len(sys.argv) != 3:
    raise SystemExit("Usage: python3 restore_e27.py E27-GGTO-20261024-ASSET.md NEW_OUTPUT_DIRECTORY")
p=Path(sys.argv[1]); out=Path(sys.argv[2])
if p.stat().st_size >= 4_000_000:
    raise SystemExit("Input exceeds this asset profile")
s=p.read_text(encoding="utf-8")
a="\n<!-- E27_GZIP_START -->\n```base64\n"; z="\n```\n<!-- E27_GZIP_END -->"
if s.count(a)!=1 or s.count(z)!=1:
    raise SystemExit("Missing or repeated E27 payload markers")
b=base64.b64decode("".join(s.split(a,1)[1].split(z,1)[0].split()),validate=True)
if len(b)!=1817615 or hashlib.sha256(b).hexdigest()!="27171d0498494b87e0f4f081177f705881f8d9ab771f82dc4649d2c338bbeb36":
    raise SystemExit("Gzip size/hash mismatch")
r=gzip.decompress(b)
if len(r)!=12176985 or hashlib.sha256(r).hexdigest()!="ea66f3141420e8ecf0c3f58c5ef3ab93e3d47a177140f98e310884c809902af5":
    raise SystemExit("RINEX size/hash mismatch")
lines=r.decode("ascii").splitlines()
if lines[297].strip()!="> STO E27 IFNV" or "GAGP" not in lines[298]:
    raise SystemExit("Expected source record missing")
out.mkdir(exist_ok=False)
(out/"BRD400DLR_S_20262970000_01D_MN.rnx.gz").write_bytes(b)
(out/"E27-source-lines-298-300.txt").write_text("\n".join(lines[297:300])+"\n")
print("Verified original gzip and decompressed RINEX; saved gzip and exact source excerpt. No software installed or executed.")
