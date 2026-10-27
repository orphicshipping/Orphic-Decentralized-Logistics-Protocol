# Local control-panel read qualification

The current built frontend and compiled API/reviewer passed **32 browser checks**, with **41 actual API requests**, **three downloaded files** and **zero uncaught page errors**. The authenticated catalog returned **99 registered method declarations**. Four HTTP 403 responses were required denial cases.

[Machine-readable receipt](local-read-browser-2026-10-27.json), SHA-256 `7331b831dcc7b7eeaa17764ea24f0b058a1d365d7f57ff8c81ac3c83e0bd0549`, records the requests, checks, 17 implementation hashes and backend build `wxT9OsR7BJkbkBwOpOevE`. Every recorded implementation hash was checked again after execution and remained unchanged.

| Requirement | Observed evidence |
| --- | --- |
| Export requires an explicit action | Preview and cancel made no API call and created no download. |
| Current export authority is required | A verified identity without `pilot:export` received 403 despite already having inspected the catalog; no export receipt was created. |
| Exports reopen the source | The confirmed request sent only the exact source selector and export surface. Its source receipt differed from the earlier inspection receipt. Each downloaded JSON file equalled the exact fresh HTTP response. |
| Reviewer custody stays in its own service | An exact-action export went through `/api/pilot/review/read` to the separate compiled reviewer process and returned linked source/export receipts. |
| Recipient grants remain current | Delivery export retained the grant, delivery identity and original purpose. Independent grant revocation then blocked export of the bundle still displayed in the result pane. |
| Agent access preserves resource permissions | MCP initialization, one-tool discovery and fresh catalog inspection succeeded. `pilot:agent-read` alone could not read that catalog; an invented execution tool was rejected without enqueuing work. |
| Tenant generations cannot leak responses | A delayed catalog response was discarded after A→B→A. Actual programmatic workspace input events during an in-flight export aborted/discarded that request and produced no download. The native modal deliberately prevents ordinary outside interaction. |
| Existing workflows persist | Encrypted source intake, a temporal claim, isolated Node computation, immutable dossier assembly, four exact reviews, delivery and correction-specific acknowledgement all used the real local services. Geographic commands, embedded identity rotation, keyboard focus and a 375px layout passed. |

Execution used Chromium `154.0.8037.57` through an isolated `playwright-core@1.64.1` installation. The harness ran from `platform/industrial-data-platform` with private disposable fixture settings already loaded:

```bash
ORPHIC_CONTROL_REHEARSAL=true \
ORPHIC_BROWSER_MODULE=/tmp/orphic-read-browser/node_modules/playwright-core/index.mjs \
node --import tsx ../../scripts/rehearse-control-panel.ts \
  ../../docs/evidence/local-read-browser-2026-10-27.json
```

The command exited 0 and completed fixture cleanup. Harness syntax, standalone strict TypeScript and diff checks also passed. No production files, dependencies or lockfiles were changed by this qualification task.

This exercises a loopback bearer-preserving relay, signed synthetic identities, actual PostgreSQL and encrypted S3-compatible storage. Cookie/session/CSRF gateway qualification is recorded separately. It does not establish deployed image identity, live data rights, model accuracy, physical hardware or GPU qualification, production workload capacity or operational approval. Geographic rendering used synthetic data and headless SwiftShader.
