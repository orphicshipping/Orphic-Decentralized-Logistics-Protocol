"""Independent Salabim reference profile for the bounded terminal-event scenario.

This is an opt-in native qualification helper, not a registered worker/provider.
It uses the locally provisioned, source-pinned Salabim Resource/Component engine,
never an external service, animation, input-selected code or runtime installation.
The original Node kernel owns its explicit event-prefix budget semantics. This
reference deliberately refuses budgets below the full 1+3*job-count bound.
"""

import hashlib
import importlib
import json
import re
import sys
from datetime import datetime, timezone

ENGINE_VERSION = "26.0.6"
ENGINE_SOURCE_SHA256 = "e1ce74c5330fae3826eb6dd406a39d3d3d64bacb1e54e8d2c4dd11ef8a816272"
MAX_TIME_MS = 604_800_000
MAX_BYTES = 60 * 1024


def _record(value, fields):
    if type(value) is not dict or set(value) != set(fields):
        raise ValueError("exact record fields required")


def _id(value):
    if type(value) is not str or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", value):
        raise ValueError("invalid identity")


def _ids(value, maximum, required=False):
    if type(value) is not list or len(value) > maximum or (required and not value):
        raise ValueError("bounded identity list required")
    for item in value:
        _id(item)
    if len(set(value)) != len(value):
        raise ValueError("duplicate identity")


def _integer(value, maximum):
    if type(value) is not int or value < 0 or value > maximum:
        raise ValueError("bounded nonnegative integer required")


def _validate(request):
    _record(request, ["contract", "tenantId", "simulationId", "evidenceMode", "inputObservationIds", "timeOrigin", "timeUnit", "horizonMs", "maxEvents", "population", "source", "pool", "jobs"])
    if request["contract"] != "logistics.terminal-events.request.v1" or request["evidenceMode"] != "simulated" or request["timeUnit"] != "ms" or request["population"] != "supplied-jobs-only":
        raise ValueError("only the explicit simulated single-pool profile is supported")
    _id(request["tenantId"])
    _id(request["simulationId"])
    _ids(request["inputObservationIds"], 512)
    stamp = request["timeOrigin"]
    if type(stamp) is not str or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", stamp):
        raise ValueError("explicit UTC time origin required")
    datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)
    _integer(request["horizonMs"], MAX_TIME_MS)
    _integer(request["maxEvents"], 4096)
    source, pool, jobs = request["source"], request["pool"], request["jobs"]
    _record(source, ["sourceObservationIds", "partial", "conflictsWith"])
    _ids(source["sourceObservationIds"], 16, True)
    _ids(source["conflictsWith"], 64)
    if type(source["partial"]) is not bool or source["conflictsWith"]:
        raise ValueError("reference profile refuses unresolved conflicts")
    _record(pool, ["id", "capacity", "availableAtMs", "sourceObservationIds"])
    _id(pool["id"])
    _ids(pool["sourceObservationIds"], 8, True)
    _integer(pool["capacity"], 128)
    _integer(pool["availableAtMs"], MAX_TIME_MS)
    if type(jobs) is not list or len(jobs) > 256:
        raise ValueError("at most 256 supplied jobs")
    identities = set()
    sources = set(source["sourceObservationIds"] + pool["sourceObservationIds"])
    for job in jobs:
        _record(job, ["id", "arrivalAtMs", "serviceDurationMs", "sourceObservationIds"])
        _id(job["id"])
        if job["id"] in identities:
            raise ValueError("duplicate job")
        identities.add(job["id"])
        _integer(job["arrivalAtMs"], MAX_TIME_MS)
        _integer(job["serviceDurationMs"], MAX_TIME_MS)
        _ids(job["sourceObservationIds"], 8, True)
        sources.update(job["sourceObservationIds"])
    if sources != set(request["inputObservationIds"]):
        raise ValueError("exact source union required")
    if request["maxEvents"] < (1 + 3 * len(jobs) if jobs else 0):
        raise ValueError("reference profile requires the full event budget; Node prefix behavior is separately tested")


def run_salabim_reference(request):
    _validate(request)
    sim = importlib.import_module("salabim")
    core = importlib.import_module("salabim.salabim")
    engine_bytes = core.__loader__.get_data(core.__file__)
    if sim.__version__ != ENGINE_VERSION or hashlib.sha256(engine_bytes).hexdigest() != ENGINE_SOURCE_SHA256:
        raise ValueError("local Salabim source/version differs from the qualified uploaded engine")
    sim.yieldless(False)
    env = sim.Environment(trace=False, random_seed=1, time_unit="milliseconds", yieldless=False)
    resource = sim.Resource("terminal-pool", capacity=0, env=env)
    rows = {job["id"]: {"id": job["id"], "arrivalAtMs": job["arrivalAtMs"], "serviceDurationMs": job["serviceDurationMs"], "queuedAtMs": None, "startedAtMs": None, "completedAtMs": None} for job in request["jobs"]}

    class Job(sim.Component):
        def setup(self, record):
            self.record = record

        def process(self):
            self.record["queuedAtMs"] = int(self.env.now())
            yield self.request(resource)
            self.record["startedAtMs"] = int(self.env.now())
            yield self.hold(self.record["serviceDurationMs"], priority=1)
            self.record["completedAtMs"] = int(self.env.now())
            self.release(resource)

    # Salabim's own resource queue, claims and component scheduler determine starts.
    sim.Event(action=lambda: resource.set_capacity(request["pool"]["capacity"]), at=request["pool"]["availableAtMs"], priority=0, env=env)
    for row in sorted(rows.values(), key=lambda item: (item["arrivalAtMs"], item["id"])):
        Job(record=row, at=row["arrivalAtMs"], priority=2, env=env)
    env.run(till=request["horizonMs"])
    busy, area, completed_waits = 0, 0, []
    for row in rows.values():
        queued, start, end = row["queuedAtMs"], row["startedAtMs"], row["completedAtMs"]
        row["state"] = "COMPLETED" if end is not None else "IN_SERVICE" if start is not None else "QUEUED" if queued is not None else "NOT_ARRIVED"
        row["queueWaitMs"] = start - queued if start is not None else None
        row["observedQueueWaitMs"] = (start if start is not None else request["horizonMs"]) - queued if queued is not None else None
        if queued is not None:
            area += row["observedQueueWaitMs"]
        if start is not None:
            busy += (end if end is not None else request["horizonMs"]) - start
        if end is not None:
            completed_waits.append(row["queueWaitMs"])
    available = request["pool"]["capacity"] * max(0, request["horizonMs"] - request["pool"]["availableAtMs"])
    return {
        "contract": "logistics.terminal-events.salabim-reference.v1", "tenantId": request["tenantId"], "simulationId": request["simulationId"],
        "engine": {"name": "salabim", "version": sim.__version__, "sourceSha256": ENGINE_SOURCE_SHA256, "pythonVersion": sys.version.split()[0], "mode": "generator-no-animation"},
        "evidenceMode": "simulated", "standing": "UNADMITTED", "authoritative": False,
        "executionAuthorized": False, "measurementSupportEstablished": False,
        "physicalPredictionEstablished": False, "sourceLinkage": "DECLARED_REFERENCES",
        "inputDigest": "sha256:" + hashlib.sha256(json.dumps(request, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")).hexdigest(),
        "partial": request["source"]["partial"] or any(row["state"] != "COMPLETED" for row in rows.values()),
        "sourceObservationIds": sorted(request["inputObservationIds"]), "source": request["source"],
        "timeOrigin": request["timeOrigin"], "timeUnit": "ms", "horizonMs": request["horizonMs"], "population": "supplied-jobs-only",
        "jobs": sorted(rows.values(), key=lambda row: row["id"]),
        "statistics": {"busyUnitMs": busy, "availableUnitMs": available, "queueAreaJobMs": area, "completedMeanQueueWaitMs": sum(completed_waits) / len(completed_waits) if completed_waits else None, "utilizationFraction": busy / available if available else None},
        "scope": "Independent native FIFO scenario reference; no live terminal, hidden population, field calibration, animation or model-accuracy claim.",
    }


def _no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _integer_literal(value):
    if value == "-0":
        raise ValueError("noncanonical negative zero")
    return int(value)


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("reference request exceeds 60 KiB")
        request = json.loads(raw.decode("utf-8"), object_pairs_hook=_no_duplicates, parse_int=_integer_literal, parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))
        result = run_salabim_reference(request)
        print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    except (ValueError, ImportError, TypeError, AttributeError, RecursionError) as error:
        print(json.dumps({"contract": "logistics.terminal-events.reference-error.v1", "error": str(error), "executionAuthorized": False}, separators=(",", ":")))
        raise SystemExit(2)


if __name__ == "__main__":
    main()
