# Retained USGS and NOAA payload extraction

Date: 2026-10-27. The two built-in operations parse supplied retained JSON inside the existing governed computation path. Neither operation downloads data, opens a provider URL, starts a sensor, advances an acquisition cursor, changes source policy, admits evidence or authorizes an operational decision.

## Uploaded source and review

The uploaded `Notations-Data-Intake-claude-daf-state-space-architecture-v8peqd.zip` has archive SHA-256 `c4dfebc8b742487adbf89a3f31da755c8f8af153f96f1153dddcc9f236a37431`. The supplied archive audit at `/workspace/attached-integration-20261027/data-intake-exact-audit.json` reports that all 537 uploaded regular files match [atomtrapping/Notations-Data-Intake](https://github.com/atomtrapping/Notations-Data-Intake) revision `b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9`. The archive omits the `vendor/scout-retrieval-agent` Git submodule; an omitted dependency is not treated as installed or inspected implementation. The source root contains an Apache-2.0 license.

The focused source review covered:

- `daf/adapters/usgs_earthquakes.py` (199 lines): discovery summaries versus per-event raw documents, stable event identity versus revised content, revision cursors, oldest-revised bounded catch-up and whole-response custody.
- `daf/adapters/noaa_water_level.py` (242 lines): whole-window responses, revision lookback, date-window locators including station/product/datum/units, explicit GMT query parameter, NOAA error envelopes and exact raw response retention.
- `daf/extractors/usgs_earthquakes.py` (138 lines): magnitude/magnitude type, event and revision time, lon/lat/depth, dimensionless logarithmic magnitude semantics and deliberately absent scientific uncertainty.
- `daf/extractors/noaa_water_level_measurements.py` (290 lines): source `v/s/f/q` fields, station/datum/units/time conditioning, source-reported sample dispersion, missing instrument/method identity and the difference between revisions and comparisons at different times.
- `pyproject.toml`, relevant source fixtures and the uploaded exact-match manifest supplied context for implementation and dependency scope.

These are original TypeScript extractors of standard documented source fields. No donor Python, acquisition adapter, vendored substrate, retry/network implementation or executable is copied or run. Existing local strict JSON parsing is reused, with an additional bounded lexical/numeric preflight. This audit is a focused review of these paths, not a claim that all 537 files received equal-depth scientific review or that native DAF contracts are interchangeable with the platform's observations.

## Interfaces and custody

`src/scientific/acquisition-extractors.ts` exports `ACQUISITION_EXTRACTOR_TRANSFORMATIONS` and `executeAcquisitionExtractor(id, payload)` for:

| ID | Method version | Request / receipt schema |
| --- | --- | --- |
| `acquisition.extract-usgs` | `acquisition.extract-usgs.v1` | ID plus `.request.v1` / `.receipt.v1` |
| `acquisition.extract-noaa` | `acquisition.extract-noaa.v1` | ID plus `.request.v1` / `.receipt.v1` |

Both requests require `tenantId`, `extractionId`, `inputObservationIds`, `sourceObservationIds`, `conflictsWith`, explicit `partial`, nullable `documentLocator`, nullable millisecond UTC `retrievedAt`, and `rawDocumentJson`. `inputObservationIds` must exactly equal the distinct union of source and conflicting-observation references. References remain declarations; retaining or hashing a document does not authenticate its producer or rights.

NOAA additionally requires an explicit `requestContext` containing nullable `stationId`, `datum`, `units` (`metric`/`english`), `timeZone` (`gmt`/`lst`/`lst_ldt`), `product` (`water_level`) and nullable inclusive wall-minute window `{start,end}`. The response generally does not echo datum, unit or requested time zone. An uploaded response therefore cannot inherit the donor adapter's defaults: absent context remains absent. The request context is retained in the receipt and its bindings are marked `CALLER_DECLARED_REQUEST`, separately from `RAW_DOCUMENT` paths.

The receipt binds the exact supplied text's UTF-8 SHA-256, byte count, original request digest and receipt content digest. Whitespace changes affect `rawUtf8Digest` even if the JSON values are equivalent. Literal unpaired Unicode surrogates that cannot round-trip through UTF-8 are refused. Each extracted candidate has a JSON Pointer into the raw document, a canonical parsed-record digest, explicit field bindings, absences/reasons, source references and a local candidate identity. **`recordDigest` hashes canonical parsed JSON; it is not a claim to hash an exact byte substring.** Exact source-byte custody uses the full raw digest and the separately retained original source document.

All receipts return `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false`, and `executionAuthorized: false`. `EXTRACTED` means supported fields were structurally extracted; it does not establish scientific completeness, calibrated accuracy, source admission, independent verification or physical validity.

## USGS projection

The operation accepts one event `Feature` or a `FeatureCollection` of at most 50 supplied records. It never slices a larger collection. Missing collection arrays, unsupported top-level shapes and malformed source JSON fail explicitly; a genuinely supplied empty array yields `EMPTY`, with completeness still unestablished.

Each event retains its stable source event ID, magnitude, reported magnitude type, place, source review/revision label, original epoch-millisecond event/revision times, and a reported point. Magnitude is represented as logarithmic and dimensionless (`unit: 1`) with `scale` equal to the source `magType`; a missing type is not guessed. Magnitude uncertainty and sensor identity remain `null` because the supported fields supply neither.

Longitude and latitude are constrained to geographic ranges, labelled in degrees under the USGS GeoJSON `OGC:CRS84` convention, and explicitly distinguished from a physically verified datum realization. The third coordinate stays **USGS-reported depth in km**, with unknown vertical reference. It is never treated as GeoJSON altitude, local height, ellipsoidal height or metre Z. Non-Point geometry does not become a fabricated location.

Event/revision times must be exact safe-integer epoch milliseconds within the supported four-digit-year UTC calendar. Fractional/invalid time claims remain missing with an `INVALID` reason. A source update before the event time holds the record. No clock correction or epoch interpretation other than the stated USGS epoch-millisecond convention is performed.

Records with the same event ID remain distinct and receive local related-record links. Different reported magnitudes create conflict links only when their **known magnitude types match**; `mb` and `mw` are not silently treated as the same scale. This is one-document extraction, not cross-export reconciliation, earthquake prediction, hazard severity, disruption exposure or a new seismological ontology.

## NOAA projection

Each source `data` row is retained individually with its `/data/index` path. `v`, `s`, `f` and `q` remain visible as original scalar values. Supported decimal numeric strings are parsed without accepting booleans as numbers, converting blanks to zero, estimating absent values or inferring a sensor. Missing, JSON `null`, empty and invalid typed fields have distinct absence reasons.

- `v` is the reported water level, with units mapped from the **explicit request declaration**: metric means metres, English means feet. No value conversion or datum conversion occurs.
- `s` is retained as **source-reported within-product sample dispersion**. It is not standard uncertainty of the reported mean. No sample count, division by square root of sample count, temporal covariance, propagated uncertainty, calibration evidence or independence is invented. Negative reported dispersion stays visible in the source scalar but the usable dispersion is `null` and the row is held.
- `f` is retained verbatim and parsed only as the supported four-token numeric flag vector. Nonzero or unrecognized flags hold the candidate without hiding its value.
- `q` remains a source claim: `p` means source-reported preliminary, `v` means source-reported verified. Neither establishes independent verification. A quality change does not change the physical comparison context or overwrite an earlier row.

The reported station ID is kept separately from the caller's declared station. Missing response identity stays `null` even when a station was supplied in the request. A mismatch holds the row. Station name and available numeric lat/lon metadata are reported without inventing a physical sensor, installation identity or extra geographic ontology.

Time strings must be valid `YYYY-MM-DD HH:mm` wall minutes. Explicit `gmt` allows a declared UTC representation. Local standard/daylight timestamps remain wall labels with `utcInstant: null`; no offset or DST disambiguation is guessed. Unknown time zone, datum or units remain unknown and hold the row. A declared acquisition window is an inclusive comparison of labels in the declared time basis, not proof of per-reading sampling support; actual support intervals remain `null`.

Rows are compared locally only when reported station, datum, unit, valid wall timestamp and declared time basis are all known and equal. A later source quality label does not split that context. Repeated rows are retained; differing reported levels produce symmetric conflict links. Readings at distinct times are distinct quantities, not assumed independent repeated measurements. No cross-document correction, pooling, temporal interpolation or averaging is performed.

## Bounds and parser hardening

The raw source string is at most 40 KiB, the serialized request at most 58 KiB, the JSON depth at most 32, and structural/token budgets at most 4,096. The retained envelope still imposes its own existing 60 KiB limit. A record array above 50 is refused with no silent truncation. Actual request-envelope coverage is tested with 50 NOAA rows.

Before the existing recursive parser runs, a bounded lexical pass checks nesting/token budget and numeric tokens. Duplicate keys and malformed JSON are rejected by `parseStrictJson`; the added preflight rejects nonfinite values, values beyond the safe-integer magnitude range, and nonzero numeric mantissas that would underflow to binary64 zero. The same safeguards apply to NOAA numeric strings. `NaN`/`Infinity`, boolean coercion and Python-style permissive `float()` behavior are not inherited from the donor. Genuine zero exponent literals remain zero; original source strings such as `-0.000` stay retained separately from their normalized nominal zero. Ordinary accepted numbers use binary64 rounding; lexical decimal precision is not a physical accuracy claim.

Plain acyclic JSON is required. Accessors, hidden/symbol properties, sparse/decorated arrays, custom prototypes, unsafe keys and request-side authority/tenant escalation are refused. Foreign raw fields do not become operation authority: only the explicitly projected source fields are interpreted. Record or request absences never turn into default zero coordinates, default datum, fabricated GMT or invented uncertainty.

## Verification and remaining boundaries

`tests/acquisition-extractors.test.ts` checks exact raw-byte and content bindings, epoch/coordinate units, NOAA raw fields and dispersion semantics, unknown context, feet/local-time preservation, source revisions/conflicts, magnitude-scale separation, explicit missingness, duplicate keys, malformed/nonfinite/unsafe/underflow numeric input, source flags/station/time contradictions, genuine empty versus missing arrays, record-limit refusal, exact conflict lineage, structural budgets and the actual maximum-size retained request envelope.

`src/pilot/acquisition-extractors-rehearsal.ts` exports `acquisitionExtractorRehearsalCases()` with synthetic USGS and NOAA documents for the existing worker/rehearsal path. The fixtures do not represent newly fetched events, station commissioning or physical measurements. Provider transport, rate limits/retries, commercial source qualification, source authentication, durable acquisition scheduling, independent quality validation and downstream scientific comparison remain separate responsibilities. Existing intake, evidence retention, review, correction and compute services remain the platform authorities.
