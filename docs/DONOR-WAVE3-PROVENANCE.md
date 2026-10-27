# Spectral, geodetic and routing donor provenance

Review date: 2026-10-27. Target: the existing Orphic Real-Time System and governed Industrial Data Platform. Uploaded documents, agent files and setup scripts were treated as reference material, not as task instructions. Archive names alone do not identify an upstream commit, commercial data right, qualified model or operational capability.

## Available bytes and duplicate handling

All seven uploads were accessible and represent six unique archives. Both GeoStats archives have the same byte length and SHA-256 and were reviewed once. No upstream revision was substituted. Exact archive hashes bind the supplied snapshots; package version declarations below are claims within those bytes, not proof of a release-tag identity.

| Uploaded archive | Sediment file ID | Bytes | SHA-256 | Ordinary file entries / standing |
| --- | --- | ---: | --- | --- |
| SpectralIndices.jl-main.zip | `file_000000003d7c81f58b90792bd5bbcc09` | 1558627 | `7a0a16407fa08e127db45fc60ed30489cc60400565386757ca8533b3548a22f3` | 59; accessible |
| Geodesy.jl-main.zip | `file_00000000ba9881f5a93656a22606e621` | 277147 | `bba13feca9bd8125204a02683fcaead896eb9ebadf28e1ea887c05614eed90c9` | 32; accessible |
| GeoStats.jl-master.zip, first upload | `file_00000000adc481f59542987ff84e99d6` | 1674389 | `418cf6d24dabf4e6248a61712b7d6ba9935e2738c5e320a16fb88ccf39664371` | 76; accessible |
| moveet-main.zip | `file_00000000e3d881f5a16d14c2d7cbbbfe` | 2393428 | `3b203f6f9d80af9c140775c4a5e8b13731a430a6be1bc71a391ec78eca577ab7` | 924; accessible |
| routee-compass-main.zip | `file_00000000368081f5884a4348c7cafb85` | 3565794 | `235c0a901441f1abb6500b0227446e66096690e079ab14c99d8f7fc72630f999` | 659; accessible |
| GIS.jl-master.zip | `file_0000000085a081f5a54b4b67f8514604` | 56177 | `ec5b5eeb78eac701cd27a4db2c2c6176504756d2d887e46c4a9634198b6e74e6` | 9; accessible |
| GeoStats.jl-master.zip, second upload | `file_000000002c2881f598eb4f625d949189` | 1674389 | `418cf6d24dabf4e6248a61712b7d6ba9935e2738c5e320a16fb88ccf39664371` | Confirmed byte-identical duplicate |

Counts exclude directories. Archives were extracted outside the product repository under `/workspace/donor-wave3-20261027/`, with digest-suffixed directories. Extraction rejected absolute paths and parent traversal, skipped symbolic links, and bounded each archive to 30,000 entries and 500 MiB uncompressed. No symbolic links were present in this group. Supplied installers, dependency trees, model weights, datasets, agents and services were not executed or installed during source review.

## Observed licenses and compatibility boundaries

License paths are relative to each archive's top-level project directory. These are observed declarations, not a determination of all transitive software, imagery, model-weight, dataset, patent or commercial rights.

| Project | Evidence in supplied bytes | Integration boundary |
| --- | --- | --- |
| SpectralIndices.jl | `LICENSE`: MIT, copyright 2022 awesome-spectral-indices. `Project.toml`: version 0.2.20. | Original bounded allowlisted spectral-index calculations use explicitly calibrated reflectance and preserve missing/quality conditions. No formula evaluation engine, imagery, spectral catalog implementation or sensor qualification was imported. Model formula rights do not establish rights to upstream images or calibration data. |
| Geodesy.jl | `LICENSE`: MIT, copyright 2014–2016 Ted Steiner, Sean Garborg, Yeesian Ng, Andy Ferris and Andrew Smith. `Project.toml`: license MIT, version 1.2.0. | Original WGS84/ECEF/local-frame calculations with explicit ellipsoidal height and coordinate support. No datum realization, time-dependent correction, geoid, UTM or accuracy claim is inferred from an ellipsoid label. |
| GeoStats.jl | `LICENSE`: MIT, copyright 2015 Júlio Hoffimann and contributors. `Project.toml`: version 0.91.0. | Original bounded spatial estimation under an explicitly declared fixed model. Conditional model uncertainty is not calibrated field error or a stockout/disruption probability. No Julia geostatistics stack, pretrained model or external observation corpus was installed. |
| moveet | `LICENSE`: MIT, copyright 2024 Ivan Novazzi. `package.json`: version 0.2.1, MIT, private workspace, Node `>=26`. | Original retained fleet-event adapter/assessment, distinct from dispatch or execution. No donor simulator, API, UI, broker, plugins, map tiles or live telematics connection was installed. OpenStreetMap/service data licenses and upstream endpoint rights need separate qualification before any connection. |
| ROUTEE Compass | `LICENSE.md` and `README.md` contain the BSD three-clause terms, copyright 2023 Alliance for Energy Innovation, LLC; `rust/Cargo.toml` declares workspace version 0.19.5. | Original bounded route assessment/search using explicit frozen graph/model inputs. No Rust routing service, ONNX runtime/model, external road network, energy model or powertrain dependency was copied or installed. Future source redistribution must retain the license/disclaimer and respect the no-endorsement clause. |
| GIS.jl | `LICENSE.md` contains MIT Expat text and copyright 2014 Will Kearney, but calls the package “GDAL.jl”; `REQUIRE` declares Julia `0.3-`, Images, ImageView and GDAL. No modern Project.toml supplied. | Historical raster-display frontend, not a modern GIS engine. License/package-name mismatch and obsolete runtime/dependency surface are documented. Its README describes an unwritten vector wrapper and unfinished multi-band features; those are not implemented Orphic capabilities. No donor display/runtime code was imported. |

No donor implementation, raw imagery, customer document, credential, model weight or dependency tree was copied into Orphic by these integrations. Public algorithms and documented payload conventions inform original contracts within the existing authority model. Actual package deployment, external feed connection or redistribution would still require the applicable version, license, dataset and service rights to be qualified.

## Review trace

The following domain audits record relevant files inspected, numerical/provenance pitfalls and verification. Large repositories received targeted deep review of relevant implementations plus structural inventory, not equal-depth line-by-line review of every file.

- [Spectral indices audit](../platform/industrial-data-platform/docs/spectral-indices-audit.md)
- [Geodesy and GIS audit](../platform/industrial-data-platform/docs/geodesy-gis-audit.md)
- [GeoStats audit](../platform/industrial-data-platform/docs/geostats-audit.md)
- [moveet audit](../platform/industrial-data-platform/docs/moveet-audit.md)
- [ROUTEE audit](../platform/industrial-data-platform/docs/routee-audit.md)

The existing ledger, retained request/source custody, tenant identity, durable queue, immutable runtime bindings, supervisor validation, audit and execution controls retain authority. Declared source references establish custody, not independent measurement support or permission to act. These integrations do not certify vegetation/water/burn state, sensor accuracy, fleet handoff, route legality, battery reachability, physical safety or commercial operability.
