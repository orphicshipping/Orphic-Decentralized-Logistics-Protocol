# Resin shipment assessment: local verification

28 October 2026. [Feature and operating limits](../../RESIN-SHIPMENT-ASSESSMENT.md) · [Verification data](verification.json) · [Artifact manifest](manifest.json) · [Synthetic input/output](synthetic-example.json) · [Source catalog snapshot](catalog-snapshot.json)

This increment implements a bounded advisory calculation and registers it through the existing governed compute path. It does not activate recurring monitoring, source acquisition, bookings, notifications, material substitution or physical handling. The example contains fictional parties/grades and synthetic customer/transport declarations. No real commercial shipment, measured sensor truth or approved material substitution is represented.

The verification data binds the clean starting commit and the exact modified source/test bytes. Retained logs include the initial missing-method regression and corrected implementation/test failures as well as the final checks. Groups overlap; their counts must not be summed as independent coverage.

Final checks: the merged backend group passes 152 tests with 0 failures / 0 skips; the separate compiled HTTP/PG/S3 path passes one test with 0 failures / 0 skips; the root build passes 376 tests plus TypeScript/Vite; the backend production host build, lint and handoff inspection pass. The 18 domain tests are included in the 152-test group. This is not a complete all-language/all-image or whole-system test run.

The HTTP integration test requires `ORPHIC_RESIN_INTEGRATION_TEST=true`, the existing loopback `CLOSURE_PRODUCT_PG_URL` and `CLOSURE_E2E_S3_ENDPOINT` fixture settings, and `CLOSURE_PRODUCT_HTTP=true` after `npm run build:local`. Without opt-in it skips; that default invocation is not execution evidence. The verification JSON records the exact commands without credential values.

| Requirement | Evidence |
| --- | --- |
| Preserve a 4–6-day delay range and expose stock/process impact | Domain tests and synthetic example: November14–16 arrival, 1–3-day stock-cover exposure and a straddled November15 process deadline |
| Critical-lot expedite remains scoped to its allocation | 20kg candidate versus 1,000kg total; insufficient mass/capacity held; full shipment coverage remains false |
| Preserve unknown, partial, stale, conflicting and future evidence | Domain refusals/holds, exact lineage and as-of receipt/conflict tests |
| Separate a complete negative assessment from incomplete support | Explicit completeness regression; a late or unsupported option may be held while assessment completeness remains true |
| Bound alternatives and material approvals | Exact shipment/customer/producer/grade/specification checks; no substitution authorization, cost/currency optimization or physical action |
| Preserve the shared runtime and evidence boundaries | Catalog/public profiles, API-import separation, existing operation portfolio, isolated Node kernels, supervisor recomputation, source/request/result tamper checks and tenant denials |
| Exercise actual persistence and authenticated HTTP | Local OIDC signatures/JWKS, scoped PostgreSQL roles, encrypted S3-compatible storage, duplicate submission, changed-request refusal, governed result read and a single completion record leased by `pilot_publisher` as `pilot-outbox` |

The compiled HTTP check starts owned loopback Next services and executes a real isolated Node child against temporary local databases/buckets. Its immutable-image digest is an explicitly synthetic protocol stand-in, not a built container. The fixture cleans up only its owned services/database/bucket. It sends no customer message or carrier request.

Host runtime is Node24.19.0; the declared backend image uses Node22.23.4. A host build and HTTP pass do not qualify that immutable image or the full composed release. Native Julia/Rust/CUDA, field measurements, independent scientific/domain validation, whole-system security certification and deployed workload monitoring were not newly qualified. No GPU test, paid source, external account creation or live operational decision occurred.

Failures corrected during implementation are preserved in the verification record: stale test lineage after removing a capacity object; an outbox test using an unsupported publisher identity; catalog totals and the new fixture's required pilot source-ID prefix; and a completeness regression that originally conflated a held outcome with partial evidence. These were resolved before the final source checks; historical intermediate passes are not substituted for the final candidate.
