# Vehicle routing source intake and bounded local implementation

Assessment date: 2026-10-27. Repository baseline reviewed: `cce21ece6f62cc1d361e21f133ab2ae97b1d804c`. This study concerns the three uploaded routing archives, not a claim that every prior donor system is integrated or qualified.

Orphic now has an original, bounded multi-vehicle routing search and independent candidate checker in `platform/industrial-data-platform/src/logistics/vehicle-routing.ts`. It uses declared directed duration matrices and evidence references, keeps unknown inputs absent, and separates a supported candidate from complete-model infeasibility and exhausted computation. It does not confer physical dispatch, evidence admission or commercial execution authority.

## Retained source identities and review scope

Archive filenames do not establish an upstream commit. The byte hashes below identify the actual reviewed uploads. Selected algorithm, model, binding, build, license and test paths received source review; this is not equal-depth verification of every archive entry.

| Upload | Bytes | Entries | SHA-256 | License in upload |
| --- | ---: | ---: | --- | --- |
| `vroom-master.zip` | 313,610 | 231 | `b8ef4e494a4fafd67148a7344ac0a7086df6a81e2764dd0844728ad78e9e4f06` | BSD-2-Clause |
| `PyVRP-main.zip` | 871,027 | 365 | `ef2c4391e3c4db724b0d72b367c27043846304603c11b4a3f7e8e35a5a0741b0` | MIT |
| `node-or-tools-master.zip` | 483,587 | 46 | `46f14241735d186530c77b828f4d7ab611836af39756c118ec59149526d5a6dc` | MIT |

No upstream implementation was copied into the application, no legacy installer was executed, and archive documentation was treated as source material rather than authority to run commands. A separate disposable PyVRP source build is described below. Existing copyright and license obligations still apply if upstream source is distributed in a future worker image.

Selected independently addressable source hashes, relative to each archive's top directory:

| Archive | Path | SHA-256 |
| --- | --- | --- |
| VROOM | `LICENSE` | `60cc4d664a302189a467fa9ae086d97c1f0278f382c3a4e01e8dd9122e221960` |
| VROOM | `docs/API.md` | `5b497aadf82f7514346d27b8d9e6763d5d6d4ceb674779ef3fd359e78a428ec4` |
| VROOM | `src/utils/input_parser.cpp` | `e47a425e0c5946da7397259e16e44302db9692a3539e985bcc0a9ecf859e9b75` |
| VROOM | `src/structures/vroom/solution/solution.h` | `fe5bb4c869c88acab755f60aaedf9fcb9ee78770558e211cb08c2396258b18e3` |
| VROOM | `src/problems/vrptw/vrptw.cpp` | `34b28f877f95c84ed780ffb50c945b1343f164cd41da0b71373a67c547c011f7` |
| PyVRP | `LICENSE.md` | `d9484b4905b1479240a99cdbe96b4f34d9a2c17347000d961819f8b177f3365b` |
| PyVRP | `pyvrp/Model.py` | `f0827a03c8f4a8e81fe4b266238000ecccbee8befb35d37ce7c4ce23572b037f` |
| PyVRP | `pyvrp/cpp/Route.cpp` | `176b5984ca4681f51969a8724cdfb5ab972c97a51e70e1eced23b3c07d63a03b` |
| PyVRP | `pyvrp/cpp/CostEvaluator.cpp` | `9d0b7e644ece3243f41127efb38bb72ef815756f65a4e8f7ce4dfc4df7896fc6` |
| PyVRP | `pyvrp/cpp/VehicleType.cpp` | `c0deee6a9f7c7224b6b609bfb0ebca58511ff2e4f7bc2f9eb4ba34ecd05d6f29` |
| PyVRP | `tests/test_Model.py` | `aac19781c7489d85382e3c43a0f8aa882ada6d51b7d11fbe6921bc2f597cb5ba` |
| PyVRP | `tests/test_Result.py` | `799957b0fa7674d1a396918dbec37a4ffc800a6bb1d459ec02c8b0d55c3dc405` |
| node-or-tools | `LICENSE` | `8dc0350bdecdbb00f422f2c396e84daa2d5142024a9b23aba66e4ff974476cf7` |
| node-or-tools | `src/vrp_worker.h` | `c747e760dc1c64990f25583624c4375fc5b8705622b97733becd4227d278576d` |
| node-or-tools | `src/vrp_params.h` | `2b507e641814763b5fedc0f898ca1f4f0b04f66f2bebc517e9be935cc8d3000c` |
| node-or-tools | `test/vrp.js` | `b106ee2959d90a89a13e50241e6b4c7d54fbb443ab5dff97e14ec1b6e2635d89` |

## Existing application responsibilities

| Existing module | Scope | Distinct addition here |
| --- | --- | --- |
| `src/logistics/route-search.ts` | Bounded directed path search with interval metrics, access/turn constraints and explicit graph/search limits | Assign multiple jobs to multiple vehicles and order stops while checking load and service schedules |
| `src/logistics/fleet-dispatch.ts` | Feasibility of candidate vehicles for one already ordered shipment workflow, including freshness and duty constraints | Independent checking of arbitrary multi-route proposals; small multi-vehicle ordering search |
| `src/logistics/cooperative-fleet.ts` | Greedy task assignment and separation screening | Exhaustive search over a smaller explicit static model, with a finite exploration budget |
| Ledger, intake, compute, review and execution services | Evidence admission and governed effects | Keep using those authorities; routing receipts remain unadmitted and non-executable |

The new routine does not supersede the richer freshness/duty checks in fleet dispatch. A feasible static route still needs the existing operational checks, evidence admission and exact-action approval before it can support an executable workflow.

## Donor mechanisms that matter

### VROOM

The archive implements constrained vehicle routing with explicit custom duration/cost matrices, jobs, shipments, capacities, skills, time windows and vehicle start/end locations. Its useful separation is between a proposed solution and visible unassigned jobs/violations. A returned solution is not proof that every job was served or that the objective is globally optimal.

Several source defaults require an Orphic boundary: absent setup/service becomes zero, and absent windows become unrestricted. These defaults must not turn unknown observations into known zero work or unlimited access. Windows constrain **service start**, rather than completion; waiting and service still affect final return feasibility. Relative versus absolute time needs a declared origin and units.

If custom matrices are absent, the input path can call a routing engine's table endpoint. That is unsuitable for a local method that promises no external routing calls. A future VROOM provider must require complete supplied matrices and compile routing support out where appropriate (`USE_ROUTING=false`), with no fallback to a remote engine.

The upload uses C++20 and references missing cxxopts, polylineencoder and rapidjson header submodules. GLPK-based solution validation is conditional on the installed build headers. This intake did not compile or execute VROOM, and does not mark that optional validation as qualified.

### PyVRP

The uploaded source identifies itself as **1.0.0a0**, requires Python 3.12 or later and C++20, and uses iterated local search with native local-search and perturbation kernels. It should produce **proposals**, not global optimality claims. Its `Result.cost()` returns infinity for an infeasible best candidate; a JSON adapter must preserve an unavailable objective explicitly and distinguish that outcome from a proof that the problem is infeasible.

The model supports shipments, load dimensions, reload depots and penalties. However, omitted edges become a large sentinel (`MAX_VALUE`); a repeated edge overwrites the previous value; a vehicle can default to depot zero; service duration defaults to zero and windows to a very large upper bound. Orphic must require explicit matrix support, depots, units, loads and time bounds rather than inherit those as facts. `MaxIterations` is stateful, so each request needs a new stopping criterion.

Dependency ranges in the upload are not a pinned runtime closure. The instance submodule is absent, and the complete upstream integration/benchmark suite has not been run. A successful small native conformance run cannot qualify every upstream capability or an immutable production worker.

### node-or-tools

The package declares version 1.1.1 and wraps an older OR-Tools native addon through NAN. Its installation path can download ABI-specific prebuilts or build legacy dependencies: OR-Tools 6.0, protobuf 3.0.0, gflags 2.1.2, sparsehash 2.0.2 and Mason 0.19 appear in the source. No compatibility with the current Node ABI follows from the archive alone.

The binding converts JavaScript numbers to signed 32-bit integers. Fractions, out-of-range values and unit conversion therefore need explicit rejection before native execution. The worker fixes start cumulative time to zero, uses homogeneous capacities, and enforces same-vehicle and pickup-before-delivery constraints. Those restrictions need to be declared rather than generalized into a universal fleet planner.

The worker maps unsuccessful solver statuses to a generic failure, obscuring timeout versus infeasibility. One test compares `numVehiclesUsed <= numVehiclesUsed`; that assertion does not check its advertised fleet bound. This intake did not install or execute the legacy addon.

## Implemented original Orphic contract

`evaluateVehicleRouting(input)` accepts the closed `routing.vehicle-routing.request.v1` shape and produces a content-addressed `routing.vehicle-routing.receipt.v1`. `VEHICLE_ROUTING_TRANSFORMATIONS` exports the versioned `routing.vehicle-routing` descriptor for later integration through the existing compute registry. Shared registry, dispatcher, UI and dependency files were deliberately left to the coordinating implementation.

The request requires explicit tenant/operation identity, input observation references, UTC origin, integer **seconds**, **grams** and **cm³**, service-start-inclusive windows, start/end depots, directed interval durations, open/closed/unknown access, source partiality/conflicts and finite search budget. Every source-bearing component contributes to the exact input-reference union. References establish declared lineage, not admission or measurement support.

Unknown capacity, load changes, durations, windows, services, capabilities and departure/return bounds are represented by `null`. They do not become zero or infinity. An unknown middle leg leaves downstream timestamps absent while preserving earlier supported schedule points and independently known load dimensions. Explicit closed arcs are infeasible. Partial coverage, conflicts and unknown matrix/model support prevent whole-model promotion even if a subset route has a numerically supported schedule.

Two actions share the same model:

- `VERIFY` independently recomputes an external or internally produced candidate's ordered routes, all assigned/unassigned job declarations, loads, capability requirements, waiting, service and return. It does not trust a supplied cost, feasibility flag or solver optimality statement. A candidate producer name/version/digest is metadata, not evidence that the named provider executed.
- `SEARCH` exhaustively enumerates ordered partitions across the declared vehicles within the node budget, retaining the best fully supported candidate. Its objective is worst-case travel seconds, then used-vehicle count, then deterministic route identity. A complete exhaustive search can establish optimality only for this declared static integer model.

Pickup and delivery must be on the same vehicle in strict route order, even when both occur at the same timestamp. Signed load changes must match within each declared shipment. Capacity and nonnegative load are checked after every stop. Empty routes mean no modeled vehicle activity; they do not imply a measured zero-duration relocation between different depots.

Search never prunes a prefix merely because its immediate depot-return arc is missing, closed or too long. Supplied matrices need not satisfy a triangle inequality, and a later job can restore a supported feasible return. Prefix pruning only uses already incurred hard violations or missing support.

| Result | Meaning |
| --- | --- |
| `CANDIDATE_FEASIBLE` | All declared jobs have a supported, feasible assignment under the complete declared static model |
| `CANDIDATE_INFEASIBLE` | Candidate recomputation found an explicit violation; unrelated missing support remains visible |
| `INCOMPLETE` | Missing/partial/conflicting support or unassigned work prevents a complete feasibility claim |
| `NO_FEASIBLE_SOLUTION` | Search exhausted the complete supported model without a feasible all-job assignment |
| `BUDGET_EXHAUSTED` | Search reached its node limit; any incumbent is retained without optimality or infeasibility proof |

Every receipt preserves `measurementSupportEstablished: false`, `standing: "UNADMITTED"`, `authoritative: false` and `executionAuthorized: false`. Monetary cost and commercial margin remain absent. No routing, map, booking, vehicle or dispatch service is called.

Bounds are explicit: search ≤8 jobs/4 vehicles; verification ≤32 jobs/8 vehicles; matrix ≤16 locations; exploration ≤50,000 nodes; canonical request ≤60 KiB. Closed field sets, bounded dense arrays, plain enumerable data, canonical UTC dates, exact safe integers and acyclic JSON prevent ambiguous or hidden request semantics.

Time-dependent traffic, driver breaks and legal duty rules, split loads, reloads, charging, multiple windows, chance constraints and reservations are outside this version. Interval bounds are propagated conservatively without asserting a probability distribution or independence. Local model feasibility is not field safety, customer commitment or a guarantee of an optimal live route.

## Local verification

The focused suite has **12 passing tests, no failures and no skips**. It covers a known asymmetric optimum with service and return, multi-vehicle capacity splitting, independent proposal recomputation, strict shipment ordering, missing observations, interval/waiting constraints, unassigned/duplicate conservation, exhausted computation versus infeasibility, partial/conflicting evidence, nonmetric-prefix pruning, unused vehicles, exact units/lineage and malformed input boundaries. Source and test ESLint pass. A focused TypeScript compile of the owned module/test also passes.

A maximum-profile smoke run with 8 jobs, 4 vehicles and a 50,000-node limit stopped at exactly 50,000 nodes with `BUDGET_EXHAUSTED`, retained an incumbent and did not claim optimality. Elapsed time was approximately 500 ms on this host; that observation is not a workload SLA. The local Node version was 24.19.0; this is not qualification of the repository's separate Node 22 image target.

```bash
cd platform/industrial-data-platform
node --import tsx --test tests/vehicle-routing.test.ts
node_modules/.bin/eslint src/logistics/vehicle-routing.ts tests/vehicle-routing.test.ts
node_modules/.bin/tsc --noEmit --incremental false --target ES2017 --module esnext --moduleResolution bundler --esModuleInterop --skipLibCheck --lib dom,esnext --types node src/logistics/vehicle-routing.ts tests/vehicle-routing.test.ts
```

These focused checks do not establish a green whole-repository build, registered terminal/API availability or immutable worker qualification. The coordinating implementation owns those next integration checks.

## Native PyVRP qualification boundary

The **exact uploaded PyVRP 1.0.0a0 source was compiled and executed locally** in disposable `/tmp` storage, rather than installed into the application Python environment. Python was 3.12.14 and the compiler was Debian g++ 14.2.0-19. Meson release mode built both C++20 Python extensions, including the native search extension. This was a real native run; it was not the TypeScript solver presented as PyVRP.

Extraction rejected absolute paths, parent traversal, backslash paths and symlinks. The read/reviewed Meson build was invoked directly, without the donor wrapper's cleanup step. spdlog 1.17.0 was resolved through its hash-checked wrap: source SHA-256 `d8862955c6d74e5846b3f580b1605d2428b11d97a410d86e2fb13e857cd3a744`, patch SHA-256 `295bcca990facdca84256b60aaa86ba2e2320895cad30bee997d7a463a30b40c`. Installed pybind11 3.0.0 satisfied that dependency without using its fallback source.

The native fixture used seed 1, a **new `MaxIterations(20)` per solve**, one depot, three required clients with one-second services, zero initial load and one-unit pickups, two load dimensions, explicit zero departure/latest-start, and return/service-start bounds of 100 seconds. Its complete directed matrix was:

```text
        depot a  b  c
depot      0  1 10 10
a         10  0  1 10
b         10 10  0  1
c          1 10 10  0
```

Coordinates were synthetic index positions, not geodetic measurements. The native `distance` field held a synthetic objective score equal numerically to the supplied duration; it did not represent measured metres or monetary cost. Four native checks passed: feasible `a → b → c` with objective 4 and duration 7; repeatability at the same seed; an infeasible best candidate at capacity 2; and an infeasible best candidate when the first client's deadline was zero. The latter two assertions concern returned candidates, not ILS proofs of global infeasibility.

The actual native proposal was then normalized into the Orphic `VERIFY` request and independently recomputed. That fifth pipeline check returned `CANDIDATE_FEASIBLE`, travel 4 seconds, completion interval `[7,7]`, `optimalityEstablished: false` and `executionAuthorized: false`. The receipt's canonical content digest was `sha256:7990cb2b31495fdf609f4de37c35d7ec86c5bd748e0f91f127d9094761e8276d`.

| Local artifact | SHA-256 |
| --- | --- |
| Resolved pip report | `e6c546afa86581952e98055f14b408abf48dc8da830b6a53c08a42ce33209318` |
| Native build log | `4acff65575af43fc2ae5797859b8205f40937dba511a23b533fa6f2237857581` |
| Native conformance harness | `ced4566065e86377c79a31db701a6930ea3dec417c31c01cd01352bef2558b0f` |
| Native four-check report | `91f3067eaa611b61ac8168e4484583ebd20ecd4b74d5f6cf4f395c694c52a00a` |
| Normalized proposal request | `4c245d09df379dca22d6c969f47f419a6d799363f587a544331711db0ca0467c` |
| Orphic receipt JSON bytes | `b665329a9a027b14c58b418e44a00e9e76d9f466df0b402282d261824ed034b7` |
| `_pyvrp.cpython-312-x86_64-linux-gnu.so` | `fa5bd07fa38078c45201dd1f1287913eadec01a81acce5637cb60cb5cf758848` |
| `_search.cpython-312-x86_64-linux-gnu.so` | `e42fda39eeb0a87b69ab46f09567c3cff1e36d4b25020a63bc1bb2a4db119295` |

Scratch paths are `/tmp/orphic-pyvrp-{build-deps.json,native-build.log,native-conformance.py,native-conformance.json,native-candidate.json,native-verifier-receipt.json}` and source root `/tmp/orphic-pyvrp-source-routing-intake`. They are ephemeral engineering artifacts, not durable ledger admission or a promised future download. The table records this local build's identities, not a guarantee that rebuilds on another path/toolchain produce bit-identical ELF binaries.

The resolved Python closure used for this experiment is recorded explicitly below. SHA-256 identifies each downloaded distribution selected by pip, including transitives; this table is evidence for this build, not an installed product dependency lock.

| Distribution | Version | Distribution SHA-256 |
| --- | --- | --- |
| numpy | 2.5.4 | `fbde6962867ee75b48b0ee29b2b9372ec5d617799dbaf38e82dc0596f2f7738a` |
| matplotlib | 3.11.2 | `df4f7784aca81a94f254c0a2767d592ee25f407e488f5fa7203e51093fb6ca27` |
| vrplib | 2.2.0 | `5bed28c4ff8cfaf99da7af3081e5627bc4108f0056abc25be0285d0a8b9ad104` |
| tqdm | 4.70.1 | `c293e525e6fef9c20e8728fd4612df02a0aa31bb5fe91ecd93e123b1b7bffa73` |
| meson | 1.12.1 | `930bc7542cbd9f57009e182fd014eba48cf1a0180a7b9006d2d32d8f168d8b02` |
| ninja | 1.13.2 | `65a24341b5ac09fcadcc37082660be40a94174e51a937fabf6e2cae26225fa2c` |
| docblock | 0.1.8 | `210c8054b2e8e52ed66e81dcb1a4f9808d02a536237477e02a0eeea83f80d79d` |
| pybind11 | 3.0.0 | `7c5cac504da5a701b5163f0e6a7ba736c713a096a5378383c5b4b064b753f607` |
| poetry-core | 2.5.0 | `98ee465b66f7e14bb9fbe68fb5e00d0cff184f036993ec94610ae4b5612f3add` |
| contourpy | 1.4.0 | `875f42444c9cf48d56f724f2637e60d0f73b3b12c9041e1484580a233edf9591` |
| cycler | 0.12.1 | `85cef7cff222d8644161529808465972e51340599459b8ac3ccbac5a854e0d30` |
| fonttools | 4.68.0 | `3edce69ecdefa73ab1041901ca22eefed6ebb93a77bc77e889d940479f25bf7d` |
| kiwisolver | 1.5.1 | `34633ecf50d16187ab8e5528b7a2530f2feb4e23f300db4672538b51cfc5cd38` |
| packaging | 26.3 | `d7193f7c8e4e93f444fde0262bf90af30e16fa0ad0ad44cb553c87339b23cd1c` |
| pillow | 13.0.0 | `42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca` |
| pyparsing | 3.3.3 | `ece8c00a69cf01b45d0b1dedabb469c90d8caf996d4fda40f147627a122849a4` |
| python-dateutil | 3.0.0 | `3c79630202e4152c6add678446984236efe4f57e84d8e892aab0637bab82e9fd` |
| six | 1.17.0 | `4721f391ed90541fddacab5acf947aa0d3dc7d27b2e1e8eda2be8970586c3274` |
| tzdata | 2026.5 | `b683bd1b6659ddcd810ff02ad09ba821d4bf1065072805063eb35c49617905ac` |

The controlled build commands, after safe extraction and installation of that isolated closure, were:

```bash
PATH=/tmp/orphic-pyvrp-venv-routing-intake/bin:$PATH meson setup /tmp/orphic-pyvrp-build-routing-intake /tmp/orphic-pyvrp-source-routing-intake --buildtype release -Dpython.platlibdir=/tmp/orphic-pyvrp-source-routing-intake -Dstrip=true
PATH=/tmp/orphic-pyvrp-venv-routing-intake/bin:$PATH meson compile -C /tmp/orphic-pyvrp-build-routing-intake -j 2
PATH=/tmp/orphic-pyvrp-venv-routing-intake/bin:$PATH meson install -C /tmp/orphic-pyvrp-build-routing-intake --skip-subprojects
PYTHONPATH=/tmp/orphic-pyvrp-source-routing-intake MPLBACKEND=Agg /tmp/orphic-pyvrp-venv-routing-intake/bin/python /tmp/orphic-pyvrp-native-conformance.py
```

This experiment does not make PyVRP the implementation behind `evaluateVehicleRouting`, which remains an original local TypeScript method. It proves exact-source native buildability and the tested small proposal-to-verifier boundary on this host. There is no registered native PyVRP product provider, packaged native routing worker, all-upstream-suite qualification or field deployment claim in this change.

For a production native proposal provider, retain its source/archive identity and all resolved build/runtime hashes; build a separate immutable Python worker closure; normalize only supported request semantics; require explicit duration matrices with no remote fallback; bound iterations, memory and wall time; and pass proposals back through the independent Orphic checker. Register it through the existing allowlisted compute/review paths and retain inputs, seed, budget, native result and recomputation receipt. Larger workloads need representative benchmarks and recovery/replay checks; this small exact solver is an oracle and operational checking boundary, not an unbounded production optimizer.
