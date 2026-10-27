# Attached Data Intake integration register

Audit date: 2026-10-27. This register separates exact archive custody, inspected donor mechanisms, existing Orphic services and the bounded native additions. Source inspection and a code path's existence do not establish production deployment, provider access, physical validity or commercial data rights.

## Exact uploaded source identity

| Evidence | Value |
| --- | --- |
| Archive | `Notations-Data-Intake-claude-daf-state-space-architecture-v8peqd.zip` |
| Archive SHA-256 | `c4dfebc8b742487adbf89a3f31da755c8f8af153f96f1153dddcc9f236a37431` |
| Archive bytes | 2,116,579 |
| Extracted regular files | 537 |
| Extracted file bytes | 5,519,366 |
| Compared source revision | [`b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9`](https://github.com/atomtrapping/Notations-Data-Intake/tree/b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9) |
| Full-content comparison | All 537 regular files match the pinned tree's Git blob identity; no changed or extra files |
| Symlinks in extracted source | None |
| Root license | Apache-2.0 |
| Root license SHA-256 | `44ee6937c3736ac3e355bf1d980d171d74ba49d3cda10bb1b7c1d5d2d7e6c885` |

The comparison covered every extracted file, including hidden configuration files. Git blob identities were computed over each file's complete bytes and compared with `git ls-tree` at the pinned revision. This establishes byte equality for the supplied regular files; it does not invent Git history inside the ZIP.

The pinned Git tree has one additional **gitlink**, `vendor/scout-retrieval-agent`, at commit `5e146d5924675cd7b6e1d1ed44fb39f5da012610`. `.gitmodules` names `https://github.com/notationsystems/scout-retrieval-agent.git`. The GitHub-style archive omits that submodule's contents. It is therefore a complete match for the regular files but not a self-contained donor runtime. `daf/_vendor.py`, `boundary/_vendor.py` and related bootstraps depend on that missing substrate for `evidence`, `scout`, `materials`, `core`, `retrieval` and other packages.

Source documents, comments, prompts and scripts inside the archive were treated as audit data. No embedded instructions were executed. No donor module, test suite, installer or bootstrap was run. Source is retained outside the application under `/workspace/attached-integration-20261027`; the application receives original local implementations rather than a mounted Python runtime or plugin.

The separately uploaded Control Protocol archive could not be downloaded through the tool's file-size boundary. Its reviewed Git fallback is [revision `861e29fa8f78e3f953991ca7f5f62790a3088df7`](https://github.com/orphicsystems/Notations-Control-Protocol/tree/861e29fa8f78e3f953991ca7f5f62790a3088df7). No claim is made that this fetched Git tree is byte-equivalent to the unavailable uploaded archive.

## Review coverage

Every supplied file received a byte-level comparison and inventory. All **319 Python files** were parsed structurally using the standard-library AST parser without imports or execution; no syntax errors were found. This is structural source coverage, not a claim that donor tests passed. The critical acquisition, scientific, commercial and boundary paths listed below received targeted deep review; repetitive fixtures and broad architecture registers were inventoried and structurally reviewed rather than given identical line-by-line depth.

| Area | Files | Bytes | Targeted deep review |
| --- | ---: | ---: | --- |
| `architecture/` | 112 | 1,353,298 | `control_graph.yaml`, evidence-class/admission/reachability declarations, proof-integrity failure patterns and state-space boundary claims |
| `daf/` | 63 | 364,442 | Source/adapter/request/result registries, bindings, orchestrator, plan/checkpoint/due/runner, recorded execution, raw/window/scalar extraction, artifact/blob/evidence/index storage |
| `boundary/` | 3 | 7,194 | `acquisition_intent.py` and missing vendor dependency |
| `bridge/` | 5 | 40,656 | `source_capability.py`, `intent_execution.py`, `vocabulary.py`, `instrumentation.py` |
| `science/` | 10 | 101,670 | `information_gap.py`, `acquisition_seam.py`, `admissibility.py`, `table.py`, `structured_uncertainty.py`, `replicate_pairing.py`, `set_attestation.py`, `lineage_depth.py` |
| `session/` | 8 | 33,720 | `intake.py`, `work_order.py`, predeclared acceptance tests and explicit unworked/abandoned outcomes |
| `commerce/` | 33 | 404,327 | `opportunity_intake.py`, `authority.py`, `gate.py`, `landed_cost.py`, `residuals.py`, referenced event/store semantics |
| `epistemics/` | 11 | 58,443 | `evidence_class.py`, `invariants.py`, `model_binding.py`, class/status distinction and source dependency |
| `tests/` | 225 | 2,336,236 | Structural inventory and discriminating cases for checkpoints, partial evidence, absence, calibration, authority, pairing and gate reachability; tests were not executed |
| Other supplied files | 67 | 819,380 | Root license/configuration, source guides, assertion/instrument helpers and tools; inventory and structural coverage |

## What is already built in

Orphic already has immutable source byte intake and custody checkpoints in [foundation.ts](../platform/industrial-data-platform/src/foundation/foundation.ts), object storage in [object-store.ts](../platform/industrial-data-platform/src/pilot/object-store.ts), retained tenant-bound observation/request inputs in [governed-compute.ts](../platform/industrial-data-platform/src/pilot/governed-compute.ts), supervised durable jobs in [worker.ts](../platform/industrial-data-platform/src/scaling/worker.ts), authenticated tenant persistence in [postgres.ts](../platform/industrial-data-platform/src/scaling/postgres.ts), source rights checks, conservative freight economics, settlement feedback and exact-action review.

The existing [source qualification pipeline](../platform/industrial-data-platform/src/platform/pipeline.ts) also retains byte-identical captures, quarantines parser failures and links changed observations without overwriting history. Its [schedule](../platform/industrial-data-platform/src/platform/schedule.ts) explicitly describes operator-requested replay rather than a continuous acquisition daemon. Existing custody checkpoints establish retained byte history; they are not automatically incremental source progress watermarks.

The existing [instrument exchange inspector/mapping](../platform/industrial-data-platform/src/scientific/instrument-exchange.ts) already separates foreign exchange records from native covariance, producer identities from exact byte custody and declared references from source admission. [Evidence-table joins](../platform/industrial-data-platform/src/scientific/evidence-table.ts) preserve explicit missing cells and lineage. The new acquisition work extends those services and does not create another ledger, scheduler, database authority, admission gate or exchange identity scheme.

## Highest-value native integrations

`BUILT_IN_EXISTING` describes the existing responsibility named above. `BUILT_IN_BOUNDED` describes the specific local operation below, not a whole-donor merge. `PARTIAL` and `NOT_IMPLEMENTED` remain appropriate for distinct absent subscopes even when a useful bounded mechanism is present.

| Donor mechanism and exact source paths | Local bounded integration | Practical limit |
| --- | --- | --- |
| Declarative plans, due assessment and persist-before-progress checkpoint logic: `daf/catalog/plan.py`, `checkpoint.py`, `daf/scheduling/due.py`, `runner.py` | `acquisition.plan-assess`, `acquisition.checkpoint-transition` in [acquisition-plans.ts](../platform/industrial-data-platform/src/pilot/acquisition-plans.ts) | Candidate decisions over supplied claims; actual previous-result, capture custody and checkpoint binding remain with the existing authenticated service. No new filesystem last-write-wins authority or scheduler daemon. |
| Mutable event and revisable window acquisition: `daf/adapters/usgs_earthquakes.py`, `noaa_water_level.py`; source-authentic scalar extraction: `daf/extractors/usgs_earthquakes.py`, `noaa_water_level_measurements.py` | `acquisition.extract-usgs`, `acquisition.extract-noaa` in [acquisition-extractors.ts](../platform/industrial-data-platform/src/scientific/acquisition-extractors.ts) | Parses retained JSON only; no live provider request, acquisition approval, certified sensor identity or invented method/uncertainty. |
| Neutral evidence intent, declared source capability and lossless conditioning correspondence: `boundary/acquisition_intent.py`, `bridge/source_capability.py`, `intent_execution.py` | `acquisition.intent-match` in [acquisition-bridge.ts](../platform/industrial-data-platform/src/scientific/acquisition-bridge.ts) | Exact declared matching and context-to-parameter projection; potential match is not source availability, rights, automatic selection or permission to acquire. |
| Explicit actual observation-batch export: `bridge/instrumentation.py` | `acquisition.instrument-batch` in [acquisition-bridge.ts](../platform/industrial-data-platform/src/scientific/acquisition-bridge.ts) | Ordered finite declared values and telemetry only, with actual foreign schema retained as a string. Missing components prevent numeric export; a local covariance check remains separate from producer claims and independent verification. |
| Aligned sample/property identities, explicit absence reasons, uncertainty shape and paired covariance: `science/table.py`, `structured_uncertainty.py`, `replicate_pairing.py`, `admissibility.py` | `science.align-observations`, `science.replicate-covariance` in [acquisition-science.ts](../platform/industrial-data-platform/src/scientific/acquisition-science.ts) | Bounded numeric scalar profile with retained exclusions and exact declared context. No imputation, inferred independent trials, error-of-mean claim or physical model qualification. |
| Evidence classes, recursive lineage and independent gap axes: `epistemics/evidence_class.py`, `science/lineage_depth.py`, `information_gap.py`, `acquisition_seam.py` | Existing typed evidence/compute/source boundaries and the new explicit intent bridge retain the distinction | A complete donor class registry, recursive scientific state engine, expected information-gain estimator and universal state-space import are not supplied by these additions. |

Native calculations remain `UNADMITTED`, with source linkage labelled declared references and all authority flags false. Successful extraction or matching creates no canonical state, booking, source licence, calibration certificate or equipment command. The existing authenticated intake, retention, worker and exact-action review boundaries remain controlling.

## Scientific and operational findings that affect implementation

**Two state models are documented, not one universal pipeline.** `docs/DAF_STATE_SPACE_BOUNDARY.md` explicitly finds an Evidence→ModelState chain and a separate Canonical→Projection→Morpho chain. It reports no universal `StateSpaceTransformer` class. `architecture/control_graph.yaml` declares a desired ownership loop; that declaration is not executable proof that these object models compose. The missing SCOUT submodule contains much of the referenced substrate. Local integration therefore uses explicit contracts and existing Orphic authorities rather than interpreting the diagram as an import plan.

**Checkpoint meaning is narrow.** The donor stores an opaque, adapter-interpreted acquisition position and last-success time. Its runner advances after reported `ACQUIRED`/`DUPLICATE` acquisition, following durable writes. A checkpoint-persistence failure leaves already-retained artifacts intact and repeats the old range on retry: at-least-once, not exactly-once. File replacement and last-write-wins storage are not concurrency fencing. Cursor progress does not prove complete evidence, fulfilled scientific requirements or canonical state.

**Late arrival and revision are different.** A sequence lookback may recover delayed records; NOAA's trailing window also catches revised bytes for an already observed interval. USGS event identity is stable while the revision-time cursor changes. Artifact identity, content/version identity, request window and cursor must stay separate. Bounded lookback does not guarantee recovery of revisions older than the declared window or complete pagination beyond a provider cap.

**Source semantics govern uncertainty.** NOAA's `s` is source-reported within-window sample dispersion. It is not automatically a calibrated measurement error, uncertainty of the mean or proof of cross-reading independence. The donor scalar extractor deliberately leaves sensor/method absent where the source does not supply them. Per-window and per-measurement extraction answer different questions and cannot silently replace each other.

**Absence and variability remain distinct.** The donor table gate distinguishes `not_measured`, `below_detection`, `above_range`, `withheld` and `lost_in_acquisition`. A sample/property key is an identity, not row position. Pairing requires explicit run/context alignment; a one-run set cannot produce sample covariance. Population/sample dispersion and measurement-error covariance have different meanings. Missing uncertainty never becomes zero error.

**Commercial and review rules need authenticated bindings.** The donor's proposal/validator/disposer separation and three-state credential gate are useful designs. Its caller-supplied `Actor`, `Authority` and `Verdict` objects do not replace Orphic's tenant identity and exact reviewed action digest. A new calculation may advise or refuse; it cannot authorize a booking or contact a counterparty.

## Concrete donor limitations retained rather than copied

These are observations from function bodies, not claims that the donor test suite was executed:

- `science/admissibility.py::quantity_is_typed` checks finiteness but does not enforce nonnegative uncertainty; a non-null magnitude with kind `absent` is not rejected by that function despite stronger prose. Local profiles retain stricter closed kinds and magnitude/absence rules.
- `daf/extractors/noaa_water_level_measurements.py::_float` uses `float()` without a local finiteness test, and the extractor uses ordinary `json.loads`. Strict local parsing and finite-value checks must precede scientific output.
- `commerce/gate.py::check_compliance` branches on `not_held` and `unknown`; an invalid credential-status string is not independently rejected by that function. Local eligibility must use closed status enums and hold unknowns.
- `commerce/authority.py::dispose` consumes caller verdict/authority objects and does not itself rebind a verdict to an exact proposal digest. Existing authenticated exact-action review is the controlling implementation.
- `epistemics/evidence_class.py` explicitly acknowledges that deleting and rewriting the backing files can evade its content-addressed assignment checks. The donor class store is not an authenticated anti-tamper journal or a revocation mechanism.
- Source declarations, architecture status labels, test filenames and matching hashes do not by themselves establish live acquisition, semantic correctness, independent verification or provider access.

## Validation and remaining scope

The exact archive/tree comparison, file inventory and structural Python census were completed without importing donor code. New local tests exercise their bounded implementations, source-lineage unions, negative cases and conservative output contracts; application-level registration, authenticated API custody, worker dispatch and UI wiring are verified separately by the main integration work.

This archive audit does not qualify a live NOAA/USGS feed, close production operating or recovery requirements, establish provider commercial rights, supply the missing SCOUT submodule runtime, prove every architecture declaration or merge a second canonical authority. It identifies which mechanisms are useful, implements bounded native counterparts through the existing services, and leaves the distinct limits visible.
