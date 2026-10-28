# Durable local acquisition

The acquisition controller uses the existing observation-retention, compute queue, isolated extractor, encrypted object and audit services. It introduces no second ledger or source-admission authority. The numerical catalog remains99 methods.

The new `/api/pilot/acquisition` broker stores four tenant-scoped aggregates in schema `0010`: append-only plan revisions, leased runs, append-only captured/verified page records and append-only installed checkpoints. A checkpoint records bounded processing of an adapter-declared listing. Provider authenticity, scientific completeness, commercial rights and physical execution authority remain unestablished. Original missing fields, partial coverage, exact UTF-8 text, CRLF, zero and null survive encrypted retention.

## Control and custody

New plans must start disabled. `configure` supplies an exact validated control and expected prior revision. Enabling, disabling, changing interval/bounds or changing the controller identity creates a new control revision and fences old leases. Source/adapter/configuration/cursor changes require a new plan identity. Reusing an earlier disabled configuration creates a new revision; identical retry of the current control remains idempotent.

A controller token needs only `pilot:acquisition-run`, a verified service identity matching the plan's `controllerServiceId`, and a signed `acquisition_plan` claim equal to the requested plan. It receives no database, object-store, encryption, reviewer or executor credentials. The broker verifies its normal configured issuer, audience, signature, age and tenant. Token files are reopened for every request, so rotation requires no controller restart. Configuration and status inspection require distinct management/read roles.

Due claims are serialized and limited to one active run per tenant and eight globally. A claim checks compute pressure; ordinary compute admission still enforces current quota, budget, contract and idempotency independently. Each lease carries an opaque token, attempt and control revision. Heartbeat, page capture/verification, failure and installation recheck the exact unexpired fence and the current revision. Database time controls leases and deadlines. Claims and state changes retain transactionally linked audits.

The broker derives stable source/request/job identities from the stream binding, listing/page identity and exact content. It retains both source and request through the shared write services, then submits the existing extractor. A captured page becomes verified only after the broker rereads the encrypted source/request and the exact successful retained result and verifies their submission and byte bindings. Partial object writes or a lost API reply can leave harmless immutable orphan evidence. They cannot install a stale checkpoint.

Final installation rereads every verified page/result, retains an installation-support observation, and atomically compares the base head, appends the next checkpoint and closes the run with its audit. Concurrent stale callers cannot install another descendant. Interrupted controllers recover the same run and already committed pages after lease expiry. No SQL fixture edits are needed for this recovery.

Page count, items, delivered bytes, duration, attempts and operation counts are bounded. Page-token cycles, conflicting duplicate identities, changed listings and missing result support are refused. Exhausting a bound with further pages produces partial/dead-letter custody and preserves the prior head. Opaque cursors are never sorted or interpreted as a global completeness watermark. A complete empty poll preserves the prior position, including null.

## One workbench

The existing terminal supports:

```text
acquisition <plan-id>
stage acquisition
```

The first command opens a purpose-bound current status/history read. The second stages an exact JSON broker operation for explicit review and confirmation. `configure` requires `pilot:acquisition-manage`; reads require `pilot:acquisition-read`. GET accepts only `planId` and `x-read-purpose: acquisition-status-inspection`. Raw page text is never returned by status, and lease tokens are excluded.

The shared typed read planner reopens this original permissioned source for UI, fresh export and read-only MCP inspection. Export additionally requires `pilot:export`; MCP additionally requires `pilot:agent-read`. Source and projected receipts remain separate. Acquisition has no object, graph or dossier projection. The exact gateway path accepts GET/POST with the existing signed session, same-origin JSON write and body limits. Authenticated refusals retain bounded denial custody; anonymous or foreign-tenant identities cannot manufacture it.

## Local portfolio and supervision

The only installed acquisition adapter is `synthetic.usgs-pages.v1` at version `1`. Its exact parameter is `portfolio: "synthetic-huron-usgs"`. It is enabled only when the API is explicitly configured with both `PILOT_LOCAL_REHEARSAL=true` and `PILOT_ACQUISITION_SYNTHETIC=true`. Request bodies cannot activate this test adapter or supply URLs, headers, executable names or plug-ins. Live USGS/NOAA/source-rights qualification remains separate work.

The opt-in `acquisition-local` Compose profile supervises `acquisition-controller` in the immutable Node image. Its dedicated `acquisition_controller_token` secret contains a short-lived signed service JWT. The controller's built-in synthetic source listens on an ephemeral numeric loopback port inside that process. It calls the one fixed private local broker endpoint `http://app:3000/api/pilot/acquisition` on the private backend network. The broker verifies its service JWT directly; this service does not impersonate a browser-cookie session or use the public gateway. This plaintext private Docker transport is a local-rehearsal profile, not production TLS qualification. Its filesystem is read-only with bounded tmpfs, CPU, memory and PID limits and no added capabilities. The profile is off by default and does not create or mint identities.

`PILOT_ACQUISITION_PLAN_ID` selects the declared plan. Host-local execution can instead configure exact `/api/pilot/acquisition` and `/acquisition/pages` numeric-loopback HTTP endpoints in the explicit rehearsal mode. The loader permits only that fixed app:3000 service endpoint or numeric loopback HTTP in explicit local rehearsal mode; HTTPS private JWT brokers retain normal certificate validation. Other HTTP destinations, URL credentials, queries and redirects are refused. Delivered/decompressed response bytes and deadlines are bounded using the existing transport reader.

The builder's source-service map includes the controller's Node alias. After merging this feature, rebuild and qualify the new seven-image set and its22 source-service bindings/27 declared services. Historical schema0009/image evidence does not qualify this new payload or service.

## Recovery and verification

Backup checkpoint version2 binds schema0010 and acquisition revision/run/page/checkpoint counts and their watermark. Backup rejects active leased/retry runs and any change between its before/after inventories. Drain or cancel acquisition runs and stop the acquisition controller along with the other writers before taking the quiescent snapshot. The exact restore capability inventory includes the new API operation and at least30 runtime tables. Current-source encrypted restoration of these additional records still needs its own fresh receipt.

Run the bounded tests with disposable local PostgreSQL/S3 credentials already configured in the environment:

```bash
cd platform/industrial-data-platform
npm run test:acquisition
```

This gate refuses missing required service settings rather than silently skipping. It creates and removes only unpredictable owned databases/buckets/private directories and never rotates shared role passwords. The full integration waits for actual lease expiry, restarts a new controller, and checks that the first committed page is not fetched again. `ORPHIC_ACQUISITION_FAST_CHECK=true` runs the real capture/read boundary without repeating the separately labelled crash exercise; it is not recovery evidence.

The source includes numerical/domain, byte/cursor binding, safe token rotation, strict transport, retry/partial-budget, real authenticated broker, PostgreSQL/object/extractor, audit/read custody and revision-fencing checks. Immutable controller-image/browser qualification, encrypted backup restoration with the new tables and sustained source/load qualification remain separate release gates. A local pass grants no operational admission or production authority.
