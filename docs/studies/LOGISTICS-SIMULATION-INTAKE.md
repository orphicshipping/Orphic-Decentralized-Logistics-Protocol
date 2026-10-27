# Logistics event simulation and shipping-source intake

Assessment and local execution: 2026-10-27. The source baseline is Orphic main `cce21ece6f62cc1d361e21f133ab2ae97b1d804c`, rather than the earlier `4ed1877` attachment baseline. This slice adds original bounded scenario computation and an independent local Salabim reference. It adds no evidence store, acquisition daemon, live terminal queue, physical dispatch or operating authority.

## Exact supplied archives

| Artifact | Bytes | SHA-256 | Observed contents |
| --- | ---: | --- | --- |
| `salabim-master.zip` | 19,532,514 | `a482ae72ec96032f5190cb1e2b70f0ca72716fc77f27f7e78777e09ed85420fe` | 167 ZIP entries, 31,253,114 expanded bytes; Salabim 26.0.6 metadata, Python engine, tests, examples and animation assets |
| `datasets-shipping-logistics-main.zip` | 16,669 | `b36329f5008bf78ab5b8b3879edcb6fe2b969e06ca1cbcfe9e73c4dbefbf1b5d` | Three regular files: README, GPL-3.0 license and `.gitignore`; **no dataset rows, data files or executable ingestion adapter** |

No path traversal entries were present. Archive metadata and selected text were read in place; no bundled setup commands, demos, data or animation code were executed. The native checks subsequently executed the exact reviewed Salabim engine through ZIP import, with generator mode and animation disabled. This was actual local library execution, not a claimed package installation or external service call.

## Salabim assessment

The supplied project declares version 26.0.6, MIT code licensing, Python ≥3.7 and no mandatory dependencies. Its default yieldless mode imports optional `greenlet`; the qualified helper explicitly uses generator mode (`yieldless=False`) and therefore needs no greenlet or animation stack for these cases.

Reviewed paths include `pyproject.toml`, README, MIT license, `salabim/__init__.py`, the `Component` scheduling/hold/request/release machinery, `Resource` claim/capacity handling, `Environment.run`, generator-mode single-clerk example, and selected process/queue/time-unit test source. The 28,152-line engine was not equally reviewed line by line, nor was its complete upstream test suite run. Package classifiers and test-file presence are not a domain qualification result.

Useful mechanisms are explicit event times and tie priorities, FIFO resource queues, capacity changes, simultaneous claims, and time-weighted resource/queue statistics. Salabim uses small floating tolerances internally for resource quantities; this qualification stays within exact integer unit counts and integer millisecond schedules. It does not qualify fractional-resource precision, stochastic distribution accuracy, animation, arbitrary callbacks, shared warm processes or live industrial systems.

The existing Orphic terminal allocation method is static mass/slot packing. Existing truck/vessel replay and telemetry methods evaluate retained trajectories and events. None supplies the single-pool service-queue scenario below, so it fills a distinct seam without duplicating those authorities.

## Implemented original Node method

`platform/industrial-data-platform/src/logistics/terminal-event-simulation.ts` exports:

- `TERMINAL_EVENT_SIMULATION_TRANSFORMATIONS`, declaring `logistics.terminal-events` / `logistics.terminal-events.v1`.
- `simulateTerminalEvents(unknown)`, accepting `logistics.terminal-events.request.v1` and returning `logistics.terminal-events.receipt.v1`.

It models one declared homogeneous service pool with FIFO nonpreemptive service. This is original Orphic code; it does not invoke or claim to be the Salabim engine.

| Boundary | Implemented behavior |
| --- | --- |
| Domain/time | Explicit UTC origin, integer elapsed milliseconds, maximum one-week horizon and per-job times |
| Population | Only supplied jobs exist in the hypothetical scenario; no unseen arrivals, extrapolated throughput or default service distributions |
| Inputs | Up to 256 jobs, 128 service units, 4,096 conceptual transitions, 512 distinct source IDs, 60 KiB canonical request |
| Ordering | Pool availability, completions, arrivals, starts; arrival time then ASCII job ID; lowest free unit |
| Missingness | Unknown capacity, availability, arrival or duration holds the **whole** scenario rather than silently excluding a capacity-consuming job |
| Conflicts | Linked conflicting source IDs remain in lineage and hold the scenario |
| Partial sources | A complete declared parameter set can project its supplied population, while retaining partial source coverage and explicit limits |
| Capacity zero | A known closed pool queues arrived jobs; it is distinct from unknown capacity |
| Horizon | Ongoing service and queue waits remain right-censored; planned completion is separate from completed service |
| Budget | Stops at an exact event prefix, retains unprocessed rows and next-event time; budget equality alone does not relabel a fully completed scenario as exhausted |
| Metrics | Hypothetical busy-unit time, available-unit time, queue area and **completed-job** mean queue wait; undefined means/utilization remain null |
| Authority | Simulated, UNADMITTED, declared references, no measurement support, physical-prediction or execution authorization |

The event list is a result artifact, not a new live queue or canonical ledger. Every supplied job retains a disposition and source references. Request fields, dense arrays, integers, timestamps, duplicate identities and exact source union are validated before projection. Exact zeros are supported; noncanonical negative-zero input is refused. No input-selected executable, import, expression, URL or provider is evaluated.

## Actual native reference and evidence

`python/terminal_event_simulation.py` is an **optional independent reference profile**, not the shared Python worker. It uses the actual uploaded Salabim `Resource` and generator `Component` scheduler. It checks version 26.0.6 and exact engine-source SHA-256. Its only dependency declaration is the separate `python/terminal-event-simulation.requirements.txt`; the shared Python environment and global lockfiles were not changed.

The reference deliberately accepts only complete known parameters with enough budget for all conceptual transitions (`1 + 3 × jobs`, or zero for an empty population). It refuses truncated-budget requests; the original Node kernel's event-prefix policy is tested independently. The Python parser rejects duplicate keys, nonfinite constants, negative zero, oversized data, unsupported fields and unresolved conflicts. The reference has no per-unit identity comparison or claim of identical internal Salabim event ordering. It compares job times/states, queue areas, busy time, means, source scope and request identity.

Fresh local results:

| Check | Result |
| --- | --- |
| Focused Node contract/model tests | Eight passed, zero failures/skips |
| Original model versus actual source-pinned Salabim Resource/Component engine | Ten scenarios passed |
| TypeScript for the new model, tests and reference runner with project-equivalent strict/library settings | Passed |
| Changed-file ESLint | Passed |
| Python helper compilation | Passed |

The ten native cases cover analytic single-gate waits, parallel servers, delayed opening, queue/service censoring, known zero capacity, zero-duration/zero-horizon service, future arrivals, partial population coverage, an empty supplied population and 256 simultaneous zero-duration jobs. The independent one-gate reference has starts `[0,10,20]`, completions `[10,20,23]`, waits `[0,10,16]`, busy time 23 ms and queue area 26 job-ms over a 30 ms horizon. The two-unit case has busy time 19 unit-ms and queue area 6 job-ms over a 12 ms horizon. The maximum zero-duration population completes in exactly 769 conceptual transitions; one fewer event stops with one service still unfinished. No random samples or external data were used.

Repeat from the industrial backend:

```bash
node --import tsx --test tests/terminal-event-simulation.test.ts
SALABIM_REFERENCE_ARCHIVE=/absolute/path/to/the/reviewed/salabim-master.zip \
  node --import tsx tests/terminal-event-native-reference.ts
```

The explicit native runner verifies the **whole archive SHA-256 before import**, launches one fresh Python process per scenario with a 15-second timeout/output cap, and prints a JSON qualification record. It is outside the default `*.test.ts` glob, so the ordinary suite gains no silent optional-runtime skip. It does not download packages or data. The observed interpreter was Python 3.12.14. The full backend type check initially encountered a concurrent Julia-profile file error outside this slice; only focused type checking was claimed here until coordinator integration.

## Shipping-source catalogue disposition

The entire shipping README was read. It contains 59 HTTP(S) link occurrences, including dataset landing pages, notebooks, route-optimization articles, videos, APIs and examples. The repository's GPL-3.0 declaration applies to its supplied material; it does not establish licensing, completeness, customer-data rights, access, schema compatibility or commercial use permission for each externally linked dataset.

These are intake candidates, not ingested sources:

| Named source in supplied catalogue | Potential firm use | Still unestablished |
| --- | --- | --- |
| Amazon Last Mile Delivery Optimization | Frozen route/stop benchmark and replay evaluation | Actual archive/version, schema, units, temporal support and data-specific terms |
| Brunel Supply Chain Logistics Problem Dataset | Capacity/network optimization study | Actual records, constraint semantics, provenance and rights |
| Supply Chain Shipment Pricing datasets | Cost/lead-time evidence and margin analysis | Record-level amounts/currencies, missingness, vintages and commercial scope |
| Olist e-commerce data | Retrospective delivery and exception analysis | Actual source bytes, timestamp interpretation and data-specific terms |
| DataCo supply-chain collections | Delay/risk evaluation | Dataset version, duplicate lineage, outcome definitions and permissions |
| Port of Los Angeles catalogue link | Terminal-throughput scenarios | Actual measured support, units, coverage, source authenticity and terms |
| UCI vehicle-routing/scheduling problems | Solver benchmark qualification | Exact instances, format/units and benchmark-versus-operational distinction |
| UPS developer/API links | Future explicitly authorized connector portfolio | No API credentials, contract, access, captures or commercial rights were supplied |

No link was fetched as data, no source was licensed/admitted, no rows were synthesized as observations, and no catalogue URL became an active runtime dependency. The dataset archive contributes an inventory for future source qualification; the new queue model operates only on retained, explicitly declared scenario parameters.

## Coordinator integration seam

Register the original Node descriptor through the existing operation allowlist, source-custody validation, `operations-rehearsal` fixtures, kernel dispatcher and retained result validation. Its receipt already contains the common exact source union and non-authority fields. Add actual retained request → queue → isolated kernel → validated result/custody proof before calling it operationally integrated. The control-panel catalog can then discover it dynamically.

Do not expose the optional Python reference by adding only a catalog row: the shared Python runtime has its own allowlist/closure boundary. A supported Python profile would additionally need a pinned installed source/dependency closure, supervisor cancellation/kill limits, fresh isolation, output validation, immutable image qualification and retained request/result integration. No catalogue, dispatcher, schema, UI, global dependency lock, commit, push or deployment was changed by this intake slice.

## Selected source identities

| Artifact/path | SHA-256 |
| --- | --- |
| Salabim `pyproject.toml` | `c5b33563ce0f507575eba344b94a0ee578bdafeab97a67b47a6343d6288fe026` |
| Salabim `salabim/LICENSE.txt` | `620e0896ac1ff640bced5fc1f1cc349856b1a98e561357527bb194e5b31e014a` |
| Salabim `salabim/__init__.py` | `afba8f2ef9665f4764643ca3b93a3c268ddec77b03d4be2998ae8ae626fdbf2c` |
| Salabim `salabim/salabim.py` | `e1ce74c5330fae3826eb6dd406a39d3d3d64bacb1e54e8d2c4dd11ef8a816272` |
| Salabim `sample models/Bank, 1 clerk_yield.py` | `1e238a76f87aac03d01bce50a28a69eee67e08df8fe83dcf2cdd0671c793f0d5` |
| Shipping catalogue README | `cf7348b680e27d13ab89bf14d90a105286a6880506138deead02a4fa4fa978e2` |
