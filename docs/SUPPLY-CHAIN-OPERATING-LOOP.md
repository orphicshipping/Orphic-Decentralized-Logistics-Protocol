# Supply-chain operating loop

Orphic's business-facing loop is **sense → model → decide → authorized act → feedback**. The shared workbench is the operator entry point over the existing evidence, queue, retention and review authorities. The seven capability bundles and their language-specific workers remain the implementation structure; these five stages are a way to understand work, not five applications or a universal pipeline.

The [specialty-freight entry design](SPECIALTY-FREIGHT-ENTRY.md) applies this loop to an oversize/overweight preparation dossier and company/custody evidence first, followed by client-telemetry climate records and separately gated hazardous/controlled-goods functions. It records the commercial assumptions and reviewed source limits without activating new execution authority.

The [polymer/resin profile](designs/POLYMER-RESIN-LOGISTICS.md) applies the same case and evidence authorities to lot identity, material-specific quality support, rail/bulk transfers and packaging conversion. It distinguishes a warehouse/transloader's custody and handling from a distributor's title/commercial exposure; its specialist workflow remains a design.

The later [resin shipment assessment](RESIN-SHIPMENT-ASSESSMENT.md) supplies a bounded executable slice for declared bottlenecks, conditional delay/cost exposure and adjustment review. The table below retains its earlier baseline; this increment has separate source/tests and installs no live monitoring or external action loop.

The [coupled molding-readiness assessment](COUPLED-MOLDING-OPERATING-MODEL.md) further links material, mold, machine installation and process readiness in one governed job. Its timing-only comparison can show that expediting material leaves a mold bottleneck unchanged; it does not value residual equipment or close the physical action loop.

This mapping follows the current source at `61af7fb`. It distinguishes bounded local implementation from operational deployment. It adds no runtime, source connector, execution permission or new state authority. See the [platform architecture](GOVERNED-COMPUTATIONAL-PLATFORM.md) and [current source portfolio](PUBLIC-INTELLIGENCE-SOURCES.md) for their qualification boundaries.

## Business categories and current boundaries

| Stage | Supply-chain category | Orphic's current implementation | Remaining boundary |
| --- | --- | --- | --- |
| **Sense** | Visibility, telemetry and control-tower intake: GNSS, AIS, ADS-B, RFID, EDI/API records, customs, imagery and instruments | Existing observation intake, acquisition controller, source catalogue, bounded source adapters and lineage/conflict assessment. The new fixed SWPC capture has actual anonymous capture and authenticated retention evidence. | The listed modalities are the intended portfolio, not all installed feeds. Most new public sources have no installed downloader/decoder. Rights, freshness, coordinate/time support and shared upstream dependencies remain product-specific. |
| **Model** | Digital twin, ETA, demand and disruption models | Evidence/entity/model graph primitives, bounded scientific methods, interval ETA, risk projections, uncertainty propagation and separate pinned Julia models. The abstract corridor parent retains its selected scenario and child results. | Graph and model execution do not establish a continuously calibrated physical twin. ETA bounds and risk scores retain their declared assumptions; demand forecasting and supplier prediction are not asserted as complete services. Independent domain/field validation remains open. |
| **Decide** | Route/load planning, TMS planning, fleet allocation, APS, inventory and S&OP/IBP | Existing route search, vehicle-routing candidate checks, fleet feasibility, nonlinear cost and opportunity/margin assessment under bounded contracts. | Orphic does not thereby become a complete APS, WMS, inventory or IBP suite. A feasible candidate is a proposal; same-implementation candidate checking is not independent validation. Partial capacity or unknown costs cannot establish executability. |
| **Act** | Booking/tendering, WMS commands, robotics, yard equipment, payments and physical execution | Provider-booking intent integrity checks, dry-run handoff and explicit denial of computation-derived physical authority. | Live booking, payment and equipment control are not established by these paths. A separately governed action adapter would need exact permission, current constraints, effect identity, expiry, recipient acknowledgement and reconciliation. Current capability results cannot grant these. |
| **Feedback** | Exceptions, transit/dwell KPIs, financial reconciliation and replanning | Decision-case monitoring/exception/reconciliation functions and settlement conversion into new source-linked transit, dwell, realized-margin and rejection observations. Missing actuals remain missing. | Settlement conversion is a pure function, not proof of an installed live feedback service. The shipment-exception advisory slice is still a design. A closed autonomous exception/replanning service, OTIF dashboard and automatic model retraining are not claimed. |

### Loop and authority

```mermaid
flowchart LR
  S["Sense: retained observations\ncoverage, time, source lineage"] --> M["Model: versioned projections\nassumptions and uncertainty"]
  M --> D["Decide: bounded alternatives\nconstraints and economics"]
  D --> G{"Separate action authority\ncurrent scope and permission"}
  G -->|"Absent or unresolved"| H["Hold / review / request evidence\ncurrent external-action boundary"]
  G -.->|"Future qualified integration"| A["Act: provider or equipment effect\nacknowledgement and reconciliation"]
  A -.-> F["Feedback: independently observed actuals\nand operator dispositions"]
  F --> S
  F --> M
  F --> D
  H -->|"new evidence or disposition"| S
```

Solid arrows describe the conceptual information path; they do not claim every handoff is installed end to end. Dashed arrows identify the unqualified external-action integration. Existing external records can supply actuals without Orphic issuing the original action. Feedback is new evidence and a new assessment/version, never an overwrite of what was previously known.

## Interpretation of the abstract terms

| Term | Useful interpretation for Orphic | Engineering and commercial qualification |
| --- | --- | --- |
| **Observability** | Licensed visibility across shipments, facilities, instruments and counterparties, with explicit blind spots | Supply-chain visibility is broader and less formal than mathematical state observability. More feeds do not prove a hidden state is identifiable. A model needs declared state, measurement support and an appropriate observability check; common-upstream feeds do not create independent evidence. |
| **Controllability** | The feasible, contractually permitted interventions available to an operator | An API connection is insufficient. A carrier must accept a changed tender, a slot must exist, and asset/safety constraints still apply. Formal controllability also depends on the chosen dynamics and constraints. Observing a bottleneck does not mean it can be controlled. |
| **Coordination tax, β** | Measurable effort and delay in handoffs, clarification, document matching and exception resolution | β remains a conceptual label here, not a fitted platform coefficient. Measure labour minutes, elapsed handoff time, rework count and documented costs separately with units and denominators. Do not classify every forwarder/broker service as removable waste: capacity access, liability, financing, compliance and recovery can create value. |
| **Skim, Λ** | Price and access exposure at scarce facilities, platforms, canals, alliances and regulatory interfaces | Λ is not an implemented universal rent metric. Separate observed fees, taxes, capacity restrictions, price spreads and any inferred market power. Compliance requirements and useful services cannot be labelled extraction merely because they sit at a gate. |
| **Broker / 3PL role** | A potential operator, customer or partner for Orphic's evidence and coordination capabilities | Exposure to automation depends on which work is commoditized and which expertise, contracts, assets or evidence is differentiated. No inevitable commercial outcome follows from the loop alone. |
| **Helm** | Accountable policy, contracts, risk appetite, commercial commitments, compliance and liability | People and firms retain accountability. Routine execution could be delegated within explicit bounded policies once independently qualified; a chat instruction, successful solver or signature-integrity check is not that qualification. |
| **Brittleness** | Sensitivity to correlated shocks, stale observations, capacity thresholds, single suppliers, chokepoints and feedback delays | Bullwhip is a particular demand/order amplification mechanism, not a synonym for every disruption. Evaluate scenarios and recovery margins under declared models; do not report synthetic stress results as measured network resilience. |

Closing the software loop creates useful coordination capability. Durable commercial advantage also requires lawful data use, trusted counterparties, enforceable execution rights, reliable outcomes and workable economics. Data access, a dashboard or a chokepoint view alone does not confer command over the network.

## One operator case, separate kinds of evidence

A corridor assessment should let an operator navigate the same tenant-bound case from retained source evidence to models, alternatives, reviews and later outcomes through the existing workbench. Its records must keep these distinctions:

1. **Observed:** what was captured, its event interval, receipt time, coverage, conflicts and retained source references. An absent observation is not an observed zero.
2. **Estimated:** which immutable inputs and model/runtime version produced a projection, with assumptions, uncertainty and exclusions. A projection is not an observed event.
3. **Proposed:** a route, allocation, quote or intervention candidate, including constraints, capacity support, cost completeness and its comparison basis.
4. **Authorized:** a distinct owner-issued decision for an exact action and scope. This is a future integration requirement where the external action path is not installed; it is not a new approval object introduced by this document.
5. **Acknowledged / actual:** evidence that a recipient accepted a request and evidence of what subsequently happened. Local completion of a request, recipient acceptance and physical delivery are different events. An ambiguous external effect remains unknown pending reconciliation.
6. **Corrected:** later observations, dispositions and model changes linked to their prior versions, without rewriting history or silently retraining a model.

Quoted, expected, accrued and realized margin remain separate, with cash settlement separate again. Missing invoices, damage costs or currency conversion cannot become zero. A new operating-loop label does not change the existing accounting or admission definitions.

## Measures before autonomy

These are measurement requirements, not newly installed KPI collectors or empirical acceptance thresholds:

| Stage | Useful measures | Required denominator or exclusion |
| --- | --- | --- |
| Sense | Observed coverage, age and unsupported/conflicting records | Expected support and eligible time/geography; dependency components rather than feed count |
| Model | ETA interval coverage and width, forecast error, out-of-support cases | Independently observed actuals and stated horizons; missing actuals remain excluded/unknown |
| Decide | Feasible alternatives, known-cost margin, constraint failures, sensitivity | Exact retained scenario and complete/partial cost status; planning gain is not realized gain |
| Act | Accepted, rejected, expired, reconciled and unknown effects | Actual owner/recipient evidence; compute retries are not successful external effects |
| Feedback | Dwell, transit variance, OTIF, realized margin, exception review time | Event boundaries, units, contractual delivery window and quantity basis; OTIF needs both on-time and in-full evidence |

Where β is useful, compare measured coordination effort before and after under a declared workload. Where Λ is useful, report the specific observed charge or constraint and its source. Neither receives a fabricated composite score.

## Implementation trace and next gate

The map above is grounded in these existing implementation seams:

- [Observation intake](../platform/industrial-data-platform/src/app/api/pilot/observations/route.ts), [acquisition API](../platform/industrial-data-platform/src/app/api/pilot/acquisition/route.ts) and [source corroboration](../platform/industrial-data-platform/src/logistics/source-corroboration.ts).
- [System graph](../platform/industrial-data-platform/src/scientific/system-graph.ts), [ETA projections](../platform/industrial-data-platform/src/logistics/freight-eta.ts) and [abstract corridor workflow](../platform/industrial-data-platform/docs/abstract-corridor-workflow.md).
- [Route search](../platform/industrial-data-platform/src/logistics/route-search.ts), [fleet feasibility](../platform/industrial-data-platform/src/logistics/fleet-dispatch.ts) and [nonlinear costs](../platform/industrial-data-platform/src/decision/nonlinear-cost.ts).
- [Booking handoff](../platform/industrial-data-platform/src/logistics/booking-handoff.ts) and [capability gate/physical-authority denial](../platform/industrial-data-platform/src/capabilities/gates.ts).
- [Decision-case transitions](../platform/industrial-data-platform/src/decision/workflow.ts), [settlement feedback](../platform/industrial-data-platform/src/decision/settlement.ts) and its [existing synthetic checks](../platform/industrial-data-platform/tests/settlement-integration.test.ts).

The [shipment-exception advisory design](designs/SHIPMENT-EXCEPTION-SHADOW.md) is a relevant next functional slice, still unimplemented. Existing local release-image, composed-runtime and recovery gates retain their priority and remain open. This interpretation does not close them, add connectors, change source counts or authorize physical action.
