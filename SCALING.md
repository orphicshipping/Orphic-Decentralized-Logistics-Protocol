# Scaling control plane

The first scalable slice is implemented as a durable computation control plane. It coordinates transformations while the append-only journal remains the only evidence and admission authority.

## Implemented

- Immutable transformation specifications for Node, Python, Rust, and Julia kernels.
- Source, library, schema, resource, partial-input, cache, and invalidation metadata.
- Per-tenant queue, active-job, and payload quotas.
- Idempotent enqueue with input and parameter digests.
- Priority ordering and PostgreSQL `FOR UPDATE SKIP LOCKED` leases.
- Transformation and tenant concurrency limits.
- Heartbeats, expired-lease recovery, exponential retry, and dead-letter events.
- Atomic success transition, observation lineage, deterministic cache metadata, and publication outbox.
- Outbox publisher leases and idempotent acknowledgement.
- Worker dispatch with contract-specific timeouts and forced `UNADMITTED` output.
- PostgreSQL 16 integration coverage in CI and a pure reference state machine for fast tests.
- Schema `0004` tenant-scoped cache keys, 12 row-level policies, five service roles, cost budgets, hash-linked audit/read events, and exact-action proposal, review and revocation custody.
- Runtime-specific immutable-image definitions, a supervised outbox service, encrypted object results, Prometheus metrics, and dead-letter/cost alerts.

## Authority boundary

```mermaid
flowchart LR
  A["Append-only journal"] --> B["Observation inputs"]
  B --> C["PostgreSQL compute queue"]
  C --> D["Python, Rust, Julia, Node workers"]
  D --> E["Unadmitted output observations"]
  E --> F["Idempotent outbox"]
  F --> A
  D -.->|cannot admit| G["Admission authority"]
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

The command installs the schema and registers the six implemented transformations. It does not create a runnable tenant until explicit capacity limits are supplied:

```bash
export SCALE_TENANT_ID='tenant-a'
export SCALE_MAX_QUEUED='1000'
export SCALE_MAX_ACTIVE='16'
export SCALE_MAX_PAYLOAD_BYTES='2097152'
npm run scale:install
```

These values are configuration examples, not approved production thresholds. The product, engineering, and operations owners must set them from measured workload evidence.

## Worker lifecycle

1. Enqueue a versioned transformation with an idempotency key and input Observation IDs.
2. Lease one ready job. PostgreSQL skips rows already locked by another worker.
3. Run only the registered handler and its declared timeout.
4. Heartbeat long-running work before the lease expires.
5. Complete atomically with output digest, output Observation IDs, lineage, cache metadata, and an outbox row.
6. Retry bounded failures with backoff. Expired final attempts enter the dead-letter state.
7. Publish the outbox event to the append-only journal and acknowledge it idempotently.

## Still required for a commercial pilot

- Rebuild all five locally passing images from the clean commit, scan them, sign them, and push immutable manifest digests to the approved registry. Rust and Julia use single-payload stages to remain within bounded VFS builders.
- Configure the documented private Cloudflare R2 source and recovery buckets, scoped service tokens, and bucket-lock rules; enable managed PostgreSQL encryption and continuous backups, then execute the full R2 recovery rehearsal. The isolated PostgreSQL restore already passes.
- Connect a real OIDC provider, secret manager/KMS, registry identities, and an external alert receiver; repeat the locally passing tenant-isolation probe and execute key-rotation tests against those providers.
- Approve quotas and transformation concurrency from representative multi-node benchmark evidence. The committed benchmark is measurement-only.
- Keep the currently clean production dependency audit enforced in CI and add container image scanning at promotion.
- Obtain reviewed commercial source rights, name accountable human owners, approve acceptance thresholds, and retain signed approval records.
- Run the one-corridor synthetic shadow workflow before any genuine source or operational decision is admitted.
