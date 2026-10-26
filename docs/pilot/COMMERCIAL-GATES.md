# Commercial pilot gates

| Gate | Implemented evidence | Current decision |
|---|---|---|
| Repeatable build | Standalone Next build, prior local runtime images, local image lock, bounded retries, and a VFS-compatible single-copy Julia runtime layer | The latest clean-commit build resolved the pinned base image but npm failed all three locked installs at the same 127-second boundary; five current images, registry digests, scans, signatures, and promotion remain |
| Durable storage | Healthy PostgreSQL, encrypted object envelopes, Cloudflare R2 configuration, bucket-lock probe, provider-neutral backup, recovery-bucket restore, isolated PostgreSQL receipt | Live R2 resources and full object restore receipt remain |
| Workers and outbox | Runtime-specific supervised services and idempotent publisher | Node worker and outbox container rehearsal passed; multi-runtime workload rehearsal remains |
| Identity and tenants | OIDC verification, separate service roles, RLS, secrets, audit chain, and tenant/digest/scope/purpose-bound action review contracts | The prior eight-table isolation probe passed; schema `0003` adds action custody and still requires a hosted ten-policy isolation exercise with a real IdP |
| Monitoring and cost | Metrics endpoint, Prometheus rules, quota and monthly budget ledger; 10,000-job local queue measurement retained | Awaiting external alert receiver and owner-approved performance/cost thresholds |
| Source rights | Narrow source portfolio with explicit rights fields | **Blocked: synthetic shadow fixtures only; commercial use is false** |
| Shadow workflow | Huron South / PE-HD-4360 synthetic rehearsal passed with `HELD`, `UNADMITTED`, and `executed: false` | Ready for owner review; real inputs remain prohibited |
| Human operations | Exact-action approval contract, durable held proposal/review schema, named roles, and proposed thresholds | The API cannot insert reviews; a separate reviewer identity/workflow, named people, and owner-approved thresholds remain |
| Security and recovery | Threat model, zero-known-vulnerability production audit, isolated PostgreSQL restore receipt | Awaiting image scans/signatures and full object recovery receipt |

Production and real operational decisions remain `NO-GO`. Completing technical rehearsal cannot supply commercial rights or human approval.
