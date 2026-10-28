# Independent security and integrity audit

Baseline: `e7dcc425cdba312f50caa2108fc880254e874c6a`. Status: **completed scoped review**.

Independent offline targeted source review and bounded local adversarial reproductions using code-verification.
The installed Codex Security shared scan references and runner were unavailable; no Codex Security standard scan/preflight, generated certification or comprehensive security pass is claimed.

The review identified four security defects and three engineering integrity gaps in the baseline. All seven have been addressed locally: six fixes have independent reproductions; the full encrypted restore has independent source/evidence review of a successful owner-executed Docker qualification. No reported finding remains open within this scope. No public authentication bypass, arbitrary-code endpoint or actual cross-tenant disclosure was demonstrated. Results remain held/unadmitted.

## Findings

| ID | Priority | Classification | Current status | Finding |
| --- | --- | --- | --- | --- |
| SEC-001 | P1 | security / compromised-kernel containment | Fixed; independent scoped verification | A detached kernel descendant survives completion and cancellation |
| SEC-002 | P2 | security / authentication availability | Fixed; independent scoped verification | Per-request JWKS resolver creation bypasses key caching and cooldown |
| VER-003 | P2 | engineering / computational-result verification | Fixed; independent scoped verification | Legacy and native result validators accept forged values or omitted request support |
| VER-004 | P2 | engineering / recovery security qualification | Fixed; source and owner runtime proof reviewed | Encrypted restore bypasses the shared current catalog and ACL validation gate |
| SEC-005 | P2 | security / acquisition availability | Fixed; independent scoped verification | Fixed-host acquisition checks size after buffering the whole response |
| VER-006 | P2 | engineering / numerical evidence integrity | Fixed; independent scoped verification | The backend JSON parser silently changed unrepresentable nonzero input to zero |
| SEC-007 | P2 | security / authenticated session token boundary | Fixed; independent scoped verification | The public OAuth prefix forwards its token-bearing authentication endpoint |

## SEC-001 — A detached kernel descendant survives completion and cancellation

**Priority:** P1. **Confidence:** high. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `platform/industrial-data-platform/src/pilot/node-kernel-process.ts:72`.

Termination signals only the original process group. A kernel can create a new session/process group with detached:true; the long-lived executor may then retain that code between tenant jobs.

Code execution inside one already compromised or malicious allowed kernel. No public arbitrary-code endpoint or public RCE was demonstrated.

A generated detached helper remained alive after both successful parent exit and cancellation. Cross-job interference and access are risks; no actual cross-tenant data disclosure was exercised.

Use a protected per-job process-tree/cgroup/container lifecycle, including detached/double-forked descendants, and fail closed if the containment guardian is killed; keep socket and privilege separation.

The original detached-helper reproduction now shows no surviving helper after either successful kernel exit or cancellation. Independent source review covered the native subreaper, inherited syscall controls, protected status channel, cleanup to `ECHILD`, fail-closed latch, executor quarantine and production namespace-exit callback. This checks the observed process-tree defect; shared filesystem/IPC, the host kernel and complete OS isolation are outside that claim.

Durable regressions: [process-guardian.test.ts](../platform/industrial-data-platform/tests/process-guardian.test.ts).

## SEC-002 — Per-request JWKS resolver creation bypasses key caching and cooldown

**Priority:** P2. **Confidence:** high. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `platform/industrial-data-platform/src/pilot/auth.ts:31`.

Each authentication creates a new jose remote resolver instead of reusing its public-key cache, refresh cooldown and concurrent-fetch sharing.

An unauthenticated caller able to submit an allowed-algorithm token envelope with a forged signature; legitimate clients also amplify fetches.

Four valid requests and four forged-signature requests caused eight key-server requests on a generated loopback server. This amplifies IdP/network work and availability dependence without bypassing signature verification.

Reuse a bounded cache of remote resolvers keyed by configured normalized JWKS URL; preserve per-token verification, key rotation and injected test keys.

The same four genuine and four forged-signature requests now cause one JWKS fetch instead of eight. All forged signatures remain refused. The fix owner additionally tests concurrent fetch sharing, rotation, bounded eviction and issuer/audience/tenant/role denials.

Durable regressions: [pilot-auth-cache.test.ts](../platform/industrial-data-platform/tests/pilot-auth-cache.test.ts).

## VER-003 — Legacy and native result validators accept forged values or omitted request support

**Priority:** P2. **Confidence:** high. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `platform/industrial-data-platform/src/pilot/runtime-handlers.ts:202`.

The 88 operations handlers compare to a request-derived result, but eight older Node validators largely enforce shape/self-digest rather than exact computation. The Rust binder verifies returned members but not exact intersections/completeness. Python and Julia bind selected source identities without fully checking source values, exact targets and coverage.

A compromised executor or erroneous result producer crossing the supervisor boundary, not a public caller selecting arbitrary output. Native contracts are not directly admitted by the current public governed submission allowlist.

A real Node cost of 2712 was replaced with 1 plus an extra field and accepted with its artifact identity. A Rust query with one independently calculated hit accepted an empty result/source union. The baseline Python binder accepted a fabricated observation value; the baseline Julia binder accepted one result instead of all four requested targets. All outputs remained non-authoritative.

Recompute the eight bounded Node results from the leased input and independently check native exact request/support semantics. Do not infer native numerical or field accuracy from metadata identity.

A genuine Node cost of 2712 is accepted; a cost of 1, extra fields and changed source union are refused. A genuine one-hit Rust result is accepted and its forged empty result is refused against the independent JavaScript intersection oracle. Actual offline Pydantic and Julia providers were executed: the temporary baseline binder accepted a fabricated source value and omitted targets (4 → 1), while the fixed binder accepts originals and refuses those forgeries, added fields and changed source/target requests. The temporary baseline copy used unchanged current dependencies and the current process guardian. General stochastic Monte Carlo equality and field accuracy are not established.

The threat model explicitly permits a malicious kernel to corrupt its own result. This finding strengthens verification under the user mandate; it is not an undocumented admission or authority bypass.

Durable regressions: [legacy-output-validation.test.ts](../platform/industrial-data-platform/tests/legacy-output-validation.test.ts), [rust-output-validation.test.ts](../platform/industrial-data-platform/tests/rust-output-validation.test.ts), [native-request-binding.test.ts](../platform/industrial-data-platform/tests/native-request-binding.test.ts).

## VER-004 — Encrypted restore bypasses the shared current catalog and ACL validation gate

**Priority:** P2. **Confidence:** high; independent source/evidence review plus owner-executed actual restore fixture. **Status:** FIXED_SOURCE_REVIEW_AND_OWNER_RUNTIME_EVIDENCE_VERIFIED.

Baseline location: `platform/industrial-data-platform/scripts/pilot-restore-rehearsal.sh:48`.

The full encrypted-restore path uses pg_restore --no-owner --no-acl, checks only schema/table count, then emits its recovery receipt. It does not use the newer exact catalog/capability/RLS validator.

No attacker or public bypass was demonstrated. The risk is operational reliance on a passing receipt that did not preserve or validate the current security boundary.

Source confirms a different restore path from verify-pilot-postgres-restore.sh. --no-acl discards grants/revocations; the isolated restored database can be unusable or have different function defaults. It is not promoted or publicly exposed by this script.

Preserve/recreate only fixed unprivileged runtime identities, retain DB ACLs, apply the shared exact current catalog/privilege/RLS gate before a passing full-restore receipt.

Independent source review found the new unprivileged `pilot_admin` restore, ACL preservation, fixed fresh roles, ownership guard, shared current SQL validation and post-cleanup receipt ordering coherent. The fix owner then executed the actual full encrypted restore: **7 tests passed, zero failures or skips**. The intact archive qualified schema 0009 and all 99 exact catalog contracts, restored/decrypted one partial object, and replayed one journal event. Four validly encrypted fault archives were refused at the expected database gate before object import: missing native version, missing projection capability, leaked receipt SELECT and disabled temporal RLS. None printed a passing receipt.

The independent reviewer inspected the fixture and execution log, verified the [execution evidence](evidence/local-encrypted-restore-gate-2026-10-27.json) (`88ab6b641937cd3258673ba67fad0e3f426341c221bca2acc9047434c9cdcd85`) and matched all 18 implementation hashes to current files. The reviewer did not rerun the database/Docker fixture. Cleanup passed and existing service volumes were untouched. Catalog warmup was confined to the synthetic source; production backup consistency checks were retained. This qualifies the full restore CLI locally, with no completed worker result. It does not qualify production worker images, live R2/IAM, PITR, regional recovery or operational RPO/RTO.

Durable regressions: [encrypted-restore-gate.test.ts](../platform/industrial-data-platform/tests/encrypted-restore-gate.test.ts), [encrypted-restore-docker.test.ts](../platform/industrial-data-platform/tests/encrypted-restore-docker.test.ts).

## SEC-005 — Fixed-host acquisition checks size after buffering the whole response

**Priority:** P2. **Confidence:** high. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `platform/industrial-data-platform/src/platform/transport.ts:52`.

response.arrayBuffer() consumes the full HTTP body before maxBytes is enforced.

A compromised, unexpectedly large or misbehaving approved external source. Request URLs are fixed HTTPS hosts with redirect:error; no arbitrary-URL SSRF path was found. The legacy qualification runtime is separate from the pilot raw-payload capture route.

A mocked2MiB response for the8KiB FMCSA source consumed all256chunks and never cancelled the stream before413. Larger/infinite bodies can exhaust memory until the deadline.

Validate advertised length when available, enforce actual decoded bytes while streaming, cancel on overflow/error and retain HTTPS allowlist/redirect/deadline behavior.

The 2 MiB generated stream is refused after three produced 8 KiB chunks and one cancellation, instead of consuming all 256 chunks with no cancellation. One extra prefetched chunk is bounded by the ReadableStream implementation. The fix owner additionally tests actual decompressed Fetch/gzip and cancellation that never settles.

Durable regressions: [fixed-transport.test.ts](../platform/industrial-data-platform/tests/fixed-transport.test.ts).

## VER-006 — The backend JSON parser silently changed unrepresentable nonzero input to zero

**Priority:** P2. **Confidence:** high. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `platform/industrial-data-platform/src/pilot/strict-json.ts:49`.

The Number conversion checked finite range only; a nonzero mantissa such as1e-9999 becomes0 before observation retention and canonical digesting. The frontend already rejected it.

An authorized caller submitting extreme numerical JSON, or accidental numerical underflow. No privilege escalation.

parsePilotRequestBytes accepted {"observed":1e-9999} as {"observed":0}, losing the distinction between observed zero and unrepresentable nonzero evidence.

Reject a nonzero mantissa that converts to zero while preserving explicit zero, negative zero, legal subnormal values, null and absence.

Positive and negative nonzero numerical underflow are refused. Explicit zero, negative zero, `Number.MIN_VALUE`, null and absence remain distinct as supported by the parser.

Durable regressions: [pilot-number-integrity.test.ts](../platform/industrial-data-platform/tests/pilot-number-integrity.test.ts).

## SEC-007 — The public OAuth prefix forwards its token-bearing authentication endpoint

**Priority:** P2. **Confidence:** high for gateway routing and response filtering; synthetic identity peer. **Status:** FIXED_INDEPENDENTLY_VERIFIED.

Baseline location: `deploy/twin/nginx.conf: public /oauth2/ location; platform/industrial-data-platform/deploy/pilot/compose.yml: oauth2-proxy token response flags`.

The public /oauth2/ proxy also forwards /oauth2/auth and its normalized aliases. The authentication service is configured to emit an access-token header; the public proxy stripped incoming credentials but did not hide token-bearing response headers.

An authenticated browser session able to request its own public OAuth authentication endpoint. No unauthenticated token disclosure, existing script injection or cross-site exfiltration was demonstrated.

Actual pinned Nginx forwarded a generated synthetic session capability in X-Auth-Request-Access-Token to the public response. This breaches the intended server-only token/session boundary. The identity upstream was synthetic; a real IdP/Redis exchange was not executed.

Deny exact /oauth2/auth and slash descendants after URI normalization, hide all six credential response headers throughout public OAuth routes, preserve session cookies and the internal server-only authorization subrequest.

The actual pinned Nginx image was tested with generated local identity/application peers. The original public authentication endpoint exposed a synthetic session capability. Current source `61e606898e15e872d5e81e9b097c4ab9052106632aa155b64c4f2aa76cffdb16` returns 404 for exact, percent-encoded, repeated-slash and slash-descendant forms; a semicolon suffix has no credential header. A synthetic callback emitting all six credential headers exposes none publicly, preserves `Set-Cookie`, and login and authenticated API reads remain 200. This is actual gateway qualification with a synthetic identity peer, not a real IdP/Redis exchange.

Durable regressions: [deploy-read-boundaries.test.mjs](../tests/deploy-read-boundaries.test.mjs), [verify-instrument-gateway.py](../scripts/verify-instrument-gateway.py).

## Coverage and limits

Targeted baseline source review covered 57 paths across JWT/session/gateway, SQL capabilities, object custody, worker isolation, native/Node validation, products, acquisition and recovery. Follow-up review included the new guardian and authenticated denied-read/observation-read paths. This is not equal-depth review of every file. Structural credential-pattern inspection covered 928 tracked regular files and 33,860,967 bytes with no hits for the four recorded patterns; it is not comprehensive secret detection or a Git history scan.

The new read-denial and observation-read code received independent source review: exact selectors and resource roles are retained; denied receipts cannot become allowed witnesses; private receipt append has no runtime grant; a forged custom GUC cannot bypass the public wrapper; the denial budget, receipt and audit share the same transaction and lock; only verified tenant identities and digest-only selectors enter custody. Root owns the associated PostgreSQL runtime tests.

The only repository documents authored by this audit are its Markdown and JSON reports. The reviewer did not modify production source, repository tests, dependency locks, existing services, shared database roles or live data. Reproductions used generated temporary files, bounded native processes, loopback fixtures and an explicitly authorized disposable pinned-Nginx Docker fixture. Detached helpers were explicitly killed; generated gateway containers and network were removed. No real token or private signing key was retained.

The [machine-readable audit](SECURITY-AUDIT-2026-10-27.json) records baseline and follow-up file identities, exact commands, observed before/after facts, prerequisites and limits. Temporary reproduction scripts are session artifacts; the linked repository regressions provide durable rerun paths. Root owns fresh combined verification, runtime-image qualification and release evidence.

No universal zero-vulnerability, complete mathematical correctness, field validity or production-release guarantee follows from these targeted checks.

## Follow-up: runtime preparation, 28 October 2026

Two additional scoped findings were reproduced while preparing minimal glibc images. Both require a child able to write its own persistent scratch space; neither demonstrates an anonymous API, tenant or network bypass.

| Finding | Before | Correction and retained check |
| --- | --- | --- |
| Python user-site startup | The isolated environment omitted the configured user-site guard. A private `usercustomize.py` ran in a later Python process. | The isolated environment forces `PYTHONNOUSERSITE=1`, independent of inherited values. [Before](evidence/local-python-startup-before-2026-10-28.json), [after](evidence/local-python-startup-after-2026-10-28.json). |
| Node compiler-cache custody | A later tsx process could execute modified private cached code while the retained `.ts` source bytes stayed unchanged. | Force `TSX_DISABLE_CACHE=1` in isolated children and at worker image startup. The guarded process ignores the same poisoned cache. [Before](evidence/local-node-cache-before-2026-10-28.json), [after](evidence/local-node-cache-after-2026-10-28.json). |

The [existing Julia startup guard](evidence/local-julia-startup-recheck-2026-10-28.json) passed an independent positive/negative control. [Current source verification](evidence/local-minimal-runtime-source-verification-2026-10-28.json) links the scoped review and regressions. These manual reviews and local controls are not a security certification. New final images, complete supervision and browser/storage execution remain distinct qualification gates.
