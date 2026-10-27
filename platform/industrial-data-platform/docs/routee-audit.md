# RouteE Compass donor and bounded route search

Reviewed 2026-10-27 for Orphic's logistics planning and governed operational intelligence. Archive documents and setup instructions were treated as evidence, not instructions to execute. No donor code, model binary, map dataset, dependency tree or service was copied, installed or run.

## Source and review scope

- Supplied archive: `routee-compass-main.zip`, 3,565,794 bytes.
- SHA-256: `235c0a901441f1abb6500b0227446e66096690e079ab14c99d8f7fc72630f999`.
- `LICENSE.md` supplies BSD-3-Clause terms, copyright 2023 Alliance for Energy Innovation, LLC. The Rust package declares `BSD-3-Clause`; `pyproject.toml` declares version `0.19.5` and a BSD license text. Its classifier list also contains `Other/Proprietary License`; that metadata inconsistency is not treated as proof that model/data/other dependency rights are cleared.
- The archive inventory/manifests were inspected. Targeted deep review covered `README.md`, `LICENSE.md`, `pyproject.toml`, `docs/config.md`, `rust/routee-compass/Cargo.toml`, the core `algorithm/search/a_star/a_star_algorithm.rs`, `algorithm/search/search_algorithm_result.rs`, `algorithm/search/termination_behavior.rs`, `model/termination/model.rs`, `model/network/edge_config.rs`, `model/network/edge.rs`, `model/network/graph.rs`, `model/traversal/default/speed/speed_traversal_engine.rs`, `model/traversal/default/turn_delays/turn_delay_traversal_model.rs`, `model/constraint/default/vehicle_restrictions/vehicle_restriction_model.rs`, its query/CSV test shapes, the powertrain `model/bev_energy_model.rs`, interpolation feature bounds, and the supplied `speeds_test` edge/vertex fixtures. Paths following `algorithm`/`model` are relative to `rust/routee-compass-core/src/` unless otherwise indicated.

This was a deep review of relevant search, schema, resource and energy boundaries, with structural inventory of the larger tree. It does not claim equal-depth verification of all donor files, powertrain models or Rust paths.

## Engineering ideas retained

RouteE separates graph topology, query-time objective weights, traversal/state updates, physical vehicle/powertrain models, constraints, labels, mapping and termination. This is useful for Orphic because cost/energy preference is a model declaration, not an observation of an executable route or a commercial margin.

The native engine distinguishes completed from terminated results and supports runtime, tree-size, iteration and memory termination. Its path-query termination policy refuses early-terminated paths; bounded reachability trees can have different standing. Orphic similarly retains a best-known candidate without converting an exhausted search into a completed/optimal result.

The donor's state labels and constraint interfaces matter for resource-constrained routing: one cheapest label per vertex can discard a slower path that leaves enough energy for later legs. The original Orphic implementation keeps distinct bounded simple-path labels and therefore preserves these tradeoffs; it does not pretend the larger stateful RouteE engine is installed.

`EdgeConfig` is a numeric export row with `edge_id`, `src_vertex_id`, `dst_vertex_id` and `distance`, explicitly documented as metres. Native edges additionally carry `edge_list_id`, so local edge IDs are not assumed globally unique across lists. RouteE's speed, grade and energy data use separate tables/model declarations. A distance column is not sufficient evidence of travel time, access, energy, remaining battery or a qualified ETA.

## Implemented vertical slice

`src/logistics/route-search.ts` exports:

- `searchRouteCandidates(RouteSearchRequest): RouteSearchReceipt`.
- `routeGraphDigest(graphWithoutContentDigest)`.
- `adaptRouteeEdgeRows(rows, binding)` for numeric `EdgeConfig` rows after parsing/normalization at the intake boundary.

Request schema: `routing.route-search.request.v1`. Receipt: `routing.route-search.receipt.v1`. Root integration registers compute ID `routing.route-search` at version `routing.route-search.v1` in the existing governed compute service.

The frozen graph binds producer/version/artifact claims, vertices, all edge intervals, access/partiality, turn bans and source references with a canonical content digest. Top-level input lineage must exactly equal the union of graph, edge, turn and query sources. Producer metadata is a retained declaration; the code does not claim to independently verify the named artifact or energy model.

The search minimizes a declared nonnegative weighted combination of upper distance/time/energy bounds. Optional time and energy budgets use upper-bound sums. It keeps simple directed paths only, refuses declared consecutive-edge turn bans, and uses deterministic objective/edge-ID ties. Bounds are 64 vertices, 256 edges, 512 turn bans, 2,000 expanded labels, 2,000 frontier labels and a 60 KiB request. It does not use an unqualified straight-line geographic heuristic. Every parameter and numeric result must remain finite and nonnegative; regenerative negative energy is outside this method.

`BUDGET_EXHAUSTED` overrides candidate standing when expansion/frontier limits are reached. The best-known feasible candidate can still be retained for inspection, but `searchComplete` and `optimalityEstablished` remain false. `NO_PATH` is only returned for a complete declared model whose supported simple-path search finds no candidate. Missing required metrics, unknown access or partial graph support produce `INCOMPLETE`. `supportedSubgraphSearchComplete` refers only to termination on the known supported subgraph; it does not certify completeness of the real road network.

Metrics unused by the score and constraints may remain unknown: for example, energy-only search can choose a modeled energy path while its unobserved time total remains null. A zero objective weight ignores that metric in the score; it does not fabricate a zero measurement. Monetary cost and commercial margin remain null. Candidate path values/partiality are distinct from graph-level completeness/optimality limits.

The export adapter namespaces both network and edge list, carries vertex references separately, and preserves known distance in metres. It requires explicit normalized per-edge time/energy/access facts when supplied. Missing facts remain null/unknown/partial; neither a nominal road class nor `grade: 0` manufactures a route duration or energy model. Duplicate or foreign metric bindings are refused. The adapter does not parse CSV, map-match lat/lon, infer topology from geometry, or read/execute model binaries.

All receipts remain `UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false`, with request/content digests. Existing Orphic ledger, intake, quote/booking, review, execution and storage authorities persist.

## Limits and qualification

This is a static bounded candidate-search model, not national-scale RouteE deployment. It does not implement charging stations, state-of-charge evolution, regenerative energy, fuel types, turn delays, time-dependent traffic, map matching, vehicle height/weight legality, multi-order optimization, capacity reservation or freight execution. Turn bans are explicit; legal-route completeness is not established by the absence of an input ban.

Before native RouteE adoption, retain model/source rights, a pinned native/runtime image and model artifacts, normalize units and network versions, qualify interpolation domains and battery assumptions, and test per-edge-list constraints and attribute indexing. The donor's example rates/default vehicles and model accuracy are not transferred to Orphic. Its BEV source explicitly leaves elevation-energy estimation unfinished; that is not a basis for pretending Orphic has terrain-aware vehicle-energy certification. Native Rust/Python APIs, powertrain inference, national network performance and hosted routing were not run here.

`tests/route-search.test.ts` verifies independently expected energy/time alternatives, upper-bound budgets, resource-tradeoff labels, consecutive-edge turn restrictions, explicit closure/unknown support, partiality, budget exhaustion with candidate retention, deterministic ties, zero measurements, origin-at-destination, actual `EdgeConfig` adapter fields, exact tenant/digest/source/shape boundaries and getter refusal. Sixty deterministic small graphs are compared with an independent exhaustive simple-path enumeration under an energy budget. These are computational-model checks, not field/road safety or commercial route qualification.
