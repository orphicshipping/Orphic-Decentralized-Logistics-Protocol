# Pilot threat model

## Assets and trust boundaries

The protected assets are source observations, derived results, tenant identity, job and lineage state, audit history, object-encryption keys, database credentials, OIDC tokens, and the append-only journal. The public boundary is the Next.js application. PostgreSQL, workers, the outbox publisher, and Prometheus are internal services. Cloudflare R2, OIDC, and the approved image registry are external trust dependencies. Workers receive an explicit egress network for R2; PostgreSQL and the outbox remain internal-only.

## Attacker capabilities

An unauthenticated Internet client can send malformed or oversized HTTP requests. An authenticated tenant user may attempt another tenant ID, excessive work, role escalation, or object-key traversal. A compromised worker may emit malicious output or try to admit it. A compromised service may read its mounted secrets. An operator may deploy a mutable or unreviewed image. Storage loss, stale backups, expired leases, and failed outbox acknowledgements are expected failure conditions.

## Primary controls

- OIDC signature, issuer, audience, age, tenant, and role verification; fixture tokens are refused.
- Legacy local APIs are disabled in pilot deployments.
- PostgreSQL tenant columns, row-level policies, separate service roles, quotas, leases, and budget limits.
- Tenant-prefixed object keys, authenticated AES-256-GCM envelopes, plaintext digests, versioning, and governance retention.
- Read-only containers, non-root users, dropped capabilities, `no-new-privileges`, internal service network, and immutable image IDs.
- Bounded HTTP bodies and worker output, runtime timeouts, retries, dead letters, and backpressure.
- Hash-linked audit events and idempotent outbox-to-journal publication.
- Every compute or shadow result remains `UNADMITTED`; the operational decision is always `HELD`.

## Residual risks

OIDC availability and key rotation depend on the selected provider. Local Compose does not supply host disk encryption, registry signing, destination-restricted egress policy, a managed KMS, regional failover, or an external alert receiver. R2 bucket-lock administration and account credentials remain high-impact capabilities; runtime and recovery tokens are therefore separated and bucket-scoped. The production dependency audit currently reports zero known vulnerabilities, but final container scans remain required. Commercial source rights and named human approvals are absent.

Repository: industrial-data-platform
Version: working tree after 0c148e0711ede24d97141b445bdf7e41035e107f
