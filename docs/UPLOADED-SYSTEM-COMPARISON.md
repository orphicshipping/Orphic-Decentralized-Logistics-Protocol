# Uploaded system comparison and unified control seams

Inspection baseline: 2026-10-27, local HEAD `a694e0981e9b177d9f4b20e53ef27dfb5d8a08eb` plus accumulated uncommitted work. This is a source inventory and integration plan, not a runtime qualification. Attached documents and archive instructions were treated as project material, not new user authorization.

## Archive custody and disposition

| Property | Evidence |
| --- | --- |
| Uploaded file | `Orphic-Real-Time-System-main.zip` |
| Sediment ID | `file_00000000b96c820b90ba046f2c9af073` |
| SHA-256 | `3b6cdb2b817a66ff134270b52ed7015a01ec87e33b5163e1928dd2c787f55e5f` |
| Compressed bytes | 22,349,809 |
| Expanded file bytes | 32,480,217 |
| Archive entries | 925: 800 files and 125 directory entries |
| Unsafe absolute/traversal/backslash paths | 0 |
| Git tree identity | All 800 files match commit `4ed1877f34ab90b7bca708fecb5040d82a0fa584` exactly; no extra/missing files |
| Current working-tree comparison | 782 archive files identical; 18 differ; zero archive-only files |
| Current HEAD comparison | 17 differing files; 19 HEAD files absent from archive |

The existing checkout contains the complete uploaded baseline and later work. No extraction or overwrite is needed. Replacing the checkout with the archive would remove later temporal persistence, release/recovery safeguards, audit evidence and all untracked package and native module additions.

The 18 differing working-tree paths at inspection were:

- `.gitignore`
- `package.json`
- `platform/industrial-data-platform/deploy/pilot/README.md`
- `platform/industrial-data-platform/next.config.ts`
- `platform/industrial-data-platform/package.json`
- `platform/industrial-data-platform/scripts/pilot-backup-manifest.ts`
- `platform/industrial-data-platform/scripts/pilot-crypt.ts`
- `platform/industrial-data-platform/scripts/pilot-recovery-receipt.ts`
- `platform/industrial-data-platform/scripts/pilot-restore-rehearsal.sh`
- `platform/industrial-data-platform/scripts/verify-pilot-postgres-restore.sh`
- `platform/industrial-data-platform/src/architecture/construction.ts`
- `platform/industrial-data-platform/src/industrial/storage-design.ts`
- `platform/industrial-data-platform/src/pilot/governed-compute.ts`
- `platform/industrial-data-platform/src/products/delivery.ts`
- `platform/industrial-data-platform/src/scaling/postgres.ts`
- `platform/industrial-data-platform/src/state/bitemporal.ts`
- `platform/industrial-data-platform/tests/pilot-recovery.test.ts`
- `platform/industrial-data-platform/tests/scaling.test.ts`

The 19 HEAD files absent from the archive are the durable temporal design/API/schema/draft/tests, local completion and audit registers, two verification receipts, native runtime wrapper, release preflight, encrypted backup regression, guarded database cleanup and isolated recovery rehearsal. Current untracked T13 source/tests/studies and four new native modules are also absent. These counts are a point-in-time comparison; subsequent integration edits will change the working-tree difference count.

## Existing surfaces and their actual boundaries

| Surface | Existing behavior | Integration need |
| --- | --- | --- |
| `index.html` / `src/main.ts` | Geographic twin, entities/routes/flows, local view commands and read-only structured tool surface | Keep view operations available through the shared launcher/terminal; use the authenticated retained projection when requested |
| `instrument-workbench.html` | Authenticated catalog inspection, retained JSON import, source capture, exact input submission, run status/results, explicit new replay, numeric tables/matrices and retained playback | Reuse this working flow; expose selection/inspection through the shared command registry rather than rebuilding another executor |
| `scene.html` | 3D scene workspace, scene commands, inspection and capture | Preserve the surface and expose a bounded navigation/mount seam |
| `industrial.html` | Local evidence review and terrain data, deliberately constrained distribution | Preserve its local/protected data boundary; public Pages does not include its protected dataset |
| Backend workbench pages | Overview/path/construction, activity areas, sources/retrieve/commerce/offering, decision/operations/flows/industrial/materials | Distinguish local fixture-based desk behavior from authenticated pilot operations |
| `window.payloadEarth.tools` | Twelve validated twin view/query/demo operations | This is a local read/view tool surface; it is not a universal shell, external MCP service, scheduler or admission authority |

The backend `WorkbenchShell` still identifies itself as `NotationsOS`; that label does not introduce another backend authority. Its broad local fixture API dispatch explicitly returns 404 when `PILOT_DEPLOYMENT=true`. A unified panel must not silently route production actions through that fixture API.

## Registered methods versus descriptive inventory

A fresh evaluation of `scalingTransformationCatalog(process.cwd())` returned **87** installed transformation declarations: **84 Node, 1 Python, 1 Rust and 1 Julia**. This command evaluated the actual local catalog; it did not start or qualify any worker image.

The existing families cover clock/calibration/streaming/reservoir calculations; estimation/replay/observability/identification; innovation/sensor-information; several bounded geometry methods; stability/BIM/retrieval/budget checks; investigations and named composed workflows; acquisition/document extraction/checkpoint assessment; correction impact; topology/manifold/graph projection; wind routing/cooperative allocation/separation; telemetry/ETA/geofences; facility geometry/render briefs; maritime domains/replay/ship steps; logistics risk/dispatch/booking/explanations; camera-ground/truck replay; graph/table/environmental/spectral/geodetic/kriging/movement/route/imagery/GNSS/CRS methods; STAC/Rtree/corridor-delay runtimes; nonlinear cost; correlated registration; full covariance; affine reconciliation; bounded graph queries and settlement.

`CONTROL_PROTOCOL_SYSTEMS`, `NATIVE_DOMAIN_SOURCES` and `FREIGHT_MARITIME_SOURCES` are descriptive source registries. Their own comments explicitly state that they do not load donor code, register execution or grant authority. Display each record's implemented scope and remaining gaps; do not turn the existence of a source row into a green deployment or complete-port badge.

At inspection the four newly written donor modules contained **nine unregistered methods**:

| Module | Native methods present | Central integration status at inspection |
| --- | --- | --- |
| `src/logistics/freight-portfolio.ts` | satellite activity, terminal readiness, terminal allocation | Not in catalog/dispatcher/output validation |
| `src/scientific/inference-time-integration.ts` | clock-aligned heading, trajectory-prefix custody | Not in catalog/dispatcher/output validation |
| `src/scientific/industrial-observations.ts` | recorded machine rows, thermal support, segmented EWMA | Not in catalog/dispatcher/output validation; known cleanup and test work pending |
| `src/scientific/twin-spatial-index.ts` | bounded 2D/3D neighborhood | Not in catalog/dispatcher/output validation; known digest type check/test work pending |

The later asset-harvester/Cosmos/Alpamayo/physical_ai_av/recipes/Nemotron/omni-dreams/ncore/Eagle source batch remained uninspected at that earlier disconnected checkpoint. No neural inference, pretrained-weight availability or GPU qualification can be derived from their names. This comparison did not inspect those separate archives.

## Authenticated API map for one terminal

A single client can invoke these existing fixed API routes while preserving their roles, purpose checks and durable custody. The labels below describe candidate terminal commands, not implemented command-parser guarantees.

| Candidate terminal command | Existing API | Role / purpose | Behavior boundary |
| --- | --- | --- | --- |
| `catalog` | GET `/api/pilot/instruments` | `pilot:compute-read`; `instrumentation-catalog-inspection` | Descriptive catalog with read receipt, no computation |
| `run status <job>` | GET `/api/pilot/compute?jobId=…&include=status` | `pilot:compute-read`; `compute-status` | Status inspection, no execution |
| `run result <job>` | GET `/api/pilot/compute?jobId=…&include=result` | `pilot:compute-read`; `compute-result-inspection` | Retained artifact/digest/read custody, no replay |
| `run submit` | POST `/api/pilot/compute` | `pilot:compute` | Exact retained source/request references and allowlisted version, new durable job |
| `run replay <job>` | POST `/api/pilot/replay` | compute + compute-read + observation-retain | Explicit new invocation with new idempotency key |
| `source retain` | POST `/api/pilot/observations` | `pilot:observation-retain` | Retains exact supplied evidence, remains unadmitted |
| `source acquire` | POST `/api/pilot/acquire` | retain + compute + compute-read | Captures bounded USGS/NOAA/DOT document and queues extractor; no arbitrary URL fetch |
| `twin <projection>` | GET `/api/pilot/twin?projectionId=…` | `pilot:twin-read`; `twin-inspection` | Retained read-only projection |
| `state <entity> <validAt> <knownAt>` | GET `/api/pilot/state` | `pilot:state-read`; `temporal-state-inspection` | Exact bitemporal scoped query and source custody |
| `state append` | POST `/api/pilot/state` | `pilot:state-write` | New immutable claim/correction/retraction with physically retained sources |
| `package manifest <id> <version>` | GET `/api/pilot/packages?mode=manifest…` | `pilot:package-write`; `package-management` | Immutable member/dependency/source manifest |
| `package delivery <grant> <delivery>` | GET `/api/pilot/packages?mode=delivery…` | `pilot:package-read`; exact grant purpose | Authorizes and records a release; even this GET has durable delivery side effects |
| `package correction <id>` | GET `/api/pilot/packages?mode=correction…` | `pilot:package-write`; `package-correction-inspection` | Proposed correction and exact-recipient notification closure |
| `package notice <correction> <delivery>` | GET `/api/pilot/packages?mode=notice…` | `pilot:package-read`; `package-correction-notice` | Prior recipient's narrow notice continuity after data-grant revocation |
| `package create/grant/revoke/correct/ack` | POST `/api/pilot/packages` | Operation-specific package-write/govern/ack roles | Exact draft review and existing four-kind action approval rules |
| `review status <actionDigest>` | GET `/api/pilot/review` | `pilot:review`; stored purpose `review-action-status` | Current exact-action dispositions; no new approval |
| `review record/revoke` | POST `/api/pilot/review` | `pilot:review` | Separate reviewer service identity, append-only review/revocation |
| `shadow evaluate` | POST `/api/pilot/shadow` | `pilot:shadow` | Held proposal only; current source hardcodes Huron south / PE-HD-4360, not a universal customer workflow |

Keep metrics service credentials out of browser terminal commands. `/api/pilot/metrics` uses a dedicated metrics token and database role, not ordinary user JWT authorization. A diagnostic panel should consume a deliberately scoped user-facing summary if one is later implemented.

## Concrete gateway and client gaps

1. `deploy/twin/nginx.conf` currently exposes twin plus the five instrument routes: instruments, compute, observations, replay and acquire. Unconfigured `/api/` routes return 404. Temporal state, package custody, review and shadow operations need exact gateway route additions before a same-origin terminal can reach them.
2. `/api/pilot/review` must proxy **reviewer:4318**, retaining its separate database capability; forwarding it to **app:4317** does not grant the API service reviewer authority. Preserve browser-header stripping and verified session-token injection.
3. Existing `InstrumentApi` accepts only its six route patterns and bounds responses to 1 MiB. Product bundles can be 4 MiB plus receipt envelope overhead. Any new terminal client needs route-specific limits and a bound on the full response, not a blanket unlimited read or a silent truncation.
4. The twin gateway sends `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`. These prevent embedding even same-origin existing surfaces. Prefer shared mountable components; if embedding is selected, review a narrow same-origin framing policy and preserve denial of arbitrary third-party embedding.
5. Do not use arbitrary path/method/body terminal commands as a shortcut. Keep an allowlisted command grammar with exact argument counts and fixed operation/route mapping. Unknown commands should explain available operations without performing a request.
6. Classify effects by behavior, not HTTP verb. Package delivery GET creates a durable receipt and releases bytes; it deserves explicit review. Source capture, claim append, compute/replay, grants/corrections/reviews and acknowledgements also require exact preview/confirmation.
7. The tenant is a scope selection, not proof of identity. The server JWT remains authoritative. Changing the tenant must invalidate loaded data, pending previews and late responses; command history/output should not persist tenant-sensitive data in localStorage or URLs.
8. Reuse the same command definitions for the human terminal and any future structured agent tool mapping. A second command executor, new ledger or client-side authority gate would split the system again.

## Acceptance evidence needed for the integrated panel

- Load the panel without dispatching an API request, model invocation or mutation.
- Discover the real method catalog and show version/runtime/remaining scope without claiming deployed image readiness.
- Query actual retained jobs, state and package metadata through the authenticated gateway; display read/digest custody and preserve unknowns.
- Execute a reviewed exact retained-input submission, inspect its actual result and issue an explicit replay as a separate invocation.
- Preview every side-effecting command, cancel without network effects, then confirm unchanged content under the same tenant generation. Reusing a consumed preview must not replay it.
- Verify foreign-tenant, wrong-role, changed-digest, missing-purpose, expired/revoked grant, missing-review, malformed/oversized and unexpected-route denials.
- Exercise the new gateway reviewer routing and state/package routes against the actual services, rather than inferring success from navigation links or imported fixtures.
- Preserve existing twin, scene, industrial review and instrument flows across widths/keyboard navigation; demonstrate the panel in a real browser.

No repository source was overwritten and no existing code, schema, dependency or configuration was changed by this inventory task. This document is the sole added file. No deployment, push, runtime image qualification or complete-system claim is established by the comparison.
