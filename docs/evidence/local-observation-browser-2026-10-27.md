# Local observation and refused-read browser qualification

The current built control panel and compiled API/reviewer passed **38 browser checks**, including all 32 checks from the earlier read qualification. The run made **47 actual browser HTTP requests**, produced **four verified fresh downloads** and reported **zero uncaught page errors**. The authenticated catalog returned 99 registered method declarations. Six HTTP 403 responses and one HTTP 404 response were expected refusal cases.

[Machine-readable receipt](local-observation-browser-2026-10-27.json), SHA-256 `4b91b408b69e1aaf412f37c6cc55f22d544c88b728197afe5ce0d87fa6be09cf`, binds 27 implementation hashes to backend build `mJBfygBhdqum0ziscZqbq`. The implementation hashes remained unchanged during execution and matched again after cleanup.

| Requirement | Observed evidence |
| --- | --- |
| Exact observation inspection | `observation <id> <sha256:digest>` reached the compiled observations GET route and returned the matching retained envelope. Partial coverage, explicit zero/null, an absent field, the original time interval and conflicts were preserved. Standing remained `UNADMITTED`, with `authoritative=false`. |
| Fresh observation export | The preview sent only the observation identity/digest selector. Export reopened the source, returned a new source receipt linked to export custody, and downloaded JSON equal to that exact fresh HTTP response. |
| Current observation permission | An identity lacking `pilot:observation-read` received no observation bytes or allowed-result receipt. PostgreSQL contained its digest-only `DENIED` receipt and linked `read.denied` audit; the terminal displayed the refused-read receipt hash. |
| Tenant attribution | A verified tenant-b identity requesting the tenant-a workspace received no observation content, allowed receipt or denial receipt. Receipt and audit counts in both tenants stayed unchanged. |
| No same-id fallback | An unknown digest for an existing observation identity returned 404 and durable refusal custody rather than returning another version of that identity. |
| Shared agent boundary | The read-only MCP tool inspected the same exact partial observation using `pilot:observation-read` in addition to its agent role. Existing MCP discovery, resource-permission and invented-execution-tool refusal checks still passed. |
| Existing workflows | The real local encrypted intake, temporal state, guarded isolated Node computation, immutable dossier, separate reviewer service, reviewed recipient delivery, grant revocation, correction acknowledgement and tenant-generation cancellation checks all passed. Geographic navigation, keyboard behavior, browser-storage absence and the 375px layout also passed. |

Four selected authenticated refusals were checked directly against their PostgreSQL receipt/audit rows: missing export permission, missing observation permission, an unknown observation digest, and export after recipient grant revocation. Those rows retained bounded policy metadata and request digests, with null result digests/counts. They contained no source bytes, observation identities/digests or bearer tokens. The earlier cached delivery still could not be exported after its grant was revoked.

The successful command ran from `platform/industrial-data-platform` after private disposable fixture settings had been loaded:

```bash
ORPHIC_CONTROL_REHEARSAL=true \
ORPHIC_BROWSER_MODULE=/tmp/orphic-read-browser/node_modules/playwright-core/index.mjs \
node --import tsx ../../scripts/rehearse-control-panel.ts \
  ../../docs/evidence/local-observation-browser-2026-10-27.json
```

Chromium `154.0.8037.57` and isolated `playwright-core@1.64.1` were used. The command exited 0 and completed fixture cleanup. Syntax, standalone strict TypeScript and diff checks passed. This task changed only the browser harness and this new evidence pair.

Two harness issues were corrected before the completed run: an older assertion counted every export receipt when it needed to count only `ALLOWED` receipts now that refusals are retained; and response-body capture was moved before blob download because Chromium could discard the HTTP resource identifier afterwards. The download-versus-fresh-response equality assertion remains in place. Neither issue required a production change.

This qualifies the listed synthetic local workflow through a loopback bearer-preserving relay, actual PostgreSQL and encrypted S3-compatible storage. Cookie/session/CSRF gateway tests, broader denial-capability tests and the native process-guardian adversarial tests are separate evidence. It does not qualify deployed image identity, live data rights, physical/GPU systems, model accuracy, production throughput or operational authority. Geographic rendering used synthetic data and headless SwiftShader.
