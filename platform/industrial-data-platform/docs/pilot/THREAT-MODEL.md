# Pilot threat model

## Assets and trust boundaries

The protected assets are source observations, derived results, tenant identity, job and lineage state, audit history, object-encryption keys, database credentials, OIDC tokens, and the append-only journal. The public boundary is the Next.js application. PostgreSQL, credential-bearing worker supervisors, secret-free kernel executors, the outbox publisher, and Prometheus are separate internal trust boundaries. Cloudflare R2, OIDC, and the approved image registry are external trust dependencies. Supervisors receive the database/object networks needed for custody; executor containers receive no network interface and communicate only through a dedicated Unix-domain socket volume.

## Attacker capabilities

An unauthenticated Internet client can send malformed or oversized HTTP requests. An authenticated tenant user may attempt another tenant ID, excessive work, role escalation, or object-key traversal. A compromised worker may emit malicious output or try to admit it. A compromised service may read its mounted secrets. An operator may deploy a mutable or unreviewed image. Storage loss, stale backups, expired leases, and failed outbox acknowledgements are expected failure conditions.

## Primary controls

- OIDC signature, issuer, audience, age, tenant, and role verification; fixture tokens are refused.
- Legacy local APIs are disabled in pilot deployments.
- PostgreSQL tenant columns, row-level policies, separate service roles, quotas, unique process identities, per-attempt lease fencing tokens, and budget limits.
- Fail-closed worker startup binding to stored transformation, runtime, and immutable image digests, with a contract allowlist on each lease query.
- Tenant-prefixed object keys, authenticated AES-256-GCM envelopes, plaintext digests, versioning, and governance retention.
- Read-only containers, non-root users, dropped capabilities, `no-new-privileges`, internal service network, and immutable image IDs.
- Per-runtime executor containers with no mounted secrets, `network_mode: none`, one active request, exact immutable-spec validation, bounded Unix-domain RPC, and CPU/memory/process limits. The control socket is owned by supervisor UID `10001` in a root-owned directory; after binding it, the executor drops to runtime UID/GID `10002` with zero effective capabilities, so kernel code cannot connect to, unlink, or impersonate the socket. Database access, object encryption, retention, and lease fencing stay in the supervisor.
- Bounded HTTP bodies and worker output, cancellation deadlines, retries, dead letters, and backpressure.
- Hash-linked audit events and idempotent outbox-to-journal publication.
- Every compute or shadow result remains `UNADMITTED`; the operational decision is always `HELD`.

## Residual risks

OIDC availability and key rotation depend on the selected provider. Local Compose does not supply host disk encryption, registry signing, destination-restricted supervisor egress policy, a managed KMS, regional failover, or an external alert receiver. R2 bucket-lock administration and account credentials remain high-impact capabilities; runtime and recovery tokens are therefore separated and bucket-scoped. The production dependency audit currently reports zero known vulnerabilities, but final container scans remain required. A malicious kernel can corrupt its own result or terminate its executor, but it cannot open or replace the supervisor-owned socket, read the supervisor's mounted secrets, or reach an IP network; the supervisor revalidates the bounded response and retains custody. The Unix socket is a control capability, so catalog `network: "none"` describes the executor's IP data plane rather than absence of local IPC. Current-source immutable images and this split topology still need a clean release rehearsal. Job completion/failure, lineage, outbox, and execution audit commit atomically. A fenced lease-loss diagnostic remains best effort, while the unchanged leased job remains durable for expiry recovery. Commercial source rights and named human approvals are absent.

Repository: industrial-data-platform
Version: current source review, 27 October 2026
