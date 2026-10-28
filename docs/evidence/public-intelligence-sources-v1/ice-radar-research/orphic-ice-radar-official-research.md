# Ice, weather and radar source verification

Reviewed 2026-10-28T14:11:59.187442-04:00 (America/Toronto). Read-only anonymous official HTTPS research, bounded to512KiB/response and20s/request. No accounts were created; no raw SAR, radar binary or chart imagery was downloaded; no ingestion, scientific, operational or physical qualification is claimed.

## Verified access and rights

| Source | Official observation | Terms and caveats |
|---|---|---|
| Canadian Ice Service charts | Public GreatLakes product listing and chart descriptions return200; named catalogue records identify daily, regional and image-analysis charts. | Official OpenCanada records explicitly bind these products to[Open Government Licence–Canada](https://open.canada.ca/en/open-government-licence-canada), which permits commercial use with attribution and exclusions. This substantiates the user's chart-use assertion for those named products; it does not grant underlying raw SAR rights. |
| ECCC weather/radar | [Actual radar documentation](https://eccc-msc.github.io/open-data/msc-data/obs_radar/readme_radar_en/) binds data to the[Data Services End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/). [Radar directory](https://dd.weather.gc.ca/today/radar/) is public. | Commercial use expressly permitted, subject to attribution, third-party exclusions, no endorsement and preserved weather-alert content/intent. Heading says2.1.1–August2026; Versioning paragraph still says2.1. Exactbytes retained. |
| NOAA GLERL ice | [GreatLakes ice page](https://www.glerl.noaa.gov/data/ice/) and[daily README](https://www.glerl.noaa.gov/data/ice/glicd/daily/README.txt) return200 without keys. | [GLERL notice](https://www.glerl.noaa.gov/home/notice.html) calls information public and permits distribution/copying with credits; retains third-party/IP caveats. Do not infer universal US-federal public domain for Canadian inputs. |
| NEXRAD on AWS | [Current registry](https://registry.opendata.aws/noaa-nexrad/) advertises no-account unsignedS3 access. A two-key[unsigned listing](https://unidata-nexrad-level2.s3.amazonaws.com/?list-type=2&max-keys=2) returned200. | Registry permits NODD use as desired, requests attribution, forbids endorsement implication and requires distinguishing modified data. Current LevelII bucket is`unidata-nexrad-level2`; registry notes migration from1September2025. |

CIS official product records: [IceCharts](https://open.canada.ca/data/en/dataset/c80b950d-0a0a-44ed-87cc-53f69354750b), [DailyIceCharts](https://open.canada.ca/data/en/dataset/9f5016c2-bb88-41ec-b2c5-66aa421540b9), [RegionalIceCharts](https://open.canada.ca/data/en/dataset/e0f0a0af-5763-4251-810f-58d43536312d), [ImageAnalysisIceCharts](https://open.canada.ca/data/en/dataset/dddd7529-ca5f-440f-91ae-2092df86b361), [ArchivedIce/IcebergCharts](https://open.canada.ca/data/en/dataset/2dbe89e4-2b1a-4253-a552-86a26296900e). Catalogue metadata was fetched through the official CKAN API; licenceIDs, resource URLs, descriptions, source timestamps and exact response hashes are retained in JSON.

## Corrections that change confidence

1. **GLERL and CIS are not automatically independent.** GLERL says1973–1988 originates at CIS;1989 onward comes from USNIC combining Canadian/US inputs. Its daily averages are calculated from USNIC/CIS grids. Count related products/derivatives once, not once per website.
2. **RawSAR and a CIS chart may share the same observations.** Image-analysis charts explicitly incorporateSAR plus optical/ship/aircraft context; regional charts also combine weather/oceanographic information and scenes over multiple days. Require actual scene lineage before scoring independence.
3. **Missing is not zero.** GLERL's README explicitly distinguishes`NA` from zero and names ice years by January calendar year. A lake-average percentage is not a point observation.
4. **Access success is not freshness or schema success.** The fetched GreatLakes latest-product listing displayed May/June2026 products on28October2026. Preserve issue/valid times and seasonal gaps; absence does not mean ice-free. CIS resource URLs redirected to a2200-byteJavaScript catalogue shell despite HTTP200, so that body must not be admitted as chart bytes.
5. **Radar product lineage must be specific.** A mosaic and contributing radar-site products can share ancestry. ECCC and NEXRAD independence was not established merely from different agencies. Weather radar is not satellite vessel/ice SAR.

The[ECCC usage policy](https://eccc-msc.github.io/open-data/usage-policy/readme_en/) asks users at86,400requests/day or higher(~1rps) to contact MSC for optimal use; consistent excess may be limited/revoked. Use bounded caching, cadence and per-product support rather than unlimited polling.

## Satellite account gate and AIS wording

Sentinel1, NISAR and RADARSATConstellation/EODMS remain**HELD_USER_ACCOUNT_APPROVAL_REQUIRED** under the user's explicit rule. Documentation was inspected only; no accounts, credentials, authenticated searches or imagery downloads occurred. A possible public mirror does not bypass that user gate. The free-account/data-distribution assertion is not independently qualified as universal access or commercial redistribution rights for every satellite product.

SAR-versusAIS comparison must bind observation time/interval, coordinate registration, detection uncertainty, AIS age/accuracy and defensible vessel association. Otherwise retain an unassociated detection or an unknown association. Report asset position/broadcast mismatch, not intent, wrongdoing or a crew score. Public AIS broadcast availability does not grant commercial aggregation/redistribution rights for a particular feed; no AIS provider was accessed here.

## Evidence

`/tmp/orphic-ice-radar-official-research.json` contains every response status, requested/finalURL, fetchedbyte count, SHA256, checkedAt, terms excerpts and explicit failures. Raw bounded pages and normalized review text remain in`/tmp/orphic-ice-radar-research-pages/`. A404 guessed URL and proxy403 archive access are retained rather than labelled valid. Research claims are restricted to these responses; no production admission or scientific validation follows.
