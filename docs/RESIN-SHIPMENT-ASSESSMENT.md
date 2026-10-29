# Resin shipment constraints and adjustment assessment

28 October 2026. The bounded Node method `logistics.resin-shipment-assessment@logistics.resin-shipment-assessment.v1` is implemented in the shared catalog, dispatcher and rehearsal portfolio. It evaluates declared shipment/scenario evidence through the existing governed compute path. It is an advisory assessment, not a continuously connected control tower or an equipment/booking integration.

The subsequent [coupled molding-readiness method](COUPLED-MOLDING-OPERATING-MODEL.md) reuses this calculation to compare material availability with mold arrival, machine installation, setup and process qualification at one customer site. Its new evidence does not relabel this original increment's source baseline or qualify real equipment/production actions.

## What works in this increment

| Requested function | Implemented behavior | Remaining operational work |
| --- | --- | --- |
| Constraint and bottleneck detection | Assess supplied port congestion, rail dwell, vessel reliability, lane capacity, documentation/customs, handling-window and grade-availability signals. Retain scope IDs, observation/receipt times, freshness, validity, partiality, conflicts and per-scenario coverage. Identify current declared constraints and unresolved support. | Installed customer/source adapters and recurring monitoring/reassessment are not added. No measured congestion, grade availability or calibrated likelihood is inferred from a label. |
| Forward modeling | Apply explicit additional sequential-stage delay ranges to each supplied baseline arrival window. Compare the conditional window with the client's process deadline, stock-cover date and applicable handling deadline; expose cost deltas and missing inputs. | The stage model and scope are declared by the caller. This method does not estimate demand, material moisture, inventory consumption, source accuracy or calibrated risk probabilities. |
| Proactive adjustment | Compare keep-plan, critical-lot expedite, gateway reroute, booking reschedule and explicitly approved alternative-material scenarios. Rank supported critical-lot review options by latest arrival, then ID. | Transport providers, feasible routes, quotations and exact customer material approvals must be supplied and verified by their relevant processes. This is a bounded comparison, not a route search, grade-equivalence model or cost optimizer. |
| Shared execution trail | Use the existing authenticated intake, immutable request/source references, job idempotency, tenant-bound worker, supervisor recomputation, encrypted result, read receipts and completion outbox. The existing workbench lists the method and stages its compute request. | A completed calculation/outbox record is distinct from customer notification, carrier acceptance or physical execution. No provider booking, customer-message sender, material release or equipment-action adapter is installed. |

This method is a capability implementation in the logistics bundle. Its generic `capability-job.v1` semantic adapter remains unresolved; it uses the existing governed operational submission profile. No second scheduler, inventory ledger, approval service or storage authority is introduced. At this increment's original verification baseline, source had **101 capability definitions / 102 implementation bindings**, including **98 Node methods / 90 operational methods**, four enabled capability-job semantic profiles and 97 unresolved adapters. See the [current platform counts](GOVERNED-COMPUTATIONAL-PLATFORM.md) for subsequent additions. These counts describe source, not qualified immutable images.

## Conditional example

The retained [synthetic example](evidence/resin-shipment-assessment-v1/synthetic-example.json) uses fictional identities and supplied conditions:

- Total shipment: 1,000 kg; critical allocation: 20 kg. Baseline ocean arrival: November 10, 2026 at 12:00 UTC. An additional port-stage delay of 4–6 days yields November 14–16 at 12:00 UTC.
- Client stock cover ends November 13 at 12:00 UTC: the projected gap is 1–3 days. The November 15 process deadline lies inside the arrival range, so the process-window comparison is `OVERLAPS` and the keep-plan option stays held.
- A supplied air option for the critical 20 kg arrives November 12 at 12:00 UTC. With the fixture's declared capacity, handling support and cost interval it becomes a review candidate. It explicitly does **not** cover the other 980 kg.

Times above are explicit UTC transport instants, not a local shift-calendar calculation. The underlying delay bounds, stock date, handling deadline, capacity and cost are synthetic declarations; they are not observations from a real customer, carrier or facility. A review candidate is not authority to book or substitute material.

## Input contract

See [request types and validation](../platform/industrial-data-platform/src/logistics/resin-shipment.ts) and the [synthetic request factory](../platform/industrial-data-platform/src/pilot/resin-shipment-rehearsal.ts). The top-level envelope requires `contract`, authenticated `tenantId`, `assessmentId`, `asOf`, `inputObservationIds` and `data`.

| Input | Required conventions |
| --- | --- |
| Shipment | Customer, producer, exact grade/specification revision, positive integer total/critical mass in grams, client process/stock dates, explicit handling-window applicability and evidence support. No grade name alone establishes suitability. |
| Policy | Maximum evidence age and forecast horizon in integer seconds; explicit nonempty set of required signal kinds. The receipt displays this coverage basis. |
| Signal | Unique ID, declared kind and scope ID, `CONSTRAINT`/`CLEAR`/`UNKNOWN`, and evidence support. Scenario linkage is explicit; the method does not geographically infer applicability. |
| Scenario | Unique ID/type, route/material identities, allocated grams, nullable baseline arrival window, declared incremental serial-delay model, signal links, support, capacity, handling, material approval and nullable additional cost. |
| Delay stage | Unique ID, a nullable lower/upper nonnegative integer-second range and references to scenario signals. Reusing one signal across delay stages refuses. Stage ranges must be additional, nonoverlapping time beyond the baseline; the calculation cannot verify that modeling assumption. |
| Support | Explicit nullable observation, receipt and validity timestamps, partiality, source references and conflicts. References include excluded and future evidence. Known one-sided conflicts hold all uses of the cited source; receipts after `asOf` cannot change an earlier view through conflict links. |
| Capacity / handling | Declared mass confirmation and product/equipment compatibility, each with evidence support. These are not independently verified carrier commitments or pneumatic-system qualification. |
| Alternative material | An explicit alternative-grade scenario and current declared approval matching this shipment, customer, producer, grade and specification revision. Missing, mismatched, stale or partial support prevents recommendation; no material substitution is authorized by this result. |
| Costs | Nullable additional-cost interval in integer minor currency units with an explicit three-letter currency code. These are supplied deltas, not complete prices, broker margins or realized costs; different currencies are not converted or used to rank. |

All timestamps use canonical UTC milliseconds (`YYYY-MM-DDTHH:mm:ss.sssZ`). Model validity must cover its projected arrival. A deadline equality is within the window; an interval straddling a cutoff stays held for that comparison. No generic moisture/drying threshold is supplied: handling-window applicability and limits follow the actual client material/specification.

Arrival, process and stock-cover comparisons require the same customer destination and usable-material milestone. Include remaining customs, inland transport, receipt and quality-release lead time in the supplied baseline or explicit serial stages as applicable. A vessel/port-discharge ETA alone cannot stand for material available to the molder. This method does not independently establish that the caller's route/milestone model satisfies those conditions.

Requests are bounded by 60 KiB of canonical JSON, 64 signals, 16 scenarios, 16 delay stages per scenario, 256 top-level source IDs and a bounded JSON structure; these limits apply together. Extra fields, nested tenant/authority/credential metadata, nonfinite numbers, unsafe/fractional mass or duration values, reversed bounds, duplicate identities, unsupported calendars and mismatched lineage refuse rather than truncate. Large underlying documents remain in the existing governed artifact store.

Missing costs, capacity, dates or delay ranges remain unknown. Numerical projections may still be displayed with their held reasons. `assessmentComplete` describes completeness under the declared input/policy contract; review eligibility is a separate status. A fully supported late arrival, insufficient confirmed capacity or unsupported handling can yield a complete assessment with a held option. `reviewOrder` contains only options with current declared support, required signal coverage, sufficient critical mass/capacity, handling support, known additional cost and full arrival-range coverage within the supplied process/stock/handling limits. Ranking is worst-case arrival only and does not establish net economic or scientific optimality. Source references, declared approval support and supervisor recomputation do not constitute independent source/domain validation.

## Existing control-panel and API path

1. Inspect `method logistics.resin-shipment-assessment` through the existing query/command terminal, backed by `/api/pilot/instruments`. Use the method's exact version and operational request schema.
2. Use `stage observation` and the existing observation retention API for the permitted underlying claims. Retain the exact operational request as `pilot.operational-request.v1` using the existing `createOperationsRequestObservation` contract. Keep the request observation distinct from its source observations.
3. Use `stage compute` to preview the normal governed compute body: `contractId`, `contractVersion`, `idempotencyKey`, `payload`, `sourceEvidence` and `requestEvidence`. Every reference needs its exact retained observation ID/digest. The API binds the tenant and validates the full source union and retained request before enqueueing.
4. Read status/result through the existing workbench/job inspector and purpose-bound compute GET. Updated evidence produces a new immutable request and assessment; reusing a key with changed content is not an update mechanism. Later handoffs, customer decisions and actual costs remain new observations.

This increment does not auto-populate a real customer case or contact a carrier/customer. Packaging/lot genealogy, operational inventory integration and material quality-release rules remain in the [polymer/resin profile](designs/POLYMER-RESIN-LOGISTICS.md). The [specialty-freight sequence](SPECIALTY-FREIGHT-ENTRY.md), hazmat/controlled-goods holds and separate action gates continue to apply.

## Verification scope

The [verification record](evidence/resin-shipment-assessment-v1/README.md) retains the tested candidate file hashes, commands/results, failures corrected during implementation and a synthetic example. Fresh qualification covers the bounded calculation and its existing local job/retention path. Host Node 24 checks do not qualify the declared Node 22 immutable image; synthetic protocol image identities in database tests do not represent physical containers. Current whole-system image, recovery, hosted CI and commercial/field qualification remain open.
