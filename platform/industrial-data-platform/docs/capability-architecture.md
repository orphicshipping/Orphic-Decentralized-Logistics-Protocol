# Capability architecture and current implementation boundary

This document maps the capability layer to the existing platform. The executable source of truth is `src/capabilities/catalog.ts`, `execution.ts`, `submission.ts`, `runtime-catalog.ts`, `gates.ts` and `artifacts.ts`, together with the existing authorities listed below. This is one platform with seven logical bundles. It does not create another catalog authority, queue, database, source-rights reviewer, admission service, booking executor or deployment approval path.

The existing catalog contains 99 transformations: 96 Node implementations and the existing Python STAC adapter, Rust spatial index and Julia corridor model. All remain in `src/scaling/catalog.ts` and their current dispatch/output-validation paths remain in `src/pilot/operations-compute.ts`, `runtime-handlers.ts` and `node-kernel-process.ts`. Existing method IDs, versions, schemas, output receipts, snapshots and legacy submission contracts are preserved.

## Definitions, bindings and bundles

`capability.definition.v1` declares an ID/version, schemas, units, coordinate/time semantics, validity limits, partiality, uncertainty, runtime/resources, source-rights standing, engineering/domain/field scope and independent-validator standing. Unknown declarations are explicitly `UNRESOLVED`. No units, datum, clock, epoch, dynamics, physics or domain qualification are inferred from method labels or source-file grouping.

`capability.implementation.v1` binds that definition to an existing transformation version, runtime, source digest, exact registered spec digest, image digest, libraries and resource contract. Its binding digest commits those fields. There is currently exactly one implementation per transformation. No alternate language implementation or cross-runtime equivalence has been qualified. A pinned image declaration is not evidence that a worker is running or that a numerical model is physically valid. Existing source digests cover the registered entrypoint; the immutable image covers the deployed dependency bytes. This change does not add a transitive source-tree attestation.

Each `capability.bundle.v1` manifest includes its versioned contract members, implementation members, adapter paths, reference fixtures, validator standing and runtime/build files. These are references to existing files, not copied upstream applications. Bundle membership concerns source ownership, not semantic qualification.

| Bundle | Existing source and responsibility |
| --- | --- |
| acquisition | `src/pilot/acquisition-broker.ts`, acquisition extractors/plans/bridge, `python/stac_observation.py`; source acquisition, provider integration and evidence normalization remain separate from use/admission decisions. |
| spatial-foundation | Existing frame, CRS, geodetic, geometry and spatial-index modules; `rust/spatial-index`; explicit spatial contracts remain implementation-specific. |
| analysis | Existing covariance, reconciliation, estimation, measurement, sensing, topology, telemetry and scientific methods; current bounded numerical operators remain in place. |
| simulation-design | Existing dynamics, domain instrumentation, workflow composition, replay/simulation and `julia/corridor_delay.jl`; model-specific qualification remains separate. |
| logistics | Existing `src/logistics` business rules, route/fleet/freight/carrier modules and cost calculation; planning results do not book or dispatch. |
| presentation | Existing facility/render/explanation methods, `src/pilot/surface-read.ts` and `src/components/workbench-shell.tsx`; UI submits and reads the governed contracts. |
| shared-infrastructure | Existing governed write/read, transformation registry, worker, process guardian, PostgreSQL queue, object store, graph/exchange/replay custody and evidence-table contracts. |

## Executable capability submission

`POST /api/pilot/compute` retains the existing `pilot:compute` authentication. Existing requests continue through `prepareGovernedComputeSubmission`. A new exact `capability.job.v1` envelope is adapted into that same submission and queue; no parallel scheduler or persistence authority is introduced.

The new envelope contains the authenticated tenant, selected capability definition digest, implementation/runtime binding digest, immutable request and source observation references, explicit semantics, a resource ceiling, UTC deadline, idempotency key, bounded metadata and its canonical digest. It contains no executable selector, command, arbitrary URL, filesystem path, caller-selected image or inline numerical request. References must use existing content-addressed retained-observation keys. Metadata is bounded data, never interpreted as executable code or provider routing.

The first submit-enabled profile is `uncertainty.covariance-propagate`, scoped strictly to **abstract static linear algebra**. Its retained observation is:

```json
{
  "id": "request-identity",
  "contract": "pilot.capability-request.v1",
  "tenantId": "authenticated-tenant",
  "request": { "contract": "governed-covariance-propagation.request.v1", "tenantId": "authenticated-tenant" }
}
```

The `request` contains the complete existing covariance request, including its input covariance, ordered units, source lineage, frame/basis, Jacobian, output declaration, linearization point and model digest. The adapter compares explicit units/frame/basis against the retained payload and accepts only `NOT_APPLICABLE_STATIC_JACOBIAN` time semantics. Missing/unknown/mismatched declarations reject. It does not certify dimensional correctness, a geodetic datum, a clock, supplied Jacobian provenance, a model's nonlinear validity or physical uncertainty. All other 98 capabilities remain visible and reject capability submission until a reviewed semantic profile is implemented. Their existing legacy submissions continue to work.

The API loads request custody with `PilotObjectStore`, verifies the tenant and content address, resolves the approved source catalog using existing `PILOT_<RUNTIME>_IMAGE_DIGEST` configuration, and fails closed if the selected image is unconfigured. It does not grant `pilot_api` database catalog SELECT. The existing governed source verifier then checks the full source union; existing PostgreSQL enqueue applies quota, registered transformation, idempotency and lease rules. Existing submission custody retains the exact adapted payload and parameters.

The `_capability` payload field is reserved for the server adapter. Its request digest commits the full selection, metadata, semantic declaration, source references, deadline and idempotency key. On **every attempt**, `ComputeWorker` verifies the capability/implementation binding against the actual registered spec, recomputes request/source/input/parameter commitments, checks resource bounds and limits the attempt to the remaining deadline. Changed or expired bindings fail before the handler. A retry uses the same stored request; a changed request with the same idempotency key conflicts. Runtime projection removes the wrapper before invoking existing kernels and reuses existing result validators. Runtime success retains `UNADMITTED` standing.

The deadline is the cutoff for an execution attempt, including the existing result-retention handler, checked before the durable completion transition begins. It is not a guarantee that PostgreSQL completion commits by that instant: completion has its existing separate bounded transition timeout, and the current database contract has no capability deadline field. A strict durable commit-by deadline would require an explicit database owner change; this feature does not promise that behavior.

## Read custody and workbench compatibility

The existing authenticated `GET /api/pilot/instruments` response adds `capabilities` without replacing `transformations`. Its existing `pilot:compute-read`, exact read purpose, read receipt and audit path cover the full response. No public unauthenticated catalog endpoint was added. Existing compute status/result reads add a capability binding projection only for capability jobs and preserve tenant checks, payload redaction, retained-result verification and read receipts. The existing workbench and legacy frontend submission contracts remain unchanged; no new UI flow claims complete capability coverage.

## Independent gates and evidence

`gates.ts` supplies executable assessment transitions for source rights, engineering support, runtime budget, execution (`RUNNING`, `SUCCEEDED`, `PARTIAL`, `FAILED`, `TIMED_OUT`), independent validation, domain qualification and retention. Evidence transitions require content commitments; independent validation requires an explicit distinct validator identity and this exact binding. These pure transitions consume evidence already verified by a trusted owner adapter. A digest or a distinct name alone is not proof of rights or algorithmic independence; no public API accepts caller-supplied gate approvals, and no independent validator has been connected or claimed by this change.

Engineering rehearsal is distinct from commercial or operational use. Existing authenticated numerical compute may run in its explicit abstract rehearsal scope while source rights remain unresolved. Operational eligibility requires source rights, support, budget, successful execution, independently validated output, domain qualification and retention. Unknown source rights block operational/commercial use and admission. Tenant custody is not legal rights evidence.

No transition admits a result. No successful runtime, validation event, retained object, feasible fleet plan or booking intent authorizes dispatch or physical action. The capability layer always leaves admission `UNADMITTED` and physical authorization `EXTERNAL_AUTHORITY_REQUIRED`; `denyCapabilityPhysicalAction` rejects attempts to cross that boundary. Existing source-rights, reviewer/admission, logistics/provider and external physical-execution owners must issue their own decisions. The assessment function is not a durable approval store and is not wired to those external owner decisions yet.

## Language, IPC and acceleration responsibilities

| Language/boundary | Current responsibility and constraint |
| --- | --- |
| TypeScript | Existing UI, API submission/read projection, contracts and control-plane adapters. Existing 96 Node numerical methods are preserved during migration. |
| Python | Existing acquisition, network/provider integration and normalization adapters; logistics provider calls remain separate from decision/admission and physical authority. No arbitrary network access is added to numerical workers. |
| Rust | Existing bounded spatial computation and native adapters. Bounds/supervision is the target systems responsibility; the current TypeScript supervisor and C process guardian remain in place. Durable state remains in the existing PostgreSQL/object-store authorities. This change does not claim a completed supervision migration. |
| Julia | Existing isolated corridor model with `julia/Project.toml` and pinned `Manifest.toml`; future distinct model environments must have separate pinned bindings. No general Julia evaluator or in-process embedding is exposed. |
| C++/CUDA | Optional future acceleration only after qualified equivalence and an end-to-end benchmark including allocation, transfer and synchronization. No C++/CUDA capability binding, GPU execution authorization or thermal-gate bypass is added. Existing compute-energy and industrial thermal-support gates remain separate and unchanged. |
| Arrow / typed arrays | Current executable workers retain bounded JSON. `capability.array-artifact.v1` validates content-addressed tenant references plus explicit dtype, endian, shape, contiguous order, offset and byte length; Arrow file/stream descriptors are compatible with later IPC consumers. It does not decode Arrow bytes, verify object availability, supply buffer lifetime custody or run large arrays through the covariance adapter. Large arrays must remain immutable artifact references; unsupported inline payloads reject. |
| C Data / GPU / jlrs | C Data is an in-process sharing interface, not a network or GPU transport guarantee. No universal zero-copy claim is made. A future jlrs experiment must be benchmarked inside an isolated process and must preserve pinned model environments and termination custody. No jlrs path is implemented here. |

## Durable attempt evidence: exact current gap and follow-on seam

The queue retains the current attempt count, lease owner/token/expiry, current error, terminal job status, final output lineage/digest, cost records, audit transitions and success/dead-letter outbox events. It does **not** retain a complete immutable per-attempt outcome ledger. A failed, partial or timed-out numerical output cannot be assumed retained merely because a job or audit row exists. Read projections explicitly report `NOT_RETAINED_BY_CURRENT_QUEUE_SCHEMA`.

A narrow follow-on should add an owner-controlled attempt record keyed by tenant/job/attempt, bound to the exact capability request/binding digest, registered runtime spec and lease fencing identity. It should record started/completed instants, explicit outcome (including partial/failure/timeout/lease loss), error, measured resources/cost references, retained output/evidence references and independent validation/admission links without promoting standing. Integrate it at existing lease, `completeWithAudit`, `failWithAudit`, expiry recovery and object-retention boundaries; enforce stale-lease refusal and idempotent repeat transitions transactionally. A physical-action receipt remains a separate external authority record. This change deliberately does not edit `postgres.ts` or fabricate such retained outcomes.

## Verification and unverified boundaries

`tests/capability-platform.test.ts` exercises all 99 catalog entries and seven source-backed bundle manifests, immutable-request numerical execution through the existing reference queue/worker/runtime, replay custody, tenant attacks, stale/unknown bindings, unset/mismatched semantics, budget/deadline refusal, bounded metadata, input/code-selector rejection, stable retry identity, runtime pin requirements, independent gates, physical denial and array layout refusal. Existing governed API, runtime, public catalog contract, replay, covariance-scale and forged-output tests cover compatibility.

No live PostgreSQL, Docker, GPU, provider network, deployment, source-rights review, independent numerical/domain validation or physical action was exercised for this feature. Source-level and local runtime verification do not replace release qualification. The remaining 98 capability semantic adapters, full per-attempt durable evidence, independent validator integrations, domain/field qualification, Arrow byte consumers, accelerated implementations and model-specific Julia environments remain explicit follow-on work.
