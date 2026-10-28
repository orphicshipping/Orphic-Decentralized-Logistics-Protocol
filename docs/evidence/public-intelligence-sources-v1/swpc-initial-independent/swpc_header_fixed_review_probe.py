import importlib.util
from email.message import Message
import json
import signal
import time
from unittest import mock

SOURCE = '/workspace/orphic-public-swpc-capture/platform/industrial-data-platform/python/public_source_capture.py'
spec = importlib.util.spec_from_file_location('swpc_review', SOURCE)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
RAW = b'[["time_tag","Kp","a_running","station_count"],["t",0,0,0]]'
class Response:
    status = 200
    def __init__(self):
        self.headers = Message(); self.headers['Content-Type'] = 'application/json'; self.offset = 0
    def geturl(self): return m.SOURCE_URL
    def read(self, count):
        part = RAW[self.offset:self.offset+count]; self.offset += len(part); return part
    def close(self): pass
class Opener:
    def __init__(self, r): self.r = r
    def open(self, request, **kwargs): return self.r
r = Response(); r.headers['Content-Encoding'] = 'identity'; r.headers['Content-Encoding'] = 'gzip'
caught = None; accepted = False
try: accepted = m.fetch_source(Opener(r)) == RAW
except m.CaptureError as exc: caught = str(exc)
print(json.dumps({'probe': 'duplicate_content_encoding', 'headers': r.headers.get_all('Content-Encoding'), 'body_accepted': accepted, 'refused': caught}))

class Slow(Response):
    def read(self, count):
        time.sleep(0.025)
        return super().read(1)
prior = signal.getsignal(signal.SIGALRM)
start = time.monotonic(); caught = None
with mock.patch.object(m, 'NETWORK_DEADLINE_SECONDS', 0.07):
    try: m.fetch_source(Opener(Slow()))
    except m.CaptureError as exc: caught = str(exc)
print(json.dumps({'probe':'dribble_deadline', 'refused':caught, 'elapsed_seconds': round(time.monotonic()-start, 4), 'handler_restored':signal.getsignal(signal.SIGALRM) == prior, 'timer_restored':signal.getitimer(signal.ITIMER_REAL) == (0.0,0.0)}))
