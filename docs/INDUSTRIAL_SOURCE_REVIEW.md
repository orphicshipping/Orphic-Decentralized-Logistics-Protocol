# Real port sensor and terrain review

> Scope note, 29 October: inherited component/source-study description, including its former entrypoint or organizational vocabulary. It does not establish current corporate relationships or describe the whole shared application. See [current operating scope](../README.md) and [platform map](CURRENT-STATE.md).

This renderer extension consumes `gsc.industrial-review.v1` from the GSC/ESM
internal evidence path. It uses the existing GSV Engine and geographic display
projection. The default index, synthetic scene, providers, canonical snapshot,
public homepage and existing `released` contact mode are unchanged.

## Run

Install a complete GSC-compiled review directory at `.industrial-data/`, then:

```sh
npm ci
npm run build:industrial
python -m http.server 8000 --bind 127.0.0.1 --directory dist-industrial
```

Open `/industrial.html`. The separate build needs no aircraft assets or API key.
It refuses non-loopback hosting. This is an exposure guard, not authentication;
only trusted operator-installed artifacts belong in the local directory.

## Implemented

The real USGS 129×129 grid becomes a bounded mesh with 1× vertical scale and
holes for missing cells. It retains NAD83 / EPSG:4269 and NAVD88 metadata.
Display positions use GSV's spherical mapping, not a geoid transformation.
Inspection reports a nearest retained cell; no height is extrapolated outside
coverage. Wireframe, orbit and reset are local viewing actions.

NOAA station 9414290 readings are shown with their actual observation times,
metric/NAVD88 basis, preliminary or verified class, raw flags and sigma. The
chart is observation dots, not an inferred tide curve. The slider selects a
source observation. Water height is never used as a station/aircraft altitude.
NOAA's undeclared horizontal datum precludes precise station/terrain alignment;
the visible marker has a deliberately presentation-only height.

Freshness is recomputed against the wall clock, not the selected playback time.
The 18-minute threshold is a display policy. Stored data is not continuously
live; refreshing the page does not reacquire it. An explicit new capture,
ESM reinspection and GSC compilation are needed to replace the installed review.

The transport accepts only a fixed same-origin index and its digest-named file.
It bounds response sizes, rejects redirects, verifies SHA256, and checks closed
field sets, source/time/lineage, grid shape/affine/nodata, and admission status.
Failure renders an unavailable state, not synthetic or partially accepted data.

## What this does not establish

Every panel retains REAL SOURCE CAPTURE / INTERNAL / UNADMITTED. ESM's existing
fixture projection route was not widened. Local hash checks are not source
truth, cryptographic authorization, or independent field validation. No release,
public/customer delivery, geoid/ellipsoid conversion, bathymetry, flood surface,
navigation clearance or scientific uncertainty model is asserted.

GSC/ESM own evidence and source semantics. `IndustrialTerrainLayer` is a reusable
renderer plugin, not a terrain provider that silently fetches external imagery
or a new canonical data store. No private ESM code is bundled in this project.

`industrial-review.test.mjs` contains generated contract tests. The browser
script runs on an installed real capture in the private cross-repository
qualification workflow, including tamper refusal and mobile status visibility.
