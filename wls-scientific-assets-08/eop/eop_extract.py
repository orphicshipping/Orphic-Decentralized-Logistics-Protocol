#!/usr/bin/env python3
"""Offline, exact-epoch Bulletin A/B extractor; no interpolation or transforms."""
import argparse
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import re
import sys

PIN = '95a61292c957fa74ed624bd4f7a84b1b984077e412b43ed39b99e092f38de9da'
DEFAULT_SOURCE = Path(__file__).resolve().parent / 'finals2000A.all'
EPOCH = date(1858, 11, 17)
# Inclusive, one-based column locations from retained readme.finals2000A.
A = {
    'xp': (19, 27, 28, 36, 17, 'arcsec'),
    'yp': (38, 46, 47, 55, 17, 'arcsec'),
    'ut1_minus_utc': (59, 68, 69, 78, 58, 's'),
    'lod': (80, 86, 87, 93, None, 'ms'),
    'dX': (98, 106, 107, 115, 96, 'mas'),
    'dY': (117, 125, 126, 134, 96, 'mas'),
}
B = {'xp': (135,144,'arcsec'), 'yp': (145,154,'arcsec'),
     'ut1_minus_utc': (155,165,'s'), 'dX': (166,175,'mas'), 'dY': (176,185,'mas')}
REQUIRED = ('xp', 'yp', 'ut1_minus_utc')


def number(line, start, end):
    token = line[start-1:end].strip()
    if not token:
        return None
    if not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)', token):
        raise ValueError(f'invalid numeric field at columns {start}-{end}: {token!r}')
    return float(token)


def parse_record(line):
    if len(line) < 185:
        raise ValueError('record shorter than 185 fixed columns')
    mjd = number(line, 8, 15)
    if mjd is None or mjd != int(mjd):
        raise ValueError('snapshot daily MJD must be an integer UTC epoch')
    year, month, day = (int(line[s:e]) for s,e in ((0,2),(2,4),(4,6)))
    stamp = date(year + (1900 if mjd <= 51543 else 2000), month, day)
    if (stamp - EPOCH).days != mjd:
        raise ValueError('calendar date and MJD disagree')
    flags = {}
    for pos in (17,58,96):
        flag = line[pos-1].strip() or None
        if flag not in (None,'I','P'):
            raise ValueError(f'unknown flag at column {pos}: {flag!r}')
        flags[pos] = flag
    values = {}
    for name,(s,e,es,ee,fp,unit) in A.items():
        value, error = number(line,s,e), number(line,es,ee)
        flag = flags[fp] if fp else None
        if fp and value is not None and flag is None:
            raise ValueError(f'{name} has value without required source flag')
        if error is not None and error < 0:
            raise ValueError(f'{name} has negative error')
        values[name] = {'value':value,'error':error,'unit':unit,'error_unit':unit,
                        'flag':flag,'flag_column':fp}
    bull_b = {name: {'value':number(line,s,e), 'error':None, 'unit':unit,
                     'error_unit':unit, 'flag':None, 'flag_column':None}
              for name,(s,e,unit) in B.items()}
    return {'date_utc':stamp.isoformat(), 'epoch_utc':stamp.isoformat()+'T00:00:00Z',
            'mjd_utc':mjd, 'bulletin_a':values, 'bulletin_b':bull_b}


def load_source(path=DEFAULT_SOURCE, expected_sha256=PIN):
    raw = Path(path).read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != expected_sha256:
        raise ValueError(f'SHA-256 mismatch: expected {expected_sha256}, found {digest}')
    records = {}
    for lineno, line in enumerate(raw.decode('ascii').splitlines(), 1):
        try:
            record = parse_record(line)
            if record['mjd_utc'] in records:
                raise ValueError('duplicate MJD')
            record['source_line'] = lineno
            records[record['mjd_utc']] = record
        except ValueError as exc:
            raise ValueError(f'line {lineno}: {exc}') from exc
    return records, {'file':Path(path).name, 'sha256':digest,
                     'bytes':len(raw), 'lines':len(records)}


def query(records, mjd, observed_only=False):
    if mjd not in records:
        raise ValueError('exact UTC daily epoch not present; no interpolation performed')
    record = records[mjd]
    missing = [name for name in REQUIRED if record['bulletin_a'][name]['value'] is None]
    if missing:
        raise ValueError('required Bulletin A values unavailable: '+', '.join(missing))
    # Applies to every populated A field that actually has a source flag.
    predicted = [name for name,v in record['bulletin_a'].items()
                 if v['value'] is not None and v['flag'] == 'P']
    if observed_only and predicted:
        raise ValueError('prediction excluded by --observed-only: '+', '.join(predicted))
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    selector = parser.add_mutually_exclusive_group(required=True)
    selector.add_argument('--date', help='exact UTC midnight YYYY-MM-DD')
    selector.add_argument('--mjd', help='exact daily MJD UTC; no rounding')
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--sha256', default=PIN, help='explicit replacement pin; never bypasses verification')
    parser.add_argument('--observed-only', action='store_true', help='reject any populated Bulletin A field flagged P; LOD has no flag')
    args = parser.parse_args()
    try:
        mjd = Decimal((date.fromisoformat(args.date)-EPOCH).days) if args.date else Decimal(args.mjd)
        if not mjd.is_finite() or mjd != int(mjd):
            raise ValueError('use an exact daily integer MJD; interpolation is not implemented')
        records, receipt = load_source(args.source, args.sha256)
        record = query(records, int(mjd), args.observed_only)
        print(json.dumps({'source_receipt':receipt, 'record':record, 'caveats':[
            'I is IERS Bulletin A data (including rapid estimates), not a guarantee of final accuracy; P is prediction.',
            'Bulletin B is separate; no silent fallback or mixing with Bulletin A.',
            'LOD has no dedicated flag in this source. Null denotes absent data, error, or flag, never zero.',
            'dX/dY are relative to IAU2000A; Free Core Nutation is not removed in Bulletin A.',
            'UTC daily epochs only; no interpolation, time-scale conversion, leap-second handling, or frame transform.'
        ]}, indent=2, allow_nan=False))
    except (ValueError, InvalidOperation, OSError, OverflowError) as exc:
        parser.exit(2, f'error: {exc}\n')

if __name__ == '__main__':
    main()
