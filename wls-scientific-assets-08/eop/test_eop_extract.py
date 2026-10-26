import hashlib
from pathlib import Path
import tempfile
import unittest
import eop_extract as e

# Exact first retained line, not invented physical values.
KNOWN = '73 1 2 41684.00 I  0.120733 0.009786  0.136966 0.015902  I 0.8084178 0.0002710  0.0000 0.1916  P    -0.766    0.199    -0.720    0.300   .143000   .137000   .8075000   -18.637    -3.667  '


def replace(line, start, end, value):
    assert len(value) == end-start+1
    return line[:start-1]+value+line[end:]


class Tests(unittest.TestCase):
    def test_known_record_columns_units(self):
        r = e.parse_record(KNOWN)
        self.assertEqual(r['date_utc'], '1973-01-02')
        self.assertEqual(r['mjd_utc'],41684)
        expected = {'xp':(.120733,.009786,'arcsec','I'), 'yp':(.136966,.015902,'arcsec','I'),
                    'ut1_minus_utc':(.8084178,.0002710,'s','I'), 'lod':(0,.1916,'ms',None),
                    'dX':(-.766,.199,'mas','P'), 'dY':(-.720,.300,'mas','P')}
        for name,(value,error,unit,flag) in expected.items():
            got = r['bulletin_a'][name]
            self.assertEqual((got['value'],got['error'],got['unit'],got['flag']), (value,error,unit,flag))
        for name,value in {'xp':.143,'yp':.137,'ut1_minus_utc':.8075,'dX':-18.637,'dY':-3.667}.items():
            self.assertEqual(r['bulletin_b'][name]['value'], value)

    def test_missing_null_and_required_rejection(self):
        r = e.parse_record(replace(KNOWN,19,36,' '*18))
        self.assertIsNone(r['bulletin_a']['xp']['value'])
        self.assertIsNone(r['bulletin_a']['xp']['error'])
        with self.assertRaisesRegex(ValueError,'required'):
            e.query({41684:r},41684)
        r = e.parse_record(replace(KNOWN,80,93,' '*14))
        self.assertIsNone(r['bulletin_a']['lod']['value'])
        e.query({41684:r},41684)

    def test_prediction_explicit_not_automatically_rejected(self):
        r = e.parse_record(KNOWN)
        self.assertEqual(e.query({41684:r},41684)['bulletin_a']['dX']['flag'],'P')
        with self.assertRaisesRegex(ValueError,'prediction'):
            e.query({41684:r},41684,True)
        r = e.parse_record(replace(KNOWN,96,96,'I'))
        e.query({41684:r},41684,True)

    def test_malformed(self):
        for line in [KNOWN[:100],replace(KNOWN,17,17,'X'),replace(KNOWN,17,17,' '),
                     replace(KNOWN,19,27,'      nan'),replace(KNOWN,28,36,'-0.009786'),
                     replace(KNOWN,8,15,'41684.50'),replace(KNOWN,5,6,' 3')]:
            with self.subTest(line=line), self.assertRaises(ValueError):
                e.parse_record(line)

    def test_no_nearest_or_interpolation(self):
        r = e.parse_record(KNOWN)
        for mjd in (41684.5,41683):
            with self.assertRaises(ValueError): e.query({41684:r},mjd)

    def test_pin_rejects_changed_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/'fixture'
            p.write_text(KNOWN+'\n',encoding='ascii')
            with self.assertRaisesRegex(ValueError,'SHA-256 mismatch'): e.load_source(p)
            records,receipt=e.load_source(p,hashlib.sha256(p.read_bytes()).hexdigest())
            self.assertEqual(receipt['lines'],1)
            self.assertEqual(records[41684]['source_line'],1)

    def test_retained_snapshot(self):
        records,receipt = e.load_source()
        self.assertEqual(receipt['sha256'],e.PIN)
        self.assertEqual(receipt['lines'],20074)
        self.assertEqual(e.DEFAULT_SOURCE.read_text().splitlines()[0],KNOWN)
        self.assertEqual(records[41684]['bulletin_a'],e.parse_record(KNOWN)['bulletin_a'])
        self.assertEqual(e.query(records,61333)['date_utc'],'2026-10-20')
        for r in records.values():
            if any(r['bulletin_a'][x]['value'] is None for x in e.REQUIRED):
                with self.assertRaises(ValueError): e.query(records,r['mjd_utc'])

if __name__ == '__main__': unittest.main()
