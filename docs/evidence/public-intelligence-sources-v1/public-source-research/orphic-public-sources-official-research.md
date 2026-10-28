# Official public-source verification

Reviewed 2026-10-28T14:13:22.004628-04:00 (America/Toronto). Read-only bounded official documentation probes; no accounts, credentials, large data, services or physical/GPU activity.

## Material corrections

- **StatCan:** current monthly table is24-10-0052-01, not the replaced24-10-0041-01; geography is Canada/province/territory, not crossing-specific truck flow.
- **NRCan CACS:** public page says “Sign in to download this data”; anonymous rawRINEX download is not established.
- **USGS AWS:** publicEPT bucket has an anonymous route; rawLAZ bucket isRequesterPays and must remain behind account/billing consent.
- **NRN:** official catalogue names OGL–Canada and current publisherStatisticsCanada. It supplies Canadian geometry, not UScoverage, truckrestrictions/liveclosure/clearance certification.
- **Elevation:** HRDEM north may be satellite-derived; Ontario/NOAA vary by project andcoverage. DTM is not overheadclearance.
- **SWPC:** exactKp JSON succeeds anonymously; rootdirectory403 must not disable an otherwise valid fixed endpoint.
- **USCG/Soo:** official retrievals failed here; exact current feeds and terms stay unverified.

## Source register

| Source | Access observed | Rights standing | Official evidence |
| --- | --- | --- | --- |
| NOAA CORS Network reference stations | ANONYMOUS_ARCHIVE_INDEX_AND_DOCUMENTATION_VERIFIED | NOAA documentation and public archive verified; fetched general disclaimers concern external links, not a dataset commercial licence. Retain product/provider terms; do not infer all contributed station data rights from HTTP200. | [noaa-cors](https://geodesy.noaa.gov/CORS/) — HTTP200, SHA256 `02ee729ed71c6d1d3ed7641e9ad222ec3119e0b0e8d2d7fdd0e3dbd2304531a7` |
| NRCan Canadian Active Control System | PUBLIC_DOCUMENTATION_VERIFIED_ANONYMOUS_RINEX_DOWNLOAD_NOT_ESTABLISHED | Dataset-specific rights not established in this pass. Public interface and government terms link do not themselves establish a licence for every product. | [nrcan-cacs](https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/data-donnees/cacs-scca.php?locale=en) — HTTP200, SHA256 `a98ae43a71664a1f18f6bd7647e9e679941c6e28e67ff39f0c395d4097ddf928` |
| NOAA SWPC planetary Kp | ANONYMOUS_JSON_PRODUCT_VERIFIED | NOAA SWPC product documentation and live JSON verified. General NOAA external-link disclaimer is not a per-product rights certificate; preserve product attribution and review exact reuse terms. | [noaa-swpc-kp](https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json) — HTTP200, SHA256 `4627df46d6cb30403771116547b3ecab30cda253396067d7532f6e66d2212e36` |
| USCG NAVCEN GPS notices/NANUs | ACCESS_UNVERIFIED_FROM_THIS_ENVIRONMENT | Not verified: both official candidate pages returned403. A403 does not prove account/key requirement, absence of a public feed or commercial permission. | [uscg-gps](https://www.navcen.uscg.gov/gps-notices) — HTTP403, SHA256 `58bf2215b395dcac74c009aa98701854e43cbe54a1cd3a95fee6a647ca9910d4` |
| ISED Spectrum Management System site/authorization extracts | PUBLIC_DOWNLOAD_CATALOGUE_VERIFIED_ARCHIVES_NOT_DOWNLOADED | Official download documentation verified; use-specific reuse terms remain unverified. Do not transfer the special purpose of6GHzAFC/white-space data to a general jamming product. | [ised-legacy-tafl](https://ised-isde.canada.ca/site/spectrum-management-system/en/spectrum-management-system-data) — HTTP200, SHA256 `5cee900271546d29fa8d8a98cf41863febb7ab258fef1abbd8c1fae67d9e985a` |
| USACE Soo Locks traffic | OFFICIAL_PAGE_OR_FEED_ACCESS_UNVERIFIED | No source-use rights verified. Official Detroit District pages returned400; CorpsLocks proxy tunnel denied403. This is a bounded retrieval failure, not evidence a key is required. | [soo-usace](https://www.lre.usace.army.mil/Missions/Great-Lakes-Information/Soo-Locks/) — HTTP400, SHA256 `571327c9aa386911540fc56717a0a22b75ffaa3450f59e700676c2a6b0ffe670` |
| Statistics Canada monthly vehicles entering Canada by land | ANONYMOUS_TABLE_AND_DOWNLOAD_LINKS_VERIFIED | Statistics Canada Open Licence text verified: use/reproduce/distribute/sell information and value-added products subject to attribution, accurate representation, no endorsement, and third-party exclusions. | [statcan-0052](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=2410005201) — HTTP200, SHA256 `dfad69730e0ff29ed6d3589a8a78629ae989b0478faa70fc476b51f544caad70` |
| FMCSA company registry/Census | ANONYMOUS_COMPANY_DOCUMENTATION_VERIFIED_DATA_QUERY_UNVERIFIED | DOT dataset metadata declares Rights=public; no licenceId is provided. Do not equate public metadata with a licence for arbitrary personal data or every FMCSA report. | [fmcsa-records](https://www.fmcsa.dot.gov/safety/company-safety-records) — HTTP200, SHA256 `00ef0a02c975bbcfe140e272c5ed489eebf70b56d5c4e45a3c0729ee09265ec8` |
| National Road Network—GeoBase Series | ANONYMOUS_OFFICIAL_CATALOGUE_AND_ONTARIO_RESOURCE_METADATA_VERIFIED | Official catalogue explicitly names Open Government Licence–Canada, whose fetched terms expressly permit commercial use subject to attribution, exclusions and no endorsement. Current publisher is Statistics Canada. | [nrn-catalogue](https://open.canada.ca/data/en/dataset/3d282116-e556-400c-9306-ca1a3cada77f) — HTTP200, SHA256 `352d714593cba20a2e6652e9c82e69ac2e8ba8e6afc0ad9b69847226960c457d` |
| CanElevation HRDEM and point-cloud portfolio | ANONYMOUS_HRDEM_CATALOGUE_VERIFIED_POINT_CLOUD_RESOURCE_NOT_YET_VERIFIED | HRDEM catalogue expressly names Open Government Licence–Canada; commercial permission subject to its terms. This does not automatically qualify a separately acquired point-cloud product. | [hrdem-catalogue](https://open.canada.ca/data/en/dataset/957782bf-847c-4644-a757-e383c0057995) — HTTP200, SHA256 `29b89f546df86236e91eab430d4c3dc8bbdedaf953e909b37a83a3d61f59bcf9` |
| Ontario classified point cloud and lidar-derived DTM | ANONYMOUS_OFFICIAL_DATA_CATALOGUE_VERIFIED | Official CKAN metadata declares OGL-ON-1.0 and links Ontario Open Government Licence; the terms page returned403, so fresh text verification of licence conditions remains incomplete. | [ontario-lidar-catalogue](https://data.ontario.ca/api/3/action/package_search?q=lidar&rows=3) — HTTP200, SHA256 `1ace77f7c9ab64e2c3668bc451250587e2f1f877dad3edbbaf031cc9f01cf9ec` |
| USGS3DEP via AWS and National Map | ANONYMOUS_EPT_ROUTE_DECLARED_BY_PUBLIC_REGISTRY_RAW_LAZ_REQUESTER_PAYS | USGS official National Map FAQ says data are free and public domain; requests citation. AWS registry links those terms. Project metadata and third-party exceptions still need checking. | [usgs-3dep](https://www.usgs.gov/3d-elevation-program) — HTTP200, SHA256 `1066b56c6db4400ac6d01632e8ba622146c8c3d9190a306d483843d14a3943e4` |
| NOAA Digital Coast coastal topographic lidar | ANONYMOUS_CATALOGUE_VERIFIED_BULK_RESOURCE_LINKS_DECLARED | NOAA page identifies multiple providers; no blanket dataset-level commercial licence was verified for all tiles. Preserve project-specific rights/attribution and metadata. | [noaa-digital-coast](https://coast.noaa.gov/digitalcoast/data/) — HTTP200, SHA256 `cc3514d6eefc98dc81c1e238830fb6dec6be2a7940821dfd18901fcf68a15cd2` |

## Use and confidence boundaries

- Known common ancestors collapse transitively; a mirror, derivative, revisedrelease or newportal is not an independent sensor.
- Unknown upstream independence stays unresolved; do not award independent-source confidence merely for distinctsourceIDs.
- Direct conflicts require comparable quantity, units, direction, asset/region and overlapping temporal/spatial support. Retain both observations and linked conflict; do not average.
- Proxy variables (monthlytraffic,waittime,radar detections,AIS tracks) provide cross-check context but are not numerically interchangeable direct observations.
- GPSdegradation can have spaceweather,satellite,receiver,multipath,obstruction and interference causes. These feeds support hypotheses, not a definitive jamming attribution.
- NRN road geometry is not a complete truck-routing/clearance/safety contract.
- Vessel RADAR/AIS mismatch requires co-temporal geo-registration, detection/classification uncertainty and AISfreshness/coverage; report asset-level mismatch, not crew culpability.

All per-source formats, limitations, lineage risks and every attemptedURL/status/bodySHA are retained in the companionJSON. Raw responses remain private under `/tmp/orphic-public-sources-http`; product-code/source authority was not changed. FullFMCSA catalogue metadata includes administrative staff ownership fields: do not promote those unnecessary personal fields into operational companyrecords or public deliverables.

CompanionJSON: `/tmp/orphic-public-sources-official-research.json` (SHA256 `54c04a4fa16b90a502d72ab4511d1505201c4c16ab693b6f5c3a7ba4f3672d81`).
