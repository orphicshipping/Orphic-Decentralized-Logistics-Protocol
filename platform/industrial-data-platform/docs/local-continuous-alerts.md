# Local continuous alerts

`LOCAL-ALERTS` implements a bounded local telemetry loop within the existing intake, OIDC and `scale_runtime` authority. It does not qualify a physical sensor, authorize equipment, send email/SMS, or install a production network collector. Its receiver is a fixed loopback test service. Findings are observations for review; ACK records custody, not human approval or operational clearance.

## Owned path

```mermaid
flowchart LR
  F[Bounded append-only local sample feed] --> C[Supervised Node controller]
  C --> I[Existing authenticated observation intake]
  I --> O[Encrypted immutable object store]
  C --> A[Alert API: exact retained observation reference]
  A --> D[Existing PostgreSQL scale_runtime]
  D --> L[Fenced alert delivery lease]
  L --> R[Fixed authenticated loopback receiver]
  R --> K[Independent receiver OIDC ACK]
  K --> D
  U[Control panel: stage alerts] --> A
```

The SQL installer owns migration `0014` and four tables: `alert_rule_revision`, `alert_occurrence`, `alert_delivery`, `alert_delivery_event`. Runtime roles have no direct table access. `pilot_api` alone receives `api_alert_control_v1(text,text,text,text,jsonb)`; its security-definer search path is `pg_catalog`. Existing audit append and tenant locking make state and receipt changes transactional. This is a typed delivery outbox in the existing database, not another authority or database.

## Contracts and guarantees

A `pilot.alert-rule.v1` names one source, metric and exact unit; its finite threshold has `ABOVE` or `BELOW` semantics. Initial registration must be disabled. Enabling, disabling or changing configuration creates an immutable revision using the expected current revision. The retained declaration and every sample keep their original observation IDs/digests.

A `pilot.telemetry-sample.v1` keeps tenant, source, contiguous sequence, observed/received timestamps, a finite number or explicit null, partial support and conflict links. Missing, partial, conflicting, stale or future evidence produces `HELD`, never clearance. `NO_ALERT` on a later sample never resolves an earlier `ALERT` or `HELD` occurrence. Current findings and notification custody remain separate.

Delivery uses a stable occurrence/message digest across attempts and a new random fence per attempt. A network success, error, lost response or restart cannot invent an ACK. Only the distinct receiver identity can acknowledge the exact current revision, occurrence, attempt, fence and message digest before its deadline. Retry is at least once and bounded by exponential backoff, deadline and attempt budget. A dead controller lease becomes `UNKNOWN`; an exhausted budget becomes `EXHAUSTED`. Rule changes and elapsed deadlines fence delivery as `EXPIRED`, preserving the finding.

The feed cursor and canonical prefix commitment live in PostgreSQL. Restart resumes at the committed sequence; changed historical feed bytes or sequence reuse fail closed. Retention pruning keeps the latest cursor/tombstone for every revision, preventing old input from becoming a new alert. Pruning alert history does not delete retained source artifacts. Their existing object policy remains in force.

Bounds: requests 16 KiB; feed 1 MiB/256 records; at most 16 records ingested per poll; 1 second polls; 10,000 retained occurrences and 1,024 rule revisions per tenant; eight attempts maximum; one-hour maximum delivery deadline; 60-second minimum history retention; latest 100 occurrences on status. Operators must prune eligible history or start a separately declared bounded feed before these budgets are exhausted. Source authenticity, calibration and independence need their own evidence.

## Roles and exact control

| Operation | Required role(s) |
| --- | --- |
| configure | `pilot:alerts-manage`, `pilot:observation-retain` |
| ingest | `pilot:alerts-ingest`, `pilot:observation-read` |
| claim, outcome | `pilot:alerts-run` |
| ack | `pilot:alerts-ack` |
| status | `pilot:alerts-read` |
| prune | `pilot:alerts-manage` |

Controller and receiver JWTs require the exact `alert_rule` claim, tenant claim and configured distinct `client_id`/service identity. The continuous collector also needs `pilot:observation-retain`, `pilot:observation-read`, `pilot:alerts-ingest` and `pilot:alerts-read`. It receives no ACK role. Token files must be regular, private files (0600); symlinks and oversized credentials fail closed.

Use `stage alerts` in the existing control panel, edit the exact JSON, then confirm. The API is `POST /api/pilot/alerts`. For example, inspecting an installed rule uses:

```json
{"operation":"status","ruleId":"cold-chain"}
```

Configure uses `{operation,ruleId,expectedRevision,rule}`; ingest uses `{operation,ruleId,revision,observation:{observationId,observationDigest}}`. The server retrieves and verifies the original retained envelope and successful intake receipt. Callers cannot substitute raw inline observations or arbitrary object URLs. Existing authentication, tenant matching and permissions are checked again at execution.

## Run and supervise

Run under the pinned Node 22 environment after installing the current schema and configuring the existing authenticated API. Required local controller environment:

- `PILOT_LOCAL_REHEARSAL=true`
- `PILOT_ALERT_API=http://127.0.0.1:<api-port>/api/pilot/alerts`
- `PILOT_ALERT_RECEIVER=http://127.0.0.1:<receiver-port>/alerts`
- `PILOT_ALERT_RULE_ID`, `PILOT_TENANT_ID`
- `PILOT_ALERT_TOKEN_FILE`, `PILOT_ALERT_RECEIVER_TOKEN_FILE`
- `PILOT_ALERT_FEED_FILE`: append-only JSON array of the versioned samples
- Optional `PILOT_ALERT_HEALTH_FILE`: absolute private health-file path; default `/tmp/alert-health.json`

```bash
npm run pilot:alerts
node --import tsx scripts/run-alert-controller.ts --health-check
```

The CLI handles SIGTERM/SIGINT and emits only bounded state events, with no source payloads or credentials. Its health file reports loop progress; `UNKNOWN` is healthy transport processing with unresolved delivery custody. `stopped`, stale and `boundary-unavailable` states fail the health check. A separate local receiver owns its ACK JWT; the controller never receives it.

`deploy/pilot/local-alert-controller.service` is an optional host systemd template with restart supervision, memory/process limits, read-only filesystem and loopback-only networking. It must point to the installed pinned Node 22 binary and configured local paths. It is not enabled by installing the source, and ordinary cross-container DNS is deliberately unsupported by this qualified local transport. The executable API test supplies its own local receiver and supervisor, starts/stops/restarts the actual CLI, and removes its owned files and resources.

## Verification and integration

```bash
# Use the existing local fixture environment, without printing its secret values.
# Required: CLOSURE_PG_URL, CLOSURE_RUNTIME_ROLE_PASSWORD,
# CLOSURE_E2E_S3_ENDPOINT, CLOSURE_E2E_S3_ACCESS_KEY,
# CLOSURE_E2E_S3_SECRET_KEY. Both service URLs must be literal 127.0.0.1.
npm run test:alerts
```

The tests create unique disposable PostgreSQL databases and a unique encrypted-object bucket. They exercise strict contracts, forbidden identities/roles, changed message digests, duplicate intake/ACK, unknown delivery, actual lease expiry, late ACK, retry exhaustion, audit rollback, source-prefix tampering, CLI restart, partial/conflicting evidence and actual retention time. No timestamp backdating is used. Without `ORPHIC_ALERT_TEST=true`, the two service tests are explicitly skipped; that mode is not qualification evidence.

Release integration must include the new API/CLI source in current images, schema `0014`, all four tables in backup/restore/checkpoint coverage, and the one exact API grant in ACL verification. Source tests do not replace current-image, restore or the platform's broader acceptance gates.
