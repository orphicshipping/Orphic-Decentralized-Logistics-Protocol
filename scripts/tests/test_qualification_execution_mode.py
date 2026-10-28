"""Qualification must not emit success after Python removes its assertions."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "verify-instrument-gateway.py"


class QualificationExecutionModeTests(unittest.TestCase):
    def invocation(self, options=(), environment=None, help_only=False, compiled_optimized=False):
        with tempfile.TemporaryDirectory(prefix="orphic-qualification-mode-") as directory:
            root = Path(directory)
            marker, receipt = root / "docker-was-invoked", root / "receipt.json"
            # Only a private tripwire could run if startup protection regresses.
            # No Docker daemon, HTTP listener, provider or external source exists.
            docker = root / "docker"
            docker.write_text('#!/bin/sh\nprintf touched > "$QUALIFICATION_DOCKER_MARKER"\nexit 91\n')
            docker.chmod(0o700)
            env = {**os.environ, "PATH": str(root), "QUALIFICATION_DOCKER_MARKER": str(marker)}
            env.pop("PYTHONOPTIMIZE", None)
            env.update(environment or {})
            arguments = ["--help"] if help_only else ["--output", str(receipt)]
            prefix = [sys.executable, *options]
            if compiled_optimized:
                prefix += ["-c", "from pathlib import Path; import sys; file=sys.argv[1]; sys.argv=sys.argv[1:]; "
                           "exec(compile(Path(file).read_text(), file, 'exec', optimize=2), "
                           "{'__name__':'__main__', '__file__':file})"]
            result = subprocess.run([*prefix, str(SCRIPT), *arguments], env=env,
                                    text=True, capture_output=True, timeout=5)
            return result, marker.exists(), receipt.exists()

    def test_cli_optimization_refuses_before_side_effects(self):
        for option in ("-O", "-OO"):
            with self.subTest(option=option):
                result, docker_invoked, receipt_exists = self.invocation((option,))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("requires assertions", result.stderr)
                self.assertFalse(docker_invoked)
                self.assertFalse(receipt_exists)
                self.assertEqual(result.stdout, "")

    def test_environment_optimization_refuses_before_side_effects(self):
        for value in ("1", "2"):
            with self.subTest(value=value):
                result, docker_invoked, receipt_exists = self.invocation(environment={"PYTHONOPTIMIZE": value})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("requires assertions", result.stderr)
                self.assertFalse(docker_invoked)
                self.assertFalse(receipt_exists)
                self.assertEqual(result.stdout, "")

    def test_ordinary_cli_help_is_preserved_without_side_effects(self):
        result, docker_invoked, receipt_exists = self.invocation(help_only=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--image", result.stdout)
        self.assertIn("--output", result.stdout)
        self.assertFalse(docker_invoked)
        self.assertFalse(receipt_exists)

    def test_optimized_code_refuses_even_in_an_unoptimized_interpreter(self):
        result, docker_invoked, receipt_exists = self.invocation(compiled_optimized=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("requires assertions", result.stderr)
        self.assertFalse(docker_invoked)
        self.assertFalse(receipt_exists)
        self.assertEqual(result.stdout, "")

    def test_ordinary_execution_still_reaches_existing_preflight(self):
        result, docker_invoked, receipt_exists = self.invocation()
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(docker_invoked)
        self.assertNotIn("requires assertions", result.stderr)
        self.assertFalse(receipt_exists)


if __name__ == "__main__":
    unittest.main()
