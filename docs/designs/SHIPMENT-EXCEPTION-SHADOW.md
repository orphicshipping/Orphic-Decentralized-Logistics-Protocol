# Proposed shipment-exception advisory increment

> 29 October implementation update: the bounded timing/evaluation kernels, governed worker profiles and authenticated disposition/correction path are now implemented. See the [current increment](../DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) for exact contracts and fresh verification status. The design-only statements and frozen counts below describe the original 28 October proposal, not the current catalogue. The no-external-action and no-field-validation boundaries remain.

Design only, 28 October 2026. No source mutation, execution, registration or external action is claimed. The currently frozen 100-binding release remains unchanged. This is the smallest new local vertical slice suggested by the provided NCP audit.

## Observable outcome

Given an exact retained shipment-event snapshot and a retained versioned rule, return an evidence-linked **advisory assessment** for one shipment and one declared asset at an explicit `asOf`. An observed threshold crossing, insufficient support and no crossing in the supplied evidence must remain distinct. None establishes route safety, shipment release, equipment authority or product suitability.

Start with declared arrival/handoff timing; do not introduce cold-chain product criteria, probability/confidence numbers, new routing algorithms or inferred sensor accuracy. Those require separately qualified profiles.

## Existing owners and integration seam

1. Retain the versioned rule and historical event observations through the existing authenticated observation intake. Keep event time, receipt time, source digest, interval, partiality and conflicts; never manufacture missing values.
2. Retain a closed request observation through the same immutable object/envelope path used by `prepareGovernedComputeSubmission`. Resolve every source against the authenticated tenant and exact content digest; a caller-supplied ID alone is not retained evidence.
3. Implement a small pure business function under `src/logistics/shipment-exception.ts`, with strict independent fixtures. It performs no network acquisition or dispatch.
4. In a **subsequent source/release epoch**, declare its version/input/output schema and reference fixture through the existing catalog/runtime-handler/operations seam. The existing broker enqueues and existing workers retain attempts/results. Do not add it silently to the currently qualifying 100-binding source or relabel a current image as containing it.
5. Read the completed/partial result with existing compute/read/export permissions and custody. A control-panel view should show source age/clock, rule/version, exact exclusions, missing support, alternatives and uncertainty without inventing confidence.
6. Persist an operator's accept/reject/request-more-evidence disposition as a new authenticated retained observation tied to the exact assessment, request/policy/source/result digests. Corrections append new observations. The disposition does not clear an alarm, change a shipment or grant equipment authority. Do not reuse deployment `security-review`/`operations-readiness` kinds as operational dispatch consent.

No new ledger, scheduling service, approval authority or acceptance-script execution path is needed. Existing `shadow.ts` assesses margin opportunities; preserve it rather than rewriting it as a generic exception system.

## Proposed closed input profile

The following is a design vocabulary, not an accepted public contract today:

- Versioned `logistics.shipment-exception.request.v1`, authenticated tenant, operation identity and exact shipment/asset bindings.
- Explicit `asOf` UTC instant, declared clock basis and nonnegative finite clock-uncertainty bound or explicit unknown. Never substitute receipt time for event time or missing uncertainty with zero.
- Immutable request, rule and source observation references with digests. The complete lineage set includes conflicts and excluded records.
- Retained rule identity/version, declared expected-by instant and nonnegative maximum permitted age/lateness. These are supplied policy claims, not new deployment thresholds or approved commercial criteria.
- A bounded list of historical arrival/handoff event claims with unique event identity, shipment/asset identity, event-time interval or absent event time, receipt time, declared partiality and linked conflicts. Keep unknown/missing claims explicit.
- Optional GIS context only as typed retained references with explicit CRS/axis/height/datum/epoch/time support. It is contextual evidence, never an unqualified proof of route closure or safety. Omit GIS from the first minimal timing slice if its applicability cannot be proved.

An implementation must choose and document engineering bounds consistent with existing request/output byte and worker budgets. The audit supplies no empirically justified business thresholds; do not invent a numeric operational acceptance target.

## Proposed output and decisions

Use a versioned receipt with exact request/policy/lineage binding, individual record eligibility/exclusions, retained interval arithmetic, source age/clock statements, and a deterministic content digest. Keep `standing=UNADMITTED`, `authoritative=false`, `measurementSupportEstablished=false`, `executionAuthorized=false`, `externalActionPerformed=false`.

Suggested result categories:

- `OBSERVED_EXCEPTION`: the **entire supported event-time interval**, including declared clock uncertainty, violates the supplied rule. The finding only describes the supplied evidence/rule.
- `POSSIBLE_EXCEPTION`: the supported interval straddles the boundary. Preserve the interval; request evidence/review.
- `NO_EXCEPTION_IN_SUPPLIED_EVIDENCE`: the observed eligible sample does not violate the rule. This is not proof that unobserved events were compliant or that the shipment is safe/complete.
- `INSUFFICIENT_EVIDENCE`: missing expected event, missing/unknown event time or clock bound, stale source, contradiction, unresolved required support or otherwise inapplicable rule. Preserve known subset details without returning an executable decision.

A conflicting, stale or partially covered sample cannot become `operationally clear`. A proposed action should be one of `REVIEW_OBSERVED_EXCEPTION`, `REQUEST_MORE_EVIDENCE` or `NO_AUTOMATED_ACTION`; no booking, reroute, payment, vehicle command, alarm reset or arbitrary tool call is emitted.

Known-at semantics: records received after `asOf` cannot alter that assessment. Out-of-order arrivals are handled by their event/receipt intervals, not by overwriting the last state. Later evidence creates a new assessment and correction lineage; earlier results remain reproducible.

## Independent acceptance fixtures

These are required future tests, not newly executed tests:

| Case | Required observation |
| --- | --- |
| Supported timely handoff | No crossing in supplied evidence; no general safety/completeness claim. |
| Supported late interval entirely beyond rule | Observed exception under the exact retained rule. |
| Interval or uncertainty crosses rule boundary | Possible exception; interval retained; no point estimate or zero uncertainty invented. |
| Missing event, event time, clock bound or rule support | Insufficient evidence with explicit reasons. Missing is not numeric zero. |
| Boundary freshness/expiry | Exact inclusive/exclusive convention tested with independent instants immediately before/at/after boundary. |
| Stale or contradictory source | Excluded/held result with all conflicting references retained. |
| Future-received source | Cannot affect earlier known-at assessment; remains retained in request lineage if supplied. |
| Wrong shipment, asset or tenant | Rejected binding; no subset silently presented as a complete shipment assessment. |
| Duplicate event identity | Reject duplicate or conflicting identity according to the closed contract; no double counting. |
| Out-of-order input | Equivalent supported assessment and stable content identity after canonical ordering, preserving original retained bytes. |
| Changed rule/source/request digest | Rejected before execution; no caller-rehashed substitution for a retained envelope. |
| Budget/deadline/cancel/provider error | Existing job outcome/attempt custody remains authoritative; no completed finding fabricated. |
| Revoked read/review permission | Existing read/export or disposition boundary refuses current access with proper custody. |
| Recommendation payload attempts physical action/authority flags | Closed schema rejects it; no arbitrary command, dispatch or policy edit. |
| Repeated same job key vs explicit fresh replay | Existing idempotency and fresh request identity remain distinct; no exactly-once external-effect claim. |
| Operator correction | New retained disposition/correction links exact prior result; original history unchanged. |

## Evaluation without fabricated thresholds

Prepare synthetic and closed historical fixtures locally. A measured shadow study later needs independently reviewed outcome labels with explicit unknowns and denominators: observed exceptions missed, false alerts, review count/time, time to resolution, latency distribution and disagreement. Retain label provenance and avoid comparing a method only to itself. Synthetic known-answer cases exercise engineering semantics; they do not qualify real shipment behavior or provide source commercial rights.

Live external writes remain a separate future action contract with durable action identity, exact authorization/expiry, recipient acknowledgment and explicit `UNKNOWN` reconciliation. Never retry an ambiguous external effect merely because a computation or request can be retried.
