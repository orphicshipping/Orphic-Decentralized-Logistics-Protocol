"""Actual C probe tests with bounded local fixtures; no Docker or database."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import unittest


class HealthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix="orphic-health-test-")
        cls.binary = str(Path(cls.temporary.name) / "health")
        subprocess.run(["cc", "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", str(Path(__file__).with_name("health.c")), "-o", cls.binary], check=True)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def exchange(self, response, profile="prometheus", delay=0):
        port = 9090 if profile == "prometheus" else 9000
        received = []
        error = []
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(("127.0.0.1", port))
            listener.listen(1)
            listener.settimeout(4)
            def serve():
                try:
                    connection, _ = listener.accept()
                    with connection:
                        connection.settimeout(3)
                        received.append(connection.recv(2048))
                        if delay:
                            time.sleep(delay)
                        if isinstance(response, list):
                            for chunk in response:
                                connection.sendall(chunk)
                                time.sleep(0.002)
                        else:
                            connection.sendall(response)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                except Exception as failure:
                    error.append(failure)
            thread = threading.Thread(target=serve, daemon=True)
            thread.start()
            environment = dict(os.environ, HTTP_PROXY="http://192.0.2.1:1", HTTPS_PROXY="http://192.0.2.1:1", ALL_PROXY="http://192.0.2.1:1", NO_PROXY="")
            start = time.monotonic()
            process = subprocess.run([self.binary, profile], env=environment, capture_output=True, timeout=3)
            elapsed = time.monotonic() - start
            thread.join(timeout=4)
            self.assertFalse(thread.is_alive())
            if error:
                raise error[0]
        return process, elapsed, received

    def test_exact_ready_and_s3_profiles_ignore_proxy_and_send_no_credentials(self):
        for profile, target in [("prometheus", b"/-/ready"), ("seaweedfs", b"/status")]:
            with self.subTest(profile=profile):
                process, elapsed, requests = self.exchange(b"HTTP/1.0 200 OK\r\nContent-Length: 2\r\n\r\nok", profile)
                self.assertEqual(process.returncode, 0)
                self.assertLess(elapsed, 2)
                self.assertEqual(requests, [b"GET " + target + b" HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"])
                self.assertEqual(process.stdout + process.stderr, b"")

    def test_fragmented_response_is_complete_and_bounded(self):
        process, _, _ = self.exchange([b"HTTP/1.1 2", b"00 OK\r\nContent-L", b"ength: 3\r\n\r\n", b"yes"])
        self.assertEqual(process.returncode, 0)

    def test_redirect_auth_failure_and_status_prefix_are_not_healthy(self):
        for status in [b"302 Found", b"401 Unauthorized", b"503 Unavailable", b"2000 Wrong", b"200X Wrong"]:
            with self.subTest(status=status):
                process, _, _ = self.exchange(b"HTTP/1.0 " + status + b"\r\nContent-Length: 0\r\n\r\n")
                self.assertNotEqual(process.returncode, 0)

    def test_overflow_partial_headers_and_body_or_ambiguous_framing_fail(self):
        for response in [b"HTTP/1.0 200 OK\r\n", b"HTTP/1.0 200 OK\r\nContent-Length: 10\r\n\r\nshort", b"HTTP/1.0 200 OK\r\nContent-Length: 0\r\nContent-Length: 0\r\n\r\n", b"HTTP/1.0 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n", b"HTTP/1.0 200 OK\r\nX: " + b"x" * 8192 + b"\r\n\r\n"]:
            with self.subTest(prefix=response[:50]):
                process, _, _ = self.exchange(response)
                self.assertNotEqual(process.returncode, 0)

    def test_deadline_covers_a_stalled_response(self):
        process, elapsed, _ = self.exchange(b"", delay=2.2)
        self.assertNotEqual(process.returncode, 0)
        self.assertGreaterEqual(elapsed, 1.8)
        self.assertLess(elapsed, 2.8)

    def test_no_arbitrary_url_port_profile_or_extra_argument_is_allowed(self):
        for arguments in [[], ["http://127.0.0.1:9000/status"], ["localhost"], ["seaweedfs", "http://example.invalid"], ["prometheus\n"]]:
            with self.subTest(arguments=arguments):
                result = subprocess.run([self.binary] + arguments, capture_output=True, timeout=1)
                self.assertEqual(result.returncode, 64)
                self.assertEqual(result.stdout + result.stderr, b"")


if __name__ == "__main__":
    unittest.main()
