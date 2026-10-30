# Scaling control plane

> Historical foundation and scaling snapshot. Counts, schema and image inventories below describe their original checkpoints. Use [current platform state](../../docs/CURRENT-STATE.md) and the [documentation implementation register](../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) for current scope. Fixture governance remains scoped to the original desk.

The first scalable slice is implemented as a durable computation control plane. It coordinates transformations while the append-only journal remains the only evidence and admission authority.

## Implemented

- Immutable transformation specifications for Node, Python, Rust, and Julia kernels.
- Fail-closed worker startup binding between every locally executable runtime specification and its stored specification, runtime, and immutable image digest; each worker leases only those bound contracts.
- Source, library, schema, resource, partial-input, cache, and invalidation metadata.
- Per-tenant queue, active-job, and payload quotas.
- Idempotent enqueue with input and parameter digests.
- Priority ordering and PostgreSQL `FOR UPDATE SKIP LOCKED` leases.
- Transformation and tenant concurrency limits.
- Heartbeats with cryptographically random per-attempt fencing tokens, unique worker-process identities, expired-lease recovery, exponential retry, and dead-letter events.
- Atomic success transition, separately typed observation and artifact lineage, deterministic cache metadata, and publication outbox.
- Outbox publisher leases and idempotent acknowledgement.
- Credential-bearing worker supervisors dispatch every runtime through a per-runtime Unix-domain socket to a separate executor container. Executors mount no secrets, use `network_mode: none`, validate the immutable specification again, accept one job at a time, and force `UNADMITTED` output. Every kernel runs in a lease-free subprocess with TERM-to-KILL process-group escalation so synchronous or signal-resistant work cannot block either supervisor or executor indefinitely.
- Each executor uses a bounded root bootstrap to bind a mode-`0600` socket owned by supervisor UID `10001` inside a root-owned, non-writable directory, then clears supplementary groups and irreversibly drops to runtime UID/GID `10002` with zero effective capabilities before accepting work. Kernel code cannot connect to, unlink, or replace the supervisor control socket.
- Worker completion/failure, typed lineage, cache/outbox effects, and the hash-linked execution audit commit atomically through scoped database capabilities.
- PostgreSQL 16 integration coverage in CI and a pure reference state machine for fast tests.
- Schema `0005` tenant-scoped cache keys, 14 row-level policies, eight runtime service roles (four runtime-bound workers plus publisher, API, metrics, and reviewer), cost budgets, hash-linked audit/read events, separately typed derived-artifact lineage, and exact-action proposal, review and revocation custody.
- Runtime-specific immutable-image definitions, a supervised outbox service, encrypted object results, Prometheus metrics, and dead-letter/cost alerts.

## Authority boundary

```mermaid
flowchart LR
  A["Append-only journal"] --> B["Observation inputs"]
  B --> C["PostgreSQL compute queue"]
  C --> D["Credential-bearing supervisors"]
  D --> K["No-secret, no-network runtime executors"]
  K --> E["Unadmitted output observations"]
  E --> F["Idempotent outbox"]
  F --> A
  K -.->|cannot admit| G["Admission authority"]
```

PostgreSQL does not become a second journal. The compute schema stores job coordination, lineage, cache metadata, and events awaiting publication. A worker result returns to the journal as evidence and still requires the existing admission boundary.

## PostgreSQL schema

The `scale_runtime` schema contains:

| Table | Purpose |
|---|---|
| `schema_version` | Installed schema revisions. |
| `transformation_contract` | Immutable versioned runtime contracts. |
| `tenant_quota` | Queue, concurrency, and payload limits. |
| `compute_job` | Durable state, lease, retry, result, and error record. |
| `compute_lineage` | Input-to-output Observation edges. |
| `compute_artifact_lineage` | Input Observation-to-derived-artifact edges without mislabelling artifacts as observations. |
| `transformation_cache` | Deterministic result metadata keyed by contract and input. |
| `compute_outbox` | Completion and dead-letter events awaiting publication. |
| `tenant_budget` | Monthly tenant compute limit. |
| `compute_cost` | Idempotent per-job estimated and actual micro-USD charge. |
| `audit_log` | Tenant-scoped hash-linked security and execution history. |
| `action_proposal` | Exact tenant/action/resource/scope/purpose/input binding retained in `HELD` state. |
| `action_review` | Immutable approval or refusal by the separate reviewer identity. |
| `action_review_revocation` | Append-only invalidation of one exact review. |
| `read_receipt` | Tenant-scoped hash-linked governed-read history. |

## Installation

Set the database connection in the environment. Do not place credentials in repository files.

```bash
export SCALE_DATABASE_URL='postgresql://user:password@host:5432/database'
npm run scale:install
```

The command installs the schema and registers the implemented transformations. It does not create a runnable tenant until explicit capacity limits are supplied:

```bash
export SCALE_TENANT_ID='tenant-a'
export SCALE_MAX_QUEUED='1000'
export SCALE_MAX_ACTIVE='16'
export SCALE_MAX_PAYLOAD_BYTES='2097152'
npm run scale:install
```

These values are configuration examples, not approved production thresholds. The product, engineering, and operations owners must set them from measured workload evidence.

The authenticated `POST /api/pilot/observations` boundary requires `pilot:observation-retain`, accepts one exact bounded Observation, and creates the tenant, digest, object key, `UNADMITTED` standing, and non-authoritative stamp on the server. It rejects nested cross-tenant identities and contradictory authority fields, writes an encrypted content-addressed object, reads and validates it back, and appends a resource-bound audit event. Retrying after an audit outage reuses the immutable object.

The governed compute API does not accept source Observation IDs as proof by themselves. Each non-settlement request supplies one `{ observationId, observationDigest }` binding returned by the retention endpoint per source. The API derives the content-addressed tenant object key, reloads the encrypted `pilot.retained-observation.v1` envelope with the retention size bound, and verifies tenant, identity, digest, authority, and exact source coverage before enqueue. Settlement sources are instead resolved inside the retained decision envelope; the verified envelope tenant is carried into the settlement receipt and must match any twin overlay that projects it. Database quota, idempotency, and transformation admission run before a new settlement envelope is written. A settlement is staged with `input_ready=false`, remains counted against queue quota, and is invisible to every lease predicate until the immutable object digest activates the exact tenant, job, idempotency key, and input digest. A storage failure leaves a non-leaseable job that the same idempotent request can safely resume.

## Worker lifecycle

1. Enqueue a versioned transformation with an idempotency key and input Observation IDs.
2. Lease one ready job. PostgreSQL skips rows already locked by another worker.
3. Send the lease-free job and exact registered specification over the runtime's bounded Unix-domain socket. The executor has no database/object secrets and no IP network, rechecks the specification, and runs one job under the declared cancellation deadline. Every runtime kernel executes in a terminable subprocess.
4. Heartbeat long-running work before the lease expires.
5. Complete atomically with output digest, separately typed output Observation and artifact IDs, lineage, cache metadata, and an outbox row.
6. Retry bounded failures with backoff. Expired final attempts enter the dead-letter state.
7. Publish the outbox event to the append-only journal and acknowledge it idempotently.

## Verification boundaries

The Node fixture rehearsal executes all eighty-four Node catalog transformations directly on the host and validates their typed, non-authoritative outputs. Separate supervision regressions execute a catalog kernel across the bounded Unix-domain executor protocol, reject credential-bearing executor environments, terminate a deliberately blocking Node process within the hard bound, and prove that a spawned descendant cannot escape the POSIX process-group cancellation boundary. Compose rendering verifies four secret-free `network_mode: none` executors and per-runtime socket volumes. Worker heartbeats and durable completion/failure calls also have bounded control deadlines; a transition deadline reports an unknown commit state and relies on lease fencing instead of retrying the transition blindly. Immutable-image execution of this topology still requires a clean-source Compose rehearsal and `npm run pilot:rehearse-images` against the current image lock. The real PostgreSQL and S3-compatible governed-compute test runs only when its `CLOSURE_E2E_*` environment variables are supplied. Its current scope covers authenticated observation retention, audit-outage retry, settlement storage-failure staging and recovery, PostgreSQL queueing, the covariance handler and all seventy-six operational handlers through isolated Node children, encrypted objects, typed artifact lineage, outbox creation, governed read, read receipt, and audit creation. It does not exercise the complete production supervisor/executor topology, outbox publisher, or hosted service identities.

## Resource enforcement

Compose gives supervisors a 512 MiB memory limit, 0.75 CPU limit, and 128-process limit. The single-job executors have 64-process limits and runtime caps: Node 768 MiB/2 CPUs, Python 512 MiB/1 CPU, Rust 768 MiB/1.5 CPUs, and Julia 1536 MiB/2 CPUs. Every executor has a read-only root, memory-accounted temporary storage, `no-new-privileges`, no device mounts, no secrets, and no external network interface. Its only control path is the dedicated Unix-domain socket volume shared with its supervisor. The bootstrap receives only `CHOWN`, `SETGID`, and `SETUID`; startup refuses to serve if the post-drop effective capability set is nonzero.

The contract `timeoutMs` is enforced independently by the supervisor and executor; Node additionally applies the declared heap bound. The catalog `memoryMiB`, `cpuMillis`, and `maxConcurrency` remain scheduling and capacity-planning declarations rather than exact per-process cgroup or local parallelism controls: the enforced cgroup cap is the runtime maximum plus interpreter overhead, and each deployed executor intentionally accepts only one job at a time. Scale is added with more isolated executor replicas after benchmark qualification. `gpuCount: 0` is enforced by exposing no GPU devices. In this deployment, `network: "none"` means no IP data-plane interface; the bounded local Unix-domain control socket is explicit and cannot reach PostgreSQL, object storage, or the Internet.

## Still required for a commercial pilot

- Rebuild all six release images (platform app, four workers, and twin) from the clean commit, scan them, sign them, and push immutable manifest digests to the approved registry. Rust and Julia use single-payload stages to remain within bounded VFS builders.
- Configure the documented private Cloudflare R2 source and recovery buckets, scoped service tokens, and bucket-lock rules; enable managed PostgreSQL encryption and continuous backups, then execute the full R2 recovery rehearsal. The current PostgreSQL-only verifier enforces schema `0005`, at least 15 control-plane tables, and the current transformation catalog, but its retained receipt still needs to be regenerated.
- Connect a real OIDC provider, secret manager/KMS, registry identities, and an external alert receiver; run a fresh behavioral isolation probe across all schema `0005` RLS policies and execute key-rotation tests against those providers.
- Approve quotas and transformation concurrency from representative multi-node benchmark evidence. The committed benchmark is measurement-only.
- Keep the currently clean production dependency audit enforced in CI and add container image scanning at promotion.
- Obtain reviewed commercial source rights, name accountable human owners, approve acceptance thresholds, and retain signed approval records.
- Run the one-corridor synthetic shadow workflow before any genuine source or operational decision is admitted.
