# Offline EOP extraction handoff

Engineering **asset**, not application integration or a coordinate transformation implementation. Python standard library only. The kit contains byte-identical copies of the source and official format. Originals remain untouched.

## Run

```sh
python eop-engineer-kit/eop_extract.py --date 2026-10-20
python eop-engineer-kit/eop_extract.py --mjd 61333
python eop-engineer-kit/eop_extract.py --date 2026-10-13 --observed-only
(cd eop-engineer-kit && python -m unittest -v)
```

Use Python 3.8+. Output is JSON including source line, file byte/line counts and SHA-256. Both selectors require an exact daily UTC midnight; fractional MJD is rejected, not rounded. Unavailable required Bulletin A `xp`, `yp`, or `ut1_minus_utc` causes exit 2 with a diagnostic. Optional missing values/errors are JSON `null`; real zero remains zero. No Bulletin B substitution occurs.

`--observed-only` rejects **every populated Bulletin A field flagged P**, including dX/dY, not merely the three required fields. Thus the 2026-10-20 example is accepted normally but rejected in observed-only mode because celestial-pole offsets are predicted. LOD has no dedicated source flag, and this switch cannot establish LOD quality or finality. Missing optional dX/dY are not rejected by this switch: consumers needing them must explicitly require them.

The default source path is relative to this asset, not the working directory. A changed file fails verification. An intentional replacement needs `--source FILE --sha256 REVIEWED_HASH`; no bypass flag or network fetch exists. A replacement must follow the retained 185-column minimum layout and daily epoch convention. The parser validates all records, date/MJD consistency, numeric syntax, allowed flags, negative errors and duplicates before returning any query.

## Provenance and fields

Retained official format: `readme.finals2000A`.
Source: https://maia.usno.navy.mil/ser7/finals2000A.all
Format: https://maia.usno.navy.mil/ser7/readme.finals2000A

Original manifest reports retrieval `2026-10-25T19:10:39.239423+00:00` and server Last-Modified `Thu, 22 Oct 2026 17:36:50 GMT`; these are provenance metadata, **not** the observation epoch. File contains 3,773,912 bytes and 20,074 lines.

- Source SHA-256: `95a61292c957fa74ed624bd4f7a84b1b984077e412b43ed39b99e092f38de9da`
- Format SHA-256: `3efb2c610012360391aed5c057489ff74539b78494a66b7f9b342d1843db9254`

Fixed columns are one-based/inclusive in the code. Bulletin A values include per-field error (same unit) and flags: PM flag applies to both xp/yp; UT1 flag to UT1−UTC; nutation flag to dX/dY. LOD has **no** flag in the source. Bulletin B has neither error columns nor flag columns; these are null, not inferred.

| Fields | Units | Meaning |
|---|---|---|
| xp, yp | arcsec | Polar motion |
| ut1_minus_utc | s | UT1 minus UTC, seconds of time |
| lod | ms | LOD field, milliseconds of time, as stored |
| dX, dY | mas | Celestial-pole offsets relative to IAU2000A; Bulletin A Free Core Nutation NOT removed |

`I` means IERS Bulletin A data, including rapid estimates; **it is not a guarantee of final accuracy**. `P` means prediction. The filename `finals2000A` does not make all its rows final or observed. Preserve Bulletin A/B distinction and prediction status downstream. Output numbers retain source units and precision to ordinary JSON binary floating-point representation; no hidden unit conversion occurs.

## Snapshot coverage (inclusive)

All populated-value ranges below are daily and contiguous except the explicitly split P ranges. `coverage.json` gives counts and MJD endpoints per field/flag; its min/max for dX/dY P spans a gap and must not be treated as continuous coverage.

| Bulletin / fields | Populated through (start 1973-01-02) | I data | P data |
|---|---|---|---|
| A xp, yp, UT1−UTC | 2027-10-29 | 1973-01-02–2026-10-22 | 2026-10-23–2027-10-29 |
| A LOD | 2026-10-21 | No flag | No flag |
| A dX, dY | 2027-01-11 | 1980-09-27–2026-10-13 | 1973-01-02–1980-09-26 and 2026-10-14–2027-01-11 |
| B xp, yp, UT1−UTC, dX, dY | 2026-09-01 | No source flag | No source flag |

The file continues with dated placeholders after usable required EOP values cease; date-row presence is **not** value availability. Error availability is independent of value availability and is always emitted explicitly. Query current/future dates only with a deliberate freshness and prediction policy; this is a frozen snapshot, not a live service.

## Integration boundary for main engineering agent

This asset closes offline retrieval of pinned, source-traceable daily EOP records. It does **not** implement WLS, interpolation, UT1/TT/TAI conversion, leap-second logic, Earth rotation, precession/nutation, frame transformations, position/velocity propagation, covariance, or accuracy acceptance. The integrating engineer still owns these capabilities and their end-to-end verification. For subdaily epochs, implement and validate time/rotation interpolation (including UT1 discontinuities at leap seconds) in that system; never silently select the nearest record. For SOFA or another downstream library, explicitly convert arcsec/mas to required angular units and milliseconds to required time units. Do not use UTC as TT or UT1. Do not treat optional missing offsets as physical zero without an explicit approved model policy.

No install, original-file changes, project-code integration, commit, or external sharing was performed. `test-results.txt` records seven passing tests: known retained record, all mapped fields/units, null vs zero, required-field rejection, malformed numbers/flags/dates, prediction gating, exact epoch lookup, pin mismatch, and complete retained-snapshot parsing. Tests establish extraction behavior, not transformation accuracy.
