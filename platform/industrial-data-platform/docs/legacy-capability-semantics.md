# Reviewed legacy capability semantics

The 98 formerly unresolved legacy methods now have explicit adapters for the existing `capability.job.v1` submission, lease, isolated execution, validation and result-retention path. They continue to use the existing registered implementations. The 16 existing explicit capability profiles keep their original schemas and semantics.

| Registry | Methods | Scope |
| --- | ---: | --- |
| `src/capabilities/legacy-profiles-scientific.ts` | 35 | Measurement, estimation, geometry, inference, scientific fields, sensing and spatial methods |
| `src/capabilities/legacy-profiles-domain.ts` | 33 | Logistics, routing, fleet, booking, vessels, environmental/facility analysis, simulation, industrial observations and twin queries |
| `src/capabilities/legacy-profiles-infrastructure.ts` | 30 | Acquisition, provenance, exchange, composition/replay, telemetry, graph/table transformations, cost, registration, reconciliation and settlement |

This is a closed registry. Adding a kernel to the transformation catalog does not opt it into modern submission. Every entry pins the method version, exact input/output schemas and implementation owner, and supplies reviewed units, coordinate conventions, time/support conventions, uncertainty meaning, limits, convention selectors and source-specific reference tests. Runtime source/image identity and resource/network budgets remain bound by the existing implementation specification.

## Immutable convention fitting

`legacyCapabilitySemantics(methodId, retainedPayload)` builds the small command metadata:

```ts
{
  scope: "PINNED_METHOD_CONVENTIONS",
  method: "measurement.clock-affine",
  profileDigest: "<SHA-256 of the reviewed literal profile>",
  conventionsDigest: "<SHA-256 of the selected retained conventions>",
  effects: "ADVISORY_NO_EXTERNAL_ACTION"
}
```

The profile digest uses `capability.method-conventions.v1`. The convention digest uses `capability.method-convention-values.v1`. Repository-owned JSON pointers select the named unit, frame, clock, validity/support and partiality declarations in the separately retained request. Wildcards preserve array order and object key identity. Missing, null and present values have different commitments. Exact embedded foreign JSON is committed where the original parser owns the nested conventions; no second permissive parser guesses their meaning.

The full payload remains bound by its immutable request observation digest. The convention commitment is additional protection: retaining a changed payload under a new content address does not let an old command silently inherit changed units, time, support or interpretation. Every lease validates the same binding again before projecting the original kernel input. No arbitrary expression, executable path, URL, source code or caller-selected selector is accepted through this profile.

The modern envelope retains its existing 16 KiB command/64-source-reference limits. The convention builder accepts only finite plain JSON, at most 128 KiB, 65,536 values and depth 64. The existing queue, retained-source and individual kernel limits may be smaller and remain controlling. Advertising an adapter does not enlarge a kernel's domain or resource ceiling.

## Explicit boundaries

- Existing source-specific validators still reject wrong schemas, unsupported units/frames, malformed clocks, invalid support, incomplete lineage and out-of-domain inputs. The registry does not invent missing physical meaning or perform conversions.
- Results remain `UNADMITTED`; domain/field qualification and independent validation remain unresolved. Independent boundary fixtures and supervisor recomputation provide engineering evidence. Recomputing the same numerical method is not an independent scientific oracle.
- A solver's accepted/eligible/executable-cost result retains its existing narrow meaning. It never supplies permission to book, pay, operate equipment, certify calibration or admit canonical state.
- Workflows, investigations and replay commit their bounded child payloads and declared bindings. Child compatibility and custody checks remain in their existing kernels/controllers; a matching replay does not establish independent verification.
- Profiles are frozen at runtime. A changed version, schema or implementation owner fails compatibility checks and requires a reviewed profile update.

## Settlement custody

Settlement has a dedicated bridge because its sources already belong to an immutable decision envelope. Its modern request payload is exactly:

```ts
{ tenantId, decisionEnvelope, retainedInputDigest, settlement }
```

`retainedInputDigest` is the existing `retainedEnvelopeDigest(decisionEnvelope)`, not an ad hoc JSON hash. The decision must already exist at its tenant-scoped content-addressed object key. Admission validates that retained object, reconstructs the legacy preparation and checks that the normalized result exactly equals the retained request.

For this method only, `sourceEvidence` is an empty array. Caller-provided replacement observations are refused. The decision's source IDs are checked again at every lease. The existing staged retained-input activation and worker decision binding still apply; the adapter neither overwrites decision history nor grants financial authority.

## Verification

`tests/legacy-capability-semantics.test.ts` performs 199 tests across all 98 entries:

1. Exact registry metadata, frozen configuration and reference-file checks.
2. Modern submission for every fixture, altered profile/convention/effect rejection, every reachable named-convention mutation, foreign-tenant and retained-byte tampering checks.
3. Actual guarded Node execution for every newly adapted method through the reference queue, lease validation, existing supervisor validator, immutable result re-read, idempotent replay and completion outbox.
4. Missing versus null support, accessors/non-JSON input, and settlement missing/forged decision custody checks.

The test object store and queue are isolated in-memory fixtures. Worker processes and validators are real. The declared image digest in this suite is a protocol fixture, not evidence of a built/deployed container. PostgreSQL, object-store recovery, current image qualification and full-system repetitions remain the separate release suites.

Run from `platform/industrial-data-platform` with the pinned Node 22 runtime:

```bash
node --import tsx --test tests/legacy-capability-semantics.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

Each registry also links the original method's focused reference and boundary suites. These preserve method-specific numerical/domain distinctions instead of treating generic command acceptance as scientific qualification.

The existing explicit replay API also reconstructs a completed operational job from its separately verified request observation. The durable job retains the `_capability` or workflow wrapper; that wrapper is not passed into the numerical child or its input comparison. Historical request inspection does not reuse or extend an expired execution deadline. `tests/capability-replay.test.ts` runs both legacy and modern originals through guarded workers and then through a fresh explicit replay, checking matching numerical/content results, unchanged historical custody and rejection of forged/missing/foreign retained requests. The endpoint's existing registered-operation and no-recursive-replay limits remain controlling.
