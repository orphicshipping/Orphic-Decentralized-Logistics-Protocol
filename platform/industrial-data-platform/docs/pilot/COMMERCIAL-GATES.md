# Commercial pilot gates

> Historical checkpoint: image/schema/browser and integration statements below apply to this document’s recorded source. Current durable state/product/read implementations and current image/recovery requirements are summarized in the [platform map](../../../../docs/CURRENT-STATE.md) and [implementation register](../../../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md). Earlier counts and source/service observations are not current qualification.

| Gate | Implemented evidence | Current decision |
|---|---|---|
| Repeatable build | Standalone Next build plus every application/worker image path passed locally. The integrated release lock now also includes the twin image. The build resolves host-only proxy names, injects the CA as a secret, bounds package fetch concurrency/retries, and avoids VFS amplification for compiler runtimes. | Rebuild after the registries recover, then create a clean-commit six-image lock, digests, scans, signatures, and promotion |
| Durable storage | PostgreSQL schema `0005`, encrypted object envelopes, Cloudflare R2 configuration, bucket-lock probe, provider-neutral backup, and recovery-bucket restore tooling | The retained PostgreSQL-only receipt predates `0005`; a current receipt, live R2 resources, and a full object restore receipt remain |
| Workers and outbox | Runtime-specific supervised services and idempotent publisher | Node, Rust, and outbox container rehearsals passed; corrected Python and Julia images require the clean six-image release rebuild before the complete multi-runtime workload rehearsal |
| Identity and tenants | OIDC verification, eight runtime service roles (four runtime-bound workers plus publisher, API, metrics, and reviewer), 14 schema `0005` RLS policies, secrets, audit chain, durable review revocation/read receipts, and tenant/digest/scope/purpose-bound action review contracts | Retained behavioral isolation evidence covers the quota/action/audit/review/read-receipt subset; a fresh full-policy probe, real IdP, and hosted isolation exercise remain |
| Monitoring and cost | Metrics endpoint, Prometheus rules, quota and monthly budget ledger; a 10,000-job measurement is retained from historical commit `86e0f1ac242a` | Awaiting a current representative multi-node benchmark, external alert receiver, and owner-approved performance/cost thresholds |
| Source rights | Narrow source portfolio with explicit rights fields | **Blocked: synthetic shadow fixtures only; commercial use is false** |
| Shadow workflow | Huron South / PE-HD-4360 synthetic rehearsal passed with `HELD`, `UNADMITTED`, and `executed: false` | Ready for owner review; real inputs remain prohibited |
| Human operations | Exact-action approval/refusal/revocation workflow, separate reviewer identity and service, durable held proposal/review schema, and proposed thresholds | Named people, support ownership and owner-approved thresholds remain |
| Security and recovery | Threat model, zero-known-vulnerability production audit, current schema-aware restore tooling, and a retained pre-`0005` PostgreSQL-only receipt | Awaiting a current PostgreSQL receipt, image scans/signatures, and a full object recovery receipt |

Production and real operational decisions remain `NO-GO`. Completing technical rehearsal cannot supply commercial rights or human approval.
