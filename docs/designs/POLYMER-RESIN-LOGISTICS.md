# Polymer and resin logistics profile

The subsequent [coupled materials/tooling/machinery model](../COUPLED-MOLDING-OPERATING-MODEL.md) adds a bounded executable readiness graph over the existing resin assessment. It links one process case's declared material, mold and installed machine while preserving this broader lot/transfer/quality design's open boundaries.

28 October 2026. Proposed specialist profile for the shared Orphic platform, based on the user's operating-domain description and the source seams below. This document adds no executable profile, warehouse inventory ledger, transloading control or quality-release authority. Customer demand, facility capabilities, commercial rights and unit economics have not been independently qualified here.

The separate [bounded shipment constraint/scenario assessment](../RESIN-SHIPMENT-ASSESSMENT.md) now implements declared-signal assessment, arrival/stock-window comparisons and critical-lot adjustment review through the existing compute services. Lot/inventory integration, recurring live monitoring and physical handling remain outside that increment.

## Operator and first product

The target operator is a polymer-focused 3PL, transloader or materials distributor serving compounders, injection molders, blow molders and extruders. Its portfolio may include commodity polyolefins, engineering resins, compounds, additives, pellets and powders. Each material and physical form needs its own handling support; the portfolio label does not establish equipment compatibility or product suitability.

| Operator role | Relevant work | Evidence to keep distinct |
| --- | --- | --- |
| Polymer 3PL / warehouse | Customer-owned stock, segregation, order preparation and storage programs | Physical custody, owner/title, stock location, allocation, quality disposition and release instructions |
| Transloader / packager | Covered-hopper rail receipt, pneumatic transfer to truck or silo, bulk-to-bag/supersack/gaylord conversion | Actual transfer path, equipment and container identities, cleaning/changeover evidence, quantities, input/output lot lineage and accepted operating procedure |
| Materials distributor | Procurement, ownership/resale, customer specifications, credit and inventory programs; handling may be subcontracted | Title and commercial exposure, supplier/customer specification revisions and actual handler/custodian; ownership does not prove possession |

**The proposed first deliverable is a resin lot and transfer record:** one customer case connecting the source lot, supplied specification and quality records, facility/equipment evidence, quantities, handoffs, exceptions and customer disposition. It extends the shared custody case in the [specialty-freight design](../SPECIALTY-FREIGHT-ENTRY.md). It does not replace the oversize-first sequence or the current local release/recovery work.

Start with one client-supplied, customer-approved material/grade, one facility and one declared rail-to-truck transfer, with non-hazmat/non-controlled-goods scope supported rather than inferred. An ordinary resin shipment does not require the oversize profile unless its actual vehicle/load does. Packaging conversion and multi-lot silo inventory are subsequent increments over the same case, rather than assumed first-pilot capabilities.

## Material, lot and process evidence

The following are proposed contract requirements, not accepted API fields today. Each observation retains its immutable source, tenant, event interval, recorded-at time, units, partial coverage, conflicts and later corrections through existing intake. Unknown quantities, conditions and costs remain absent.

| Aspect | Required support | Assessment boundary |
| --- | --- | --- |
| Material identity | Producer, exact grade and specification revision, customer material identifier, physical form, declared composition/classification scope and relevant handling instructions | Similar polymer names or grade strings do not establish equivalence; additives and powders require their own applicability review |
| Lot and container identity | Producer-scoped source lot, receipt/process batch, railcar/compartment, truck/trailer, silo, package and seal identifiers, with tenant and owner context | Manufacturer lot, transfer batch, package and customer order are separate identities; reused lot labels cannot merge unrelated stock |
| Quality documents | Lot-linked certificate of analysis (CoA), supplier specification, sample/test identity, method, conditions, dates and customer acceptance criteria | A supplier specification describes requirements; a CoA reports its stated sample/lot results. Neither alone proves the condition of every received or repacked unit |
| Contamination prevention | Equipment/line/hose/filter identity, prior contents, dedicated/shared service, cleaning/changeover record, inspection/sample support and applicable customer procedure | Record the supported handling controls and observed exceptions. A signed cleaning record alone cannot certify contamination-free material |
| Moisture and storage | Material-specific limits, method and unit/basis, sample location/time, instrument/calibration support, exposure history, packaging integrity and applicable ambient/dew-point records | Moisture control and drying needs follow the actual material/specification. Ambient humidity or temperature alone is not measured resin moisture; no universal drying cycle or moisture threshold |
| Transfer compatibility | Declared pneumatic/other transfer method, product/form, equipment and procedure revision, accepted pressure/temperature/flow limits where applicable, maintenance/inspection and operator evidence | The software inventories support and deviations; it does not design a safe pneumatic system, set operating limits or authorize blower/valve control |
| Packaging conversion | Input lot/container, operation and packaging specification, output package IDs, count, measured net/tare basis, liner/seal/label evidence and retained samples | New packages preserve parent-lot lineage. Intentional blending needs a separately approved process and explicit inputs; repacking does not silently create a new certified grade |
| Quantity and inventory | Measurement references, mass units, scale/tare/calibration support, timing, opening/closing stock, receipts, dispatch, process residue, samples and recorded losses | Volume or package count cannot become mass without supported conversion. Bulk density is not an assumed constant; held/quarantined stock remains physical stock at its actual location |
| Handoffs and disposition | Sender/receiver, place, time interval, declared condition, acknowledgement, discrepancy, quality hold/release decision and its exact scope/version | An API success, custody receipt or model result cannot grant physical-transfer permission or product release |

Grade segregation must include the transfer path and residual material in shared lines or silo heels, not just warehouse labels. A split links every output to its source; a merge records every known input and marks unresolved carryover. A contamination or identity exception must be traceable to affected downstream lots/packages and previously delivered records. Restricted customer formulations, prices and routes require existing tenant, recipient and purpose controls.

## One case through the operating loop

| Step | Case record or proposed assessment | Decision kept separate |
| --- | --- | --- |
| Sense | Retain customer-supplied lot/specification, railcar, scale, cleaning, sample, moisture and handoff evidence | Intake does not attest the physical facts or authorize material handling |
| Model | Assemble lineage, comparable specification/result evidence and quantity differences; expose missing/conflicting support | A projected balance, environmental exposure or inferred location is labelled as such |
| Decide | Present requirements, exceptions, supported alternatives, accountable reviewer and customer instructions | Evidence completeness, quality disposition, inventory allocation and equipment compatibility have separate statuses |
| Authorized act | Record an externally issued handling or release instruction and later acknowledgement, if supplied | This design installs no booking, inventory-allocation, blending, drying, valve or payment action adapter |
| Feedback | Append actual quantities, loss/rework/claim costs, later samples, discrepancies and corrected dispositions | New evidence can change the current view while preserving the prior known state and recorded recipients |

For a single transfer, compare measured input against measured outputs, retained process residue, samples and documented losses on a consistent control volume and time basis. Report the signed unexplained difference and uncertainty separately. Missing residue or loss measurements do not become zero, and a reconciler must not force the data to balance. Quarantine and internal location transfers must not double-count or remove physical stock. Any tolerances need a reviewed measurement/process basis; no percentage is invented here.

The operator's existing inventory/WMS remains its operational stock authority during an advisory pilot. A future integration must bind source system, stock revision, units and reconciliation scope; retaining evidence does not itself create an authoritative available-to-promise balance. The shared platform retains its existing database/object-store and admission authorities.

## Existing seams and implementation gaps

| Platform seam | What exists in source | What this profile still needs |
| --- | --- | --- |
| [Industrial operating contract](../../platform/industrial-data-platform/src/industrial/operating-contract.ts) | Resin appears in the declared material classes; qualification is explicitly false and workload thresholds unresolved | A qualified material/customer/facility profile and measured acceptance criteria |
| [Field extraction](../../platform/industrial-data-platform/src/foundation/method-field-extract.ts) and [qualification fixtures](../../platform/industrial-data-platform/src/foundation/qualification.ts) | Local grade/producer/polymer/density/melt-index assertions and synthetic specification/lot examples | Typed, versioned lot/CoA/process adapters and independent fixtures. The fixture desk remains disabled in production; these examples are not live polymer feeds or laboratory qualification |
| [Observation intake](../../platform/industrial-data-platform/src/app/api/pilot/observations/route.ts) and [source corroboration](../../platform/industrial-data-platform/src/logistics/source-corroboration.ts) | Tenant-bound retention and bounded assessment of declared source dependence/conflicts | Material/lot/sample/context binding; a CoA and its supplier portal copy are one upstream source |
| [Covariance propagation](../../platform/industrial-data-platform/src/scientific/covariance-propagation.ts) and [affine reconciliation](../../platform/industrial-data-platform/src/scientific/affine-reconciliation.ts) | Bounded numerical methods with explicit covariance/lineage and declared exact constraints | Independently supported scale/measurement covariance and an applicable process model. The affine method does not establish conservation support, measure losses or qualify a moisture model |
| [Industrial observations](../../platform/industrial-data-platform/src/scientific/industrial-observations.ts) | Declared thermal inspection support, with calibration verification and continuous compliance explicitly unestablished | Material-specific moisture acquisition/test methods and qualified process/coverage support; a temperature observation is not a resin moisture test |
| [Package custody](../../platform/industrial-data-platform/src/products/package-custody.ts) and [delivery/correction](../../platform/industrial-data-platform/src/products/delivery.ts) | Exact retained members, tenant scope, recipient/purpose grants and corrections | A lot/transfer dossier assembler, downstream affected-lot traversal and evidence of physical handoffs; document custody is distinct from material custody |
| [Fleet planning](../../platform/industrial-data-platform/src/logistics/fleet-dispatch.ts) and [settlement](../../platform/industrial-data-platform/src/decision/settlement.ts) | Bounded planning and source-linked transit/dwell/margin feedback functions | Confirmed product/equipment compatibility and specialized costs; existing settlement is not a perpetual inventory or lot-costing service |

Acquisition owns evidence adapters; analysis owns declared comparisons and uncertainty; logistics owns the lot/transfer case rules; presentation shows the dossier through the existing workbench; shared infrastructure owns identity, jobs and retention. Language-specific workers implement these capabilities when justified, without creating another application, scheduler or authority. No new method binding, terminal command or semantic adapter is added by this document.

## Ordered local implementation acceptance

1. Define the bounded material/lot/container/transfer contract and permitted document fields, with explicit units, time, evidence references and specification versions. Reuse the existing tenant-bound intake and package mechanisms; keep hazmat shipping-paper review and controlled-goods handling within their existing user-held boundaries. A resin/additive label or metadata-only designation does not decide regulatory classification.
2. Build the advisory single-transfer record against independent synthetic fixtures before accepting customer data. Prove wrong producer/lot/grade/specification binding, absent moisture result, incompatible test basis, stale cleaning evidence, unknown prior contents, shared-line carryover and separate quality/handling decisions remain visible.
3. Prove quantity handling with mismatched scale/tare/time bases, partial unloading, unknown heel, measured loss, conflicting weights, duplicate receipt and late correction. Original measurements remain retained, a tolerance does not hide discrepancies, and repeated events do not create stock twice.
4. Prove tenant/recipient isolation, revoked/expired grants and correction tracing through repacked/split/merged lots. Label/container reuse, partial carryover and customer-specific criteria must not silently release another customer's stock. These are required future checks, not tests run by this design.
5. Extend to packaging conversion and then a bounded facility inventory integration only after single-transfer support works. Measure record-preparation time, lot/document mismatch rate, unexplained mass, time on quality hold, rework, dwell/demurrage and supported customer outcomes with explicit denominators.
6. Price actual services separately: transport, transloading, packaging/materials, storage, testing, inventory financing where applicable, residue/loss responsibility and claims/rework. Account for included/pass-through charges once. A distributor's resale spread, a 3PL service margin and a freight broker's margin use different cost bases; no published equipment margin becomes this profile's target.

Packaging conversion preserves lot history; the client or designated quality authority supplies release decisions. Orphic-acquired sensors, physical handling, supplier-grade equivalence, autonomous actuation and commercial material distribution each require their own evidence and authorization beyond this design. The current local image/runtime/recovery gates remain open.
