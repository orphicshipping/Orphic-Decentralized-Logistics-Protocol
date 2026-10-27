> Follow-up implementation and fresh local verification are tracked in [LOCAL-COMPLETION.md](LOCAL-COMPLETION.md). This audit preserves its original baseline; its gaps and counts are not a current release certificate.

# System audit and implementation task register

Audited commit: `4ed1877f34ab90b7bca708fecb5040d82a0fa584`. Date: 2026-10-27.

**Verdict: local engineering workflow passes; production and real operational decisions remain NO-GO.**

This audit inventories all 800 tracked files and 118 Markdown/RST documents. All 149 checked relative Markdown links resolve. Critical deployment, identity, storage, workflow and capability paths received targeted review; this is not a line-by-line security or scientific review of every file. Ignored build caches, downloaded donor archives and unrelated workspace repositories are outside the tracked-file census. The local ignored Compose image override was inspected separately.

## Findings that affect deployment

1. **High / confirmed — local release overlay is unusable as-is.** `platform/industrial-data-platform/deploy/pilot/compose.images.yml` is ignored by Git and binds the Node worker/outbox/install to `sha256:5c2b40fcb6ca9228aa105f2b02d1e0948e2b7950d3513e928b02e9dbcade1270`. Managed Docker reports **No such image**. Current source/payload tests do not replace a coherent deployed image set. See T01.
2. **High / confirmed — recovery evidence is stale.** The retained PostgreSQL receipt verifies only 10 tables and four contracts. The current verifier requires schema0005, at least15 tables and all87 contracts. No fresh restore was performed in this audit; full object recovery remains unverified. See T02.
3. **High / confirmed — real inputs and operating authority remain blocked.** Source portfolio permits only synthetic engineering use, commercial/customer rights are false and the reviewer is null. Pilot OIDC exists, while the industrial admission authority remains explicitly fixture/design-only. These are separate boundaries. See T03/T05/T11.
4. **Qualification gap — native and hosted evidence is incomplete.** Cargo and Julia are absent (commands exit127). GitHub Actions status query returned403 Forbidden. No hosted CI or native Rust/Julia pass is asserted. See T07/T08/T27.

## Fresh verification results

| Check | Result | What this establishes |
|---|---|---|
| Backend `node --import tsx --test tests/*.test.ts` with all five isolated CLOSURE database URLs and S3 endpoint | 892 passed / 894 total; 2 native skips; 0 failures; Node22.23.4 | Real local PostgreSQL/S3 and every operational kernel, tenant guards, source/request retention, isolated workers, retries, result custody, audit/outbox |
| Frontend `npm run build` | 345 tests + TypeScript + Vite build passed | Current frontend and built bundle |
| Backend `npx tsc --noEmit --incremental false`, `npm run lint`, `npm run build`, `npm run inspect` | Passed | Type, full lint, production packaging and handoff consistency |
| `scripts/rehearse-pilot-runtime.ts node` | All84 Node methods passed | In-process runtime dispatch; not an all-image deployment |
| `npm run pilot:rehearse-shadow` | Passed; HELD / UNADMITTED / executed:false | Synthetic safety boundary; not commercial acceptance |
| Python / report suites | 2 Python tests and7 report tests passed | These bounded native/parser/report paths |
| Rust / Julia native commands | Exit127: cargo / julia absent | Native qualification unavailable; not a code failure or a pass |
| Current built INSTRUMENTS Chromium checks | Nine capture/preview/race scenarios + all nine latest receipt imports passed; zero page errors or external requests | Browser rendering, byte preservation and review/tenant behavior; capture gateway peers are controlled |
| Hosted CI read | GitHub API403 | Hosted status unverified |

The successful browser checks and successful backend checks are **separate verification layers**. This audit does not establish one continuous hosted browser→real IdP→gateway→API→worker→production PostgreSQL/R2 path. Current restore, full multi-runtime Compose release, production scale/soak, alert delivery and image signatures/scans remain open. Existing shadow output was copied to temporary audit evidence and its tracked receipt restored byte-for-byte so historical evidence was not replaced.

## Status key

- **COMPLETE_LOCAL:** scoped functionality implemented and locally exercised; not a production-readiness claim.
- **PARTIAL:** meaningful implementation exists; required wiring or qualification remains.
- **LATENT:** useful bounded primitives exist, but the continuous/integrated operational capability is not activated.
- **NOT_STARTED:** no completed implementation or retained acceptance evidence found for the stated scope; initiation depends on the listed prerequisites.

P0 blocks commercial pilot admission; P1 closes material engineering/operating gaps; P2 is maintenance or optional domain expansion. Priorities do not authorize real actions.

## Completed local implementations

| ID | Capability | Evidence / scope |
|---|---|---|
| C01 | Immutable evidence and exact requests | src/foundation; src/pilot/governed-compute.ts; fresh backend integration |
| C02 | Durable queue, leases, retries, budgets and outbox | src/scaling; fresh PostgreSQL integration |
| C03 | Pilot authentication and tenant-scoped review/read custody | src/pilot/auth.ts; pilot/review routes; fresh tests |
| C04 | Versioned numerical dispatch | 87 contracts / 84 Node; 76 operational kernels; fresh 84-method rehearsal |
| C05 | Reviewed local source acquisition | USGS, NOAA, SAFER; fresh actual-role capture E2E |
| C06 | Freight ETA, geofences and carrier extraction | Latest nine methods covered by fresh full suite |
| C07 | Facility geometry and preview | Native OBJ parsing, three numeric orthographic views; fresh browser tests |
| C08 | Vessel domains, replay and simulated steps | Native bounded kernels; fresh full suite and browser imports |
| C09 | Twin and instrument workbench | 345 frontend tests; capture/preview/race and nine-result browser checks |
| C10 | Synthetic shadow safety boundary | Fresh shadow rehearsal remains HELD / UNADMITTED / executed:false |

## Remaining task register

Acceptance is concrete below. Infrastructure tasks belong to engineering/storage/security roles; commercial rights, named ownership and accepted thresholds require accountable humans. Owner names have not been invented.

| ID | Priority | State | Task | Completion evidence |
|---|---|---|---|---|
| T01 | P0 | PARTIAL | Coherent release and usable Compose image set | Build all six images from one clean source commit; generate resolvable immutable image lock and run full Compose supervision E2E. |
| T02 | P0 | PARTIAL | Current recovery qualification | Run current-source database restore and full encrypted object recovery in isolated recovery resources; retain RPO/RTO and receipts. |
| T03 | P0 | PARTIAL | Production identity and service provisioning | Bind real issuer/audience, reviewer/service identities, tenant mapping and revocation; retain cross-surface negative tests. |
| T04 | P0 | PARTIAL | Hosted PostgreSQL and Cloudflare R2 | Provision reviewed private primary/recovery storage, scoped identities, retention lock and backups; verify real round-trip/delete refusal and recovery. |
| T05 | P0 | PARTIAL | Commercial source portfolio | Qualify one narrow real-source portfolio with documented permitted use, expiry, grants and reviewed source policy. |
| T06 | P0 | NOT_STARTED | Named operational acceptance | Assign named rights/security/storage/domain/support owners and sign exact deployment/action evidence and service thresholds. |
| T07 | P1 | PARTIAL | All native runtime qualification | Use an approved supported environment to execute Python/Rust/Julia native suites and every matching immutable runtime image. |
| T08 | P1 | PARTIAL | Hosted CI evidence | Obtain read access and retain passing hosted runs for exact audited commit, including real native steps without skips. |
| T09 | P1 | PARTIAL | Security release evidence | Scan current images/dependencies, retain SBOMs, signatures and security review tied to exact image lock; exercise incident/revocation paths. |
| T10 | P1 | PARTIAL | Monitoring and cost at operational scale | Route an external alert to a named on-call owner, set approved budgets, run current representative multi-node/load/soak/failure benchmarks. |
| T11 | P1 | PARTIAL | Production admission authority | Implement authenticated grant/admission serving projection and revoked-grant replay; do not route fixture identity into production acceptance. |
| T12 | P1 | PARTIAL | Bitemporal durable state reconstruction | Add tenant-scoped persistence and valid-at/known-at APIs/views; test later corrections without overwrite. |
| T13 | P1 | PARTIAL | Dossier delivery, correction and acknowledgment | Persist exact package/grant/recipient membership and correction/ack state; test cross-tenant and revoked-recipient denial. |
| T14 | P1 | PARTIAL | Permissioned reads across all surfaces | Create complete read-surface map, apply one purpose-bound authorization model and prove denial/custody on each surface. |
| T15 | P1 | LATENT | Automatic source acquisition and checkpoint installation | Implement supervised source scheduling, pagination/backpressure and fenced checkpoints tied to actual durable captures; prove concurrent forks/late revisions/retries. |
| T16 | P1 | LATENT | Telematics, live AIS/weather/remote sensing inputs | Choose approved feed(s), implement live ingestion adapters through existing retention, and qualify freshness/units/gaps and costs. |
| T17 | P1 | LATENT | End-to-end semantic composition | Validate units/frame/time/model semantics at handoffs; persist per-step results/failures and demonstrate one complete operational workflow. |
| T18 | P2 | LATENT | Continuous telemetry and alert delivery | Mount governed telemetry intake and retention/query policy and approved alert receiver; test loss, duplicate and late records. |
| T19 | P2 | NOT_STARTED | Customer-backed shadow pilot | After T01–T06, define one customer/corridor workflow, actual outcomes, acceptance metrics and exception/support procedures. |
| T20 | P2 | LATENT | Scientific and operational model calibration | Retain licensed held-out data, uncertainty/calibration records and second-session validation; quantify ETA/domain/model errors. |
| T21 | P2 | NOT_STARTED | Trained graph dynamics and navigation policies | If commercially needed, establish dataset rights, training/reproducibility/holdout pipeline and model-registry qualification before deployment. |
| T22 | P2 | NOT_STARTED | Hardware, autopilot and communication-denied autonomy | Begin a separately scoped hardware/simulator-in-loop program with authentication, limits, emergency stop and field acceptance. |
| T23 | P2 | NOT_STARTED | Full IFC and generative rendering | Define required IFC subset and renderer; retain source correspondence and label generated imagery as derived. |
| T24 | P2 | NOT_STARTED | Advanced scientific/proof parity | Select justified methods individually, implement versioned bounded contracts and independent scientific validation; do not count diagrams as implementation. |
| T25 | P2 | PARTIAL | Source provenance and licensing closure | Obtain missing archive evidence and any necessary permissions; keep exact source equivalence and data-use rights separate. |
| T26 | P1 | PARTIAL | Documentation and release evidence consistency | Publish a commit-bound capability/release index; date all snapshots and prevent old green receipts from satisfying current release gates. |
| T27 | P2 | NOT_STARTED | Full hosted browser-to-production-storage qualification | Exercise one continuous browser → real IdP → gateway → API → supervisor/executor → PostgreSQL/R2 → governed read path on approved hosted staging. |

## Recommended execution order

1. T01/T07/T08/T09: produce and qualify one exact-source release set and verify hosted/native execution.
2. T02/T03/T04: provision and qualify identity, storage, isolation, backup and recovery.
3. T05/T06/T10: close rights, owners, thresholds, alert routing and representative cost/performance limits.
4. T11–T17/T27: connect admission/read/state/delivery and source acquisition into a continuous governed workflow.
5. T19: run a narrow real-data shadow pilot after its gates; initiate T20–T24 only where the firm needs them.

## Per-source implementation and latent scope

These40 rows are the code-owned descriptive inventory:34 BUILT_IN_BOUNDED,4 BUILT_IN_EXISTING and2 PARTIAL. These labels describe bounded local scope, not full donor ports. Each remaining scope is a candidate subtask of the register above.

| Source ID | Status | Local scope | Remaining / latent scope |
|---|---|---|---|
| CIW | BUILT_IN_BOUNDED | Bounded local investigations, oscillator playback data, named calibrated/identified workflows and explicit fresh-invocation replay through shared retained-request, job and result services. Browser inspection consumes their retained records. | No execution of donor Python session, Godot client or arbitrary operation manifest.; No generic equipment gateway or claim that all donor workflows compose.; Bindings are structural, not automatic scientific unit or semantic compatibility checks.; No durable per-step journal or donor save/reopen and failed-occurrence custody: child failures can abort without a retained outer result.; Historical jobs without the new exact submission-custody manifest remain readable but cannot be replayed through the new API without recoverable original bindings. |
| PPDA | BUILT_IN_EXISTING | Existing immutable intake plus authenticated local NOAA/USGS payload capture, extraction, due-plan/checkpoint-candidate assessment, exact intent matching, aligned observation tables, paired replicate scatter and explicit instrument-batch projection. | No generic live acquisition bus, automatic provider fetching or installed upstream SCOUT/evidence submodule.; Plans and checkpoint transitions produce unadmitted immutable candidates; no autonomous scheduler or atomic global checkpoint head is installed.; Source rights, calibration applicability and physical validity are not established by payload capture or exchange conformance. |
| SCR | PARTIAL | Existing supervised immutable-worker execution, fixed local method catalog, retained request/result and bounded local composition. | Donor Rust execution dispatcher, integer heat engine, SP1/RISC Zero/Nexus proof verification are not implemented here.; Deterministic recomputation is not a proof backend or physical model qualification. |
| ESM | BUILT_IN_EXISTING | Existing governed observation, review, history and release boundary with bounded conditional correction-impact projections over explicitly supplied reliance edges; no history or delivery is rewritten by projection. | No second donor ledger is mounted; later donor demonstration/treasury/state-kernel paths are not wholesale imported.; Donor tree has no root license; this inventory conveys no copying or commercial rights. |
| GSV | BUILT_IN_EXISTING | Existing read-only geographic/temporal twin projection over the retained backend records and conservative overlays. | Rendering creates no admission or physical control authority.; Donor-local UI features are not an assertion of established cross-provider publication. |
| RCI | BUILT_IN_BOUNDED | Declared affine measurement profile applicability with correlated first-order uncertainty and retained raw value. | No physical sensor adapter, calibration fitting or certified traceability.; Donor component-level uncertainty budget/cross-assembly composition is not equivalent to the local declared joint covariance. |
| STFE | BUILT_IN_BOUNDED | Bounded regular-grid causal scalar windows and supplied linear features with full temporal covariance; missing samples remain missing. | No FFT pipeline, live bus, irregular-grid interpolation or streaming device driver. |
| GSIE | BUILT_IN_BOUNDED | Finite Euclidean linear Gaussian prediction and Joseph covariance update under explicitly independent declared noise. | No SO(2)/manifold inference or generic nonlinear fusion.; Fixed model/parameter covariance and physical validity remain unavailable. |
| SET | BUILT_IN_BOUNDED | Scoped retained residual arithmetic plus read-only inspection of three supported notation.instrument.* core profiles and explicitly ordered measurement/covariance mapping; producer identity conventions are not inferred. | No universal donor exchange validator, independent algorithm verification or source admission. |
| CBSR | BUILT_IN_BOUNDED | Existing binary64 covariance-weighted declared affine-law conditioning plus a separate bounded exact-rational-string feasibility/nullspace kernel. | The rational-string method does not perform covariance reconciliation or select a nearest estimate.; The binary64 method does not acquire the donor exact-rational binary64 oracle or its encoded covariance closure guarantees. |
| FSRT | BUILT_IN_BOUNDED | Two-reservoir snapshot conditioning with supplied correlated prior/measurement joint covariance. | No temporal fluid filter, CFD solver, nonlinear tank geometry, hardware or actuation. |
| TBRR | BUILT_IN_BOUNDED | Origin-relative supplied affine clock mapping with validity and first-order full joint time/skew/offset covariance. | No synchronization discovery, oscillator model, trusted UTC conversion or hardware time validation. |
| OIT | BUILT_IN_BOUNDED | Scaled finite-horizon LTI rank/nullspace diagnostics at an explicit numerical threshold. | No global/nonlinear identifiability, noise-weighted physical observability or universal update authorization. |
| MCU | BUILT_IN_BOUNDED | Declared affine calibration, pinned coefficient covariance block, profile validity and first-order full joint propagation. | No calibration fitting, standard traceability certification or inferred independence. |
| SIDT | BUILT_IN_BOUNDED | Fully observed bounded discrete linear least-squares fitting with disjoint one-step holdout evaluation. | No latent/noisy-state identification, parameter covariance, automatic model adoption or nonlinear dynamics. |
| FDIR | BUILT_IN_BOUNDED | Declared innovation whitening/NIS and bounded CUSUM diagnostics under explicit temporal independence declaration. | No physical fault causation, calibrated alarm probability or general isolation engine. |
| EDSP | BUILT_IN_BOUNDED | Finite single-candidate conditional information/covariance improvement scoring under a fixed linear model. | No joint multi-sensor optimizer, live acquisition command or budget reservation. |
| GTE | BUILT_IN_BOUNDED | Fixed-circle Euclidean point projection and first-order intrinsic tangent covariance with full cross-point covariance. | Circle geometry is supplied as exact, not estimated.; No physical circle validity, manifold filter or telemetry hardware. |
| JSPT | BUILT_IN_EXISTING | Existing ordered full-covariance Jacobian pushforward with unit/frame/basis/source lineage and explicit map assumptions. | A supplied Jacobian/reference is not derived or independently validated.; No universal nonlinear uncertainty propagation or donor record-byte compatibility. |
| FTGR | BUILT_IN_BOUNDED | Bounded area-one flat-torus lattice distance/ties with search bound and representation T-shear invariant. | No full modular fold algorithm, arbitrary lattices or inferred physical geometry. |
| CSGSR | BUILT_IN_BOUNDED | Explicit spherical great-circle geometry with bounded local sensitivities and conditional uncertainty. | No general curved-surface integration, imported metric, negative-curvature provider or physical Earth model qualification. |
| CGGT | BUILT_IN_BOUNDED | Strict two-by-two SPD affine-invariant distance/geodesic reference with conditioning guards. | No arbitrary-dimensional SPD engine, singular PSD geometry or implied calibration validity. |
| ISGT | BUILT_IN_BOUNDED | Bounded retained triangle-mesh edge graph shortest path. | Continuous intrinsic surface solver is not implemented here or by this pinned donor baseline.; No manifold, self-intersection, physical topology or surface-clearance certificate. |
| TSDE | BUILT_IN_BOUNDED | Bounded exact rational finite square-tile flow prefix with explicit corner/event-budget termination. | No general polygon unfolding, infinite trajectory, ergodicity or asymptotic theorem. |
| PLSR | BUILT_IN_BOUNDED | Declared fixed linear A/quadratic P continuous/discrete sufficient decrease test with conservative inconclusiveness. | No nonlinear/parameter-varying plant qualification, equation solver, controller, actuator or proof execution. |
| CSE | BUILT_IN_BOUNDED | Scalar facility metre-interval disposition after declared entity/revision/frame/freshness checks. | No IFC parser, probabilistic BIM update, point-cloud registration, clearance geometry or construction acceptance. |
| SRA | BUILT_IN_BOUNDED | Existing typed bounded graph retrieval/kernel eligibility plus local metadata/term candidate ranking. | No semantic embedding search, arbitrary model execution, external companion loading or source admission. |
| YWIR | BUILT_IN_BOUNDED | Static deterministic declared-yield greedy planning across separate integer token/compute caps with declared-actual comparison. | No optimal allocation, real reservation, durable spend, billing settlement or live budget mutation. |
| ICRH | PARTIAL | Local supported-core exchange conformance, deterministic supervisor recomputation and new-invocation replay with original-result commitments; content equality, software bindings and verification remain separate. | Donor-specific compiled ICRH profiles, native runtime source/interpreter pins and foreign receipt wire formats are not implemented.; Internal recomputation establishes neither independent verification nor physical truth. |
| DOMAIN-MANIFOLD | BUILT_IN_BOUNDED | Independent bounded triangular-mesh differential operators over supplied geometry and scalar fields. | The uploaded ZIP exceeds the transfer limit and no unique source equivalent was identified; its contents and license remain unverified.; No continuous geodesic solver, terrain survey, physical calibration or upstream implementation equivalence is established. |
| DOMAIN-TOPOLOGY | BUILT_IN_BOUNDED | Graph lower-star zero-dimensional persistence and plateau-aware descent basins over explicitly supplied adjacency. | Graph topology depends on supplied adjacency, scalar support and edge conventions; it is not a continuous Morse-Smale complex.; Native topopy/nglpy code is not installed or executed. |
| DOMAIN-GRAPH-DYNAMICS | BUILT_IN_BOUNDED | Original bounded geometry features and supplied-weight graph-attention field projection with explicit support. | No donor-trained weights, datasets, training pipeline, architecture equivalence or accuracy qualification.; The supplied donor tree has no root license; no implementation code is copied or loaded. |
| DOMAIN-COOPERATIVE-FLEET | BUILT_IN_BOUNDED | Bounded task allocation and finite-horizon separation projections using declared capability, energy, freshness and kinematics. | No autopilot gateway, equipment commands, radio mesh, cryptographic identity verification or certified collision avoidance.; Advisory assignments are not flight authorization or proof of globally optimal allocation. |
| DOMAIN-TELEMETRY | BUILT_IN_BOUNDED | Allowlisted structured event normalization and finite-window workload summaries over retained supplied telemetry. | Uploaded ZIP bytes and equivalence to the pinned fallback are unverified.; No OpenObserve server, general query engine, autonomous collector or continuous alert delivery is installed. |
| DOMAIN-WIND-ROUTE | BUILT_IN_BOUNDED | Supplied spherical waypoint candidates evaluated against explicit per-leg winds and true airspeed, with infeasibility and unknown support retained. | No live climate acquisition, continuous Finsler optimizer, ellipsoid solver, altitude optimization or global optimality claim.; Candidate comparison grants no dispatch, flight release, airworthiness or source data rights. |
| FREIGHT-ETA | BUILT_IN_BOUNDED | Declared distance/speed/dwell intervals and uncertainty-aware temporal geofence transitions. | No telematics polling, SMS delivery or automatic EDI status conversion.; Partial or stale evidence cannot grant dispatch or delivery confirmation. |
| FACILITY-RENDER | BUILT_IN_BOUNDED | Real bounded retained OBJ geometry and explicit orthographic views/declared rendering briefs. | No IFC parser, generative model or measurement reconstructed from an image.; Views and styling remain derived projections, not accepted BIM state. |
| MARITIME-DOMAINS | BUILT_IN_BOUNDED | Explicit asymmetric vessel domains and bounded relative encounter intervals. | No ROS/Gazebo installation, vessel control, COLREG certification or validated maneuvering model.; The supplied tree has no root license; no donor implementation is copied. |
| CARRIER-SAFER | BUILT_IN_BOUNDED | Actual bounded retained HTML extraction with source spans, explicit USDOT binding and missing/conflicting fields. | No live DOT fetch or independent verification of current carrier status.; ACTIVE or a favorable snapshot is not operating authority, insurance validation or approval. |
| SHIP-REPLAY | BUILT_IN_BOUNDED | Explicit masked histories and bounded supplied-action/model step and reward projections. | No trained policy, inferred observation padding, hardware commands or autonomy qualification.; Simulated states and rewards are derived artifacts, not physical observations. |

## Source and audit references

- [Commercial gates](../platform/industrial-data-platform/docs/pilot/COMMERCIAL-GATES.md)
- [Operating procedures](../platform/industrial-data-platform/docs/pilot/OPERATIONS.md)
- [State Ledger integration register](../platform/industrial-data-platform/docs/pilot/STATE-LEDGER-INTEGRATION-REGISTER.md)
- [Latest native integration](FREIGHT-MARITIME-INTEGRATION.md)
- [Machine-readable audit and tasks](SYSTEM-AUDIT-TASKS-2026-10-27.json)

## Current local follow-up

The original task findings above remain the audit baseline. Schema 0009 closes T14 for its bounded local observation/read/refusal contract, alongside prior T12/T13 closure. The current overlay is **13 completed locally, 12 partial, 5 latent and 7 requiring initiation**. [Combined current evidence](evidence/local-read-security-verification-2026-10-27.json) records the fresh suite results and separate qualification limits. [CURRENT-STATE.md](CURRENT-STATE.md) and the [capability register](SYSTEM-CAPABILITY-REGISTER.md) organize categories, languages, gates and pipelines.

Current sequential work is physical image qualification, explicit public method/request profiles (99 catalogued versus 93 admitted), durable acquisition/checkpoints, semantic workflow custody and continuous telemetry. No overall completion, commercial admission or physical operating authority is inferred from the local checkpoint.
