# 3D geospatial engineering reference study

## Review record

The user-supplied `3d-geospatial.com-master.zip` has SHA-256
`3c6c9af7659b17bd395be13726bc5f9ec1337c2dc33ae3eb1f538c502065919c`.
The archive contains 1,350 files. Its authored source includes 207 Markdown
guides and 78,931 lines; a second `content` tree mirrors the articles and
`_site` contains generated output. The repository is an Eleventy documentation
site, not a reusable twin runtime.

The README says the content is all rights reserved unless a license file says
otherwise, and the archive has no license file. Orphic therefore uses the
engineering concepts learned from the material while keeping implementation
and documentation original. No reference code or prose is vendored.

## Coverage

The complete title and file inventory was reviewed. Deeper review focused on
the areas that apply directly to Orphic:

- coordinate ordering, horizontal CRS, epoch-aware datums, vertical datums,
  ECEF/ENU placement, units, and large-coordinate precision;
- COPC/EPT/LAZ delivery, CityJSON, glTF, 3D Tiles, structural metadata, and
  spatial index choices;
- H3 aggregation, PostGIS lookup patterns, quadtree/octree LOD, screen-space
  error, cache budgets, prefetch, and immutable tileset versions;
- deterministic tiling, resumable shard work, changed-area retiling, content
  addressing, and CDN delivery;
- source and schema gates, bounds containment, glTF validation, classification
  coverage, change detection, and uncertainty budgets;
- freshness SLOs, data-drift detection, structured logs, traces, Prometheus
  metrics, tile errors, queue depth, frame time, and reproducible camera-path
  benchmarks.

## Principles added to the Orphic model

### Spatial meaning is part of the contract

Coordinates are incomplete without CRS, axis order, dimensions, units, and a
vertical datum where height exists. Geographic data sent to the current globe
uses `OGC:CRS84` because it explicitly means longitude then latitude. Declaring
`EPSG:4326` while relying on an undocumented axis convention is rejected.

Source coordinates retain their original reference and transformation lineage.
Projected or 3D assets must additionally retain transform method, grid or datum
resources, epoch, local origin, and vertical reference. A visual alignment is
not proof of coordinate correctness.

### Archive, analysis, and delivery formats have different jobs

The source artifact stays immutable. Analysis derivatives use formats suited to
query and computation. Delivery derivatives use spatially indexed, bounded,
content-addressed formats such as COPC, GeoParquet, vector tiles, or 3D Tiles.
Conversion creates a new derived observation with lineage; it does not replace
the source.

### Scale comes from bounded hierarchy

Large spatial payloads are partitioned into deterministic cells or tiles with
measured error, bounded content size, immutable version prefixes, and indexed
lookup. H3 is suitable for surface aggregation and neighborhood analysis;
quadtrees align with map delivery; octrees fit genuinely volumetric data;
PostGIS answers entity and viewport questions. The index is a view over evidence
and never becomes its authority.

### Partial coverage stays visible

Counts, coverage, gaps, no-data cells, insufficient samples, and occlusion must
survive aggregation. An unmeasured area cannot be classified as unchanged or
stable. Derived values retain the method, input set, resolution, uncertainty,
and rejection conditions.

### Performance quality cannot change factual meaning

LOD, decimation, label density, pixel ratio, particle count, and prefetch may
change presentation cost. They cannot change selected records, provenance,
time, uncertainty, or accepted state. Quality level and missing content remain
visible. Benchmarks use a fixed projection and scripted camera path so results
are comparable.

### Reliability gates must fail loudly

Spatial pipelines require merge-blocking checks for schema, coordinate
reference, units, bounds, content hashes, geometry validity, transformation
round trips, monotonic LOD error, and source coverage. Every production
projection also needs freshness and pipeline-latency measures based on capture
time and completion time respectively.

## Applied immediately

The current integration adds an explicit spatial-reference contract to both the
world snapshot and the governed twin projection:

```json
{
  "horizontalCrs": "OGC:CRS84",
  "coordinateOrder": "longitude-latitude",
  "horizontalUnit": "degree",
  "geometryDimensions": 2,
  "verticalDatum": "NOT_APPLICABLE"
}
```

The client rejects an absent or altered declaration, the governed projection
binds it into the projection digest, and the system rail displays it. The server
also rejects non-string entity identities instead of coercing them. These are
contract checks, not presentation hints.

The twin also has a presentation-only adaptive frame budget. Sustained frame
pressure steps the device-pixel-ratio cap from quality to balanced and then
performance; recovery is deliberately slower to prevent oscillation. The active
tier and pixel ratio remain visible in the status bar. This control changes only
render resolution and cannot change records, time, selection, or authority.

## Integration backlog

| Capability | Orphic contract | Delivery phase |
| --- | --- | --- |
| Spatial asset manifest | Source CRS, axis order, units, vertical datum, epoch, bounds, capture time, rights, digest | Next ingestion increment |
| Derived-asset manifest | Method/version, exact input digests, transform resources, output CRS, bounds, uncertainty, validation report | Next computation increment |
| Spatial index | Tenant, immutable asset version, H3/quadkey/octree key, time interval, coverage, object key | Scale increment |
| 3D asset qualification | Schema, glTF/3D Tiles validator, bounds containment, local-coordinate magnitude, LOD monotonicity | Before accepting 3D delivery |
| Point-cloud qualification | COPC/LAZ header, classification coverage, density, no-data, CRS/unit round trip | Source qualification |
| Adaptive presentation | Measured frame budget and visible quality tier are implemented; bounded tile memory/cache follows when tiled assets are admitted | Active |
| Freshness SLO | Capture age, pipeline latency, delivery age, breach budget, owner | Pilot monitoring |
| Reproducible benchmark | Pinned projection digest, scripted camera path, device class, percentile frame/load metrics | Pilot acceptance |

This backlog extends the existing evidence and method-contract model. Spatial
indexes, tiles, meshes, aggregates, and runtime quality states remain projections
or derived artifacts and never silently become accepted state.
