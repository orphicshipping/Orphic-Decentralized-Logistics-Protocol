# Pilot operating procedure

## Scope

The pilot is limited to the Huron South corridor and PE-HD-4360 shadow workflow. Operators may compare a proposed result with later actuals. They may not issue a quote, book transport, admit a result, or deliver it as an authoritative customer decision.

## Ownership

| Responsibility | Accountable role | Required evidence |
|---|---|---|
| Source terms and commercial rights | Rights owner | Signed terms digest and reviewed source policy |
| Identity, tenant policy, and incident review | Security owner | OIDC configuration and current security review |
| PostgreSQL, objects, backup, and restore | Storage owner | Successful isolated restore receipt |
| Queue, workers, outbox, and alert response | Pilot operations owner | Dashboard and alert-routing check |
| Decision interpretation | Freight domain owner | Shadow comparison and exception notes |
| Admission | Existing admission authority | Separate decision outside the worker and pilot API |

## Human approval points

1. The rights owner approves the exact source portfolio and expiry.
2. The security owner approves the identity and tenant-isolation evidence.
3. The storage owner approves a backup and isolated restore exercise.
4. The operations owner approves the support rota, alert receiver, and rollback procedure.
5. A freight domain owner reviews every shadow comparison. No approval in this document authorizes execution.

Approvals use `pilot/approval-template.json`. Each approval needs a named human, role, evidence SHA-256 digest, approval time, and expiry. Workers, policy code, and service identities cannot approve themselves.

The reviewer service listens on port `4318` in the local Compose profile and uses the non-bypass `pilot_reviewer` database identity. A verified token needs the `pilot:review` role and an `x-tenant-id` header matching its tenant claim.

```http
POST /api/pilot/review
Content-Type: application/json

{"actionDigest":"<sha256>","kind":"security-review","decision":"APPROVED","evidenceDigest":"<sha256>","expiresAt":"2026-11-26T12:00:00.000Z"}
```

Use `decision: "REFUSED"` to retain a refusal. Revoke one exact review with `{"operation":"revoke","reviewSeq":123,"reason":"..."}`. Inspect current status with `GET /api/pilot/review?actionDigest=<sha256>`; every successful status read appends a hash-chained receipt. Review state alone never executes the held action.

## Proposed measurable thresholds

| Measure | Proposed pilot threshold | Owner who must approve it |
|---|---:|---|
| Availability | 99.0% during the agreed support window | Operations/storage owner |
| API p95 latency | 1.5 seconds | Engineering owner |
| Queue-wait p95 | 60 seconds | Engineering owner |
| Recovery point | 15 minutes | Storage owner |
| Recovery time | 120 minutes | Storage owner |
| Monthly compute and storage spend | USD 2,500 | Commercial owner |
| Cross-tenant disclosures | 0 | Security owner |
| Unauthorized operational actions | 0 | Security and domain owners |

These are proposed bounds, not accepted commitments. The approval set must reference the final thresholds and evidence.

## Local rehearsals

Run the fixed Huron South / PE-HD-4360 synthetic decision before involving a customer workflow:

```bash
npm run pilot:rehearse-shadow
```

The command must retain `HELD`, `UNADMITTED`, and `executed: false`. After building all images from a clean commit, run `npm run pilot:rehearse-images`; it executes Node, Python, Rust, and Julia kernels inside their matching images with networking disabled and the runtime security controls applied. Also start the Compose worker topology and retain a supervisor-to-executor receipt: the direct image rehearsal does not by itself prove the per-runtime Unix socket, no-secret mount set, cgroup limits, or supervisor custody path.

## Incident response

On an authentication, tenant, integrity, or custody alert: stop the affected app or worker service, preserve PostgreSQL and object versions, rotate the affected service secret, record the event through the audit path, and keep all operational decisions held. Restore into an isolated environment before any live replacement.
