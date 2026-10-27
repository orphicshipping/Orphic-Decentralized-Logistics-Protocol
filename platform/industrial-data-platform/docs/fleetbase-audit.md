# Fleetbase donor assessment and dispatch integration

Reviewed 2026-10-27 for Orphic's freight planning and governed operational intelligence.

## Source and license boundary

- Uploaded archive: `fleetbase-main.zip`, 3,364,481 bytes, 1,167 entries.
- SHA-256: `d4601648db6fb2a5ad01dea3379546d666df4846856df92ea90116c7805209e0`.
- `LICENSE.md` contains GNU AGPL v3; `api/composer.json` declares `AGPL-3.0-or-later`.
- No Fleetbase implementation, dependency, database migration, image, UI, or model was copied into Orphic. The new module is an original implementation of bounded dispatch screening and a field-level retained-export adapter. Licensing review is required before any future Fleetbase source reuse or deployment; this assessment does not establish an exemption for a combined derivative application.
- Fleetbase remains a possible separately operated order/driver system reached through a separately governed API adapter. It does not replace Orphic's canonical ledger, admission, identity, job queue, or execution authority.

## Inspection and evidence limits

The archive inventory and manifests were inspected. Deeper inspection covered `README.md`, `LICENSE.md`, `api/composer.json`, `api/composer.lock`, `database.mmd`, `docker-compose.yml`, `api/app/Providers/AppServiceProvider.php`, `scripts/ci/order-collection-requests.py`, `tests/k6/api-release.js`, `tests/k6/README.md`, `socket/README.md`, and `socket/server.js`. This was a targeted assessment of operational and integration paths, not equal-depth review of all 1,167 entries.

The archive is chiefly the Fleetbase deployment/application host. Its fleet business implementation is supplied by Composer packages such as `fleetbase/fleetops-api` and `fleetbase/core-api`; their dependency declarations are present, but the full installed vendor implementations are not bundled. The README's route optimization, dispatch, maintenance, proof-of-delivery and autonomy-adjacent descriptions therefore cannot be treated as reviewed implementation simply from this archive.

## Strongest useful contributions

1. **Orders, candidates and stops as distinct objects.** `database.mmd` has organization-bound orders, drivers, vehicles, payloads, ordered waypoints, service windows, service durations, required skills, and configurable activity flows. Orphic benefits most from feasibility screening and a proposal boundary before any assignment.
2. **Multi-stop completion is a workflow.** `scripts/ci/order-collection-requests.py` explicitly exercises arrive/complete actions per waypoint before completing an order. A top-level order flag cannot substitute for evidence of each handoff. The current integration deliberately does not import provider completion flags as admitted execution evidence.
3. **Real-time subscriptions require scope.** `socket/README.md` describes identity-bound authorization per subscription, no client publishing in enforcement mode, signed private publication, expiry handling, and authorization caching bounded by token lifetime. These are useful requirements for a future streaming adapter; Orphic's current authenticated polling boundary is retained.
4. **Performance must include tenant interference.** `tests/k6/api-release.js` has distinct throughput and noisy-neighbor phases and requires both that the abusive tenant is throttled and that bystanders remain unaffected. This is stronger evidence than a benchmark that only reports maximum requests per second. Its reported performance is not evidence of Orphic throughput.
5. **Operational diagnosis can expose transaction ambiguity.** The opt-in transaction tripwire in `AppServiceProvider.php` observes disagreement between a framework transaction counter and the database connection. It is useful as a diagnostic idea; it neither repairs transactions nor applies directly to Orphic's PostgreSQL control plane.

## Implemented vertical slice

`src/logistics/fleet-dispatch.ts` exports:

- `assessFleetDispatch(FleetDispatchRequest): FleetDispatchReceipt`.
- `adaptFleetbaseOrder(record, waypoints, binding)` for retained `fleetbase_orders` and `fleetbase_waypoints` export records.
- `adaptFleetbaseVehicle(record, binding, stopCount)` for retained `fleetbase_vehicles` export records.

The assessment checks remaining mass and volume, declared candidate capabilities, explicit availability, fresh telemetry, an externally supplied driver-duty budget explicitly effective at the request’s `asOf`, interval travel estimates, per-stop service-start windows, waiting and service duration. It considers the supplied upper travel bounds and refuses to rank a candidate if any required evidence is unknown or stale. Proven infeasibility takes precedence over incomplete evidence. Only fully supported feasible candidates are ranked, by worst-case completion time and deterministic identity tie-break. All elapsed time from `asOf` through worst-case completion consumes the duty budget, including waiting for a future availability time. Upstream processing must attest the budget at `asOf`; an older telemetry timestamp is not used as its effective time. The screen does not establish the budget’s evidential validity. This is an independent-candidate screen for a single order; it does not solve fleet-wide vehicle routing or reserve any resources.

Inputs are tenant-bound and carry the exact union of source observation references. Duplicate identities, extra authority fields, mismatched tenants, malformed or future telemetry times, nonfinite numbers, inverted windows, invalid intervals and configured bounds are rejected. Outputs carry canonical input/content digests, all source lineage, per-candidate reasons and missing fields, `UNADMITTED`, `authoritative: false`, `executionAuthorized: false` and `humanApprovalRequired: true`. Source linkage is explicitly `DECLARED_REFERENCES` and `measurementSupportEstablished: false`; retained references are not independent proof that the measurements support the declared inputs.

The export adapters bind `company_uuid` to an operator-configured Orphic tenant, bind each waypoint to the order's `payload_uuid`, sort explicit waypoint `order`, convert the documented `service_time` seconds to minutes, and translate supported skill declarations. `uuid` supplies identity; numeric internal database IDs do not become public identity. The order intake reports absent requirements, windows, ordering or service duration rather than manufacturing a default. Explicit UTC timestamps are required; timezone-free database `DATETIME` exports must first be converted by a configured, evidenced timezone rule. The binding's source references must cover the retained order, waypoints and any normalized demand facts.

`payload_capacity`, `cargo_volume` and related vehicle columns are nominal specifications with unit/context questions; they are not evidence of remaining capacity. `online` and `updated_at` are not proof of dispatch availability or fresh location. The vehicle adapter preserves these as unknown and does not calculate an ETA. Capability declarations remain provider claims requiring operational qualification; they do not establish driver licensing, maintenance, legal route access or safety. Unknown price and margin remain outside the calculation rather than becoming zero.

Tests cover independent expected interval schedules, waiting/service duty accounting, conservative window and capacity rejection, deterministic ranking, stale/partial evidence, missing middle-leg propagation, explicit zeros, tenant/lineage/authority rejection, digest changes, export mapping, payload/company binding, and timestamp refusal.

## Not integrated and remaining deployment work

- No live Fleetbase endpoint, credentials, webhook receiver, status mutation, dispatch call, socket server, MySQL database or second job authority was added.
- The provided Compose defaults use mutable `latest` service tags, a Redis 4 tag, externally exposed MySQL with an empty-password allowance, and sockets with authentication off unless configured. Those are development defaults, not suitable Orphic production defaults, and were not copied.
- The adapter supports the documented database/export shapes; it does not claim every release's REST resource envelope is identical. Live API contract tests against an explicitly licensed, pinned Fleetbase deployment remain necessary before connecting it.
- Imported provider observations must first pass Orphic's existing retention/admission path. A recommendation must proceed through the existing exact-action review and execution controls; this module grants neither admission nor execution permission.
- Multi-order optimization, signed telematics intake, jurisdiction-specific hours-of-service, route legality, equipment inspections, reservation conflicts, and verified proof of delivery need separate implementations and operational evidence.

Production remains NO-GO until the existing release and commercial gates are satisfied.
