from pathlib import Path
import hashlib
import importlib.util
import json

def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result); return result

m = module('swpc_object_frozen', '/tmp/swpc-object-review-frozen.py')
baseline = module('swpc_object_baseline', '/tmp/swpc-object-review-baseline.py')
AT = '2026-10-28T12:34:56.789Z'
RAW = b'\r\n[{ "station_count":8,"time_tag":"2026-10-21T00:00:00","Kp":3.67,"a_running":22 }]\r\n'
def encoded(value): return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

def accept(name, raw):
    result = m.prepare_capture('review-tenant', raw, AT)
    obs = result['retentionRequest']['observation']
    checks = [obs['rawDocumentJson'].encode('utf-8') == raw,
              obs['rawUtf8Digest'] == 'sha256:' + hashlib.sha256(raw).hexdigest(),
              obs['retrievedAt'] == AT,
              obs['sourceTimeInterpretation'] == 'RAW_SOURCE_LABELS_ONLY',
              'observedAt' not in obs,
              obs['standing'] == 'UNADMITTED', result['retained'] is False]
    if not all(checks): raise RuntimeError('Acceptance invariants failed: ' + name)
    return {'name':name,'accepted':True,'raw_exact':True}

def refuse(name, raw):
    try: m.prepare_capture('review-tenant', raw, AT)
    except m.CaptureError: return {'name':name,'refused':True}
    raise RuntimeError('Expected rejection: ' + name)

try: baseline.prepare_capture('review-tenant', RAW, AT)
except baseline.CaptureError as exc:
    before = {'accepted':False,'error':str(exc)}
else: raise RuntimeError('Baseline unexpectedly accepted object rows')

positive = [
 ('actual_example_whitespace_key_order', RAW),
 ('missing_null_zero_distinctions', encoded([{'time_tag':'raw label'}, {'time_tag':'2026-10-21T03:00:00','Kp':None}, {'time_tag':'t','Kp':0,'a_running':0,'station_count':0}])),
 ('128_records', encoded([{'time_tag':'t'}] * 128)),
 ('128_utf8_byte_time', encoded([{'time_tag':'é' * 64}])),
 ('raw_time_not_inferred', encoded([{'time_tag':'2026-10-21T00:00:00', 'Kp':'0'}])),
]
negative = [
 ('129_records', encoded([{'time_tag':'t'}] * 129)),
 ('130_utf8_byte_time', encoded([{'time_tag':'é' * 65}])),
 ('129_ascii_byte_time', encoded([{'time_tag':'x' * 129}])),
 ('missing_time_in_later_row', encoded([{'time_tag':'t'}, {'Kp':0}])),
 ('null_time_in_later_row', encoded([{'time_tag':'t'}, {'time_tag':None}])),
 ('bool_time', encoded([{'time_tag':False}])),
 ('empty_time', b'[{"time_tag":""}]'),
 ('unknown_null_field', b'[{"time_tag":"t","unknown":null}]'),
 ('case_variant_key', b'[{"time_tag":"t","kp":0}]'),
 ('escaped_duplicate_known_key', b'[{"time_tag":"t","K\\u0070":0,"Kp":1}]'),
 ('escaped_duplicate_time', b'[{"time_tag":"t","time_\\u0074ag":"u"}]'),
 ('nested_list', b'[{"time_tag":"t","station_count":[]}]'),
 ('nested_object', b'[{"time_tag":"t","a_running":{}}]'),
 ('overflow_number', b'[{"time_tag":"t","Kp":1e999}]'),
 ('nonfinite_constant', b'[{"time_tag":"t","Kp":NaN}]'),
 ('optional_bool', b'[{"time_tag":"t","a_running":false}]'),
 ('mixed_scalar_row', b'[{"time_tag":"t"},0]'),
 ('mixed_table_row', b'[{"time_tag":"t"},["t",0,0,0]]'),
]
accepted = [accept(name, raw) for name,raw in positive]
refused = [refuse(name,raw) for name,raw in negative]
print(json.dumps({'source_sha256':hashlib.sha256(Path('/tmp/swpc-object-review-frozen.py').read_bytes()).hexdigest(), 'baseline_actual_example':before,'positive_vectors':accepted,'negative_vectors':refused,'network_requests':0},sort_keys=True))
