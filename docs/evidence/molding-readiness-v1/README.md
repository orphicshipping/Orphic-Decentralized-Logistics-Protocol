# Coupled molding-readiness local verification

28 October 2026. This record covers the bounded `logistics.molding-readiness.v1` method and its reuse of the existing resin assessment, operational catalog, custody, queue, isolated worker and retained result path. See the [operating model and contract boundaries](../../COUPLED-MOLDING-OPERATING-MODEL.md).

The clean starting source was `4f91fdfc56dde67ff09f92ca6638d0aa5d3da1cc`. [Verification metadata](verification.json) binds exact candidate source/test bytes over that baseline. [Manifest](manifest.json) hashes the retained artifacts; `.gitattributes` preserves their exact bytes. These identify the tested source and evidence, not immutable images or a deployment certificate.

## Checks and scope

| Check | Result | Evidence and limits |
| --- | --- | --- |
| Domain tests: new readiness plus existing resin assessment | 37 passed, zero failures/skips | [Domain log](logs/domain.log): 19 new cases plus 18 existing resin cases. Covers interval arithmetic, parallel installation, critical ties, missing prerequisites, exact compatibility, expiry at later use, partial/future/conflicting support, tenant/lineage/resource boundaries and forged-output refusal. |
| Merged affected backend regression | 172 passed, zero failures/skips | [Merged log](logs/merged-verification.log): all 91 operational fixtures traverse in-memory retained evidence, governed queue, isolated Node execution, supervisor and artifact/outbox; also request/profile, workbench, pure API-import and capability regressions. This is not the complete backend/native suite. |
| Compiled HTTP/API with actual local PostgreSQL and encrypted S3-compatible objects | 2 passed, zero failures/skips | [HTTP log](logs/compiled-http.log): both new molding and original resin methods; OIDC fixture identities, retained requests, wrong-role/tenant denial, tampering refusal, idempotency, isolated process, retained result/read receipt and publisher-scoped completion outbox. |
| Root twin/control-panel build | 376 passed, zero failures/skips; TypeScript and Vite passed | [Root log](logs/root-build.log). Existing projection chunk remains above 500 kB; no new UI or rendering benchmark is claimed. |
| Backend typecheck, lint, handoff inspection and host Next build | Passed | [Types](logs/types.log), [lint](logs/lint.log), [inspection](logs/inspect.log), [host build](logs/backend-build.log). Empty typecheck output is expected; its exit status is recorded separately. |
| Root and backend dependency audits, including development dependencies | Zero reported vulnerabilities | [Root audit](logs/root-audit.log), [backend audit](logs/backend-audit.log), `npm audit --audit-level=high`. No dependencies or lockfiles changed. |

Test groups overlap; their counts must not be summed into a new total. The [catalog snapshot](catalog-snapshot.json) declares 102 capability definitions, 103 bindings, 99 Node methods and 91 operational methods. Four new-style capability-job profiles remain enabled; 98 semantic adapters remain unresolved, including this method. The existing operational request profile retains exact request/source custody.

## Reproduced failures and corrections

- The [initial missing-method check](logs/before-missing-method.log) failed as intended at the clean starting source. Registration, execution, fixture and tests were then implemented.
- An [intermediate TypeScript check](logs/before-types.log) failed because a required-role list widened to `string` before a typed set lookup. An explicit constant role tuple corrected the type boundary. The final contract also split machine installation from tool setup, so they do not wait unnecessarily for mold arrival.
- An earlier merged run stopped before its final TAP summary and had no recoverable process/exit receipt after the tool session ended. It is not counted as a pass. The retained merged log is the fresh complete run. Intermediate direct-handler checks are not substituted for the final compiled HTTP checks.

No claimed final success is based on a skipped integration gate. Exact commands, runtime identity, counts and exit statuses are retained in [verification metadata](verification.json).

## Synthetic model and authority limits

[Synthetic request and receipt](synthetic-example.json) contain fictional declarations only. Material expediting alone leaves the baseline readiness interval unchanged while the mold is the latest-endpoint driver. Earlier tooling changes the binding constraint; the combined plan advances the supplied endpoints. Those arithmetic outcomes do not prove observed improvement, production qualification, full cost or profit.

The HTTP fixture registers a digest of 64 repeated `7` characters solely as a protocol stand-in. The actual worker is an isolated host Node process; **no physical immutable image with that identity is asserted**. Host Node is v24.19.0; the declared worker is Node22.23.4. The host build/HTTP checks do not qualify that immutable runtime or the whole release.

Every result remains `UNADMITTED`. Source references and deterministic supervisor recomputation are not independent source or domain validation. Production readiness, equipment movement, material substitution, residual valuation, profitability and external-action authority stay false. There is no real customer/source capture, broker registration, booking, rigging dispatch, customer notification, learned model, GPU execution, live source monitoring, equipment valuation or field/production qualification in this increment. Earlier whole-image/recovery and hosted controls remain open.
