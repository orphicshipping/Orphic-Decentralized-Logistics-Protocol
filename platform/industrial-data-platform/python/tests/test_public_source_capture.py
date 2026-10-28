from __future__ import annotations

from datetime import datetime, timezone
from email.message import Message
import hashlib
import io
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import urllib.error

from python import public_source_capture as capture


AT = "2026-10-28T12:34:56.789Z"
RAW = b'\r\n[["time_tag","Kp","a_running","station_count"],\r\n["2026-10-28 12:00:00.000","0",null,0]]\r\n'


class Response:
    status = 200
    def __init__(self, body: bytes = RAW, *, content_length: str | None = None):
        self.body = body; self.offset = 0; self.closed = False; self.read_sizes: list[int] = []
        self.headers = Message(); self.headers["Content-Type"] = "application/json; charset=utf-8"
        if content_length is not None:
            self.headers["Content-Length"] = content_length

    def geturl(self):
        return capture.SOURCE_URL

    def read(self, count):
        self.read_sizes.append(count)
        result = self.body[self.offset:self.offset + count]; self.offset += len(result)
        return result

    def close(self):
        self.closed = True


class Opener:
    def __init__(self, response):
        self.response = response; self.requests = []

    def open(self, request, **kwargs):
        self.requests.append((request, kwargs)); return self.response


class CapturePreparationTests(unittest.TestCase):
    def test_official_object_rows_preserve_actual_shape_without_reencoding(self):
        raw = b'\r\n[{"time_tag":"2026-10-21T00:00:00","Kp":3.67,"a_running":22,"station_count":8}]\r\n'
        draft = capture.prepare_capture("tenant-a", raw, AT)
        observation = draft["retentionRequest"]["observation"]
        self.assertEqual(observation["rawDocumentJson"].encode("utf-8"), raw)
        self.assertEqual(observation["rawUtf8Digest"], "sha256:" + hashlib.sha256(raw).hexdigest())
        self.assertEqual(json.loads(observation["rawDocumentJson"])[0], {"time_tag": "2026-10-21T00:00:00", "Kp": 3.67, "a_running": 22, "station_count": 8})
        self.assertNotIn("observedAt", observation)
        self.assertEqual(observation["sourceTimeInterpretation"], "RAW_SOURCE_LABELS_ONLY")

    def test_object_missing_null_and_zero_are_distinct_raw_evidence(self):
        rows = [{"time_tag": "2026-10-21T00:00:00"},
                {"time_tag": "2026-10-21T03:00:00", "Kp": None, "station_count": None},
                {"time_tag": "2026-10-21T06:00:00", "Kp": 0, "a_running": 0, "station_count": 0}]
        raw = json.dumps(rows).encode()
        parsed = json.loads(capture.prepare_capture("tenant-a", raw, AT)["retentionRequest"]["observation"]["rawDocumentJson"])
        self.assertEqual(parsed, rows); self.assertNotIn("Kp", parsed[0]); self.assertIsNone(parsed[1]["Kp"])
        self.assertEqual(parsed[2]["Kp"], 0)

    def test_unknown_nested_ambiguous_or_mixed_object_product_rows_are_refused(self):
        invalid = [b'[{"time_tag":"t","Kp":1,"admin":true}]', b'[{"time_tag":"t","Kp":{"x":1}}]',
                   b'[{"time_tag":"t","Kp":NaN}]', b'[{"time_tag":"t","Kp":1e999}]',
                   b'[{"time_tag":"t","Kp":1,"Kp":2}]', b'[{"time_tag":"t","Kp":true}]',
                   b'[{"time_tag":null,"Kp":1}]', b'[{"time_tag":"","Kp":1}]', b'[{"Kp":1}]',
                   b'[{"time_tag":"t"},["t",1,2,3]]', b'[["time_tag","Kp","a_running","station_count"],{"time_tag":"t"}]',
                   json.dumps([{"time_tag": "t", "Kp": 1}] * 129).encode()]
        for raw in invalid:
            with self.subTest(raw=raw[:100]), self.assertRaises(capture.CaptureError):
                capture.prepare_capture("tenant-a", raw, AT)

    def test_raw_bytes_zero_null_and_calendar_labels_stay_exact(self):
        original = bytes(RAW)
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        observation = draft["retentionRequest"]["observation"]
        self.assertEqual(RAW, original)
        self.assertEqual(observation["rawDocumentJson"].encode("utf-8"), RAW)
        self.assertEqual(observation["rawUtf8Digest"], "sha256:" + hashlib.sha256(RAW).hexdigest())
        self.assertEqual(json.loads(observation["rawDocumentJson"])[1], ["2026-10-28 12:00:00.000", "0", None, 0])
        self.assertEqual(observation["retrievedAt"], AT)
        self.assertNotIn("observedAt", observation)
        self.assertEqual(observation["sourceTimeInterpretation"], "RAW_SOURCE_LABELS_ONLY")
        self.assertEqual(draft["sourceId"], "noaa.swpc.planetary-kp")
        self.assertEqual(observation["sourceReference"], capture.SOURCE_URL)
        for owner in [draft, observation]:
            self.assertEqual(owner["standing"], "UNADMITTED")
            for key in ["authoritative", "sourceAuthenticityEstablished", "measurementSupportEstablished", "rightsAuthorityGranted"]:
                self.assertFalse(owner[key])
        self.assertFalse(draft["retained"])

    def test_identity_is_stable_for_raw_bytes_and_full_retention_versions_keep_retrieval_time(self):
        first = capture.prepare_capture("tenant-a", RAW, AT)
        self.assertEqual(first, capture.prepare_capture("tenant-a", RAW, AT))
        later = capture.prepare_capture("tenant-a", RAW, "2026-10-28T13:34:56.789Z")
        self.assertEqual(first["retentionRequest"]["observation"]["id"], later["retentionRequest"]["observation"]["id"])
        self.assertNotEqual(first, later)

    def test_malformed_ambiguous_nonfinite_or_wrong_product_documents_are_refused(self):
        bad = [b"", b"<html>error</html>", b"\xff", b'{"a":1,"a":2}', b"[NaN]",
               b"[Infinity]", b'[["time_tag","Kp","a_running","station_count"],["t",1e999,0,0]]',
               b'{"error":"unavailable"}', b"[]", b'[["Kp","time_tag"]]',
               b'[["time_tag","Kp","a_running","station_count"],["t",true,0,0]]',
               b'[["time_tag","Kp","a_running","station_count"],["t",{"a":1,"a":2},0,0]]',
               b'[["time_tag","Kp","a_running","station_count"],["t",[],0,0]]',
               b'[["time_tag","Kp","a_running","station_count"],["t",0,0]]',
               b'[["time_tag","Kp","a_running","station_count"],["t","\\ud800",0,0]]']
        for raw in bad:
            with self.subTest(raw=raw[:80]), self.assertRaises(capture.CaptureError):
                capture.prepare_capture("tenant-a", raw, AT)

    def test_explicit_identity_retrieval_time_and_count_limits(self):
        for tenant in ["", "a", "foreign tenant", "a" * 64, "x/../y", None]:
            with self.subTest(tenant=tenant), self.assertRaises(capture.CaptureError):
                capture.prepare_capture(tenant, RAW, AT)
        for instant in ["2026-02-30T00:00:00.000Z", "2026-10-28", "2026-10-28T12:00:00Z", "2026-10-28T12:00:00.000+00:00", None]:
            with self.subTest(instant=instant), self.assertRaises(capture.CaptureError):
                capture.prepare_capture("tenant-a", RAW, instant)
        for data in [RAW + b" " * capture.MAX_BODY_BYTES,
                     json.dumps([capture.EXPECTED_HEADER] + [["t", 0, 0, 0]] * 129).encode(),
                     json.dumps([capture.EXPECTED_HEADER, ["x" * 129, 0, 0, 0]]).encode()]:
            with self.assertRaises(capture.CaptureError):
                capture.prepare_capture("tenant-a", data, AT)

    def test_encoded_retention_bound_refuses_small_raw_text_with_large_json_escaping(self):
        raw = json.dumps([capture.EXPECTED_HEADER] + [['"' * 128] * 4] * 31).encode()
        self.assertLess(len(raw), capture.MAX_BODY_BYTES)
        with self.assertRaisesRegex(capture.CaptureError, "60 KiB"):
            capture.prepare_capture("tenant-a", raw, AT)


@unittest.skipUnless(sys.platform == "linux", "Hard network deadline explicitly requires Linux")
class CaptureNetworkTests(unittest.TestCase):
    def test_single_fixed_anonymous_request_and_exact_stream(self):
        response = Response(content_length=str(len(RAW))); opener = Opener(response)
        self.assertEqual(capture.fetch_source(opener), RAW)
        self.assertTrue(response.closed); self.assertEqual(len(opener.requests), 1)
        request, options = opener.requests[0]
        self.assertEqual(request.full_url, capture.SOURCE_URL); self.assertEqual(request.get_method(), "GET")
        self.assertNotIn("Authorization", request.headers); self.assertNotIn("Cookie", request.headers)
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        self.assertLessEqual(options["timeout"], 10)
        self.assertTrue(all(0 < size <= 4096 for size in response.read_sizes))

    def test_oversized_content_length_refuses_before_read(self):
        response = Response(content_length=str(capture.MAX_BODY_BYTES + 1))
        with self.assertRaises(capture.CaptureError):
            capture.fetch_source(Opener(response))
        self.assertEqual(response.read_sizes, []); self.assertTrue(response.closed)

    def test_incremental_overflow_and_false_length_are_refused(self):
        for response in [Response(b"x" * (capture.MAX_BODY_BYTES + 1)), Response(content_length="1")]:
            with self.assertRaises(capture.CaptureError):
                capture.fetch_source(Opener(response))
            self.assertTrue(response.closed)
            self.assertLessEqual(response.offset, capture.MAX_BODY_BYTES + 1)

    def test_wrong_endpoint_status_encoding_or_headers_refuse(self):
        responses = []
        for status in [204, 301, 429, 500]:
            response = Response(); response.status = status; responses.append(response)
        response = Response(); response.geturl = lambda: "https://other.example/SAR"; responses.append(response)
        response = Response(); response.headers.replace_header("Content-Type", "text/html"); responses.append(response)
        response = Response(); response.headers["Content-Encoding"] = "gzip"; responses.append(response)
        response = Response(); response.headers["Content-Encoding"] = "identity"; response.headers["Content-Encoding"] = "gzip"; responses.append(response)
        response = Response(); response.headers["Content-Type"] = "application/json"; responses.append(response)
        response = Response(); response.headers.replace_header("Content-Type", "application/json; charset=utf-16"); responses.append(response)
        response = Response(content_length=str(len(RAW))); response.headers["Transfer-Encoding"] = "chunked"; responses.append(response)
        response = Response(); response.headers["Transfer-Encoding"] = "gzip"; responses.append(response)
        for length in ["-1", "abc", "1.5", "0", "9999999"]:
            responses.append(Response(content_length=length))
        response = Response(content_length="1"); response.headers["Content-Length"] = "1"; responses.append(response)
        for response in responses:
            with self.subTest(headers=str(response.headers)), self.assertRaises(capture.CaptureError):
                capture.fetch_source(Opener(response))
            self.assertTrue(response.closed); self.assertEqual(response.read_sizes, [])

    def test_redirect_handler_closes_peer_and_never_follows_new_url(self):
        for target in ["https://other.example/", capture.SOURCE_URL + "?alternate=true", "http://127.0.0.1/"]:
            peer = Response()
            with self.assertRaisesRegex(capture.CaptureError, "redirect"):
                capture._NoRedirect().redirect_request(None, peer, 302, "Moved", Message(), target)
            self.assertTrue(peer.closed)

    def test_slow_dribble_hits_deadline_restores_signal_and_publishes_nothing(self):
        class Slow(Response):
            def read(self, count):
                time.sleep(0.04)
                return super().read(1)
        response = Slow(); opener = Opener(response); real_fetch = capture.fetch_source
        prior = signal.getsignal(signal.SIGALRM)
        with tempfile.TemporaryDirectory() as directory, patch.object(capture, "NETWORK_DEADLINE_SECONDS", 0.075), patch.object(capture, "fetch_source", lambda: real_fetch(opener)), patch("sys.stderr", io.StringIO()):
            output = Path(directory) / "draft.json"; started = time.monotonic()
            self.assertEqual(capture.main(["--tenant", "tenant-a", "--output", str(output)]), 2)
            self.assertLess(time.monotonic() - started, 1)
            self.assertFalse(output.exists()); self.assertEqual(list(Path(directory).iterdir()), [])
        self.assertTrue(response.closed); self.assertEqual(signal.getsignal(signal.SIGALRM), prior)
        self.assertEqual(signal.getitimer(signal.ITIMER_REAL), (0.0, 0.0))

    def test_deadline_does_not_replace_existing_alarm(self):
        prior = signal.getsignal(signal.SIGALRM)
        signal.setitimer(signal.ITIMER_REAL, 60)
        try:
            with self.assertRaisesRegex(capture.CaptureError, "existing"):
                capture.fetch_source(Opener(Response()))
            self.assertGreater(signal.getitimer(signal.ITIMER_REAL)[0], 50)
            self.assertEqual(signal.getsignal(signal.SIGALRM), prior)
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)


class CaptureOutputTests(unittest.TestCase):
    def test_complete_draft_is_exclusive_ordinary_single_link_0600(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "draft.json"; capture.publish_draft(output, draft)
            self.assertEqual(json.loads(output.read_bytes()), draft)
            info = output.lstat(); self.assertTrue(stat.S_ISREG(info.st_mode))
            self.assertEqual(stat.S_IMODE(info.st_mode), 0o600); self.assertEqual(info.st_nlink, 1)
            self.assertEqual(list(Path(directory).iterdir()), [output])

    def test_existing_file_and_symlink_are_never_replaced(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "target"; target.write_bytes(b"existing-owner-data")
            link = Path(directory) / "link"; link.symlink_to(target)
            for output in [target, link]:
                with self.assertRaises(FileExistsError):
                    capture.publish_draft(output, draft)
                self.assertEqual(target.read_bytes(), b"existing-owner-data")
            self.assertTrue(link.is_symlink()); self.assertEqual(len(list(Path(directory).iterdir())), 2)

    def test_redirected_parent_and_tampered_draft_are_refused(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            real = Path(directory) / "real"; real.mkdir(); link = Path(directory) / "link"; link.symlink_to(real)
            with self.assertRaises((capture.CaptureError, OSError)):
                capture.publish_draft(link / "draft.json", draft)
            draft["retentionRequest"]["observation"]["authoritative"] = True
            with self.assertRaises(capture.CaptureError):
                capture.publish_draft(real / "draft.json", draft)
            self.assertEqual(list(real.iterdir()), [])

    def test_world_writable_output_parent_is_refused(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory, 0o777)
            with self.assertRaises(capture.CaptureError):
                capture.publish_draft(Path(directory) / "draft.json", draft)
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_replaced_temporary_name_cannot_publish_a_symlink(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "draft.json"; foreign = Path(directory) / "foreign"; foreign.write_text("preserve-me")
            original_link = capture.os.link
            def substitute(source, destination, **kwargs):
                temporary = next(Path(directory).glob(".swpc-capture-*"))
                temporary.unlink(); temporary.symlink_to(foreign)
                return original_link(source, destination, **kwargs)
            with patch.object(capture.os, "link", substitute), self.assertRaises((capture.CaptureError, OSError)):
                capture.publish_draft(output, draft)
            self.assertFalse(output.exists()); self.assertFalse(output.is_symlink())
            self.assertEqual(foreign.read_text(), "preserve-me")
            self.assertEqual(len(list(Path(directory).glob(".swpc-capture-*"))), 1, "Foreign replacement is preserved, not deleted as owned custody.")

    def test_replaced_intermediate_directory_cannot_redirect_output(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory) / "parent"; parent.mkdir(); leaf = parent / "leaf"; leaf.mkdir()
            foreign = Path(directory) / "foreign"; foreign.mkdir(); (foreign / "leaf").mkdir()
            original_open = capture.os.open; swapped = False
            def substitute(path, flags, *args, **kwargs):
                nonlocal swapped
                if str(path) == "parent" and not swapped:
                    swapped = True; parent.rename(Path(directory) / "retained-parent"); parent.symlink_to(foreign)
                return original_open(path, flags, *args, **kwargs)
            with patch.object(capture.os, "open", substitute), self.assertRaises(OSError):
                capture.publish_draft(leaf / "draft.json", draft)
            self.assertEqual(list((foreign / "leaf").iterdir()), [])

    def test_failed_fsync_leaves_no_partial_or_temporary_output(self):
        draft = capture.prepare_capture("tenant-a", RAW, AT)
        with tempfile.TemporaryDirectory() as directory:
            for failure in [1, 2]:
                count = 0
                def fsync(_fd):
                    nonlocal count
                    count += 1
                    if count == failure:
                        raise OSError("private simulated disk failure")
                with patch.object(capture.os, "fsync", fsync), self.assertRaises(OSError):
                    capture.publish_draft(Path(directory) / "draft.json", draft)
                self.assertEqual(list(Path(directory).iterdir()), [])

    def test_cli_invalid_local_selectors_refuse_before_fetch(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(capture, "fetch_source", side_effect=AssertionError("network must remain untouched")) as fetch, patch("sys.stderr", io.StringIO()):
            target = Path(directory) / "target"; target.write_text("untouched")
            self.assertEqual(capture.main(["--tenant", "bad tenant", "--output", str(Path(directory) / "new")]), 2)
            self.assertEqual(capture.main(["--tenant", "tenant-a", "--output", str(target)]), 2)
            self.assertEqual(fetch.call_count, 0); self.assertEqual(target.read_text(), "untouched")

    def test_cli_has_no_source_url_account_or_unsafe_tls_switch_even_under_optimization(self):
        script = Path(capture.__file__)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "draft.json"
            for flag, value in [("--source", "sentinel-1"), ("--url", "http://127.0.0.1/"), ("--account", "owner"), ("--insecure", "true")]:
                result = subprocess.run([sys.executable, "-O", str(script), "--tenant", "tenant-a", "--output", str(output), flag, value], capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 2); self.assertIn("unrecognized arguments", result.stderr)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
