# WLS EU/Canada API and real-time evidence handoff

**25 October 2026, America/Toronto.** For the user's main engineering agent. Research, verified public read samples and existing-contract acceptance guidance; no target implementation, account creation, subscription, payment, credential expansion or production approval.

## What is available now

| Requirement | Verified usable input | Remaining distinction |
|---|---|---|
| Satellite-attributed GGTO | Real recent RINEX 4.02 E27 STO record from BKG/DLR, file day 24 October 2026; companion `.md` embeds original gzip | Satellite attribution is supplied. Per-record uncertainty and an operational validity interval are not supplied by this record |
| Canadian receiver observations | Actual NRCan CACS ACHT 15-minute/1-second recorded observation file, HTTP 200 | Public reference-station observations, not an attached receiver or a guaranteed live stream |
| European receiver observations | Actual BKG ACOR RINEX/CRINEX daily observation file, HTTP 200 | Recorded real measurements; Hatanaka decoding/position solution and application integration remain |
| Independent reference coordinates | EPN ETRF2020 SSC plus discontinuity SINEX, HTTP 200 | Coordinates, velocities and component sigmas; not full covariance or a local surveyed tie |
| Minute-scale imagery context | GeoMet GOES capabilities and timestamps, HTTP 200 | Ten-minute advertised cadence; latest advertised sample was about 19 minutes old at probe, not a real-time measurement guarantee |
| Satellite product discovery | CDSE, EUMETSAT and EODMS public metadata, HTTP 200 | Discovery is not unrestricted download or a fresh image at every desired location |
| Live GNSS/imagery delivery candidates | BKG/EUREF NTRIP; EUMETSAT livefeed/EUMETCast; ECCC AMQP notifications | Registration/licence/stream setup varies; none was activated here |
| Hosted CI evidence | Existing GitHub Actions REST API | Must execute against the actual target revision; a data API cannot supply a code-test pass |

**Important technical result:** the Galileo broadcast GGTO parameter table does not contain a per-record uncertainty or expiry field. The official service-performance metric cannot be inserted as a measured E27 uncertainty. Under a policy requiring those fields, current conversion still refuses. This is an evidence/policy issue, not a missing generic API that can be filled with made-up numbers. The companion E27 asset includes the exact official-source limits and complete retained navigation file.

## Real-time selection and next engineering work

- For genuinely continuous observations, assess authorized NTRIP/RTCM streams first. Record actual stream age, gaps, reconnect behavior and mountpoint content. Do not confuse data sampling rate with delivery latency.
- For fast scene context, evaluate the verified GeoMet time dimension and EUMETSAT product-specific notifications. Sentinel/RCM remain valuable corroboration with their actual acquisition/publication/revisit constraints; do not label all satellite APIs live.
- Preserve archived receiver observations and reference-coordinate solutions as reproducible validation inputs even when adding fast feeds.
- Map provider outputs into existing Intake/Ledger/NCP contracts. Retain raw bytes, source time scales and lineage. Do not replace the existing authorities or import unrestricted third-party execution surfaces.
- Return an end-to-end retained example from each selected product, latency measurements, rights/access decision, outage/refusal behavior and cross-reference result. Candidate services and successful metadata GETs are not qualified connectors.
- New accounts, access grants, paid services, third-party messages or private-coordinate uploads require the applicable user approval. No such actions were taken.

## Data-stamp correction found in real input

The acquired Canadian ACHT header explicitly labels its first observation time **GPS**, not UTC. Keeping that label is necessary to avoid a false timestamp before any fusion. More API sources cannot repair a time-scale error automatically. The data-stamp guidance below preserves event, result, publication, receipt and ledger times separately and does not count mirrored feeds as independent corroboration.

## Contents

1. Canadian interfaces and actual input evidence
2. European geodetic interfaces and actual input evidence
3. Satellite API catalogue and measured sample ages
4. Real-time/data-stamp acceptance guidance
5. Hosted CI evidence API

Each section distinguishes tested responses from documented-but-unverified endpoints and from services currently returning errors. “Open data,” “open-source client,” “anonymous endpoint” and “free licensed access” are different properties.

---

# Canada: verified geodetic data interfaces
Checked 2026-10-25 UTC. Research and read-only probes only; no accounts, subscriptions, messages, coordinate uploads, or processing submissions.

## Useful result
**NRCan CACS is the strongest Canadian source for public receiver observations without purchasing hardware.** Its published HTTPS directory tree provides data and station logs. This can supply a real public-station replay fixture, not observations from a receiver attached to your application or a measurement of your own survey point. The complementary passive-control interface provides published survey-mark coordinates, but a field/local tie and a complete frame/epoch/uncertainty record must still be established.

**Current operational caveat:** the official CSRS-PPP link and a direct shell request to the CACS web application redirected to an NRCan outage notice, dated October 22, 2026, about precautionary service unavailability following a cybersecurity vulnerability. The CACS shell response was HTTP 200 for the outage HTML rather than the requested application. Do not treat a discovered interface as a currently working processing API. [Official outage notice](https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/index_en.html?locale=en)

## Endpoint catalogue

### 1. CACS observations and metadata — HTTPS file interface, not JSON REST
- Root: `https://cacs.nrcan.gc.ca/gps/`
- Observations directory: `https://cacs.nrcan.gc.ca/gps/data/`
- Published child directories: `gpsdata/`, `hrdata/`, `mrdata/`, `nrtdata/`.
- Station logs: `https://cacs.nrcan.gc.ca/gps/station_logs/`
- Products: `https://cacs.nrcan.gc.ca/gps/products/`
- Public application: `https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/data-donnees/cacs-scca.php?locale=en`
- Official interface offers 30-second or 1-second observations and RINEX 2 or RINEX 3/4; station CSV/KML/report exports; precise orbits, clock corrections and broadcast ephemerides. These are selected by station and period. [CACS interface](https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/data-donnees/cacs-scca.php?locale=en)
- **Read evidence:** web retrieval returned directory listings for root, observations parent, and station logs. For example logs list `alg2_20260401.log`, `algo_20260401.log`, and `prds_20240522.log`. The observations parent listing includes the four names above. Browser child-listing reads timed out, but a subsequent shell GET of `hrdata/` succeeded: HTTP 200, 1,330,952 bytes of HTML directory listing. A shell GET of `alg2_20260401.log` succeeded: HTTP 200, 22,518 bytes, beginning `ALG200CAN Site Information Form (site log)`; a later retry returned HTTP 503, so availability is intermittent. A subsequent link-by-link directory traversal successfully downloaded the public ACHT compressed observation fixture described below. [Archive](https://cacs.nrcan.gc.ca/gps/) · [Data listing](https://cacs.nrcan.gc.ca/gps/data/) · [Log listing](https://cacs.nrcan.gc.ca/gps/station_logs/)
- Access: observed directory listings require no authentication/payment. Archive explicitly states Open Government Licence–Canada. Publication latency, retention and availability SLA were not established; **1-second sampling is not a 1-second delivery guarantee**.
- Integration: walk returned directory links rather than inventing filenames; select one public station/day; retain original compressed payload, URL, retrieval time and hash; decompress using the indicated format and parse RINEX. Use station/antenna history covering the observation epoch. A log's approximate location is not a substitute for an authoritative coordinate solution with frame, epoch and uncertainty.

### 2. Federal passive survey control — CSV/KML export; REST contract not verified
`https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/data-donnees/passive-passif.php?locale=en`

Official page supports station-ID searches and geographic/radial/network searches, with CSV/KML/PDF and report export. Networks include Canadian Base Network and HP3D (NAD83CSRS), horizontal NAD83, and vertical networks. No direct stable export API URL was verified; do not hard-code an imagined JSON endpoint. Page states Open Government Licence–Canada. [Passive Control Networks](https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/data-donnees/passive-passif.php?locale=en)

**Remaining evidence gap:** obtain an actual selected-station report/export, and verify realization, coordinate epoch, vertical datum, monument status and uncertainty. The page's network label alone is insufficient. Such coordinates supply an independent published reference but do not prove that a user's local point coincides with that monument.

### 3. British Columbia MASCOT — useful provincial machine-readable discovery
Official catalogue lists surveyed monuments, KML, custom download and WMS under Open Government Licence–British Columbia, with irregular updates. [Official dataset](https://open.canada.ca/data/en/dataset/33ab290a-5e0d-4c20-9772-78d5a81dc8f7)

Published endpoints:
- KML: `https://openmaps.gov.bc.ca/kml/geo/layers/WHSE_REFERENCE.MASCOT_GEODETIC_CONTROL_loader.kml`
- WMS capabilities: `https://openmaps.gov.bc.ca/geo/pub/WHSE_REFERENCE.MASCOT_GEODETIC_CONTROL/ows?service=WMS&request=GetCapabilities&layers=pub:WHSE_REFERENCE.MASCOT_GEODETIC_CONTROL&legend_format=image/png&feature_info_type=text/plain`
- CKAN metadata GET: `https://open.canada.ca/data/en/api/3/action/package_show?id=33ab290a-5e0d-4c20-9772-78d5a81dc8f7`

WMS is primarily a map service, not proof of a survey-grade coordinate/uncertainty API. Metadata catalogue access is not measurement data. Browser probes of CKAN and WMS did not return usable payloads (inaccessible/cache miss). Get authoritative monument records before treating mapped geometry as control.

The federal CKAN portal explicitly supports read-only GET without an API key; query parameters go in the URL. Search template: `https://open.canada.ca/data/en/api/3/action/package_search?q=geodetic`. [API guide](https://open.canada.ca/en/access-our-application-programming-interface-api) · [API access rules](https://open.canada.ca/data/en/dataset/2d90548d-50ef-4802-91f8-c59c5cf68251)

### 4. CSRS-PPP and frame conversion — services, not acquired observations
Official PPP entry: `https://webapp.geod.nrcan.gc.ca/geod/tools-outils/ppp.php?locale=en` (redirected to outage notice during research).

CSRS-PPP postprocesses supplied RINEX into NAD83(CSRS) or ITRF; it cannot produce missing receiver observations. Official catalogue also lists PPP_direct desktop submission and TRX for frame/epoch transformations. A currently functioning, supported public REST submission contract was not verified. No files were uploaded and no account was created. [Official geodetic tools catalogue](https://prod-natural-resources.azure.cloud.nrcan-rncan.gc.ca/maps-tools-publications/data)

TRX documented interface: `https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/tools-outils/trx.php?pedisable=true&wbdisable=true` supports frame and epoch transformations and batch CSV, including velocity-grid interpolation. This converts existing coordinates; it neither surveys a point nor supplies Earth-orientation parameters. [TRX](https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/tools-outils/trx.php?pedisable=true&wbdisable=true)

### 5. Canadian official time — public NTP, not EOP
NRC's published NTPv4/SNTP stratum-2 hostnames are `time.nrc.ca` and `time.chu.nrc.ca`; use hostnames rather than fixed IPs. No NTP probe or system-clock change was performed. WAN delay limits accuracy; NTP time is not UT1/polar-motion/celestial-pole-offset data. [NRC NTP documentation](https://www.nrc.canada.ca/en/certifications-evaluations-standards/canadas-official-time/network-time-protocol-ntp)

Unmonitored stratum-2 service is free. Authenticated NTP requires requesting a key/password from NRC; monitored TimeLink is a separate service. Any contact, credential request or paid subscription requires user approval. [NRC calibration/access details](https://nrc.canada.ca/en/certifications-evaluations-standards/instrument-calibration-services/frequency-time-calibration-services)

## What remains unclosed
- No publicly documented Canadian RTCM/NTRIP stream with verified caster, mountpoint, access terms and successful connection was established. Internal operations pages are not permission to access casters or administration interfaces.
- No complete Canadian EOP machine-readable endpoint was established; use authoritative IERS products in the companion Europe research instead of substituting NTP.
- A public station-log payload and compressed ACHT observation fixture were acquired/read. No complete independent survey coordinate solution was acquired here; the end-to-end observation/reference comparison is not yet established.
- No celestial rotation was executed. No attached receiver, local surveyed tie or hosted CI result was created by this research.
- Before production: acquire a public-station observation fixture and an independently published coordinate solution; preserve frame/epoch/uncertainty and antenna-reference metadata; then run an explicit numerical comparison. Registration, contacting providers, submitting files, and private coordinates are approval-gated.

## Actual Canadian observation fixture acquired
Following returned directory links, downloaded:
`https://cacs.nrcan.gc.ca/gps/data/hrdata/26293/26d/23/ACHT00CAN_R_20262932300_15M_01S_MO.crx.gz`

- HTTP 200; 691,076 bytes; gzip decompression succeeded.
- SHA-256: `b5bd416e9d728c844391c3a19072f753f95337f53f519a4ef57aea4b0a361b99`.
- Header: compact RINEX 3.0 wrapping RINEX 3.04 mixed observation data; ACHT / NS50014; receiver TRIMBLE NETR9; epoch begins 2026-10-20 23:00 GPS time (the header explicitly says GPS; do not label it UTC). Filename identifies 15-minute duration and 1-second sampling.
- Header has `APPROX POSITION XYZ` = (2168736.5196, -3916793.8489, 4527480.0804) metres and antenna delta H/E/N = (0.0771, 0, 0) metres. **These are observation-header metadata, not an independently verified surveyed solution or uncertainty.**
- Artifact: `canada-evidence/ACHT00CAN_R_20262932300_15M_01S_MO.crx.gz`. Gzip was decoded for header inspection; Hatanaka compact observations have not yet been expanded or numerically processed.
- Supporting directory GETs returned HTTP 200: `26293/` (2,409 bytes), `26293/26d/` (6,042 bytes), `26293/26d/23/` (163,582 bytes).


---

# European GNSS/geodesy machine-readable service handoff

Checked 2026-10-25 UTC. This is a research and sample-data handoff, not a receiver connection, local survey, executed celestial rotation, or hosted CI result. REST APIs, file servers and NTRIP are intentionally distinguished.

## Immediately useful findings

1. **Public recorded receiver observations work:** BKG returned HTTP 200 for the ACOR00ESP 2025-01-01 daily observation file below. It contains real receiver-generated observations, including Galileo, at a remote reference station. It supplies replay/test input, not observations at the user's location.
2. **Public reference coordinates work:** EPN returned HTTP 200 for its ETRF2020 coordinate/velocity SSC and discontinuity SINEX. These identify a reference frame, epoch, solution segment and uncertainties. They are not a local surveyed control point.
3. **A real REST discovery API exists:** ROB GNSS Open Data Portal documents public JSON/JSON-LD/text access to daily observation URLs. Live payload retrieval returned HTTP 503 in this environment; documentation is verified but that API response is not.
4. **European EOP sources exist:** IERS Paris C04 and IERS/BKG distribution provide machine-readable EOP. They can feed SOFA; data acquisition itself does not execute or validate an Earth/celestial rotation.

## 1. ROB/EPN REST API — recorded GNSS discovery and metadata

Provider: Royal Observatory of Belgium, EPN Historical Data Centre; European permanent stations. Base `https://gnss.be/api/v1/epn/`; Belgian repository `https://gnss.be/api/v1/belgium/`.

Documented GET routes:

- `station-data/{stationId}?rinexVersion=all&startDate=2023-09-01&endDate=2023-09-01` — one station/date range, no pagination.
- `data` — multi-station/date query, paginated.
- `distribution/{stationid}/{YEAR}/{DOY}/{rinex_version}` — one daily file.
- `doy/{YEAR}/{DOY}` — one day.
- `dataset/{stationId}` — station dataset metadata, DOI/license/availability.
- `catalog` — repository metadata.

Use `Accept: application/json`, `application/ld+json`, or `text/plain` for file discovery; JSON-LD carries rich metadata. Limit: **20 requests/minute/user**. API returns URLs to download rather than observation epochs as JSON. See [ROB documentation](https://gnss.be/documentation.php) and [Swagger](https://gnss.be/api/v1/epn/doc/).

Version caution: current [portal notice](https://gnss.be/epndata.php) calls the RINEX API **v1.1**, with **GNSS-DCAT-AP v0.4** JSON-LD. URL remains `/v1/`. Search-indexed Swagger shows `0.0.2`/OAS3.0; do not confuse specification label, URL version, schema version and RINEX version. Current portal supports selecting RINEX 2/3/4; per-station/date actual availability varies.

[Official distributor metadata](https://gnss-metadata.eu/MOID/datadistributor.6409a3893fe0d347d90261dd) explicitly describes open access without accounts/authentication/prior authorization. No fee encountered. License is station/data-specific: [ROB FAIR-GNSS](https://fair-gnss.oma.be/gnss.php) says most data carry CC0 or CC BY 4.0, not all; inspect the returned license rather than assume blanket public domain.

Engineer smoke test (not successful here):

```sh
curl --fail --max-time 30 \
 'https://gnss.be/api/v1/epn/station-data/BRUX00BEL?rinexVersion=all&startDate=2023-09-01&endDate=2023-09-01' \
 -H 'Accept: application/ld+json' -o brux.jsonld
```

Status: distribution, catalog, dataset and one documented station-date GET returned HTTP 503 through this workspace. This does **not** establish a global outage or authentication requirement. API root reports unsupported request; call a route. No account or token created.

## 2. BKG HTTPS archive — verified actual receiver file

Exact verified GET:

`https://igs.bkg.bund.de/root_ftp/EUREF/obs/2025/001/ACOR00ESP_R_20250010000_01D_30S_MO.crx.gz`

HTTP 200; **2,698,757 compressed bytes**. Saved `eu-ACOR00ESP_R_20250010000_01D_30S_MO.crx.gz`. Gzip fully decoded successfully. Header: CRINEX 3.0, underlying **RINEX 3.04**, station ACOR, DOMES 13434M001, LEICA GR50 receiver, GPS-time epochs 2025-01-01 00:00:00–23:59:30, 30-second interval; G/R/E/C observation types. Hatanaka conversion is still needed before ordinary RINEX parsing; no positioning solution was run.

Verified directory: `https://igs.bkg.bund.de/root_ftp/EUREF/obs/2025/001/`. It also lists station navigation `.rnx.gz` files. Prefer discovery from listings/API over assuming every filename exists.

BKG documents HTTP/FTP distribution, >500 worldwide reference stations and products in [service overview](https://igs.bkg.bund.de/) and [holdings](https://igs.bkg.bund.de/holdings). This is an **HTTPS file archive, not a REST query API**. No auth/fee required for tested fetch. A blanket redistribution license was not established; preserve provider attribution and obtain dataset license metadata. Some files are receiver sourced (`_R_`), others stream sourced (`_S_`); choose deliberately. Do not treat `APPROX POSITION XYZ` in a RINEX header as authoritative survey control.

## 3. EPN reference station coordinates — verified SSC and discontinuity file

Base (HTTP 200): `https://epncb.oma.be/pub/product/referenceframe/latest/`

Verified files:

- `EUR0OPSSNX_1996001_00U_SOL_ETRF2020.SSC` — 368,994 bytes; saved locally with `eu-` prefix.
- `EPN_discontinuities.snx` — 117,025 bytes; saved likewise; SINEX header 1.00, `SOLUTION/DISCONTINUITY` records.

SSC header identifies **ETRF2020, epoch 2020.0, EPN_ETRF2020_C2415**, GPS weeks 0834–2415. Columns provide positions, velocities, sigmas, station/DOMES IDs, solution segment and observation-validity dates. Header limits stations to >3 years and no postseismic deformation. Directory lists separate ETRF2000 and unnamed base-frame products: do not assume the unnamed frame without reading its header.

Full `EUR0OPSSNX_1996001_00U_SOL_ETRF2020.SNX.gz` is listed at **350 MB**; intentionally not downloaded. Consequently full covariance block availability/content was **not verified**. SSC component sigmas are not a full covariance matrix. If covariance is needed, inspect SINEX matrix type, units and index mapping rather than fabricate zero correlations.

The [EPN coordinate documentation example](https://epncb.oma.be/_productsservices/coordinates/crd4station.php?station=HETT00FIN) explains epoch propagation and discontinuity selection. Engineering checks: match DOMES/station/solution; propagate coordinates and covariance to observation epoch; handle equipment changes and frame transformation explicitly. `latest` is mutable: retain retrieved bytes, release name, timestamp and SHA-256. Public download required no credentials or fee; reuse-license terms not fully verified.

## 4. European EOP — machine-readable downloads, not a rotation API

Official Paris archive: `https://hpiers.obspm.fr/iers/eop/eopc04/`.

Documented exact files:

- `https://hpiers.obspm.fr/iers/eop/eopc04/eopc04.1962-now` — daily 0h series, 1962 onward.
- `https://hpiers.obspm.fr/iers/eop/eopc04/eopc04.12h.1984-now` — daily 12h series, 1984 onward.
- `https://hpiers.obspm.fr/iers/eop/eopc04/readme` — format/series documentation.

[IERS version metadata](https://datacenter.iers.org/versionMetadata.php?filename=latestVersionMeta%2F255_EOP_C04_20u24.12h.84-NOW255.txt) identifies **20u24 C04**, consistent with **ITRF2020-u2024**, IAU2006/2000A, formal errors, daily series and downstream formats. Exact linked machine formats:

- `https://datacenter.iers.org/data/csv/eopc04_20u24.12h.1984-now.csv`
- `https://datacenter.iers.org/data/json/eopc04_20u24.12h.1984-now.json`
- `https://datacenter.iers.org/data/255/eopc04_20u24.12h.1984-now.txt`

Metadata contains a UT1 unit inconsistency (summary says ms, column definition says seconds): **parse using actual header/readme and validate numeric units**. Preserve xp/yp, UT1−UTC, dX/dY, LOD and formal errors. Confirm coverage and final/predicted status for target epoch; C04 is not a current-time prediction substitute.

Tests: Paris requests returned HTTP 503; generic IERS finals endpoints returned 400 in workspace. Web fetch of linked JSON reported 20,435,558-byte content too large; CSV fetch recognized text/csv but tool could not display it. These are documented links, not claims of fully parsed EOP data. No credentials/paywall encountered; specific license not established. IERS distributes global parameters although these hosts are European. Bulletin A is USNO-origin even if mirrored in Europe; choose C04 when provenance matters.

Feed explicit time scales/leap-second information and EOP into the engineer's SOFA path, then test a recorded output matrix/vector against an independent expected case. No celestial rotation was executed in this research.

## 5. NTRIP: optional live remote streams, account-gated

BKG `euref-ip.net`, `igs-ip.net`, `products.igs-ip.net`; ports **2101** and **443 TLS**. [Official registration](https://register.rtcm-ntrip.org/cgi-bin/registration.cgi) says free account required. No account created or stream connection attempted. NTRIP streams are not REST/JSON and not a receiver at the user's site.

[ROB caster](https://euref-ip.oma.be/) explicitly warns: raw data, **no RTK streams**, best effort, unsuitable for operational RTK, coordinates not guaranteed correct. This makes recorded HTTPS files preferable for a bounded reproducible test without new accounts.

## 6. Galileo GGTO and ESA scope

[GSC Galileo service definition](https://www.gsc-europa.eu/sites/default/files/sites/all/files/Galileo-OS-SDD_in_force.pdf) documents GGTO in the navigation message. No documented public GSC REST endpoint returning current per-satellite GGTO records was established in this search. GSC publications/performance figures are not the same as raw broadcast parameter evidence. Use the companion E27 navigation-record asset, preserving satellite, message family, reference epoch, validity and sign convention. Do not substitute HAS corrections or an OSNMA public-key endpoint.

An ESA EOP REST API was not verified. Do not label unrelated ESA imagery/space-weather APIs as solving these requirements; the IERS/Paris and BKG/EPN sources above are the actionable European paths.

## Evidence files / remaining boundaries

`eu-smoke.json` and `eu-samples.json` contain observed URL/status/sample evidence. Retrieved SSC, discontinuity and compressed observation artifacts are in this directory. Fetch errors do not diagnose whether origin/proxy/network caused them. No escalation requested, no private upload, token, subscription, external communication or hosted CI operation performed. Next action for main engineer: run adapters against the saved public input and document an actual solver/rotation output; retain local receiver/survey/CI requirements as separately open.


---

# Satellite API research inputs — EU / Canada
Verified 2026-10-25 UTC. Public read-only research; no accounts, subscriptions, orders, uploads, or deployment. This is a source catalogue, not a new architecture.

## Findings that matter
- ECCC GOES imagery and EUMETSAT geostationary products offer minute-scale observation cadence; high-resolution Sentinel imagery is not a continuous live feed. Cadence, sensing-to-publication delay, latest available sample age, and revisit over a particular location are different quantities.
- Anonymous metadata works for CDSE, GeoMet, EUMETSAT, and EODMS collection discovery. That does not prove anonymous asset downloads or unrestricted licensing.
- Cross-referencing two distributors of the same sensor/product does not provide two independent observations. Preserve source sensor and acquisition interval as well as distributor, processing version, publication and receipt times.

## 1. Copernicus Data Space Ecosystem (EU; global observations)
Protocols: HTTPS STAC/GeoJSON, OData REST; authenticated HTTPS/S3 assets. Exact documented entry points:
- `https://stac.dataspace.copernicus.eu/v1/`
- `https://stac.dataspace.copernicus.eu/v1/collections`
- `https://stac.dataspace.copernicus.eu/v1/search?collections=sentinel-2-l2a&limit=1&sortby=-datetime`
- `https://catalogue.dataspace.copernicus.eu/odata/v1/Products?$top=1&$select=Id,Name,ContentDate,PublicationDate,ModificationDate`
- OData downloads: `https://download.dataspace.copernicus.eu/odata/v1/Products(<UUID>)/$value` (token needed).
[STAC documentation](https://documentation.dataspace.copernicus.eu/APIs/STAC.html), [OData documentation](https://documentation.dataspace.copernicus.eu/APIs/OData.html).

Official expected timeliness is 24 hours after sensing for Sentinel-1/2 and 3 hours for Sentinel-3/5P, with quota-limited free access and commercial expansion options. These are documented expectations, not an observed local revisit or universal low-latency SLA. [CDSE FAQ](https://documentation.dataspace.copernicus.eu/FAQ.html). Sentinel-2 data are free including commercial users; other collections can have different terms. [Sentinel-2](https://dataspace.copernicus.eu/data-collections/copernicus-sentinel-missions/sentinel-2).

**Live bounded metadata probe:** above STAC search, one item, HTTP 200, server Date 2026-10-25 23:29:06 UTC; local completion 23:29:06.974076 UTC. Item `S2B_MSIL2A_20261025T221609_N0513_R115_T05WPS_20261025T223741`:
- acquisition `datetime`: 22:16:09.024Z;
- processing: 22:37:41Z; created: 22:59:22Z;
- published/updated: 23:02:31.013024Z;
- observed acquisition-to-publication difference: **46 min 21.989 s**;
- sample acquisition age at receipt: **72 min 57.950 s**;
- product timeliness class `PT24H`, category `NRT`.
One globally newest sample does not establish latency distribution, guaranteed delivery, or freshness over the user's location. Asset metadata explicitly has OIDC/S3 authentication. Evidence: `cdse-probe.json`.

Open-source client: [pystac-client](https://github.com/stac-utils/pystac-client), [Apache-2.0 licence](https://github.com/stac-utils/pystac-client/blob/main/LICENSE); client licence is not the imagery licence.

## 2. EUMETSAT (European intergovernmental operator; not an EU-only service)
- Public REST browse: `https://api.eumetsat.int/data/browse/`
- Exact anonymous GET: `https://api.eumetsat.int/data/browse/1.0.0/collections?format=json`
- User service: `https://data.eumetsat.int/`
- Verified collection IDs: `EO:EUM:DAT:0662` FCI L1c normal resolution; `EO:EUM:DAT:0665` FCI L1c high resolution. Their names do not by themselves establish a rapid-scan cadence.
- Collection URL example: `https://api.eumetsat.int/data/browse/1.0.0/collections/EO%3AEUM%3ADAT%3A0662?format=json`.
[Browse API](https://api.eumetsat.int/data/browse/).

**Live probe:** anonymous collections GET HTTP 200 at server Date 23:29:24 UTC; 76,192 bytes. Collection discovery only; no fresh imagery downloaded and no latency measured. Evidence: `satellite-probes.json`, `eumetsat-probe-body.txt`.

[EUMDAC](https://gitlab.eumetsat.int/eumetlab/data-services/eumdac) is official MIT-licensed Python library/CLI for Data Store and Data Tailor. Data Store Notifications support `eumdac livefeed -c EO:EUM:DAT:MSG:HRSEVIRI`; latest MSG SEVIRI and MTG FCI1C NRT downloads require an active NRT licence. Data Tailor can customise prior to download; processing adds a separate stage, not independent evidence. Current documented service limits: 30 requests/s, 5 TB/day, 10 parallel connections. [Official FAQ](https://user.eumetsat.int/resources/user-guides/frequently-asked-questions-for-data-store).

FCI-2-FIR full-disc fire products have **10-minute generation periodicity**, netCDF-4 and CAP forms; this is not network latency. [FCI FIR guide](https://user.eumetsat.int/resources/user-guides/mtg-fci-l2-fir-data-guide). Instrument design supports 10-minute full disc and 2.5-minute upper quarter, but do not infer current operational availability of every design mode. [FCI instruments](https://www.eumetsat.int/meteosat-third-generation-instruments).

EUMETCast is multicast delivery, via satellite or terrestrial network, intended for guaranteed-timeliness NRT dissemination. It is not simply an anonymous HTTP API; reception setup/access permissions differ. No receiver was provisioned, no numerical delivery guarantee verified here. [Official distribution overview](https://www.eumetsat.int/distributing-data).

## 3. ECCC GeoMet / Datamart (Canadian delivery; GOES is US upstream)
Exact public bounded WMS GET:
`https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetCapabilities&layer=GOES-East_1km_NaturalColor`

WMS/WCS supported. GOES layer update cadence documented **10 minutes**; layer-specific capabilities avoid large full catalogues. `LAYERS_REFRESH_RATE=PT1M` selects layers whose time interval is in minutes; it does NOT promise one-minute imagery. [GeoMet satellite guide](https://eccc-msc.github.io/open-data/msc-data/obs_satellite/readme_satellite_geomet_en/).

**Live probe:** HTTP 200, server Date 2026-10-25 23:29:23 UTC; 13,593 bytes. Time dimension:
`2026-10-23T17:10:00Z/2026-10-25T23:10:00Z/PT10M`; default `2026-10-25T23:10:00Z`; nearestValue=0. Latest advertised validity time was **19 min 23 s before server response time**. This is sample age, not measured acquisition-to-publication latency. Evidence: `geomet-probe-body.txt`, `satellite-probes.json`.

Direct HTTPS GeoTIFF directories:
- `https://dd.weather.gc.ca/today/satellite/goes/east/`
- `https://dd.weather.gc.ca/today/satellite/goes/west/`
- mesoscale pattern `https://dd.weather.gc.ca/today/satellite/goes/east-meso/{HH}/` (UTC hour).
AMQP notifications enable retrieval when published; not tested or subscribed. Filename `{YYYYMMDD}T{HHmm}Z_MSC_{GOES-Sat}_{Product}_{resolution}.tif` encodes **image validity UTC**, not download time. Visible-only products have night gaps; infrared/combined products differ. Mesoscale windows are dynamically placed, not assured coverage of any requested site. [Current Datamart guide](https://eccc-msc.github.io/open-data/msc-data/obs_satellite/readme_satellite_Goes-datamart_en/). Older portal-linked `readme_satellite-datamart_en` URL returned 404; use current mixed-case `Goes` URL.

Free reuse including commercial purposes subject to attribution and third-party exclusions, under ECCC Data Services End-use Licence; do not generically relabel all ECCC feeds OGL. [Official licence](https://eccc-msc.github.io/open-data/licence/readme_en/). ECCC explicitly identifies GOES as NASA-designed for NOAA, and Himawari as JMA-operated. Canadian hosting is not Canadian sensor independence. [Satellite overview](https://eccc-msc.github.io/open-data/msc-data/obs_satellite/readme_satellite_en/).

## 4. NRCan EODMS / Canadian RCM
New search discovery: `https://www.eodms-sgdot.nrcan-rncan.gc.ca/search/collections` (STAC / OGC Features). DDS Swagger: `https://eodms-sgdot.nrcan-rncan.gc.ca/dds/v1/swagger-ui/#/`.
[Official-team client documentation](https://github.com/eodms-sgdot/eodms-py) covers STAC searches, DDS downloads and credentials. Legacy MIT Python client [py-eodms-rapi](https://github.com/eodms-sgdot/py-eodms-rapi) uses `RCMImageProducts` and order/download workflow.

**Live probe:** anonymous collections GET HTTP 200, server Date 23:30:28 UTC, local start 23:30:24.988429 UTC. Metadata advertises `RCMImageProducts` licence `various`, `rcm-ard` licence `proprietary`; Sentinel-1/2/3 also present. Do NOT generalize open RADARSAT-1 licensing to RCM. Evidence `eodms-probe.json`. No item search, image order, download, or fresh RCM age measured.

CSA says public users need EODMS registration for RCM products; only certain products are public, while vetted-user access requires approval. Government retains ownership. Access restrictions include security/privacy/confidentiality and geography/resolution. Thus RCM is not an unrestricted anonymous real-time feed. [CSA access policy](https://www.asc-csa.gc.ca/eng/satellites/radarsat/access-to-data/about.asp). No public near-real-time SLA verified here.

Client inspection caution: current `eodms-py/eodms/config.py` sets Python global default HTTPS context to an unverified context even though its production Requests configuration says verify=True. Review/pin before adopting; research did not install or execute that package. [Source](https://github.com/eodms-sgdot/eodms-py/blob/main/eodms/config.py).

## 5. Optional global orbital/telemetry context, not EO corroboration
- CelesTrak GP: `https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON`. Element epoch supports propagation, not continuously measured position or imagery. GP checks update every **2 hours**, and policy says download once per update, not minute polling. [Formats](https://celestrak.org/NORAD/documentation/gp-data-formats.php), [usage](https://celestrak.org/usage-policy.php). No probe needed for this imagery task; no assumption of an open-source data licence.
- SatNOGS DB `https://db.satnogs.org/api/` is global satellite/transmitter metadata; API data CC BY-SA, some functions need a key. [API documentation](https://docs.satnogs.org/projects/satnogs-db/en/latest/api.html), [wiki endpoint](https://wiki.satnogs.org/SatNOGS_DB/API). Do not equate a DB entry, scheduled radio pass, decoded spacecraft telemetry, or orbital estimate with Earth imagery or independent UTC calibration. No latency SLA verified.

## Time quality and source independence — interpretation, not implementation proposal
Keep acquisition/start/end, validity, processing, publication/update and receipt times distinct. HTTP Date establishes response time only, and a cached capability can lag. STAC created/updated need not denote new sensing. Preserve processing version/checksum and original IDs, including reprocessed items. Do not average timestamps for different physical events to manufacture a more precise stamp.

A common upstream sensor means correlated errors even if HTTPS endpoints differ: CDSE STAC versus OData; CDSE versus EODMS copies of Sentinel; EUMETCast versus Data Store copies; ECCC GOES versus NOAA GOES. Distinct sensors can corroborate scene features only when geography, time window, resolution, cloud masking and measured variable align. Ground observations can corroborate weather but are not inherently the same measurand as satellite radiance.

GNSS receiver time, GPS time, UTC, TAI, satellite onboard time and file generation time must not be conflated. A GPS time header is not UTC without a verified time-scale conversion and applicable offset. Nothing in these imagery API probes establishes clock traceability or increases absolute timestamp precision.


---

# Real-time priority and cross-referenced data stamps

25 October 2026. Research handoff interpreting the user's request for the system to be as real-time as possible and to cross-reference sources for a more accurate “data stamp.” This is acceptance guidance for existing contracts, not a replacement architecture or a claim of deployed capability.

## Freshness is a measured property, not an API label

Prefer authorized streams for events that actually change continuously, then near-real-time products with published cadence, then archives for replay and independent reference. Keep every tier available for its proper purpose. Rapid estimates and slower authoritative products may coexist; do not overwrite the former or pretend the latter existed before publication.

- Remote NTRIP/RTCM observations may support continuous receiver data but need verified mountpoints, credentials/terms where applicable and an actual measured latency profile. No stream has been connected in this research.
- A Canadian 1-second-sampled RINEX file packaged in a 15-minute interval is high-rate recorded data. Neither “1 second” nor “15 minutes” establishes its arrival latency or a guaranteed current feed.
- Satellite image acquisition/revisit, downlink, processing and publication delays differ. A STAC/API response in milliseconds does not make its scene live.
- Orbit elements propagated to now are predictions from their element epoch, not current tracking measurements. Keep state epoch, element epoch and model applicability separately.
- IERS rapid/predicted EOP and later consolidated EOP have different timing and quality roles. A slow but better-calibrated reference can validate a fast estimate retrospectively without being available to the original decision.

For every provider/product, measure source-to-receipt age where clocks permit, processing delay, receipt-to-display delay, dropout duration, reconnect loss, out-of-order rate and p50/p95/p99 latency. Numeric production thresholds require the actual product/use-case and provider evidence; do not promise subsecond operation without measurements. Respect quotas, backpressure, cancellation and bounded retries; aggressive polling cannot make a provider publish sooner.

## “Data stamp” means traceable evidence, not a confidence badge

Map the following concepts onto the existing WLS observation/lineage/time contracts rather than introducing a competing record authority:

1. **Observation identity:** stable source record/sequence, originating sensor/station/satellite, observed quantity and target identity.
2. **Times:** phenomenon/event time or interval; source result/processing time; publication time where supplied; local receipt time; ledger commit time. Each carries time scale and known clock uncertainty/offset. Missing source time stays unknown; HTTP receipt time is not substituted as an observation time.
3. **Space:** frame/CRS and realization, coordinate epoch, axes, units, reference point/antenna offset and positional uncertainty. Missing location is not zero.
4. **Provenance:** exact retained bytes/hash, source URL/product/version, original acquisition, transformation chain, software/model pins and primary-source lineage.
5. **Quality:** observed/estimated/predicted/replayed status; uncertainty type, value, units and confidence interpretation; validity/applicability interval and its evidence; freshness evaluation time and verdict. Unknown uncertainty is not zero.
6. **Corroboration:** compared source IDs, underlying acquisition/processing dependencies, temporal/spatial alignment, residuals, consistency/conflict decision and method version. Preserve contradictory observations.
7. **Authority:** rights/purpose, review/admission state, applicable policy revision and revocation status. Agreement does not grant permission or scientific admission.

The OGC observations model distinguishes phenomenon time from result time and quality. Be careful with ingestion defaults: some SensorThings servers assign server time if phenomenonTime is omitted. That default must not be presented as a verified sensor timestamp. [OGC observation model](https://docs.ogc.org/as/20-082r4/20-082r4.html), [SensorThings 1.1](https://docs.ogc.org/is/18-088/18-088.html).

Use provenance relationships to distinguish original evidence, quotations/copies and derived products. Two providers distributing the same satellite acquisition are not two independent observations. [W3C PROV-O](https://www.w3.org/TR/prov-o/).

## Cross-reference acceptance tests

- The same navigation record mirrored by two hosts contributes one primary record, not doubled confidence.
- Compare only like quantities with resolved frames, units and time scales. An image acquisition timestamp, GNSS signal time and port publication time are not interchangeable measurements.
- A shared receiver clock, satellite constellation, processing model or reference solution can correlate errors. Do not reduce uncertainty as if independent merely because API domains differ.
- Compute a consistency residual against a declared comparison model; retain both results when inconsistent. No automatic averaging or deletion of an inconvenient source.
- Distinguish a station-coordinate solution used to calibrate the solver from independent checkpoints used to validate it. Do not validate against the same solution that generated the estimate.
- Test late corrections, clock steps, leap boundaries, stale feeds, missing uncertainty, unknown dependence and reconnect gaps. Uncertain timing may require a time interval rather than an unjustifiably precise timestamp.
- Demonstrate improvement on withheld independent reference cases with information cutoffs, latency and error measured together. “More sources” is not itself proof of better accuracy.

**GGTO-specific:** matching coefficients across feeds is useful consistency evidence, but does not create an absent validity interval or per-record uncertainty. The official service-level metric must remain separate from an instantaneous record uncertainty. Current correction eligibility stays false until its actual policy requirements are met.

## Engineer's next evidence

A provider/product freshness table; measured stream/file latency and outage behavior; an original-to-derived lineage map; at least one genuinely independent cross-reference test; and a persisted data-stamp example from real observations with all missing values explicit. Do not activate new subscriptions, credentials or data sharing through this document. The existing admission and production holds remain in force.


---

# Hosted CI evidence API: separate from geodetic data services

Verified documentation 25 October 2026. This is a proposed use of the existing repository's CI, not a newly provisioned service, runner, credential or dispatched job. No CI action was triggered during this research.

A GNSS or geodetic API cannot supply a successful test result for your code. The main engineer must execute the approved workflow against the exact reviewed target revision and retain run/job evidence. Do not substitute the separately monitored NCP PR result for WLS workbench CI.

## Existing GitHub Actions REST surface

Read-only requests using the existing authorized integration:

- `GET /repos/{owner}/{repo}/actions/workflows`: discover actual workflow IDs and state.
- `GET /repos/{owner}/{repo}/actions/runs?head_sha={full_sha}`: find runs for the exact revision; paginate if required.
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs`: inspect job/step execution rather than relying on a combined pending status.
- `GET /repos/{owner}/{repo}/actions/runs/{run_id}/artifacts`: retain the relevant test/build reports and their identities.

Base URL: `https://api.github.com`. Resolve the actual target owner/repository and full commit; do not copy a guessed branch or unrelated repo. Private-repository reads require existing suitable authorization. Never put a token in these Markdown assets or logs.

A manual run uses `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches` only for a workflow configured for `workflow_dispatch`, with a verified ref and supported inputs. This is a write/execution action requiring the existing applicable authority; this document is not permission to generate credentials, expand scopes, start paid compute or modify workflows. Do not infer a passing run from dispatch acceptance.

## Return evidence

Record repository/full head SHA, workflow version, run ID/URL, attempt, runner context, actual job/step conclusions and retained reports. Required checks must execute; zero jobs, skipped required tests, startup failures or a status of pending are not a pass. Match artifacts to the exact run/commit and inspect the results, not merely their presence.

Sources: [workflow runs](https://docs.github.com/en/rest/actions/workflow-runs), [workflow jobs](https://docs.github.com/en/rest/actions/workflow-jobs), [workflows](https://docs.github.com/en/rest/actions/workflows), [Actions API](https://docs.github.com/en/rest/actions).
