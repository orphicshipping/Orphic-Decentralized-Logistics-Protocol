# Control Protocol source and integration delta

Review date: 2026-10-27. This is an audit of a pinned, previously authorized GitHub source fallback and its useful integration mechanisms. It is **not an audit of the uploaded ZIP**.

## Source availability

The uploaded `Notations-Control-Protocol-main.zip` (`file_0000000082a481f5a4db034a39004337`) was unavailable through the upload downloader's 32 MiB transfer limit. This review did not obtain its bytes, archive digest, central directory or extracted contents. No archive/repository equivalence is established.

The available fallback is [orphicsystems/Notations-Control-Protocol](https://github.com/orphicsystems/Notations-Control-Protocol/tree/861e29fa8f78e3f953991ca7f5f62790a3088df7). `git ls-remote … HEAD` still resolves to **`861e29fa8f78e3f953991ca7f5f62790a3088df7`**, matching the prior audit. There is no newly discovered upstream commit delta. The local object database under `/workspace/control-donors-20261027/control-protocol/.git` has 5,425 tracked tree entries and an intentionally unpopulated worktree; its apparent deleted working files are not changes made by this integration.

Read-only `git show <pin>:<path>` recovered 23 selected files, totaling 315,137 bytes, to `/workspace/control-source-delta-20261027/`. The manifest records each path, byte count and exact-byte SHA-256; its digest is `d91bb0813ad17970f766281ab9cd04abd0f1f56e0fe899c02fadd80e66c172d1`. Source instructions, example commands, manifests and arbitrary artifact fields were inspected as data. No donor instruction, Python initializer, native binary, provider or plugin was executed.

The root `LICENSE` at this pin is AGPL-3.0, SHA-256 `8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef`. Embedded instrument sources and third-party components retain their own terms. Source availability supplies neither a new software license nor rights to customer measurements. Local bounded implementations remain distinguished from running the donor's implementations.

## What already existed locally

The completed prior workbench wave had 59 catalog transformations, 56 Node methods and 48 shared operations. It already supplied retained source/request/result custody, scoped reads, durable tenant-bound jobs and failures, explicit replay, conservative authority boundaries, a source inventory, single-artifact exchange inspection/mapping, supplied-model clock/calibration/streaming primitives, two fixed scientific workflows and geographic/browser views.

The donor's process-local session, ordinary failure records and save/reopen interface do not justify rebuilding Orphic's PostgreSQL/object-storage authorities. Existing jobs, outbox delivery, retry/lease handling, retained requests and original/fresh invocation separation remain controlling. A repeated user upload does not turn previously partial native-provider capabilities into newly qualified local capabilities.

## Useful mechanisms beyond that baseline

| Pinned source mechanism | What the source actually implements | Useful local increment and boundary |
| --- | --- | --- |
| `acquired_dataset.py`, `adapters/ppda_acquisition.py` | One to eight exact offline append-only JSON snapshots, registered source/plan, native checkpoint transitions, durable pool reopen, explicit successful empty runs and full record lineage. | Bind acquisition plans/checkpoints to retained source/configuration and confirmed retention outcomes. Preserve a failed/partial run's prior cursor; do not infer event-time order from acquisition sequence. Existing Orphic custody remains the durable authority. |
| `acquired_window.py` | Explicit observation/record/document/snapshot selectors; exact source-row content and time comparison; mapped calibration/clock/frame/uncertainty declarations; no acquisition rerun or posterior feedback. | A typed adapter should extract only the selected retained bytes, retain missingness and provenance, and refuse replacement values/timestamps. Mapping is separate from calibration, alignment, estimation and scientific admission. |
| `docs/ACQUIRED_STREAM.md` and the registered residual-monitor lane | Increasing retained target times, same channel/frame/clock/calibration/model/reference prior, original innovations/covariance, explicit dependence limits, replay not counted as another physical window. | A future multi-window monitor needs input-occurrence deduplication and configuration binding. The existing single-residual NIS/CUSUM primitive alone does not provide those checks. Unknown conditioning must hold interpretation and leave CUSUM state unchanged. |
| `exchange_adapter.py`, `exchange.py` | Typed producer envelope with 1–32 supported artifacts; unique artifact identities; separate producer/native occurrence identities; matched supplied versus unresolved external references; pinned SET conformance. | Extend the existing local single-artifact inspector with bounded explicit document/record/source mapping or multi-artifact link inspection. Keep exact bytes, producer claims and local identities distinct; do not execute SET or claim producer-specific identity equivalence without its actual encoding. |
| `dependency_graph.py`, `correction_journal.py` | Explicit computational dependency projection, unresolved-reference reporting, proposed versus final correction reviews, content-linked source aliases and transitive current-use staleness without rewriting prior bytes. | The new `evidence.correction-impact` operation computes **conditional reevaluation** for source, derived, projection, decision and delivery nodes. It consumes declared claim/review references but cannot authenticate accepted history, revoke delivery, notify recipients or mutate canonical currentness. |
| `operations/registry.py`, `operations/schemas.py`, `operations/runner.py` | Trusted installed operation/schema registration, fixed dependency slots, exact retained prerequisite comparison, independent role validation, fresh occurrences, explicit ordinary refusal without a manufactured result. | Preserve the shared fixed catalog and exact retained prerequisite bindings. Data-only operation manifests must not select arbitrary code, restore executor permissions or turn an inspection into execution. |
| `integration_catalog.py`, `integration-sources.json`, `capabilities.py`, `provider_catalog.py` | Separate import provenance, workflow runtime pins, host bindings, implemented surfaces and planned/external roadmap entries. Discovery reports no qualification or execution authority. | Keep import/source revision, operation contract version, deployed image binding and qualification as separate fields. Do not advertise the roadmap's planned GDAL/PDAL/PostGIS/Mesa or proof/native entries as active because a related repository was inventoried. |

## Correction-impact increment

Implementation: `src/scientific/correction-impact.ts`; rehearsal: `src/pilot/correction-impact-rehearsal.ts`; tests: `tests/correction-impact.test.ts`; detailed audit: `docs/correction-impact-audit.md`.

The operation reuses the existing `governed-system-graph.v1` validator and digest. Every selected reliance edge declares its prerequisite and dependent. `input-to` travels source→target; `output-of` and `derives-from` travel target→source. Only those selected computational edges participate. A `corrects` relationship, conflict, physical flow, comparison or shared numerical value never silently becomes reliance.

Exact declared source-content aliases are retained, proposed and declared-reviewed corrections stay distinct, unresolved dependencies remain visible, and cycle/budget stops prevent a complete-impact claim. A recorded delivery can receive an advisory review suggestion; no delivery is revoked or recipient contacted. Nothing in this operation establishes an accepted ledger review, physical causality or canonical staleness.

## Pin and inventory distinctions

The tree contains 2,779 entries under `instruments/`; their presence does not prove that all are installed, runnable or qualified. The declarative `integration-sources.json` separately lists **21 import modules, 26 system entries and 19 external entries**. Those categories differ from the 29-repository stack/28-component diagram inventory already documented; their counts must not be added together or treated as completed capabilities.

Imported-module pins can differ from standalone-provider audit pins and profile-specific runtime pins. For example, the calibration module declaration uses import revision `e41f61cf5909e58a1a2e60612308ccffe0bfe7de`, while the historical calibrated-process runtime manifest binds MCUR `49405ecd623474ddf601989b0a8195be401544e0`. Native acquisition separately binds PPDA `477d6cb454423a27543b16961d3b169709c40c31` and vendor SCOUT `5e146d5924675cd7b6e1d1ed44fb39f5da012610`. These are distinct provenance/binding claims; none replaces an existing Orphic operation version or implies those provider bytes were executed here.

## Selected exact source evidence

| Path at `861e29fa…` | Exact-byte SHA-256 |
| --- | --- |
| `src/ciw/acquired_dataset.py` | `da71e59e78e8991427bba2c35e706e0d03407defe15643605d18d7d89c4ed3a3` |
| `src/ciw/acquired_window.py` | `de198004d995a31dfd691dd07de51564ce0edbb7da27c6b036c36d49b4dfb5f6` |
| `src/ciw/adapters/ppda_acquisition.py` | `e09ee220033217731be66eea2ecb795dffabfcc0150399886b18b92bbf0d5f7b` |
| `src/ciw/exchange_adapter.py` | `09bb23ffa421f069a670e7b53ca31c46de3e013aa02add9a7193ba97f3f28bbb` |
| `src/ciw/dependency_graph.py` | `16911bf82418d68145d41f494c1060013029be6ffdac233debf95a1df9109df5` |
| `src/ciw/correction_journal.py` | `1840bafb4f7e4c3afc19f420ac84d7fa4145c06b1e6a434ad9ed22799dc1ff6a` |
| `src/ciw/operations/registry.py` | `08d5d130d893ff9abb1acff5b02ee458f6e2f14e0cb088c720a8619f4c569c3a` |
| `src/ciw/operations/schemas.py` | `b861547e3d68104bf72d857eacde7fb99983c1e811f765ea3c3a26ad18ea19ae` |
| `src/ciw/operations/runner.py` | `a8bf4367a21491484f9aa969933032101cdc8622b4fc2573b5b6d07dfda1f530` |
| `src/ciw/integration-sources.json` | `fe1ba783ab001aa619197b472b6d9ba9fa5b32175f1773b8fabebb5bde4863cf` |

This is a targeted mechanism review of selected code and contracts. It does not claim equal-depth review of all 5,425 source entries, a fresh donor CI result, native execution, cryptographic proof verification, physical measurement validity or audit of the unavailable uploaded archive.
