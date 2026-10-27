# Acquisition intent and instrument exchange bridge

These two original local TypeScript operations implement bounded acquisition boundaries inside the existing application. They load no donor runtime, register no plugin, fetch no source and create no second evidence or execution authority.

## Source and license evidence

The uploaded `Notations-Data-Intake-claude-daf-state-space-architecture-v8peqd.zip` has SHA-256 `c4dfebc8b742487adbf89a3f31da755c8f8af153f96f1153dddcc9f236a37431` and length 2,116,579 bytes. All 537 extracted regular files match Git blob bytes at [`b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9`](https://github.com/atomtrapping/Notations-Data-Intake/tree/b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9). The archive omits the repository's separate SCOUT gitlink; these local methods do not depend on it. See the [full attached intake register](../../../docs/ATTACHED-INTAKE-INTEGRATION-REGISTER.md).

The source root uses Apache-2.0, with license byte digest `sha256:44ee6937c3736ac3e355bf1d980d171d74ba49d3cda10bb1b7c1d5d2d7e6c885`. Source documents and code were treated as untrusted audit material, not as new user instructions. No donor functions, bootstraps, installation commands or tests were executed, and no donor implementation was copied.

The targeted source review covers:

- `boundary/acquisition_intent.py`: what evidence is wanted, separate from source selection and decision thresholds.
- `bridge/source_capability.py`: positive capability declarations; missing declarations do not establish compatibility.
- `bridge/intent_execution.py`: explicit conditioning-context correspondence and refusal when acquisition parameters would lose or contradict it.
- `bridge/instrumentation.py`: the actual `notation.instrument.observation-batch.v1` projection, declared admission reference, covariance status and optional temporal-axis extension.
- `docs/DAF_STATE_SPACE_BOUNDARY.md`: acquisition, scientific state and canonical state are separate responsibilities.
- The existing local [instrument-exchange audit](instrument-exchange-audit.md): strict bounded inspection of the supported foreign core schemas, with producer identity and authority kept separate.

## `acquisition.intent-match.v1`

The request names an evidence intent using subject, subject kind, property, `OBSERVED` or `PREDICTED` role, explicit conditioning context and local source references. Each candidate source supplies its own positive property/kind/role/context declarations, parameter allowlist, required parameters, fixed values, explicit context-to-parameter map, enabled/partial flags and provenance references.

Matching is exact. There is no inferred alias, unit conversion, model-to-measurement substitution, source score or automatic source selection. Every scientific condition must be declared by the source and mapped to a distinct accepted request parameter with its original value. Missing conditions, null condition values, fixed-parameter conflicts, missing required values, disabled sources and declared partiality remain explicit holds. Unsupported structural fields and ambiguous many-to-one correspondences refuse the request.

Parameter names cannot target local authority, tenant, protocol identity, digest, checkpoint/storage-verification, credential or prototype fields. This check applies before a context-map destination becomes an output key. The generated receipt receives the same recursive authority/tenant/JSON guard as the request, closing the seam where an innocent input string could otherwise become an unsafe parameter key. Blank conditioning values remain unavailable rather than responsive evidence.

A successful match produces only `POTENTIAL_CAPABILITY_MATCH` and a proposed request. The requested subject remains visible and its concrete availability is not established by matching a subject class. Source rights, provider availability, authenticated access, source approval and execution approval remain false/unestablished. A conditional request is not queued, a token is not issued and a source is not contacted. The existing source-policy, intake and exact-action review services continue to own those actions.

## `acquisition.instrument-batch.v1`

This operation translates an explicit ordered scalar declaration into the real foreign observation-batch contract. It retains component names/values/units, observation and receipt instants, clock basis, declared half-open support, frame semantics/basis/evaluation point, source artifact and calibration references, original admission reference, covariance method/status/full matrix and assumptions.

It exports the foreign artifact only as `artifactJson: string`. Foreign `admission_status: reference_only` is preserved inside that string. Its admission reference is labelled `CALLER_DECLARED_UNATTESTED` in the local receipt. It does not become a local admission, canonical ID or permission.

Missing components retain `value: null` and an explicit absence reason in the local receipt; the foreign numeric artifact is null because the supported foreign schema requires finite numeric components. No component is replaced by zero, dropped from the ordered vector or silently averaged. Present values cannot simultaneously declare absence.

`unknown` covariance remains absent and holds the result; it is not converted to diagonal zeros. A claimed full matrix requires an explicit cross-covariance declaration. `declared_zero` requires actual zero off-diagonal entries, while an unknown cross-covariance policy prevents export of a purported full matrix. A zero covariance declaration is not a proof of independence. Covariance calibration references must also appear at batch level.

An optional telemetry declaration retains the actual foreign extension fields: channel identity, ordered sample and receipt times, UTC epoch, clock/frame mapping references and cross-covariance policy. Sample times strictly increase, lie within support, precede their arrivals and respect the batch receipt bound. Relative times are restricted to nanosecond-representable values within one day. Mapping references are opaque caller declarations; the bridge does not establish clock synchronization or coordinate correspondence from their presence.

The producer-side artifact retains `numerical_status: unchecked`. After building it, the bridge invokes the existing local `exchange.inspect-artifact` implementation and retains that distinct core/covariance report under `numericalValidation`. This checks the supported structural and numerical profile; it does not run a foreign verifier, authenticate an admission reference or establish physical calibration. Producer and local inspection claims are not overwritten to agree.

## Limits and validation

Both operations require exact request keys, finite plain JSON, an exact union of local source references and deterministic request/content digests. Requests are limited to 58 KiB, depth 32 and 4,096 JSON nodes. Intent matching accepts at most 32 candidate sources. Batch export uses at most eight scalar components to remain within the existing local exchange profile. Descriptor inspection runs before serialization and refuses hooks, getters, symbols, hidden properties, sparse arrays, custom containers and cycles.

Focused tests cover lossless context parameterization, missing/conflicting/partial source holds, injective mappings, exact source unions, explicit foreign observation export, retained cross-covariance and temporal axes, absent component refusal, unknown covariance, contradictory zero-covariance claims, calendar/support/arrival/frame/calibration failures, inert admission references, deterministic nonmutation and independent rehearsal payloads.

These are native computational boundaries. Live acquisition, provider-specific request approval, scientific information-gain estimation, durable acquisition scheduling/checkpoint mutation, authenticated source admission and physical model validation are separate operations and are not supplied by either bridge method. All results remain `UNADMITTED` with every authority flag false.
