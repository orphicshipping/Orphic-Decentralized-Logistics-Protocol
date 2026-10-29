# Local domain extensions: resin, equipment movements and physical economics

These three deterministic computations extend the existing governed job and
artifact model. They produce retained claim assessments for review. They do not
create an inventory ledger, authorize equipment, grant a quality release, file
permits or post money. A complete supplied record is still a declaration.

## Contracts and source ownership

| Capability | Version / request / receipt | Implementation |
| --- | --- | --- |
| `logistics.polymer-transfer` | `logistics.polymer-transfer.v1` / `.request.v1` / `.receipt.v1` | `src/logistics/polymer-transfer.ts` |
| `logistics.oversize-dossier` | `logistics.oversize-dossier.v1` / `.request.v1` / `.receipt.v1` | `src/logistics/oversize-dossier.ts` |
| `logistics.physical-economy` | `logistics.physical-economy.v1` / `.request.v1` / `.receipt.v1` | `src/logistics/physical-economy.ts` |

The request and receipt names in the middle column use the capability ID as
their prefix. Exported descriptor constants are `POLYMER_TRANSFER_TRANSFORMATIONS`,
`OVERSIZE_DOSSIER_TRANSFORMATIONS` and `PHYSICAL_ECONOMY_TRANSFORMATIONS`; executors
are `assessPolymerTransfer`, `assessOversizeDossier` and `assessPhysicalEconomy`.

Shared implementation dependencies are `domain-evidence.ts`,
`material-genealogy.ts`, `economic-contract.ts` and `foundation/canonical.ts`.
Source identity registration must include those files and the existing
`scaling/economic-source.ts` resolver, as well as the capability implementation.
These methods belong in the existing operations dispatcher, capability catalog,
source digest map and replay validator. `domainExtensionsRehearsalCases(tenantId)`
exports three synthetic artifact jobs for that integration; individual fixture
builders are in `src/pilot/domain-extensions-rehearsal.ts`.

The focused tests described here establish local calculation and refusal
semantics. They do not by themselves establish durable queue dispatch, object
store retention, image qualification or a completed end-to-end rehearsal; those
must be verified through the platform's existing custody and rehearsal gates.

## Shared evidence rules

Requests use the existing strict economic envelope: tenant, operation, as-of
time, input observation IDs and support. Unknown scalar values are explicit
`null`; missing required keys, extra keys, secret-like fields, accessors, cycles
and unsupported data are refused. The shared request limit remains 60 KiB and
12,000 inspected nodes, in addition to the smaller per-family row limits.

Each record retains an ID, occurrence ID, occurrence and receipt time, validity
interval, partiality, source references, conflicts and explicit supersession.
Source references and conflicts must belong to the request's retained input
union. This is declared linkage; the existing intake and custody services verify
retained bytes. Distinct IDs cannot hide a duplicate occurrence within a record
family. A correction must refer to an earlier receipt in the same declared
scope. All structurally invalid rows are rejected even when received later than
the assessment time. Well-formed future rows remain in history but cannot
replace the current known-at head. Competing current heads hold the assessment;
an expired or refused correction cannot revive its superseded favorable claim.

Required coverage includes the specified end instant: `validUntil` must be
strictly later than that end. Validity is not inferred from an observation time.
No computation fetches network data, converts units implicitly, averages
conflicting readings or mutates its input. Receipts remain `UNADMITTED`,
non-authoritative and unauthorized for execution.

## Resin transfer and declared WMS comparison

One completed transfer is bound to the exact producer, material, grade,
specification revision, lot, facility, source and destination containers,
transfer interval and cleaning procedure. This complements the existing
material genealogy graph; it does not replace batch custody or stock ownership.

- Gross and tare observations bind the destination container, scale,
  calibration and measurement times. The supplied tare age is enforced. Net
  mass is calculated only when both current readings have usable support and
  the same scale/calibration. Absolute uncertainty bounds add conservatively:
  `u(net) = u(gross) + u(tare)`. This assumes neither independence nor a normal
  distribution. Unknown uncertainty stays unknown; negative physical intervals
  hold the result.
- Moisture retains sample identity, source container, sample/test time, method,
  instrument, calibration and explicit `WET_MASS` or `DRY_MASS` basis. The unit
  is `mass-ppm`; its denominator is defined by that basis. Wet-basis fractions
  cannot exceed 1,000,000 ppm. Dry-basis water/dry-solid ratios may exceed it.
  Neither basis is silently converted to the other or to relative humidity.
  The supplied method, basis, maximum sample age and limit determine only a
  below/overlap/above/unknown comparison. They do not establish fitness for a
  particular molding process.
- Cleaning is required for every declared transfer equipment ID, with exact
  procedure revision, cleaning age, prior material/grade and bounded residual
  carryover. Unknown prior contents, unknown carryover and unsupported or
  exceeded intervals hold the result. A record never proves a contamination-free
  line.
- Partial withdrawal preserves explicit source, transferred and remainder batch
  identities. Source mass is compared with transferred, remainder, loss, sample
  and residue claims using exact decimal arithmetic. The remainder is supplied,
  not fabricated by subtraction. Unknown loss stays unknown. A split cannot
  claim a completed transfer before its end time.
- WMS reconciliation is deliberately scoped to the source container over the
  exact transfer interval. It retains source-system identity and stock revision.
  `opening + receipts - dispatch - samples - loss - residue - closing` must be
  explicitly supported, and matching terms are compared with the transfer split.
  Quarantined/held stock remains part of physical closing stock; it is not
  subtracted a second time. Held stock cannot exceed closing stock. Revisions
  from different WMS systems cannot supersede each other.

Mass and ppm claims are nonnegative decimal strings with at most nine integral
and six fractional digits. Signed differences are retained separately. Row
limits are 16 measurements, 16 moisture records, 32 cleaning records, 16 split
records and 16 WMS records, with at most 16 declared equipment IDs. This is one
transfer and one source-container balance, not a whole-facility inventory
reconciliation or an available-to-promise calculation.

The independent reference example gives `1400.1 ± 0.01 kg - 1000 ± 0.02 kg =
400.1 ± 0.03 kg`, interval `[400.07, 400.13] kg`. Its split is
`1000.3 = 400.1 + 600.1 + 0.05 + 0.03 + 0.02 kg`; all `600.1 kg` remaining stock
may be held while the physical balance remains zero.

## Revision-bound oversize and custody dossier

Each evidence row binds the exact shipment, load revision, vehicle revision,
carrier, route revision, supplied checklist/profile revision, issuer,
jurisdiction and route/segment scope. The immutable request retains declared
assets, dimensions, gross mass and individual axle weights. An inconsistent axle
sum, missing or nonpositive vehicle dimension, unknown weight or payload above
declared loaded gross holds the dossier.

The bounded local product expects a supplied record for each of these eight
families: permit, clearance, load rating, seasonal restriction, escort, carrier
authority, insurance and handoff. Supplied `NOT_REQUIRED_CLAIM` is accepted only
for seasonal restriction/escort, with an explicit supporting document and
conditions; it cannot substitute for carrier authority. This is a minimum
product checklist, not a determination that applicable laws are complete.

- Filing, issued, denied and revoked permit claims stay distinct. Issued claims
  require a permit ID and satisfied declared conditions. The issuer status
  remains separate from review disposition and from permission to move.
- Clearance requires `LOCAL_FREE_PASSAGE_DISTANCE`, the supplied reference ID
  and survey revision. Absolute elevations are refused. The comparison uses
  available clearance minus its absolute bound against loaded dimensions plus
  the explicitly supplied margin; a datum or height conversion is never inferred.
- Load ratings require `EXACT_DECLARED_VEHICLE_CONFIGURATION`, an engineering
  revision, gross limit and explicit limits for each declared axle. Generic
  bridge tonnage cannot qualify a vehicle configuration. The method does not
  calculate structural capacity or axle-spacing effects.
- Insurance binds the same carrier, policy, currency, supplied minimum and
  cargo-exclusion claim. Unknown or mismatched currency is unresolved, not zero.
- Handoff binds exact assets, parties, seal, acknowledgement identity and time.
  A discrepancy remains explicit. Physical custody is not independently verified.

The route is limited to 64 segments and 16 jurisdictions, with 64 supplied
requirements and 128 evidence rows. The method does not discover every road
restriction, select a legally eligible carrier, authenticate an issuer, classify
hazmat, process controlled-goods documents or authorize permit filing/travel.
Real LiDAR/RTK survey qualification and independent bridge engineering remain
separate capabilities and approval gates.

The reference fixture compares a `4500 ± 50 mm` free passage with a `4200 mm`
loaded height and supplied `100 mm` margin. It also compares a `50,000 kg`
vehicle with explicit gross and per-axle claims; all checks remain advisory.

## Typed physical economics and bounded capacity

Cost and revenue rows use explicit `PLANNED`, `ESTIMATED` or `OBSERVED_CLAIM`
bases. A quote correction cannot replace an observed charge. Each row carries
charge identity, responsible party, recoverability, category, typed quantity,
rate unit, integer minor currency amount, claimed total and supplied allocation
basis. Supported dimensions are `MASS/kg`, `COUNT/item`, `DURATION/h` and
`DISTANCE/km`; counts must be integral. Unsupported or unknown units hold a row.
CAD and USD are separate currencies; there is no exchange-rate inference.

BigInt arithmetic computes quantity times rate, then applies the explicitly
declared half-away-from-zero rule. Allocation requires an explicit complete
one-million-ppm weight total. Largest remainder allocation with stable object-ID
tie breaks conserves every cent, including signed credits. Missing allocations
are not replaced with equal weights. Monetary inputs and arithmetic results
are bounded to ±1,000,000,000,000 minor units. Missing cost/revenue sides and
unsupported/competing rows yield `null` aggregate values rather than invented
zero margins. Planned, estimated and observed views remain separate.

Flows bind source/destination locations, a physical resource, material/grade/spec,
typed quantity, mode, window and capacity identity. The only implemented flow
model is an explicit `UNIFORM_DECLARED_FLOW` assumption over a bounded interval.
Capacity is supplied in `kg-per-h` or `item-per-h` for the same resource, mode and
dimension. Each interval is at most seven days. All flow boundaries are retained;
the method compares concurrent demand segment by segment using exact rational
rates. Whole-window averages cannot hide a peak overload. Adjacent half-open
flow intervals do not overlap. Overlapping capacity profiles for the same
resource and mode hold even when renamed; a new ID cannot duplicate capacity.
Unknown/partial/conflicting support makes a segment unknown. Demands outside
the supplied flows remain explicitly unobserved.

Remedies bind exact current supported cost-row IDs and a baseline mode. Their
supplied new cost and revenue delta produce a separate projected improvement.
A corrected baseline invalidates the old remedy comparison; it does not silently
rebase the remedy or change observed outcomes. No grade substitution, automatic
booking, financial posting or realized-benefit claim is produced.

Limits are 64 case objects, 64 cost/revenue rows, 16 allocations per row,
16 capacities, 32 flows and 16 remedies. Reference values are independently
asserted: `1.005 kg × 100 minor/kg = 100.5`, rounded to `101`; a supplied
333333/666667 split allocates `34/67`; planned revenue `150` gives margin `49`,
while observed `400 - 300` stays `100`. A remedy costing `80` against the exact
`101` baseline yields a projected `21`, without changing that observed margin.
Concurrent `60` and `50 kg/h` flows exceed a supplied `100 kg/h` capacity even
when their whole-window mean would be lower.

## Verification and remaining boundaries

`tests/domain-extensions.test.ts` checks independent arithmetic and interval
expectations, changed identities/revisions, incompatible measurement bases,
unknown support, duplicate occurrences, conflicts, late corrections, expiry,
capacity aliases, unsafe object shapes and input immutability. It also checks
that favorable fixture results retain false authority and execution flags.
Run it together with the existing industrial and economic tests, and run the
backend TypeScript and lint checks. The parent integration must run these three
jobs through the existing durable dispatch, independent replay and artifact
custody path before claiming end-to-end coverage.

This completes the bounded local record/calculation layer for these products.
It does not establish real source authenticity, calibration, commercial rights,
regulatory suitability, whole-network or whole-facility completeness, actual
financial settlement, field performance or physical action permission. Those
distinctions are encoded in the receipts, not left to a UI disclaimer.
