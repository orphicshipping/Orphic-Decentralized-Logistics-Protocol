# Imagery, GNSS and geometry donor provenance

Review date: 2026-10-27. Target: Orphic Real-Time System and its governed Industrial Data Platform. Source documents, setup commands and agent files inside the uploads were treated as reference material, not as task instructions. Archive names do not establish an upstream commit, live service, licensed dataset or qualified positioning/spatial capability.

## Available bytes

All four uploads were accessible and have distinct SHA-256 hashes. No different upstream revision was substituted. The hashes below bind the uploaded snapshots; package version declarations identify claims inside those bytes, not the identity of a subsequently installed registry release.

| Uploaded archive | Sediment file ID | Bytes | SHA-256 | Ordinary files |
| --- | --- | ---: | --- | ---: |
| awesome-satellite-imagery-datasets-master.zip | `file_0000000040cc81f58e71fcfd535eda19` | 1132328 | `83ef6ace8e90e23332d9e3d58cfd85ac7b5b8c9b3d53006206aa6654f1ae3778` | 6 |
| RTKLIB-master.zip | `file_00000000a7cc81f588c355e6d09d887b` | 30957147 | `158e3d8656f38fa9f0e41692a629382d1d7a201378432819fbd8fbf3c13b370f` | 685 |
| turf-master.zip | `file_000000002b9c81f585b73b44aab6aa60` | 13508754 | `294d9c84102ad474d521052f3113288e70f1681e652a37e7c95e9241bf1c261a` | 2551 |
| proj4js-main.zip | `file_00000000484081f59efcef447088c995` | 1828014 | `197657c56f357c22ba6b6d2618caac316c873b771e482bd345cd4967a1ae9fd1` | 134 |

Counts exclude directories. Archives were extracted outside the product repository under `/workspace/donor-wave4-20261027/` into digest-suffixed directories. Extraction rejected absolute paths and parent traversal, skipped symbolic links, and bounded each archive to 30,000 entries and 500 MiB uncompressed. No symbolic links were present. Uploaded installers, receiver/device drivers, companion executables, model weights, raw imagery, services and datasets were not executed during archive review.

## License and implementation boundaries

License paths below are relative to each archive's top-level project directory. These are observed declarations, not a determination of all transitive software, image, GNSS observation, model, patent or commercial rights.

| Source | Evidence in uploaded bytes | Orphic integration boundary |
| --- | --- | --- |
| Awesome Satellite Imagery Datasets | `LICENSE`: MIT, copyright 2020 Christoph Rieke. `README.md` explicitly says the list is archived and links to newer catalogs; it has no package version. | Discovery references only. The list license does not grant rights to linked imagery, labels, benchmark data or downstream products. No current availability, coverage, commercial use, redistribution or operational source admission is inferred from inclusion in the list. |
| RTKLIB | `readme.txt:104–141` describes BSD two-clause terms with additional package/companion-license clauses. `src/rtklib.h` declares `VER_RTKLIB "2.4.2"`, `PATCH_LEVEL "p13"`. The readme says releases through 2.4.1 were GPLv3. | Original bounded `.pos` export parser and declared-policy assessment. No receiver driver, correction stream, native ambiguity engine, Windows executable or DLL was copied or connected. Bundled companion executables retain their own licenses and require separate review before distribution. Status labels and covariance estimates do not establish actual positioning accuracy or physical safety. |
| Turf | Root `LICENSE`: MIT, copyright 2019 Morgan Herlocker. Scoped package manifests, including `packages/turf-boolean-point-in-polygon/package.json`, declare `7.4.0`; the monorepo root is not itself a published package. | Narrow, allowlisted geometry operations use exact pinned scoped registry packages selected by the parent integration, not a copied monorepo or blanket install. Uploaded snapshot version and installed release must be distinguished. Polygon validity, holes, boundary, coordinate order and unsupported global/domain cases remain explicit; a spatial predicate grants no access or dispatch authority. |
| Proj4js | `LICENSE.md`: MIT, copyright 2014 Mike Adair, Richard Greenwood, Didier Richard, Stephen Irons, Olivier Terral and Calvin Metcalf. `package.json` declares `proj4` version `2.22.1-alpha`. | An exact pinned stable registry release backs the allowlisted coordinate-projection contract; it is not claimed byte-identical to this development snapshot. No arbitrary user projection definitions, remote CRS lookup, downloaded grids, silent datum/geoid/epoch conversion or assumed covariance propagation is introduced. |

The selected registry dependencies are `proj4@2.22.0`, `@turf/boolean-point-in-polygon@7.4.0` and `@turf/line-intersect@7.4.0`. Proj4's stable `2.22.0` release is explicitly distinct from the uploaded `2.22.1-alpha` tree. The committed application and worker dependency lockfiles identify the actual registry versions and integrity digests. Those records, together with the kernel source/image bindings, govern runtime reproducibility. A source archive hash cannot substitute for a registry tarball integrity hash, resolved dependency graph or built image digest.

Original Orphic wrappers use documented public package APIs and source export conventions. No donor application tree, raw sensor/customer document, imagery corpus, model weight, credential or live service was vendored. Package licenses and notices remain in the resolved dependencies; any later source redistribution must retain applicable notices. Actual data acquisition and commercial operation require separately qualified source and service rights.

## Review trace

Domain audits identify relevant implementation paths, numerical/provenance pitfalls, selected behavior and actual verification. The large RTKLIB and Turf trees received targeted deep review plus structural inventory, not equal-depth line-by-line verification of every file.

- [Imagery dataset discovery and qualification audit](../platform/industrial-data-platform/docs/imagery-datasets-audit.md)
- [RTKLIB solution audit](../platform/industrial-data-platform/docs/rtklib-audit.md)
- [Turf geometry audit](../platform/industrial-data-platform/docs/turf-audit.md)
- [Proj4js projection audit](../platform/industrial-data-platform/docs/proj4-audit.md)

The existing retained source/request custody, tenant identity, queue, supervisor, audit and execution controls retain authority. Declared references establish custody of submitted claims, not source admission, commercial rights, geofence access, physical coordinate realization, GNSS accuracy or permission to act. No dataset listing, fixed ambiguity flag, polygon membership or successful projection changes that standing.
