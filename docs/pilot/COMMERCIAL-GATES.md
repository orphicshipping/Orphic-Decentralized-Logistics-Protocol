# Commercial pilot gates

| Gate | Implemented evidence | Current decision |
|---|---|---|
| Repeatable build | Standalone Next build, runtime Dockerfiles, image-lock script | Awaiting successful image build and registry digests |
| Durable storage | PostgreSQL schema, encrypted object envelopes, versioning and retention configuration | Local deployment package ready; hosted storage not selected |
| Workers and outbox | Runtime-specific supervised services and idempotent publisher | Awaiting container rehearsal |
| Identity and tenants | OIDC verification, separate service roles, RLS, secrets, audit chain | Awaiting real IdP configuration and isolation test |
| Monitoring and cost | Metrics endpoint, Prometheus rules, quota and monthly budget ledger | Awaiting alert receiver and measured workload |
| Source rights | Narrow source portfolio with explicit rights fields | **Blocked: synthetic shadow fixtures only; commercial use is false** |
| Shadow workflow | Huron South / PE-HD-4360 plan and held decision contract | Ready for synthetic shadow rehearsal |
| Human operations | Named roles, approval record contract, proposed thresholds | Awaiting named people and owner-approved thresholds |
| Security and recovery | Threat model, encrypted backup, isolated restore command | Awaiting executed container scan and restore receipt |

Production and real operational decisions remain `NO-GO`. Completing technical rehearsal cannot supply commercial rights or human approval.
