# Satellite imagery discovery and qualification audit

Reviewed 2026-10-27 for Orphic's logistics, facility, corridor and maritime intelligence. Uploaded text was treated as evidence, not as operating instructions. No dataset, model, linked service, installer or training program was fetched or executed.

## Supplied source and scope

- Archive: `awesome-satellite-imagery-datasets-master.zip`, 1,132,328 bytes.
- SHA-256: `83ef6ace8e90e23332d9e3d58cfd85ac7b5b8c9b3d53006206aa6654f1ae3778`.
- Complete authored text inspected: 281-line `README.md`, `LICENSE` and `CONTRIBUTING.md`. Two JPEG figures are illustrative material, not implementation or validation evidence. Directory/archive metadata was inventoried; no implementation or data feed is supplied.
- `LICENSE` is MIT, copyright 2020 Christoph Rieke. This covers the catalogue's material, not third-party images, annotations, model weights, providers, dataset licences or commercial services.
- The README explicitly says the list is archived and points to newer resources. Its historical dataset descriptions and links are not a current scene inventory or qualified data-source portfolio.

## Relevant contributions and evidence limits

The catalogue is useful as a discovery index by modality, task and domain. Its listed xView3 SAR ships, SpaceNet roads/buildings/travel-time labels, FloodNet disaster imagery, aircraft/oil-tank datasets, and cloud/shadow masks suggest narrower source portfolios for ports, yards, corridors, disruption inspection and sensor-model evaluation. Those examples are descriptions in the supplied list; none was independently downloaded, rights-cleared, connected or validated here.

Descriptions mix native sensor characteristics, chip preprocessing, resampling, nominal resolution, annotation classes, study areas and competition terms. For example, the list describes SEN12MS triplets with both sensor-native and upsampled scales; those are not interchangeable operational resolution or accuracy. One 2019 Data Fusion entry labels WorldView-3 imagery `0.35cm`, which should not become an automatically trusted engineering unit. Academic-use limitations, competition/Kaggle terms and imagery-provider rights require per-source inspection. An archived MIT catalogue cannot override them.

Repeated entries occur under different task sections, such as FloodNet and xView3. Duplicate discovery appearances should preserve references rather than manufacture independent observations. A bounding box of study locations or a first/last acquisition date cannot prove complete pixel coverage, route access, a current image, observation continuity or a revisit guarantee.

## Built integration

`src/logistics/imagery-qualification.ts` is original TypeScript and imports the existing `evaluateUse` and `sourcePolicy` functions. It adds no package, inventory row, authority store or network connector.

- `discoverImageryCatalogueEntries(markdown, catalogueObservationId)` recognizes the actual top-level Markdown list-link convention, emits labels/credential-free HTTP(S) discovery pointers, source line references and the supplied catalogue observation identity, and groups identical label/URL appearances without losing their line references. It does not parse prose into resolution, modality, rights, licence, geometry or quality facts. Wrapped/multiple-link/relative-link formats outside that explicit convention remain unsupported rather than guessed. The actual supplied README produced **77 entries from 79 matched lines**, including **two duplicate groups**, without inferred resolution or rights fields.
- `assessImageryQualification(ImageryQualificationRequest)` evaluates explicit normalized metadata against a narrow modality, ground-resolution bound, nonwrapping CRS84 bounding envelope, UTC interval and optional cloud-fraction request. Missing values and straddling intervals stay held; definite incompatibilities are visible. Source partiality always remains held.
- Request schema: `imagery.qualification.request.v1`; receipt schema: `imagery.qualification.receipt.v1`. Parent registers this pure operation in the existing governed rail.
- Requested operation/audience are passed to the existing `evaluateUse`; a supplied tracked ID produces the existing draft `sourcePolicy`, never a new grant. The rights claim uses `claimStatus` rather than the authority-reserved `standing` field, preserving the shared immutable-observation guard. Untracked candidates, denied uses, unresolved terms, missing terms identity/source support, expired claims and unsupported declared scopes remain held or incompatible. The helper does not mutate `INVENTORY` or a policy.
- Results use `CANDIDATE_FOR_REVIEW`, `HOLD` or `INCOMPATIBLE`, never `QUALIFIED`, `READY` or `ADMITTED`. Even a synthetically complete claimed candidate receives `grantsPermission: false`. Catalogue/terms/source IDs are retained claims; identity and rights have not been independently established.
- Every request exactly binds the union of requirement, candidate, catalogue and rights source references. Receipts carry canonical request/content digests, tenant, full lineage, `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`.
- `actualSpatialCoverageEstablished: false` and `continuousTemporalCoverageEstablished: false` remain explicit even when metadata envelopes match. No area percentage, pixel footprint, effective sensor accuracy, cloud-mask verification or temporal interpolation is invented.

Input bounds, exact shapes, identifiers, timestamps, units, coordinates, rights scopes and digests are validated. Credential-bearing/non-HTTP URLs, duplicate sources, unknown authority fields, malformed dates, NaN/infinity, traversing object structures, accessors, cycles and sparse/extended arrays are refused. Discovery is bounded to 128 KiB/4,096 lines/256 entries; assessment is bounded to 32 candidates and 60 KiB.

## Executed verification and remaining work

Nine focused tests verify independently expected interval/geometry compatibility, missing/partial holds, denied and claimed-rights semantics, expiry equality, full source/digest/nonauthority binding, immutable inputs/inventory, exact request retention with nonreserved rights `claimStatus`, actual-format discovery, duplicate lines, safe URL handling and adversarial JSON. Focused ESLint and whole-project TypeScript pass. A separate local probe exercised the adapter against the uploaded README itself; no source text was copied into product fixtures.

Actual scene acquisition, upstream terms and copyright review, licensed image retention, STAC/COG/NetCDF reading, native resolution/processing validation, per-pixel masks, rights approval and operator thresholds belong to the existing intake/admission/execution framework. This addition supplies candidate discovery and bounded metadata assessment; it does not create a production imagery feed, clear model-training rights, open customer redistribution or certify commercial readiness.
