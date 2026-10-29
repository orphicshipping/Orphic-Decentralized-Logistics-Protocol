# Durable local semantic workflow

`calibrated-mass.v1` is one fixed operating workflow over two existing numerical contracts: `measurement.calibration-affine@measurement.calibration-affine.v1` and `estimation.linear-gaussian@estimation.linear-gaussian.v1`. The current catalog inventory is recorded in [current state](CURRENT-STATE.md). The workflow uses the existing retained-observation, encrypted-object, PostgreSQL queue, worker, outbox and audit services; it creates no second ledger, numerical engine or admission authority.

The actual affine-calibration result supplies the next request's measurement and full1×1 covariance. In the synthetic acceptance case, corrected value7 and variance431/20 feed the existing Joseph estimator, producing posterior mean3146/511 and variance1724/511. These checks establish bounded software behavior, not calibrated physical truth.

## Definition and semantic gate

This section describes the `calibrated-mass.v1` graph. `/api/pilot/workflows` also admits the later fixed abstract corridor graph documented in [the corridor workflow](../platform/industrial-data-platform/docs/abstract-corridor-workflow.md). It does not admit arbitrary graphs. An exact retained definition pins the calibration input, retained source references, declared prior and model version, nominal time, clock, frame, units, source partiality/conflicts and covariance/noise assumptions. New definitions must start disabled. Enabling or revising a definition creates another retained revision; expected-revision checks prevent lost updates. A revision cancels active old-revision runs and fences their leases, preserving their steps and cancellation occurrence.

The supported handoff requires scalar mass in kg, the same explicitly known frame/clock/nominal time, matching calibration acquisition time, model version `fixed-scalar-mass.v1`, finite declared prior mean/nonnegative variance, an earlier prior time, stationary transition/observation matrices1, known process variance0, positive propagated measurement variance and an explicit declared-independent noise policy. These are declarations with scientific limits; identifiers alone do not establish real sensor calibration or model applicability. The original numerical contracts retain their own validation and uncertainty semantics.

Missing or null semantic fields remain missing or null. Unknown frame, clock, time, unit, model version, prior or covariance assumptions produce `HELD`, with reasons and retained available calibration output. No estimator job is created for that handoff. A known zero covariance remains `[[0]]`; this workflow holds it because its selected Gaussian child requires positive measurement covariance. No implicit unit/frame conversion, time interpolation, covariance imputation, noise-independence inference or physical-support promotion occurs. Partial/conflicting calibration sources stay governed by the existing calibration contract.

## Durable execution and recovery

Schema0011 adds four tenant-scoped tables inside the existing coordination store:

| Record | Behavior |
| --- | --- |
| `workflow_definition_revision` | Append-only exact definition, retained declaration, revision and digest. |
| `workflow_run` | Bounded coordination state, idempotency, deadline, execution generation and fenced lease. |
| `workflow_step` | Append-only enqueue/completion/failure records bound to actual child jobs and retained requests/results. |
| `workflow_occurrence` | Append-only, digest-linked outer STARTED/HELD/FAILED/RESUMED/COMPLETED/CANCELLED/YIELDED history. |

The API role has one fixed operation capability; controllers have no direct table/function, PostgreSQL, encryption, object-store, reviewer or executor credentials. Schema helpers and raw tables are unavailable to runtime roles. Workflow mutation and its audit commit in one SQL transaction. Existing compute admission still controls contract registration, quotas, budget and child idempotency. There is at most one active workflow lease per tenant and eight globally; per-plan run/history, lease attempts, explicit resumes, operation count and duration are bounded.

A dedicated signed service token needs `pilot:workflow-run`, its exact `workflow_plan` claim and the current definition's service identity. It may claim, heartbeat, inspect or advance an existing operator-started run. It cannot configure a graph, start work, submit arbitrary child payloads/results, select methods, grant authority, fetch caller URLs or run commands. Lease tokens bind tenant, plan, run, definition revision, controller and attempt. Every transition rechecks the current fence against database time.

The trusted broker derives each child request from the pinned definition and actual retained predecessor. It rereads the exact source/request bytes, successful queue job, encrypted result and contract receipt before committing a completed step. Derived observations retain producer job/method/input/output digests and the handoff assessment. The calibration request includes the exact retained definition declaration; the estimator also includes the actual derived calibration observation. A final retained workflow observation references both children. Every such output remains `UNADMITTED`, non-authoritative and execution-unauthorized.

An interruption after a committed child resumes the same run after actual lease expiry, using the original successful job; it does not rerun that child. A real child dead-letter appends a FAILED step and FAILED outer occurrence. An explicit operator `resume`, bound to the latest occurrence digest, starts a bounded new execution generation for unfinished work and preserves the previous failed job, occurrence and completed children. HELD semantics require a corrected definition and new run. Runtime boundary failures retain existing committed history; transient storage/transport failures cannot fabricate a completed child. Cross-service partial writes can leave immutable orphan evidence or an unadmitted old-revision job; they cannot install a stale step or grant authority.

## One control panel and read boundary

The shared terminal supports:

```text
workflow <plan-id>
workflow-run <plan-id> <run-id>
stage workflow
```

`stage workflow` previews an exact JSON operation using the existing confirmation flow. `configure` requires `pilot:workflow-manage`; `start`, `resume` and `cancel` require `pilot:workflow-start`. Start requires the exact expected definition revision/digest and a bounded idempotency key. Resume/cancel require the exact last occurrence digest. No chat message itself authorizes a different action.

Plan/run reads require `pilot:workflow-read`, `x-read-purpose: workflow-inspection` and an explicit planId; run reads additionally require runId. Returned status excludes lease tokens. A signed plan claim cannot widen to another plan/run, and rotating the configured controller also revokes that scoped controller's reads. Ordinary authorized operators retain tenant-wide inspection.

The existing typed source planner reopens that API for UI, fresh export and read-only MCP. Export additionally requires `pilot:export`; MCP additionally requires `pilot:agent-read`. Original source and surface receipts remain distinct. Workflow records have no object/graph/dossier projection. Refused authenticated reads retain bounded denial custody. The exact gateway path uses existing session verification, purpose binding, same-origin JSON writes and body limits.

## Local supervised profile

The opt-in Compose profile `workflow-local` runs `workflow-controller` in the immutable Node image. It uses the dedicated `workflow_controller_token` file, private backend network and exact local JWT endpoint `http://app:3000/api/pilot/workflows`. `PILOT_WORKFLOW_PLAN_ID` defaults to `synthetic-loadcell-mass`. The controller only polls already-started work; it neither mints identities nor enables a plan. Token files are reread on every request for rotation and use the existing strict, bounded service transport.

Host execution uses `npm run pilot:workflow` after configuring `PILOT_LOCAL_REHEARSAL=true`, `PILOT_WORKFLOW_LOCAL=true`, `PILOT_WORKFLOW_API`, `PILOT_WORKFLOW_TOKEN_FILE`, `PILOT_WORKFLOW_PLAN_ID` and `PILOT_TENANT_ID`. Numeric-loopback HTTP or the literal private app:3000 path is allowed only in this explicit local profile. HTTPS retains certificate verification. Other plaintext hosts, URL credentials, query strings, redirects and arbitrary API paths are refused. The container has a read-only filesystem, bounded tmpfs/CPU/memory/PIDs, dropped capabilities and a progress healthcheck.

The current service map requires eleven image roles across 28 declared services. This source addition invalidates older image qualification; build and qualify the current complete release before launching the profile. The local private plaintext transport is not production TLS/identity qualification.

## Backup and qualification

Backup checkpointv3 binds schema0011 and all workflow definition/run/step/occurrence counts and their watermark. It refuses active queued/leased workflows or a changed before/after inventory. Stop the workflow controller with other writers and drain or cancel active runs before the snapshot. Failed/held/finished history remains restorable data. The exact restored capability inventory includes the workflow capability and requires at least34 runtime tables and the four exact workflow table identities, each with its sole exact tenant RLS policy. Historical encrypted schema0009/0010 restore evidence does not qualify populated workflow restoration.

Run the bounded local suite with disposable loopback PostgreSQL/S3 settings already configured:

```bash
cd platform/industrial-data-platform
npm run test:workflows
```

The enabled integration refuses missing service settings instead of silently passing. It creates unpredictable owned databases/buckets/private token directories, leaves shared service passwords unchanged, verifies cleanup and uses actual isolated numerical children with an explicitly synthetic image binding. By default it waits for actual60-second lease expiry; `ORPHIC_WORKFLOW_FAST_CHECK=true` omits only that separately labelled recovery exercise. It never forges successful SQL child states, lease expiry or fence tokens.

Fresh host evidence is recorded in [local-durable-workflows-host.json](evidence/local-durable-workflows-host.json). Immutable image/profile execution, actual browser/gateway delivery, populated encrypted restoration, sustained load and physical model/sensor qualification remain distinct release work. These host checks grant no production, commercial or equipment authority.
