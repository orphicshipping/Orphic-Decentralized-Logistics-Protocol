# Commercial pilot gates

| Gate | Implemented evidence | Current decision |
|---|---|---|
| Repeatable build | Standalone Next build plus every application/worker image path passed locally. The build resolves host-only proxy names, injects the CA as a secret, bounds package fetch concurrency/retries, and avoids VFS amplification for compiler runtimes. | Rebuild the final ownership/dependency fixes after the registries recover, then create a clean-commit five-image lock, digests, scans, signatures, and promotion |
| Durable storage | Healthy PostgreSQL, encrypted object envelopes, Cloudflare R2 configuration, bucket-lock probe, provider-neutral backup, recovery-bucket restore, isolated PostgreSQL receipt | Live R2 resources and full object restore receipt remain |
| Workers and outbox | Runtime-specific supervised services and idempotent publisher | Node, Rust, and outbox container rehearsals passed; corrected Python and Julia images require the clean five-image rebuild before the complete multi-runtime workload rehearsal |
| Identity and tenants | OIDC verification, five separate service roles, RLS, secrets, audit chain, durable review revocation/read receipts, and tenant/digest/scope/purpose-bound action review contracts | Schema `0004` and the executed 12-table API/reviewer isolation probe pass locally; a real IdP and hosted isolation exercise remain |
| Monitoring and cost | Metrics endpoint, Prometheus rules, quota and monthly budget ledger; 10,000-job local queue measurement retained | Awaiting external alert receiver and owner-approved performance/cost thresholds |
| Source rights | Narrow source portfolio with explicit rights fields | **Blocked: synthetic shadow fixtures only; commercial use is false** |
| Shadow workflow | Huron South / PE-HD-4360 synthetic rehearsal passed with `HELD`, `UNADMITTED`, and `executed: false` | Ready for owner review; real inputs remain prohibited |
| Human operations | Exact-action approval/refusal/revocation workflow, separate reviewer identity and service, durable held proposal/review schema, and proposed thresholds | Named people, support ownership and owner-approved thresholds remain |
| Security and recovery | Threat model, zero-known-vulnerability production audit, isolated PostgreSQL restore receipt | Awaiting image scans/signatures and full object recovery receipt |

Production and real operational decisions remain `NO-GO`. Completing technical rehearsal cannot supply commercial rights or human approval.
