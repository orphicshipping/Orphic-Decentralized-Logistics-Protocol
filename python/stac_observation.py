from __future__ import annotations

import json
import math
import sys
from typing import Any, Literal

import pydantic
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator


ADAPTER_ID = "adapter.stac.pydantic"
ADAPTER_VERSION = "1.0.0"
OBSERVATION_CONTRACT_VERSION = "decision.observation.v2"


class StacFeature(BaseModel):
    model_config = ConfigDict(extra="allow")

    type: Literal["Feature"]
    stac_version: str
    id: str
    collection: str | None = None
    bbox: list[float] | None = None
    geometry: dict[str, Any] | None = None
    properties: dict[str, Any]
    assets: dict[str, Any] = Field(default_factory=dict)
    links: list[dict[str, Any]] = Field(default_factory=list)

    @field_validator("bbox")
    @classmethod
    def validate_bbox(cls, value: list[float] | None) -> list[float] | None:
        if value is None:
            return value
        if len(value) != 4 or not all(math.isfinite(number) for number in value):
            raise ValueError("A spatial index item requires a finite two-dimensional STAC bbox.")
        if value[0] > value[2] or value[1] > value[3]:
            raise ValueError("STAC bbox bounds must be ordered.")
        return value


class AdapterRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    acquisition_id: str = Field(alias="acquisitionId", min_length=1)
    received_at: str = Field(alias="receivedAt", min_length=1)
    source_digest: str = Field(alias="sourceDigest", pattern=r"^[a-fA-F0-9]{64}$")
    source_url: str = Field(alias="sourceUrl", min_length=1)
    feature: StacFeature
    conflicts_with: list[str] = Field(default_factory=list, alias="conflictsWith")


def adapt_stac_item(raw: dict[str, Any]) -> dict[str, Any]:
    request = AdapterRequest.model_validate(raw)
    feature = request.feature
    properties = feature.properties

    observed: list[str] = []
    missing: list[str] = []
    if feature.bbox is not None:
        observed.append("bbox")
    else:
        missing.append("bbox")
    if feature.geometry is not None:
        observed.append("geometry")
    else:
        missing.append("geometry")

    point_time = string_or_none(properties.get("datetime"))
    start = string_or_none(properties.get("start_datetime"))
    end = string_or_none(properties.get("end_datetime"))
    interval = None
    if start and end:
        interval = {"start": start, "end": end, "scale": "UTC"}
        observed.append("observation-interval")
    elif point_time:
        observed.append("observation-time")
    else:
        missing.append("observation-time")

    if feature.assets:
        observed.append("assets")
    else:
        missing.append("assets")

    quality = {
        key: value
        for key, value in properties.items()
        if key.startswith(("eo:", "sar:", "sat:", "proj:")) and value is not None
    }
    if quality:
        observed.append("quality-flags")

    observation_id = f"obs-stac-{feature.id}"
    partial = bool(missing)
    observation = {
        "contract": "decision.observation",
        "contractVersion": OBSERVATION_CONTRACT_VERSION,
        "id": observation_id,
        "subject": f"stac-item:{feature.id}",
        "predicate": "catalogued-scene",
        "value": feature.collection or feature.id,
        "presence": "partial" if partial else "present",
        "unit": None,
        "acquisitionId": request.acquisition_id,
        "distributors": [request.source_url],
        "digest": request.source_digest.lower(),
        "observationTime": point_time,
        "observationScale": "UTC" if point_time else None,
        "observationInterval": interval,
        "receiptTime": request.received_at,
        "frame": "OGC:CRS84" if feature.bbox is not None or feature.geometry is not None else None,
        "uncertainty": json.dumps(quality, sort_keys=True, separators=(",", ":")) if quality else None,
        "coverage": {
            "status": "partial" if partial else "complete",
            "observed": observed,
            "missing": missing,
            "note": "STAC fields are retained without filling missing geometry, time, or assets.",
        },
        "conflictsWith": list(dict.fromkeys(request.conflicts_with)),
        "sourceKind": "stac-item",
        "sourceIds": [],
        "producer": {
            "tool": ADAPTER_ID,
            "version": ADAPTER_VERSION,
            "library": "pydantic",
            "libraryVersion": pydantic.__version__,
        },
        "review": "unreviewed",
        "kind": "observation",
        "derivedFrom": None,
        "assumptions": [
            f"STAC {feature.stac_version} metadata from {request.source_url}",
            "The catalog record is evidence about an asset; it is not the asset bytes.",
        ],
    }
    spatial_item = None
    if feature.bbox is not None:
        spatial_item = {
            "id": f"spatial-{observation_id}",
            "frame": "OGC:CRS84",
            "bounds": {
                "minX": feature.bbox[0],
                "minY": feature.bbox[1],
                "maxX": feature.bbox[2],
                "maxY": feature.bbox[3],
            },
            "sourceIds": [observation_id],
        }

    return {
        "adapter": {
            "id": ADAPTER_ID,
            "version": ADAPTER_VERSION,
            "library": "pydantic",
            "libraryVersion": pydantic.__version__,
            "preserves": ["source-digest", "partial-coverage", "quality-flags", "time-interval", "lineage"],
            "invalidWhen": ["invalid-stac-feature", "invalid-source-digest", "invalid-bbox"],
        },
        "observation": observation,
        "spatialIndexItem": spatial_item,
    }


def string_or_none(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def main() -> int:
    try:
        raw = json.load(sys.stdin)
        if not isinstance(raw, dict):
            raise ValueError("The adapter input must be a JSON object.")
        json.dump(adapt_stac_item(raw), sys.stdout, sort_keys=True, separators=(",", ":"))
        sys.stdout.write("\n")
        return 0
    except (ValidationError, ValueError, json.JSONDecodeError) as error:
        json.dump({"error": "stac-adapter", "message": str(error)}, sys.stderr, sort_keys=True)
        sys.stderr.write("\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
