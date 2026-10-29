# H3 fixture boundary candidate review

Verdict: **no concrete surviving bypass or regression found** in this one read-only review cycle. This is a focused candidate review, not a standard security scan or a claim that production release gates passed.

Repository: `/workspace/orphic-real-time-system`; owning backend: `platform/industrial-data-platform`.
Baseline: `4a133552b945252aadbcaf14b80ee0ba8a6f916c`.
Complete candidate patch SHA-256, including both originally untracked files: `25db1dd46b1309530a43eea7c81ae3056370052e38ba2989d7b2cca82af9d232`.
Tracked diff SHA-256 at review start: `a0f7b07114f41cd89e7dee454507a8ce8839797db95b0a5b9de6c5597b55c4d0`.
HEAD advanced to `16812fd35a48c8c7659909ad7bacc9c9691798ba` during finalization. All ten candidate file hashes still match the starting snapshot, and the original complete patch was reconstructed against the baseline and matched exactly. Per-file hashes are in `orphic-fixture-final-review.candidate.json`.

## Reconstructed invariant and source coverage

Application requests must not open, return or reset the local fixture desk unless `ORPHIC_FIXTURE_API=true`, `NODE_ENV` is exactly `development` or `test`, and `PILOT_DEPLOYMENT` is not exactly `true`. Production, unknown/missing modes, absent opt-in and pilot mode must fail closed even with cached state. Explicitly enabled local fixtures and governed OIDC APIs must retain their own contracts.

Source evidence (paths are backend-relative):

- `src/foundation/fixture-policy.ts:4` checks exact nonproduction mode plus opt-in and vetoes pilot mode. Request URL, headers, body and segments cannot influence that predicate.
- `src/app/api/[...path]/route.ts:11` rejects before reading params or dispatching. Both exported methods share this function, covering registered APIs and unknown/encoded/nested forms.
- `src/foundation/desk.ts:24` checks before consulting `Symbol.for("huron.desk")`, creating directories or initializing identities. `resetDesk` checks at line 46 before deleting `data` or clearing the cache. `loadDeskView` calls guarded `getDesk`.
- The complete caller trace found the catch-all API, `/desk` through `loadDeskView`, `/retrieve` through `getDesk`, and `/path` through `architecture/observe.ts:6` -> `getDesk`. All three pages raise Next404 before reading the desk. `next.config.ts` defines no rewrite/redirect alias; the other application pages do not open this desk.
- `src/foundation/http.ts:252` retains publisher authorization on reset. The catch-all application route is its only non-test caller. Offline engineering tests that inject a Foundation remain unaffected.
- `Dockerfile:26` sets production mode and `PILOT_DEPLOYMENT=true` for the standalone runtime. A missing pilot flag still cannot enable fixtures in production. This image behavior was source-inspected; no image was launched.
- Governed `/api/pilot/...` handlers and `src/pilot/auth.ts` are unchanged. Static pilot routes retain separate OIDC authentication, including signature, issuer, audience, requested tenant, roles and explicit fixture-token rejection. No governed handler imports this fixture desk.

No source-backed surviving route to fixture state/reset or concrete legitimate-behavior regression was confirmed.

## Independently executed checks

Commands ran from the owning backend except `git diff --check`, which ran at repository root. Raw output is retained beside this report. No parent test-status claim was used.

1. `git diff --check` — passed, exit 0; `orphic-fixture-final-review.diff-check.log`.
2. `node --import tsx --test --test-concurrency=1 tests/fixture-boundary.test.ts tests/http.test.ts tests/architecture.test.ts tests/standalone-bundle.test.ts` — passed 11/11, exit 0; `orphic-fixture-final-review.focused-tests.log`. Covers the disabled policy matrix, GET/POST denial before params, cached state, reset sentinel, page guards, existing session/role errors, architecture and standalone packaging controls.
3. `node --import tsx --test --test-name-pattern=pilot authentication verifies issuer, audience, tenant, and roles tests/pilot.test.ts` — passed 1/1, exit 0; `orphic-fixture-final-review.oidc-test.log`. Generated keys are injected directly; no JWKS/network request. Valid identity succeeds; tenant mismatch and fixture token fail.
4. `node --import tsx /tmp/orphic-fixture-final-review.probe.mjs` — passed, exit 0; `orphic-fixture-final-review.independent-probe.log`. This reviewer-authored probe calls the actual candidate functions/route with all mutable state in a temporary directory. Both opted-in development and test prove real initialization, cached reuse, GET/POST desk/query/assess, GET/POST reset, missing-session 401, reader 403, unknown 404, all three pages and indirect observation. Eleven denied configurations prove cached/indirect denial, page Next404, reset sentinel preservation and pre-parse rejection for ordinary, encoded and nested route forms. A React global is supplied only for direct TSX invocation outside Next. Temporary mutable state is removed on completion; repository source is untouched.
5. Captured `rg` caller, policy and route traces — passed; `orphic-fixture-final-review.source-trace.log`.

## Limits and retained artifacts

No source edits or delegation. No network, Docker, native-runtime or GPU execution. Installed Node was `v24.19.0`; package.json declares 22.x. This bounded review did not execute a production Next build/server or full polyglot backend suite, and makes no claim about those checks.

The fix-finding skill was read. Its shared `artifact-storage.md` reference was unavailable through the skills tool, with no resolved locator. There was no existing scan directory or workbench identity. Under the parent assignment and skill's no-scan-directory case, these are plain engineering artifacts in `/tmp`; no scan directory was created and no standard-scan claim is made.

`orphic-fixture-final-review.inventory.json` inventories this main report, exact candidate patch and metadata, reviewer probe and all raw focused logs with SHA-256 digests.
