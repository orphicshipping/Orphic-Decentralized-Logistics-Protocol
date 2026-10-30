# Public intelligence sources and cross-checking

> Inventory note, 29 October: counts and execution receipts below retain their original feature checkpoint. Use the [generated current inventory](CURRENT-CAPABILITY-INVENTORY.json); later code does not retroactively requalify earlier receipts.

The existing authenticated instrument catalogue now includes 26 source entries covering position integrity, corridors, ice, elevation, weather radar and their comparison sources. These are descriptive source records, not 26 installed downloaders. One bounded SWPC capture adapter and one governed source-corroboration operation are implemented. No account was created, paid download started, SAR imagery acquired or physical action authorized.

## Implemented paths

| Part | Local status | Boundary |
| --- | --- | --- |
| Source catalogue | Implemented in `GET /api/pilot/instruments`, under its existing permission, tenant, purpose, read receipt and audit controls | Includes access findings, reuse references, support limits and account holds; does not grant source rights or schedule acquisition |
| SWPC capture | Actual anonymous capture followed by authenticated PostgreSQL/S3 retention/read testing passed | Fixed planetary Kp URL; private draft; no automatic submission, GNSS diagnosis or admission |
| Source corroboration | Registered `evidence.source-corroboration.v1` operation, isolated worker/replay/custody tests passed | Declared lineage and comparable intervals only; no calibrated confidence or causal attribution |
| Remaining source adapters | Identified, not installed by this increment | Each needs product-specific acquisition, decoding, support checks and fixtures |
| Sentinel-1, NISAR, RCM and requester-pays USGS raw LAZ | Held for explicit account approval | Alternate mirrors do not bypass these holds |
| Current complete-image/recovery qualification | Still open | This source increment does not qualify the pending release images or resolve the local Julia image storage peak |

The current computational catalogue has **100 definitions / 101 implementation bindings**, including 97 Node methods. The four existing capability-job semantic profiles are unchanged; **96 semantic adapters remain unresolved**. The new operation uses the existing bounded `OPERATIONAL` compute submission and worker path, not a new scheduler or a new general capability-job adapter.

## Corrected access and product assumptions

| Source family | Verified finding and required handling |
| --- | --- |
| NOAA CORS / NRCan CACS | Public documentation and NOAA archive access were verified. NRCan's CACS download UI says to sign in for RINEX; anonymous raw CACS download is not established. Shared stations, epochs and orbit products must not receive independent credit merely because portals differ. |
| NOAA SWPC | The fixed Kp endpoint returned an object-record array in the actual capture. Both the documented header-table form and this observed form are accepted conservatively. Planetary Kp is space-weather context, not proof of a local jammer, spoofing or a satellite fault. |
| USCG / Soo Locks | The bounded checks received blocked/error responses. A working machine-readable product feed is unverified; this does not prove a key is required. |
| ISED spectrum sites | The current [SMS download page](https://ised-isde.canada.ca/site/spectrum-management-system/en/spectrum-management-system-data/download-sms-data) replaces older TAFL routes. A licensed installation is not a measurement of current emissions or interference. |
| StatCan border counts | Current [table 24-10-0052-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=2410005201) replaces the older table. It is monthly Canada/province/territory data, not crossing-level live truck flow. Preserve direction, vehicle class, licence-plate geography and reporting period. |
| FMCSA | Public Company Census metadata was accessible, but the zero-row SODA query returned 503. A working data API is not established. Any future adapter must whitelist company-level fields and exclude driver, crew and personal/contact profiling. No carrier records were acquired here. |
| National Road Network | The current [Canadian catalogue record](https://open.canada.ca/data/en/dataset/3d282116-e556-400c-9306-ca1a3cada77f) identifies Statistics Canada as publisher and OGL–Canada as the licence. Prefer an explicitly retained NRN edition for Canadian deliverables, with attribution and exact CRS. Existing maps were not automatically replaced. A centreline is not a qualified truck-routing graph, live closure feed or clearance survey. |
| CanElevation | HRDEM DTM/DSM coverage is not uniformly LiDAR-derived; northern products can use satellite sources. Point clouds are separate products. Preserve product, acquisition, resolution, classes, horizontal/vertical datum and epoch. |
| Ontario elevation mapping | Catalogue metadata identifies OGL–Ontario. The licence-terms page returned 403 during this check; retain that limit rather than claiming its full text was inspected. |
| USGS 3DEP | Public EPT in `usgs-lidar-public` is distinct from raw LAZ in requester-pays `usgs-lidar`, which needs an account/billing arrangement and remains held. Project-specific support and CRS still need validation. |
| NOAA Digital Coast | Project providers and rights vary. Public bulk distribution is separate from custom/email requests; no email or custom order was sent. |
| Canadian Ice Service | Five identified chart catalogue products declare OGL–Canada, permitting commercial reuse with attribution. Chart-product rights do not automatically cover their raw input imagery. Some data links returned a JavaScript application rather than a chart file. Validate actual content, edition and coverage. |
| NOAA GLERL ice | GLERL historical products derive from CIS and later USNIC products. They are not automatically independent of CIS or the SAR scenes used in chart analysis. Missing/off-season values stay unknown; `NA` is not zero and ice-year naming follows the product convention. |
| ECCC weather / radar | The official [end-use licence](https://eccc-msc.github.io/open-data/licence/readme_en/) permits commercial use with attribution and exceptions. Preserve weather-alert content and intent; third-party, personal-information and logo exceptions remain. Use the [radar product documentation](https://eccc-msc.github.io/open-data/msc-data/obs_radar/readme_radar_en/) for support and format checks. |
| NEXRAD | Current public AWS bucket names are `unidata-nexrad-level2`, `unidata-nexrad-level2-chunks` and `unidata-nexrad-level3`. Unsigned listing worked; no radar objects were downloaded. Validate station, timestamp and product, rather than treating every listed key as an operational observation. |

These findings distinguish accessible documentation, public metadata, actual product bytes, reuse terms and engineering qualification. The [retained research and test record](evidence/public-intelligence-sources-v1/README.md) records successful and failed probes; a successful HTTP response alone is not product qualification.

## Capture and retain SWPC

From `platform/industrial-data-platform` on Linux or WSL:

```bash
orphic_capture_dir="$(mktemp -d)"
python3 python/public_source_capture.py \
  --tenant pilot-huron-south \
  --output "$orphic_capture_dir/swpc.json"
```

The CLI saves an exclusive mode-0600 draft in an owned private directory. It accepts only the fixed anonymous SWPC HTTPS source, bounds bytes and wall time, refuses redirects and malformed/ambiguous responses, and preserves exact UTF-8 source bytes and their digest. Source time strings, absent values, nulls and observed zeros remain distinct. It does not infer a timezone for source labels or turn Kp into a local position-integrity measurement.

The draft's `retentionRequest` is the JSON body for the existing authenticated `POST /api/pilot/observations`. Submit it with the normal tenant identity and `pilot:observation-retain` permission; credentials are not CLI arguments or part of the draft. Retention supplies custody and leaves the observation `UNADMITTED`. The capture CLI does not submit it or authorize commercial/operational use.

The actual captured draft was tested through signed-JWT route handlers with a disposable PostgreSQL/S3 fixture: first retention, idempotent duplicate, exact governed read, read receipt, audit event, foreign-tenant denial and insufficient-role denial. This was a handler-level integration test, not a browser or compiled current-image HTTP deployment test.

## Cross-check contract

`src/logistics/source-corroboration.ts` implements `evidence.source-corroboration.request.v1` → `evidence.source-corroboration.receipt.v1`. The existing synthetic fixture in `src/pilot/source-corroboration-rehearsal.ts` gives a complete bounded request; the worker retains its usual tenant/input/runtime/result commitments.

- Collapse transitive shared upstream ancestry **and shared retained observation references** into one dependency component. Mirrors and aliases cannot multiply credit. Incomplete or dangling lineage withholds the declared-group upper bound; it does not manufacture independence.
- Retain original observations and explicit conflict links. Direct automatic conflict checks require matching quantity, unit, asset, frame, spatial support and time interval with usable, fresh support. Disjoint numeric ranges become conflicts; results are never averaged.
- Preserve partial, absent, null, zero, stale and unavailable states. Contextual proxies remain context. Monthly border volume, live waits, truck detections and road traffic counts are different quantities, not interchangeable direct readings.
- The reported group count is an upper bound under supplied declarations. Verified independent-source count and calibrated confidence remain null. Caller-declared lineage is not an independently verified source registry or proof of rights.

Port radar/AIS comparison additionally needs detection uncertainty, temporal overlap and asset association. Describe a **vessel-asset position mismatch**, with exclusions and uncertainty; do not infer wrongdoing or score crews. Terrain-based GNSS obstruction needs qualified obstacle geometry; bare-earth elevation alone cannot establish an urban canyon, overhead clearance, flood depth or local radio propagation.

## Verification scope

The retained record includes 18 kernel tests and independent adversarial probes, 96 governed operations integration tests, 24 Python tests in each of normal and optimized modes, 53 merged Node tests, the actual live capture/intake check and 375 frontend regressions, with zero failures or skips in those stated runs. Runs overlap and are not summed into a system-wide qualification count. TypeScript checking and changed-file lint passed. The first live fetch's format refusal is retained alongside its correction.

No scheduled acquisition fleet, imagery decoder portfolio, cross-source scientific calibration, operational source admission, physical dispatch, GPU execution or complete current-image qualification is claimed. Those boundaries remain explicit in the existing platform gates.
