# Acquisition plans and checkpoint candidates

These original bounded local operations adapt the useful planning/checkpoint concepts in the uploaded Data Intake tree's `daf/catalog/plan.py`, `daf/catalog/checkpoint.py`, `daf/scheduling/due.py`, `daf/scheduling/runner.py`, and USGS adapter. They use the existing retained compute substrate. No donor runtime, filesystem checkpoint store, daemon, SQL table, canonical source register or new scheduler is installed.

## Implemented operations

| Operation | Executable scope |
| --- | --- |
| `acquisition.plan-assess@acquisition.plan-assess.v1` | Deterministic due/manual/disabled assessment using supplied `now`, an explicit seconds interval and a supplied predecessor. Produces the exact declared source/adapter request parameters, including an explicitly selected resume policy. |
| `acquisition.checkpoint-transition@acquisition.checkpoint-transition.v1` | Validates the predecessor, source/configuration binding and declared run receipt; produces an immutable unadmitted checkpoint candidate or a held result retaining the predecessor. |

Both execute in `src/pilot/acquisition-plans.ts`; synthetic fixtures are in `src/pilot/acquisition-plans-rehearsal.ts`. They expose the standard tenant, input digest, exact source-reference union, unadmitted standing and false authority/measurement-support/execution flags.

## Binding and source policy

A plan explicitly declares its identity, enablement, source enablement, snapshot/incremental mode, optional interval, source ID, adapter ID/version, source-configuration digest, base parameters and cursor policy. The stream-binding digest includes the plan identity, mode, complete source/configuration/parameter declaration and cursor policy. Enablement, polling interval and evidence-reference IDs do not change the stream binding; they remain covered by the complete request digest. A resume cursor cannot also be supplied in the base parameters and silently override the bound cursor policy.

Snapshot mode reuses the exact configured parameters and has no cursor or lookback. Incremental mode supports:

- **Opaque:** exact bounded tokens remain opaque. They are neither parsed as dates nor lexically ranked. A changed position needs the adapter's explicit `ADVANCE` declaration; this calculation does not verify cursor order.
- **Source revision time:** explicitly declared millisecond UTC revision positions may be compared for non-regression. A bounded seconds lookback rewinds only the next query parameter. It never rewinds the candidate's saved position. This is appropriate only when the particular source defines such semantics; USGS content revision time is distinct from event occurrence time.

Neither policy makes the checkpoint a global event-time watermark or proves scientific/source completeness. A finite lookback permits overlapping acquisition and content-addressed duplicates; it does not prove that every late arrival was found. Free-form schedule labels are not parsed and no clock is read implicitly.

## Transition rules

A candidate is produced only when every applicable declared condition holds:

1. The plan and source are enabled.
2. The run's status is `ACQUIRED` or `DUPLICATE`; both the run and source listing are declared complete.
3. The run carries declared durable support with a retained support digest; every nonempty item carries a raw content digest and retained digest.
4. Source/adapter/configuration/parameter binding, prior checkpoint digest, previous position and run content digest match exactly. Run timing is consistent with the predecessor and supplied `now`.
5. No conflict references remain. Artifact/version identities cannot be repeated to inflate progress, and duplicate/acquired outcomes cannot contradict their item receipts.
6. Snapshot cursors remain absent; source-revision cursors do not regress or extend beyond the declared finished time. A nonempty incremental run cannot invent a missing cursor.

Failed, partial, truncated, unsupported or conflicting runs retain their item count, run status, declared references and unchanged predecessor in a held receipt. They produce no candidate. A complete empty poll can record its successful poll time only if its cursor remains exactly unchanged, including preserving null. Advancing to `now`, clearing a previous cursor or otherwise manufacturing cursor progress from an empty run is refused.

These conditions are declarations inside a pure numerical operation. `storageRetentionVerified` remains false; the candidate itself carries `retentionSupport: UNVERIFIED_DECLARATION`. Possessing a digest does not prove actual storage or a provider execution. An acquisition API must verify its actual retained captures, run status, predecessor-job result and source policy before constructing this request. The method never admits source evidence or grants actuation authority.

## History, concurrency and recovery

The candidate binds its predecessor digest and run receipt digest and increments an explicit sequence. It is returned as part of the ordinary compute artifact; there is no last-write-wins checkpoint file. `acquisitionPlanBindingDigest`, `acquisitionRunReceiptDigest`, `acquisitionCheckpointDigest`, and `acquisitionTransitionDigest` expose the canonical SHA-256 commitments used at integration boundaries.

An incorrect expected predecessor, changed configuration, stale run time, repeated predecessor run or cross-tenant claim is refused. Two otherwise valid descendants of the same declared predecessor remain distinct candidates. `globalCheckpointHeadVerified` and `checkpointInstalled` stay false: this method cannot infer a single current head from a caller-selected predecessor. Explicit retained-job references and any later selection/reconciliation remain under the existing governed operational path.

If actual acquisition succeeds but retaining its next candidate fails, the previous candidate still exists and the next invocation can overlap/refetch that range. Content-addressed raw captures and version retention support at-least-once recovery; no distributed exactly-once transaction is claimed.

## Bounds and verification

Requests are limited to 58 KiB, 4,096 JSON nodes and depth 32. Arrays, prototypes, getters, hidden fields, symbols, nonfinite values and authority escalation are checked before evaluation. UTC calendar stamps and intervals are bounded; opaque cursors are at most 2,048 non-control characters. Per-run items are bounded to 128 and source-reference sets to 1,000, subject to the smaller combined retained-request budget.

Focused tests cover interval boundaries and manual/disabled plans; snapshot and opaque/revision cursors; late-arrival lookback; success, duplicates, failed/partial/truncated and empty runs; retention gaps; prior/configuration/tenant/time and lineage substitution; immutable candidate forks; bounded JSON; digest integrity; and supervisor rejection of a self-rehashed forged candidate. The fixture declarations are synthetic and contact no live provider. Actual HTTP capture, PostgreSQL queue, object-store custody and deployment qualification are separate integration checks and must not be inferred from these pure-method tests.

On 2026-10-27, the 17 plan/checkpoint regressions passed using Node 22.23.4, including the independently identified future-predecessor cursor and reserved cursor-parameter injection regressions. The separate `tests/acquisition-capture-e2e.test.ts` exercised the actual `/api/pilot/acquire` route using a real `pilot_api` login, an isolated PostgreSQL database and encrypted S3 test storage. It verified USGS/NOAA supplied-text intake, exact CRLF byte digests, immutable source/request claims, queue and isolated-kernel execution, typed artifact reads and lineage, idempotent retries, conflicting retry rejection, malformed-input partial-capture reporting, encoded-size preflight, role/tenant refusal, compute payload quotas and recovery after an audit database outage. This API test captures caller-supplied text; it does not fetch the declared source URL or establish provider authenticity, commercial rights, external retention enforcement or physical qualification.
