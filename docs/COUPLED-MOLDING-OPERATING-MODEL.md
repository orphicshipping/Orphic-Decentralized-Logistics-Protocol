# Coupled materials, tooling and machinery operating model

> Inventory note, 29 October: counts and execution receipts below retain their original feature checkpoint. Use the [generated current inventory](CURRENT-CAPABILITY-INVENTORY.json); later code does not retroactively requalify earlier receipts.

28 October 2026. Orphic's proposed specialist brokerage has two service lines under one customer relationship: polymer raw materials, and molds/tooling/molding machinery/used equipment. The shared platform links their evidence and timing where they actually serve the same production case. Materials distribution, warehousing, transloading, rigging and asset ownership remain distinct contracted roles; sharing a case does not make the broker their operator.

The bounded method `logistics.molding-readiness@logistics.molding-readiness.v1` is implemented in the existing catalog, operational dispatcher, rehearsal portfolio and retained job/result path. It composes the [resin shipment assessment](RESIN-SHIPMENT-ASSESSMENT.md) with a supplied dependency graph. This closes a local analytical slice of the proposed combined firm, rather than installing a live brokerage or plant-control service.

## One customer case and two service lines

| Service line | Records to connect | Operational distinction |
| --- | --- | --- |
| Resins, compounds, additives and related raw materials | Customer, producer, exact grade/specification, lot/shipment, allocation, handling support and customer availability | Material quality, contamination, moisture, segregation, conversion and custody follow the actual specification and role. An arrival prediction is not a quality release. |
| Molds, tooling, injection/blow machines and used/residual equipment | Asset identity, condition/inspection support, dimensions/mass, route/access support, arrival, installation and setup | High-value, oversize, rigging, machinery breakdown and installation risks require shipment-specific partner and coverage qualification. A carrier used for resin is not automatically qualified for a press or mold. |
| Linked production case | Customer site, process specification revision, required material quantity, exact material–machine–mold compatibility, desired readiness and declared useful window | Link only genuine dependencies. A used-machine relocation or resale need not depend on a resin shipment; that commercial case must not invent a production link. |

The implemented profile covers **one customer site, one machine and one mold per plan**, with one material shipment assessed through declared alternatives. Durable identity, source retention, job attempts, review and delivery remain in the existing services. There is no second inventory, queue, approval ledger or autonomous agent service.

```mermaid
flowchart LR
  SOURCE["Retained partial source claims + exact request"] --> JOB["One tenant-bound governed job"]
  JOB --> RESIN["Existing resin scenarios\ncustomer material availability"]
  MACHINE["Machine on site"] --> INSTALL["Machine installation\nduration + access window"]
  INSTALL --> SETUP["Tool setup\nduration + access window"]
  MOLD["Mold on site"] --> SETUP
  SETUP --> QUAL["Process qualification\nduration + access window"]
  RESIN --> QUAL
  QUAL --> READY["Conditional readiness interval\ndeadline + useful-window checks"]
  COMPAT["Declared exact grade / machine / mold / process support"] --> READY
  READY --> RESULT["Retained UNADMITTED result\nheld reasons + latest-endpoint drivers"]
  RESULT --> PANEL["Existing control panel / command terminal"]
  PANEL --> REVIEW["Separate human review and action authority"]
```

Machine installation can proceed while a mold is in transit. Tool setup requires the installed machine and mold; qualification requires setup and the material. These are declared planning prerequisites and durations, not records proving that installation or qualification physically occurred.

## Executable contract and conservative behavior

The [implementation](../platform/industrial-data-platform/src/logistics/molding-readiness.ts) accepts an exact versioned request, explicit UTC intervals, integer grams and elapsed seconds, declared site/process/asset bindings and retained source identities. At most eight plans with 32 steps each fit within the shared 60 KiB JSON bound. The nested resin assessment is fixed local composition within the parent attempt, not an independently scheduled child or caller-selectable plugin.

Each plan binds a selected resin scenario to a compatibility record for its exact producer, grade, material specification, machine, mold and process revision. A substitute grade needs the existing customer material-approval support **and** its own matching process compatibility support. Supplied records still require independent verification; a `SUPPORTED` label is not qualification performed by Orphic. Approval/compatibility validity must cover the projected start of use.

Unknown quantity, duration, destination, required deadline, work access or mandatory dependencies prevents a review candidate. Missing, stale, partial, expired or conflicting support remains explicit. Receipts obtained after the request's `asOf` cannot establish earlier availability. Known conflicts also hold another use of the conflicting source. Wrong bindings, cycles, unknown references and disconnected padding are refused. Later information becomes a new retained request; history is not overwritten.

The graph projects AND prerequisites by taking the latest dependency release, adding the supplied work interval and respecting the declared work-access opening. A finish exactly at the closing endpoint is allowed; projected overruns are held. This is neither a shift/holiday calendar nor shared-resource scheduling. Intervals are conditional bounds under the supplied model, with no calibrated probability or independence claim. All tied latest-endpoint drivers are retained; the receipt does not claim a unique causal critical path.

Complete adverse assessments can remain `HELD`. Only fully supported plans within the desired readiness/use constraints enter `reviewOrder`, ordered by latest modeled readiness then identity. The order does not compare full cost, commercial value or profitability. The original material cost delta is carried through; equipment freight, rigging, permits, installation, losses, taxes and residual proceeds are not modeled.

## Synthetic four-plan rehearsal

The [fictional fixture](../platform/industrial-data-platform/src/pilot/molding-readiness-rehearsal.ts) assumes the machine can finish installation on 13 November at 12:00 UTC. Setup takes one day; qualification takes twelve hours. The desired readiness deadline is 20 November at 12:00 UTC. The declared use window ends on 22 November at 00:00 UTC, with at least one day requested. All listed dates are in 2026 and all support records are synthetic.

| Plan | Conditional readiness window, UTC | Modeled endpoint advance versus baseline | Review disposition |
| --- | --- | --- | --- |
| Ocean material + normal mold | 20 November 00:00–21 November 00:00 | 0 / 0 days | Held: overlaps the desired readiness deadline |
| Air critical material + normal mold | 20 November 00:00–21 November 00:00 | 0 / 0 days | Held: the mold still governs the latest endpoint |
| Ocean material + earlier mold | 15 November 00:00–17 November 00:00 | 5 / 4 days | Review candidate; material now governs the latest endpoint |
| Air critical material + earlier mold | 15 November 00:00–16 November 00:00 | 5 / 5 days | First in timing-only review order |

This example demonstrates why paying to expedite resin alone may produce no modeled production-date gain. It does not establish a real five-day gain, an economically preferable route or a recommendation to purchase air freight. The fixture requires only its declared 20 kg process allocation, not an inference that a critical split supplies a customer's entire production run.

`remainingUseSeconds` measures time between conditional readiness and a caller-supplied end date. It is **not** a machine's remaining physical life, resale value, discounted cash flow or economic justification for moving residual equipment. Condition, utilization, disposal rights, market quotes and proceeds/costs need separate supported valuation work.

## Business assumptions and operating boundaries

The following figures are **user-supplied, unverified planning targets**. They are not model defaults, verified comparables, company results or a financing forecast. Currency, period definitions, tax treatment and margin denominators have not been established.

| Supplied target | Definition and evidence still needed |
| --- | --- |
| Blended gross margin 13–20%; equipment moves 15–25% | Define freight billings and gross profit after applicable bought-in transport/handling and accessorial costs. Validate the mix, claims, leakage and customer/partner quotes before treating a spread as attainable. |
| Net operating margin 6–9% | Specify the denominator and costs included: personnel, software/model use, insurance, compliance, claims, financing and overhead. A percentage of gross profit is different from a percentage of billings. |
| Early annual billed revenue $10–25 million | Billed freight is not automatically recognized revenue. Principal/agent accounting and amounts paid through to carriers need an explicit policy; contracted volume and payment terms are not established. |
| Capital $0.5–2 million | Cash float depends on receivable/payable timing, credit limits, defaults, claims and concentration. Asset-light brokerage does not imply that buying resin, taking title to machinery or operating a warehouse has the same capital needs. |
| Insurance/compliance rises modestly | Unverified. Cargo value, route, loading/rigging responsibility, oversize support, liability terms and exclusions require actual coverage and legal/operating review. |

The useful commercial hypothesis is shared customer context and better exception prioritization: avoid spending on the wrong bottleneck, preserve lot/asset custody, and expose linked readiness failures earlier. Lower labor cost, higher retention, richer margins and a data moat are hypotheses to measure using real permitted operations, not automatic consequences of coupling.

The proposed logical roles—material assessment, tooling/equipment assessment, case comparison and operator review—use one governed case and API. They are not newly deployed independent AI agents. Only a separately authorized execution integration may book, tender, dispatch, pay or notify a customer. Existing hazmat shipping-paper and controlled-goods boundaries remain in force; this increment accepts bounded metadata, not raw CAD, controlled technical data or shipping-paper adjudication. Own-name brokerage, permit filing, plant operation and physical equipment control are not granted by the analysis.

## Access, verification and next local boundaries

Use `method logistics.molding-readiness` in the existing command terminal. Retain permitted source observations and the exact operational request, then use `stage compute` with its contract/version, idempotency key, source ID/digest union and separate request ID/digest. Read the job/result through the existing purpose-bound inspector. The [resin workflow](RESIN-SHIPMENT-ASSESSMENT.md) describes the shared API steps. No shell execution, new screen or alternate authorization path is added.

The current source catalog has **102 capability definitions / 103 implementation bindings**, including 99 Node methods and 91 operational methods. Four capability-job semantic profiles remain enabled; 98 adapters, including this method's new semantic adapter, remain unresolved. This method uses the existing governed operational request path.

The [verification record](evidence/molding-readiness-v1/README.md) binds candidate source hashes, exact checks, corrected failures and the synthetic receipt. Domain and supervisor tests do not independently validate a customer process or source claim. Host Node 24 and synthetic protocol image identities do not qualify the declared Node 22 immutable runtime. Current image/recovery, hosted controls, production/source qualification, live case adapters, resource scheduling, equipment condition/valuation, actual installation outcomes and external action providers retain their separate open gates in the [local completion record](LOCAL-COMPLETION.md).
