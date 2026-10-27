# Uploaded donor archive provenance

Review date: 2026-10-27. Target: Orphic Real-Time System and its governed Industrial Data Platform.

This register identifies the bytes available for review and the licensing evidence in those bytes. Archive names do not establish a commit, upstream identity, commercial rights, or operational readiness. Documents and source files inside the archives were treated as evidence, not as instructions to run their setup, connect services, or change Orphic's authority model.

## Availability and duplicate handling

Ten uploaded references produced seven downloadable archives representing six unique accessible projects. Both Cam2BEV uploads have identical SHA-256 hashes and byte lengths; they are reviewed once. Both autonomous-fleet uploads failed transfer independently; their equality is unknown. The transfer tool reported that those two archives and the LiDAR archive exceeded its 32 MiB transfer limit. Their exact sizes and digests are unavailable.

| Uploaded file | Sediment file ID | Bytes | SHA-256 | Review standing |
| --- | --- | ---: | --- | --- |
| Prabandh402-main.zip | `file_00000000cd3481f5a29f31ba4afb2f1a` | 138478 | `4ef142d2f04024283e80e687a94436520027908bfc421bac11c9c543fb5f162c` | Available; 37 files |
| supply-chain-risk-intelligence-main.zip | `file_00000000198881f5b39f9792cd2fc7a0` | 199509 | `ad0429983dbf890134d588f82815243056d940754a8c9b47ac6a1ae5a3cc83fd` | Available; 15 files |
| SchnellXAI-master.zip | `file_0000000053c081f5b0feeb4321df8086` | 358957 | `63163e284612acd25ef7dc8f5a698de6deedac7c961961f747f703992463f199` | Available; 142 files |
| fleetbase-main.zip | `file_00000000da2481f588d921a29866f961` | 3364481 | `d4601648db6fb2a5ad01dea3379546d666df4846856df92ea90116c7805209e0` | Available; 946 files |
| autonomous-fleet-master.zip, first upload | `file_00000000081881f5b688834412dff42b` | Unknown | Unknown | Transfer blocked; not reviewed |
| Multi-Agent-Supply-Chain-Control-Tower-main.zip | `file_00000000c0c881f5abd2ea02cb83ee84` | 1567205 | `23f48af17a825e5d9bd523d425cefba323866c57b93030fefe588e81e1bf2e11` | Available; 28 files |
| Cam2BEV-master.zip, first upload | `file_00000000563081f5895b96c440e762f1` | 6854144 | `d42f732895d776eaef09b5d5e49183043ebca0612554e5836248ed6c4bbee2be` | Available; 46 files |
| Cam2BEV-master.zip, second upload | `file_00000000d87481f5925a37de0ea92510` | 6854144 | `d42f732895d776eaef09b5d5e49183043ebca0612554e5836248ed6c4bbee2be` | Confirmed byte-identical duplicate |
| lidar_super_resolution-master.zip | `file_00000000b35081f587215f99336db6f3` | Unknown | Unknown | Transfer blocked; not reviewed |
| autonomous-fleet-master.zip, second upload | `file_0000000092d881f59d27bb6146c2410c` | Unknown | Unknown | Transfer blocked; duplicate status unknown |

File counts exclude directory entries. Local searches under `/workspace` and `/tmp` found no pre-existing autonomous-fleet or LiDAR super-resolution archive or extracted tree. No different upstream revision was substituted for either inaccessible upload. A source-only archive below the transfer limit or an exact accessible revision would enable their review without transferring datasets or model weights.

Accessible archives were extracted outside the product repository under `/workspace/donor-audit-20261027/`, using a digest-suffixed directory per unique archive. Before extraction, member paths were checked for absolute paths, `..` traversal, and symbolic links; archive bounds were limited to 20,000 entries and 500 MiB uncompressed. Uploaded environments, dependency manifests, scripts, services, models, and credentials were not installed or executed as part of this provenance review.

## Licensing evidence and integration boundary

Paths in this table are relative to each archive's top-level project folder. These are observed declarations; they are not a legal determination of third-party dataset, model-weight, patent, trademark, or transitive dependency rights.

| Project | Evidence in the supplied archive | Integration boundary |
| --- | --- | --- |
| Prabandh402 | `LICENSE`: full MIT text, copyright 2026 Devang Gandhi. `README.md:170–173`: MIT. `package.json:32`: ISC. | License metadata conflicts. Prefer original implementation of provider-discovery and signed booking-intent ideas; retain MIT notice if substantial licensed material is ever reused and resolve metadata before vendoring. |
| supply-chain-risk-intelligence | `README.md:53–55`: “License / MIT”. No full license text or copyright notice found. | README-level declaration only. Use original risk-assessment logic; do not vendor the donor as a cleared dependency. |
| SchnellXAI | `README.md:396–398`: “This project is proprietary. All rights reserved.” No separate license found. | Inspection does not grant redistribution rights. Do not copy its implementation, UI, documentation, or configuration into Orphic. General explainability ideas may inform an original method with an explicit mathematical contract. |
| Fleetbase | `LICENSE.md`: GNU Affero GPL v3 text. `api/composer.json:9` and `console/package.json:7`: `AGPL-3.0-or-later`. `README.md:327–335`: open-source/commercial dual-license offer. | Do not silently incorporate Fleetbase code into the proprietary platform. An original dispatch assessment can use general operational concepts. A future deployment, modified service, embedded component, or connector requires review of the actual boundary and applicable license; a separate process alone does not establish compliance. No commercial license was supplied. |
| Multi-Agent Supply Chain Control Tower | No `LICENSE`, `COPYING`, or license declaration found in the supplied tree or README. | No permission to redistribute donor code established. Implement general risk/approval concepts independently; do not vendor the project. |
| Cam2BEV | `LICENSE`: full MIT text, copyright 2020 Institute for Automotive Engineering of RWTH Aachen University. | MIT permits reuse subject to notice retention. A geometry-only adaptation must distinguish directly projected evidence from learned completion; the license does not establish sensor, training-data, model-weight, or field-safety qualification. |
| autonomous-fleet / LiDAR super-resolution | Archive contents unavailable. | Licensing, code quality, interfaces, duplicate status, and compatibility remain unassessed. No integration or training claim may rely on their contents. |

## Review trace

The domain audits record the exact implementation files inspected, quality gaps, and selected behavior:

- [Risk and control-tower audit](../platform/industrial-data-platform/docs/donor-risk-audit.md)
- [Fleetbase audit](../platform/industrial-data-platform/docs/fleetbase-audit.md)
- [Sensing audit](../platform/industrial-data-platform/docs/sensing-donor-audit.md)
- [Explainability audit](../platform/industrial-data-platform/docs/schnellxai-audit.md)
- [Prabandh audit](../platform/industrial-data-platform/docs/prabandh-audit.md)

This register does not certify donor services as production-ready and does not authorize physical actuation, canonical-state admission, quotation approval, or autonomous booking. Those remain governed by Orphic's existing contracts and release evidence.
