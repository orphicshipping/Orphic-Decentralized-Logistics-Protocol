"""One-shot anonymous SWPC capture, producing an UNADMITTED retention draft.

This producer does not submit to an API, schedule work, interpret Kp, admit a
source or establish the cause of a positioning problem. Network capture has a
Linux main-thread deadline. The fixed endpoint cannot be replaced by a CLI flag.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import ssl
import stat
import sys
import threading
import time
from typing import Any, Iterator
import urllib.error
import urllib.request

SOURCE_ID = "noaa.swpc.planetary-kp"
SOURCE_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json"
MAX_BODY_BYTES = 32 * 1024
MAX_ENVELOPE_BYTES = 60 * 1024
NETWORK_DEADLINE_SECONDS = 20
EXPECTED_HEADER = ["time_tag", "Kp", "a_running", "station_count"]


class CaptureError(ValueError):
    """Bounded capture refusal. These checks remain active under python -O."""


def _json_bytes(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, allow_nan=False,
                       separators=(",", ":"), sort_keys=True) + "\n").encode("utf-8")


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise CaptureError("Source JSON contains duplicate keys.")
        result[key] = value
    return result


def _nonfinite_constant(_: str) -> Any:
    raise CaptureError("Source JSON contains a nonfinite constant.")


def _validate_body(raw: bytes) -> str:
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= MAX_BODY_BYTES:
        raise CaptureError("Source body exceeds its explicit byte bound or is empty.")
    try:
        text = raw.decode("utf-8", errors="strict")
        document = json.loads(text, object_pairs_hook=_unique_object,
                              parse_constant=_nonfinite_constant)
    except (UnicodeError, json.JSONDecodeError, RecursionError, ValueError) as error:
        raise CaptureError("Source body is not unambiguous finite UTF-8 JSON.") from error
    if not isinstance(document, list) or not 1 <= len(document) <= 129:
        raise CaptureError("SWPC capture requires a bounded known product array.")
    object_rows = isinstance(document[0], dict)
    if object_rows and len(document) > 128:
        raise CaptureError("SWPC object product exceeds its bounded record count.")
    if not object_rows and document[0] != EXPECTED_HEADER:
        raise CaptureError("SWPC product header differs from the fixed capture schema.")
    for row in document if object_rows else document[1:]:
        if object_rows:
            if not isinstance(row, dict) or not set(row) <= set(EXPECTED_HEADER):
                raise CaptureError("SWPC object rows contain unknown product fields.")
            if not isinstance(row.get("time_tag"), str) or not row["time_tag"]:
                raise CaptureError("SWPC object rows require a nonempty raw time tag.")
            cells = row.values()
        else:
            if not isinstance(row, list) or len(row) != len(EXPECTED_HEADER):
                raise CaptureError("SWPC product rows must preserve the fixed column layout.")
            cells = row
        for cell in cells:
            if cell is None:
                continue
            if isinstance(cell, bool) or not isinstance(cell, (str, int, float)):
                raise CaptureError("SWPC cells must be bounded scalars or explicit null.")
            if isinstance(cell, str):
                try:
                    if len(cell.encode("utf-8", errors="strict")) > 128:
                        raise CaptureError("SWPC scalar text exceeds its byte bound.")
                except UnicodeError as error:
                    raise CaptureError("SWPC scalar text contains invalid Unicode.") from error
            elif isinstance(cell, float) and not math.isfinite(cell):
                raise CaptureError("SWPC numeric cells must be finite.")
    # The original source labels, values, nulls, whitespace and missing rows are
    # retained exactly. No UTC interval, unit or GNSS-cause inference is made.
    return text


def prepare_capture(tenant_id: str, raw: bytes, retrieved_at: str) -> dict[str, Any]:
    """Prepare a bounded draft; caller identity and source rights are not granted."""
    if not isinstance(tenant_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{1,62}", tenant_id):
        raise CaptureError("An explicit bounded tenant identifier is required.")
    if not isinstance(retrieved_at, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", retrieved_at):
        raise CaptureError("Retrieval time must be a canonical millisecond UTC instant.")
    try:
        parsed = datetime.fromisoformat(retrieved_at[:-1] + "+00:00")
        if parsed.isoformat(timespec="milliseconds").replace("+00:00", "Z") != retrieved_at:
            raise CaptureError("Retrieval time is not canonical.")
    except ValueError as error:
        raise CaptureError("Retrieval time is not a valid calendar instant.") from error
    text = _validate_body(raw)
    raw_digest = hashlib.sha256(raw).hexdigest()
    observation: dict[str, Any] = {
        "contract": "pilot.public-source-document.v1",
        "id": "obs-swpc-kp-" + raw_digest,
        "tenantId": tenant_id,
        "sourceId": SOURCE_ID,
        "sourceReference": SOURCE_URL,
        "rawDocumentJson": text,
        "rawUtf8Digest": "sha256:" + raw_digest,
        "retrievedAt": retrieved_at,
        "coverage": "PARTIAL_OR_UNKNOWN",
        "sourceTimeInterpretation": "RAW_SOURCE_LABELS_ONLY",
        "sourceAuthenticityEstablished": False,
        "measurementSupportEstablished": False,
        "rightsAuthorityGranted": False,
        "standing": "UNADMITTED",
        "authoritative": False,
        "executionAuthorized": False,
    }
    # Current observation storage adds a small fixed envelope. Conservative ASCII
    # JSON plus a 2 KiB allowance bounds its UTF-8 canonical encoding, including
    # U+2028/U+2029 and astral characters, without implementing another store.
    conservative = len(json.dumps(observation, ensure_ascii=True, allow_nan=False,
                                  separators=(",", ":")).encode("ascii")) + 2048
    if conservative > MAX_ENVELOPE_BYTES:
        raise CaptureError("Source would exceed the existing 60 KiB retained-observation envelope.")
    return {
        "contract": "pilot.public-source-capture-draft.v1",
        "sourceId": SOURCE_ID,
        "retentionSurface": "/api/pilot/observations",
        "retentionRequest": {"observation": observation},
        "retainedEnvelopeConservativeMaxBytes": conservative,
        "captureMode": "ONE_SHOT_DRAFT_CAPTURE",
        "retained": False,
        "standing": "UNADMITTED",
        "authoritative": False,
        "sourceAuthenticityEstablished": False,
        "measurementSupportEstablished": False,
        "rightsAuthorityGranted": False,
        "limitations": [
            "Submit retentionRequest through the existing authenticated observation API; this draft has not been retained.",
            "HTTPS capture is transport evidence, not scientific validation, source admission or a commercial-rights approval.",
            "The supplied product may be partial, revised or stale. Raw labels and nulls are preserved; no position-integrity or jamming verdict is produced.",
        ],
    }


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        fp.close()
        raise CaptureError("Source redirects are refused; no alternate endpoint is authorized.")


@contextmanager
def _deadline() -> Iterator[float]:
    if sys.platform != "linux" or threading.current_thread() is not threading.main_thread():
        raise CaptureError("Network capture requires a Linux main thread for its hard deadline.")
    if signal.getitimer(signal.ITIMER_REAL) != (0.0, 0.0):
        raise CaptureError("Capture cannot replace an existing process deadline.")
    def expired(_signum: int, _frame: Any) -> None:
        raise CaptureError("Source capture exceeded its hard network deadline.")
    previous = signal.signal(signal.SIGALRM, expired)
    end = time.monotonic() + NETWORK_DEADLINE_SECONDS
    signal.setitimer(signal.ITIMER_REAL, NETWORK_DEADLINE_SECONDS)
    try:
        yield end
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def fetch_source(opener: Any = None) -> bytes:
    """Only the fixed source can be fetched; the optional opener is a test seam."""
    if opener is None:
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler(), _NoRedirect(),
            urllib.request.HTTPSHandler(context=ssl.create_default_context()),
        )
    request = urllib.request.Request(SOURCE_URL, headers={
        "Accept": "application/json", "Accept-Encoding": "identity",
        "User-Agent": "Orphic-Public-Source-Capture/1.0",
    }, method="GET")
    with _deadline() as end:
        try:
            response = opener.open(request, timeout=min(10, NETWORK_DEADLINE_SECONDS))
            try:
                if response.status != 200 or response.geturl() != SOURCE_URL:
                    raise CaptureError("Source returned an unexpected status or URL.")
                media = response.headers.get_all("Content-Type", [])
                parts = [part.strip().lower() for part in media[0].split(";")] if len(media) == 1 else []
                if not parts or parts[0] != "application/json" or len(parts) > 2 or len(parts) == 2 and not re.fullmatch(r'charset\s*=\s*(?:"utf-8"|utf-8)', parts[1]):
                    raise CaptureError("Source did not return its declared JSON media type.")
                codings = response.headers.get_all("Content-Encoding", [])
                if len(codings) > 1 or codings and codings[0].strip().lower() != "identity":
                    raise CaptureError("Compressed source responses are outside this bounded capture.")
                lengths = response.headers.get_all("Content-Length", [])
                transfers = response.headers.get_all("Transfer-Encoding", [])
                if len(transfers) > 1 or transfers and (transfers[0].strip().lower() != "chunked" or lengths):
                    raise CaptureError("Source response framing is ambiguous or unsupported.")
                if len(lengths) > 1 or lengths and not re.fullmatch(r"\d{1,6}", lengths[0]):
                    raise CaptureError("Source content length is ambiguous or invalid.")
                expected = int(lengths[0]) if lengths else None
                if expected is not None and not 1 <= expected <= MAX_BODY_BYTES:
                    raise CaptureError("Source content length exceeds its byte bound.")
                chunks: list[bytes] = []; received = 0
                while True:
                    if time.monotonic() >= end:
                        raise CaptureError("Source capture exceeded its hard network deadline.")
                    limit = min(4096, MAX_BODY_BYTES + 1 - received)
                    chunk = response.read(limit)
                    if not isinstance(chunk, bytes) or len(chunk) > limit:
                        raise CaptureError("Source stream violated the bounded byte protocol.")
                    if not chunk:
                        break
                    received += len(chunk)
                    if received > MAX_BODY_BYTES:
                        raise CaptureError("Source stream exceeds its byte bound.")
                    chunks.append(chunk)
                if expected is not None and received != expected:
                    raise CaptureError("Source content length does not match the complete body.")
                return b"".join(chunks)
            finally:
                response.close()
        except CaptureError:
            raise
        except (OSError, TimeoutError, urllib.error.URLError) as error:
            if isinstance(error, urllib.error.HTTPError):
                error.close()
            raise CaptureError("Fixed public source capture failed; no draft was published.") from error


def _open_parent(output: Path) -> int:
    if sys.platform != "linux" or not output.is_absolute() or any(part == ".." for part in output.parts) or len(str(output)) > 4096:
        raise CaptureError("Output requires an ordinary absolute Linux path without traversal.")
    descriptor = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in output.parent.parts[1:]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            os.close(descriptor); descriptor = child
        info = os.fstat(descriptor)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) & 0o022:
            raise CaptureError("Output parent must be owned by the caller and not writable by group or others.")
        return descriptor
    except BaseException:
        os.close(descriptor)
        raise


def _same_file(descriptor: int, name: str, identity: tuple[int, int]) -> bool:
    try:
        info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        return stat.S_ISREG(info.st_mode) and (info.st_dev, info.st_ino) == identity
    except FileNotFoundError:
        return False


def publish_draft(output: Path | str, draft: dict[str, Any]) -> None:
    """Publish complete validated bytes exclusively, without replacing a path."""
    try:
        observation = draft["retentionRequest"]["observation"]
        expected = prepare_capture(observation["tenantId"], observation["rawDocumentJson"].encode("utf-8"), observation["retrievedAt"])
        if draft != expected:
            raise CaptureError("Only an exact validated capture draft may be published.")
    except (KeyError, TypeError, AttributeError, UnicodeError) as error:
        raise CaptureError("Output is not a complete validated capture draft.") from error
    output = Path(output).absolute()
    if output.name in {"", ".", ".."}:
        raise CaptureError("Output requires a fresh filename.")
    data = _json_bytes(draft)
    if len(data) > 96 * 1024:
        raise CaptureError("Capture draft exceeds its output byte bound.")
    descriptor = _open_parent(output)
    temporary = ".swpc-capture-" + secrets.token_hex(16)
    published = False
    identity: tuple[int, int] | None = None
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=descriptor)
        info = os.fstat(fd); identity = (info.st_dev, info.st_ino)
        with os.fdopen(fd, "wb") as stream:
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
            info = os.fstat(stream.fileno()); identity = (info.st_dev, info.st_ino)
            if info.st_nlink != 1 or not _same_file(descriptor, temporary, identity):
                raise CaptureError("Temporary draft custody changed before publication.")
            # linkat follows our still-open descriptor, never a replaceable
            # temporary pathname. It cannot overwrite an existing destination.
            os.link(f"/proc/self/fd/{stream.fileno()}", output.name,
                    dst_dir_fd=descriptor, follow_symlinks=True)
            published = True
            if not _same_file(descriptor, temporary, identity):
                raise CaptureError("Temporary draft custody changed during publication.")
            os.unlink(temporary, dir_fd=descriptor)
        info = os.stat(output.name, dir_fd=descriptor, follow_symlinks=False)
        if (info.st_dev, info.st_ino) != identity or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600:
            raise CaptureError("Published draft did not preserve exclusive ordinary-file custody.")
        os.fsync(descriptor)
    except BaseException:
        if published and identity is not None:
            try:
                if _same_file(descriptor, output.name, identity):
                    os.unlink(output.name, dir_fd=descriptor)
            except FileNotFoundError:
                pass
        raise
    finally:
        try:
            if identity is not None and _same_file(descriptor, temporary, identity):
                os.unlink(temporary, dir_fd=descriptor)
        except FileNotFoundError:
            pass
        os.close(descriptor)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tenant", required=True, help="Tenant for the unadmitted observation draft; not an authenticated identity.")
    parser.add_argument("--output", required=True, type=Path, help="Fresh file; submit its retentionRequest through the existing authorized API.")
    args = parser.parse_args(argv)
    try:
        # Refuse local invalid selectors before contacting the source.
        prepare_capture(args.tenant, b'[["time_tag","Kp","a_running","station_count"]]', "2000-01-01T00:00:00.000Z")
        if os.path.lexists(args.output):
            raise CaptureError("Output already exists; replacement is refused.")
        parent_descriptor = _open_parent(args.output.absolute())
        os.close(parent_descriptor)
        raw = fetch_source()
        retrieved_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        draft = prepare_capture(args.tenant, raw, retrieved_at)
        publish_draft(args.output, draft)
        print(json.dumps({"contract": draft["contract"], "sourceId": SOURCE_ID, "output": str(args.output), "retained": False, "standing": "UNADMITTED"}))
        return 0
    except (CaptureError, OSError, ValueError):
        print("Public source capture refused; no successful retention or qualification is established.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
