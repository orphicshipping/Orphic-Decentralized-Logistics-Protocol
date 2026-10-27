# Native retained-telemetry analysis

Audit date: 2026-10-27. These original local methods add bounded operational telemetry calculations to the existing governed worker system. They do not install or execute OpenObserve, call its API, create another telemetry database or qualify live monitoring.

## Source identity and coverage

The uploaded `OpenObserve-O2-main.zip` (`file_00000000d76081f587f7f8217434943b`) exceeds the downloader's 32 MiB transfer limit. Its archive bytes, central directory, checksum and contents were **not available**. Equivalence to a Git repository is unverified.

Read-only `git ls-remote` identified both [orphicsystems/OpenObserve-O2](https://github.com/orphicsystems/OpenObserve-O2/tree/1d7c192286a561c64ae2ae8f11c73c1f42ebbb5b) and `atomtrapping/OpenObserve-O2` at revision **`1d7c192286a561c64ae2ae8f11c73c1f42ebbb5b`**. This is an explicitly identified fallback, not a recovered upload. Twelve selected files totaling **483,304 bytes** were fetched from the pinned Orphic repository to `/workspace/donor-wave5-20261027/observe-fallback-source`. Their exact-byte hashes and unsuccessful path probes are recorded in `observe-fallback-manifest.json` alongside that directory. There was no full repository clone, source installer, donor test run or native binary execution. Embedded instructions were treated as source data.

The root `LICENSE` is AGPL-3.0, SHA-256 `0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0`. No donor implementation is copied or vendored. This source review does not establish additional data rights or a production deployment.

| Pinned paths | Targeted mechanism review and local disposition |
| --- | --- |
| `README.md`, `Cargo.toml`, `LICENSE` | Source scope, runtime/dependency breadth, SQL/PromQL, immutable telemetry and OSS/enterprise feature distinctions. Advertised capacity figures are not adopted as Orphic measurements. |
| `src/service/logs/mod.rs`, `src/service/logs/ingest.rs`, `src/service/ingestion/mod.rs` | Organisation/stream context, ingestion-allowed checks, timestamp windows, schema selection, optional original-document storage, flattening and installed pipelines. The local profile retains explicit times and refuses unknown fields instead of filling timestamps or accepting arbitrary transform code. |
| `src/config/src/meta/stream.rs`, `src/service/stream.rs` | Log/metric/trace stream types, stream settings, schema evolution and retention configuration. Existing Orphic retention/tenant authorities remain controlling; an analytical record cannot create a stream, alter storage or choose a retention policy. |
| `src/service/search/mod.rs` | SQL-based query planning, partitions, caches, request usage and trace context. The local calculation uses bounded supplied samples, not SQL/PromQL, filesystem or network queries. |
| `src/service/compact/retention.rs` | Explicit stream/time-range deletion, file-list operations, historical schemas and completion handling. No donor deletion or compaction process is mounted, and this analytical increment does not change retention. |
| `src/handler/http/auth/mod.rs`, `src/handler/http/auth/validator.rs` | Organisation ingestion tokens, scoped ingestion paths, user/service-account checks and feature-dependent auth. No donor identity/token is accepted; the existing authenticated Orphic compute boundary governs execution and custody. |

This is targeted function/contract review of the selected files, not equal-depth review of an unavailable archive or every file in the fallback repository. The byte inventory and hashes do not establish successful donor execution.

## Built-in contracts

Implementation: [telemetry-analysis.ts](../src/pilot/telemetry-analysis.ts); retained synthetic fixtures: [telemetry-analysis-rehearsal.ts](../src/pilot/telemetry-analysis-rehearsal.ts); tests: [telemetry-analysis.test.ts](../tests/telemetry-analysis.test.ts).

| Operation | Implemented computation | Boundary |
| --- | --- | --- |
| `telemetry.normalize-events` | Validates fixed structured log, metric and span envelopes; preserves event identity, collection/record source lineage, explicit unknowns and eligibility diagnostics. | A native allowlisted telemetry profile, not a generic JSON/OTLP decoder, secret redactor or ingestion server. |
| `telemetry.window-assess` | Adds per-service sample event rates, explicit-outcome failure ratios, separate log/span latency summaries, supplied trace/parent references, latest gauges, disjoint supplied delta sums and explicit threshold assessments. | Sample-only results do not establish population throughput, production health, SLO compliance, complete traces, notifications or operational approval. |

Requests carry `contract`, `tenantId`, `operationId`, `inputObservationIds` and `data`. Data declares a UTC `[start,end)` window, `asOf`, collection source observations/completeness/truncation, expected service IDs, explicit nullable policy thresholds and structured records. A collection source observation remains in lineage even for an empty sample. Event/conflict references must exactly match the complete input lineage union, including excluded records.

The profile allows at most 16 services, 128 records, 256 source references, a 31-day window and 58 KiB of canonical JSON. It rejects nonfinite/negative quantities, invalid dates/units, duplicate event IDs, arbitrary messages/bodies/attributes/credentials, non-JSON accessors/symbols/cycles and unsafe object keys. It is not safe to submit arbitrary secret-bearing text on the assumption that it will be redacted; such fields are outside this contract.

Unknown event time is not replaced by receipt time. Records outside the half-open window, not received by `asOf`, with unresolved clock ordering, conflicting source references, duplicate trace/span identity or delta intervals extending before the window remain present but are excluded from summaries. Future-received duplicate/conflict declarations remain in lineage but cannot retroactively invalidate the known-at-`asOf` sample. Partial records with usable structured values remain usable with partiality explicit. All quantities remain tied to supplied source declarations; clocks and source identity are not verified.

Severity and outcome are separate: an `ERROR` log without a declared failed outcome does not silently become a failed request. Failure-ratio denominators count explicit success/failure log records only. Latencies use nearest-rank p95 over supplied non-null values, with missing counts; logs and spans are never pooled into a manufactured request sample. Duplicate span occurrences are not counted as independent spans. Parent references resolve across declared services within the supplied eligible trace. Missing parents are reported, while physical-request count and end-to-end trace completeness remain unestablished.

Gauges retain same-time contradictions as an ambiguous latest value. Delta counters sum only nonoverlapping supplied intervals with known numeric values. Such sums are not population window totals. Cumulative counter samples are never silently differenced: hidden resets, gaps and unknown acquisition support would invalidate an inferred increment. Mixed temporalities and unknown values remain explicit. Thresholds are caller-supplied and nullable; absent thresholds are not configured, insufficient samples remain unknown, and below-threshold values describe only the observed sample. No alert is sent and no system setting is changed.

Receipts carry request/content digests, the exact source-reference union, `UNADMITTED`, `DECLARED_REFERENCES` and false authority, measurement-support and execution-authorization flags. Existing retained inputs, tenant authentication, supervised workers, outbox/audit and release boundaries remain controlling.

## Verification and remaining limits

All **16 focused tests** pass, including analytic 60-second event rates, failure denominators, separate nearest-rank latency samples, empty collections, source conflicts/partiality, half-open/as-of windows, future-knowledge isolation, cross-service trace parents, exact lineage, duplicate spans, counter intervals/resets, same-time gauge ambiguity, nullable thresholds and strict JSON guards. Backend TypeScript and scoped ESLint pass. These checks validate local methods; combined authenticated job/retention/UI registration is verified by the coordinating integration work.

The complete OpenObserve Rust/Arrow/DataFusion service, SQL/PromQL, continuous exporters, live collection coverage, notification delivery, production monitoring/SLO qualification and provider/archive equivalence are not implemented or established by these two methods. The uploaded archive remains unavailable. Existing operational metrics/alerting/backup services are not replaced.
