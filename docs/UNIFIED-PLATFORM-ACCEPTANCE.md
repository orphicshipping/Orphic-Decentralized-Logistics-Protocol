# Unified computational platform and consecutive local acceptance

Capabilities define the platform boundaries. Runtime implementations share one governed API, transformation catalog, tenant queue, attempt history, retained evidence/result store and human review path. The control panel and query terminal submit and inspect those contracts. PostgreSQL and the encrypted object store retain durable state; language workers do not own separate databases or user applications.

**Verified local checkpoint:** clean source `fb9e8a0aa362ae35e590e1f6a5a00f566cc89fd0` passed ten consecutive fresh operator/browser/API/storage/worker runs: **58 browser checks per run, 160 distinct first-attempt jobs**, zero failed/retried jobs and zero worker skips. This includes all five economic/operational additions. Full preflight passed 403 frontend tests and 1,475 backend tests, with two explicit complete-image gates excluded; both dependency audits reported zero vulnerabilities including development dependencies. [Exact receipts and qualification limits](evidence/economic-platform-ten-runs-v1/README.md) bind the tested source and compiled artifacts. The later documentation/evidence commit does not claim execution of a different runtime tree.

**Previous checkpoint:** the [unchanged 110-job record](evidence/unified-platform-ten-runs-v1/README.md) at `9481ba531e5a3c7f4738189ea115a08a782adcd6` retains its original 53-check and 1,449-passed-backend-test scope. Earlier failures contributed zero runs to the new series.

## Executable architecture

```mermaid
flowchart TD
  UI["One control panel / bounded query terminal"] --> API["OIDC identity + tenant + exact request/source custody"]
  API --> CATALOG["Versioned capability + implementation selection"]
  CATALOG --> QUEUE["Existing PostgreSQL queue\nquota, cost reservation, deadlines, idempotency, attempts"]
  QUEUE --> SUP["Language-specific supervised workers"]
  SUP --> NODE["Node / TypeScript kernels\nexisting logistics and reference methods"]
  SUP --> PY["Python worker\nsource metadata normalization"]
  SUP --> RUST["Rust worker\nbounded abstract spatial selection"]
  SUP --> JULIA["Julia worker\nseparate corridor and covariance environments"]
  NODE --> CHECK["Existing supervisor result validation"]
  PY --> CHECK
  RUST --> CHECK
  JULIA --> CHECK
  CHECK --> STORE["Encrypted immutable result references\nUNADMITTED standing"]
  CHECK --> OUTBOX["Fenced completion outbox → append-only journal"]
  STORE --> UI
  UI --> REVIEW["Separate exact-action reviewer\npackages, recipient grants, corrections"]
  REVIEW --> DELIVERY["Reviewed evidence delivery\nphysical action remains separately gated"]
```

There are currently **107 capability definitions / 108 implementation bindings**, grouped into acquisition, spatial foundation, analysis, simulation/design, logistics, presentation and shared infrastructure. Node supplies 104 methods, including 96 operational methods. Python supplies STAC metadata normalization; Rust supplies the abstract spatial index; Julia supplies the sampled corridor model and the second covariance implementation.

An implementation is selectable only for its declared compatible capability. Covariance has actual Node and Julia implementations accepting the same immutable request, units, frame/basis and output contract. The other capabilities retain their registered implementations. Nine explicit capability-job semantic profiles are enabled; 98 semantic adapters remain unresolved and their original governed submission paths remain available. No arbitrary language, source path, image, executable, URL or plugin is accepted as a runtime selection.

The existing TypeScript supervisor and C process guardian remain in use. This work does not rewrite working logistics code into another language. C++/CUDA, GPU execution, jlrs embedding, universal Arrow byte consumption and new field/physical models retain their own qualification gates. The acceptance sequence performs CPU execution only.

## What each complete local run must exercise

| Boundary | Required direct behavior |
| --- | --- |
| Shared interface | Actual Chromium loads the built control panel, inspects the compiled catalog, stages source and computation requests, and reads protected retained results. Existing twin, embedded instruments, keyboard navigation and 375 px layout remain exercised. |
| Source/state custody | Partial observations preserve zero, null, absence, time coverage and conflicts. Exact digests, valid/known-time state, read purposes and refusal receipts pass through real PostgreSQL and encrypted S3-compatible objects. |
| Four worker languages | Real Node, Python, Rust and Julia supervisors use the existing queue and kernel IPC. The host qualification bootstrap starts separate credential-free-environment kernel processes using the existing process guardian. Each job must complete on its first attempt. |
| Capability interchange | One retained covariance request explicitly selects Node and Julia. Their scientific receipts must match exactly and match the independently calculated rational matrix. Julia implementation evidence remains retained. |
| Durable pipeline | Operator configuration and starts pass through six exact previews/confirmations in the shared control panel and compiled workflow API. One parent binds actual Rust spatial selection, Julia sampled-field projection, Node routing search and candidate checking. All four completed child attempts and source/handoff commitments are retained and read through the shared interface. Missing mapping must hold before any child dispatch. |
| Economic/operational capabilities | All five [economic scenario and record methods](GOVERNED-ECONOMIC-SCENARIOS.md) execute through signed capability submission, immutable request/source custody, a real worker and protected browser inspection. |
| Firm-specific workflow | The linked resin/mold/machine assessment runs on the same queue. The fixture demonstrates that air-expediting material leaves the production endpoint unchanged when tooling still binds. |
| Review and feedback | Separate compiled reviewer handling, four exact review kinds, recipient delivery, revocation and correction-specific acknowledgement retain their existing authorities. A delivered copy is not recalled by revocation. |
| Publication and cleanup | All sixteen job completions reach the real publisher and verified journal chain. Owned processes terminate, the fixture database and bucket are removed, and cleanup is checked before accepting the run. |
| Denials | Wrong tenant/role, mutated implementation binding, stale-generation response, unreviewed release and unsupported execution tools remain refused. Expected denials are assertions of the contract; failed or retried compute jobs are never counted as clean passes. |

Ten runs mean ten fresh fixture scopes and 160 distinct first-attempt job identities, under one unchanged committed source and compiled build. They do not mean running one cached result ten times. The runner stops on the first failed command, failed assertion, changed source/build, skipped worker or retried job. Corrected source must begin a fresh series; earlier failures remain separate evidence.

## Repeatable command

Run the frontend build with Node24 and the backend/acceptance command with the declared **Node22.23.4**. Python3.12, Rust1.99.1, Julia1.13.2, the native spatial binary, CPU-only prototype test binary, pinned Julia environments, and lockfile-installed JavaScript dependencies must already be installed locally. Install the Chromium headless shell paired with the lockfile's Playwright version using `node node_modules/playwright-core/cli.js install chromium-headless-shell` from the root. The command verifies the local runtimes and performs fresh builds and checks; missing requirements fail instead of silently skipping.

Configure the existing disposable loopback PostgreSQL/S3 fixture variables through a private environment file. Keep credentials out of Git, logs and chat. Required variable names include `CLOSURE_PRODUCT_PG_URL`, `CLOSURE_PG_URL`, `CLOSURE_E2E_S3_ENDPOINT`, the existing fixture role/object credentials, `PILOT_RUST_BIN`, `ORPHIC_COMPUTE_ENERGY_BIN` and `ORPHIC_FRONTEND_NODE` (the installed Node24 executable). Native runtimes may use their existing `PILOT_PYTHON_BIN` and `PILOT_JULIA_BIN` selectors.

From `platform/industrial-data-platform`, with Node22.23.4 selected and the private local fixture settings loaded:

```bash
npm run pilot:acceptance -- --runs 10 --output /workspace/orphic-unified-acceptance-fresh
```

Use a fresh output directory outside the checkout for every series. The default is a private directory beside the checkout, so managed runtime restarts that clear `/tmp` preserve verification records. The checkout must be clean, including byte and executable-mode checks against its unreplaced Git blobs. Output directories and historical receipts are never overwritten. The CLI records an immutable invocation, separate command-start/exit records, runtime identities, complete test summaries, build/source hashes, per-run browser receipts and a final `series.json`. An invocation or interrupted phase is not a pass. Only `qualifiedTenConsecutive: true` in a successful ten-run series closes this local acceptance criterion.

Preflight runs the root build/tests, backend types/lint/inspection/build, actual Python/Rust/Julia tests and the full backend TypeScript suite with local CPU/storage conditions enabled. The two complete-image Docker qualification tests remain separate, explicitly excluded gates; any further backend skip is rejected. Actual browser runs themselves accept no worker skips or retries. Dependency audits include development dependencies.

## Interpretation and remaining release boundary

The ten-run fixture uses actual host processes, compiled HTTP APIs and real local storage, with synthetic declarations and clearly identified protocol image stand-ins. Kernel environments carry no database/object/JWT credentials. Host filesystem and network namespaces are not container isolation; production's stricter kernel startup is unchanged. The browser uses a local bearer-preserving bridge; deployed OIDC cookie/CSRF gateway behavior remains a separate image-stack qualification.

The original-response browser observer clones the bytes from the request actually issued and pairs them to its network/frame identity. It performs no replacement fetch. Its bounded test-only capture delays response delivery, so the acceptance results are not latency, load, energy or rendering-performance benchmarks.

The functional series records responsive layout and the actual inactive/resumed twin render counters. Full-page WebGL screenshots remain a separate visual check; they are not a numerical or timing oracle. The separate browser rehearsal writes screenshots beside its fresh JSON receipt.

Successful execution does not establish source rights, empirical model validity, independent domain validation, field calibration, broker registration, asset valuation, profitability or physical dispatch authority. Results stay unadmitted. Full current immutable images, retention enforcement, correlated recovery, representative scale and hosted repository controls require their existing evidence. These are separate local/release tasks; this command does not ask for external credentials or lower build-storage safeguards.
