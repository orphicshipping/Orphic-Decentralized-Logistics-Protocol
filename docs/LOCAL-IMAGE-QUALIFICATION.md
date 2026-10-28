# Local image qualification

28 October 2026. This register separates source corrections from an executed, source-bound release. Production admission remains blocked until its required evidence exists.

## Rejected image set

The six images built from clean commit `6ccd94b7c1e1cd53428565cdf46c1dfb70f9da50` were rejected. The app bundle contained development documentation/tests/evidence; actual kernel UID 10002 could not read `/app/package.json`; and the pinned image scanner found HIGH/CRITICAL findings. All 99 runtime fixtures passed at supervisor UID 10001, which did not qualify executor UID 10002. Four stack attempts failed during startup, before a complete browser path. The [retained rejection summary](evidence/local-rejected-images-6ccd94b.json) records image identities and results.

Only these six generated rejected images and unused regenerable build cache were retired to recover local disk space. Service volumes, the source repository and retained host fixtures were preserved. The original image lock now correctly cannot pass availability checks.

## Executed `ecdb2cc` checkpoint

All six images built from clean commit `ecdb2cc122effc482d92085b9c84f9d7865f9aa2`. Their exact source/image/service gate and content checks passed. All **99 method fixtures ran successfully at UID 10002** (96 Node and one each Python/Rust/Julia), and all four packaged guardians passed success, cancellation and deadline descendant cleanup: 12 cases. These are physical image checks, distinct from the complete supervised browser/storage path.

The pinned scanner still blocks release: **221 HIGH, zero CRITICAL** findings, distributed app 43 / Node 43 / Python 44 / Rust 43 / Julia 48 / twin 0. Remaining findings are in Debian OS packages; the runtime npm findings were removed. Julia has one fixable system Brotli finding, while the repeated utility-package findings have no fixed version recorded by that scan. The complete [physical checkpoint](evidence/local-images-ecdb2cc-qualification.json) retains the exact identities, original reports' hashes and bounded passes. No full-stack browser pass is recorded for this image set.

The next source candidate keeps the existing glibc Node/Python/Julia versions and uses one pinned, non-debug distroless Debian CC base. Its **actual base-only scan** found zero HIGH/CRITICAL findings across 14 declared Debian packages. This does not qualify an assembled application image. An Alpine investigation found no official musl release for Julia 1.13.2, so the project does not invent an Alpine Julia pin or mix the two ABIs.

The minimal candidate uses direct Node volume initialization and final-image probes instead of shipping a shell. Python's builder selects the fixed noninteractive provider, preserves its exact dependency bytes, copies genuinely needed missing shared libraries with their Debian package inventory and leaves base libraries intact. Its five transitive dependencies are locked to official wheel SHA-256 values for CPython 3.12 on Linux AMD64. This is the local qualification target; other Python versions/architectures require separate wheel and native qualification. The current scanner inventories Julia packages but cannot scan their vulnerabilities; native library and model qualification remain explicit limits.

Independent preparation checks passed: 42 native/supervision/PostgreSQL checks with zero skips, 15 Python checks, backend TypeScript and full ESLint. The actual Python assembly retained 836 files, seven missing shared libraries with their package inventory, and seven original copyright notices. A controlled read-only merged-filesystem prototype executed Node 22.23.4, Python 3.12.16/Pydantic 2.13.4 and the original STAC provider as UID 10002; its file/link/notice and package-inventory probes also passed. [Source qualification](evidence/local-minimal-runtime-source-verification-2026-10-28.json) records these layers separately. Final assembled images still need rebuilding and qualification.

The same review closed two persistent-scratch execution paths. Guarded processes force `PYTHONNOUSERSITE=1` and `TSX_DISABLE_CACHE=1`, and worker images disable the compiler cache before their own loader startup. Actual harmless Python startup and poisoned-tsx-cache controls reproduce the previous behavior and demonstrate the fixes. Julia's existing `--startup-file=no` was independently rechecked and retained.

## Source corrections

| Area | Correction | Executed source check / remaining gate |
| --- | --- | --- |
| App bundle | Curate the generated standalone payload in the builder, before final-image COPY; require all 99 exact catalog entrypoint bytes and a deterministic manifest. | Four curator cases and the container-target host build passed; final physical image inspection remains required. |
| Executors | Make packaged providers readable at actual UID 10002; remove runtime npm/Corepack/Yarn tooling. | Content and runtime harnesses now use UID 10002; all four physical worker images must execute. |
| Base images | Pin Node 22.23.4 trixie, Python 3.12.16 trixie, Julia 1.13.2 trixie and unprivileged Nginx 1.30.6 Alpine slim by verified immutable digests. Rust's bookworm image remains a build stage. | [Official metadata and candidate research](evidence/local-base-image-research-2026-10-27.json). Only the candidate Nginx base has an executed clean HIGH/CRITICAL scan at this checkpoint; other images need rebuilding and scanning. |
| Local services | Run Redis with its declared non-root UID and correctly quoted owned tmpfs; bypass inherited proxies only for literal loopback health probes. | Static deployment guards pass; actual composed startup remains required. |
| Database isolation CLI | Reuse current exact API/reviewer/metrics capabilities, then check every worker/publisher table and sequence grant. | [22 actual PostgreSQL checks](evidence/local-isolation-cli-verification-2026-10-27.json) passed, including 19 damaged configurations; fixed role passwords were not rotated. |
| Public workbench | All 99 declared public profiles; six fixed native/legacy adapters and literal opaque result identities. | Direct/compiled API, native and frontend checks pass; browser submission through the current packaged stack remains required. |

## Sequential physical gates

The clean `670662f73e3d273a703aec8177a2fd8782e0b869` image set has now passed content checks, all 99 UID 10002 fixtures, 12 guardian cases, three packaged startup/cache regressions and final scans with zero HIGH/CRITICAL findings. All six report image identities, OS result sections and nonempty CycloneDX SBOMs were checked. The [physical checkpoint](evidence/local-images-670662f-qualification.json) keeps this coverage separate from auxiliary vendor services and scanner limits.

Its first full-stack attempt installed 99 contracts and reached healthy API/reviewer, all four kernel/supervisor pairs and outbox. The gateway then refused its 45-byte textual cookie-secret file. The attempt failed before browser operations, removed its own project and private directory, and is [retained as failed](evidence/local-stack-670662f-attempt1.json). The generator now produces raw 32-byte keys, preserves existing accepted keys, and refuses invalid or linked paths. [Actual pinned-gateway tests](evidence/local-gateway-cookie-component-2026-10-28.json) verify accepted raw keys and refusal of the failing format; the source fix does not retroactively pass the failed attempt.

The [second attempt](evidence/local-stack-670662f-attempt2.json), using clean rehearsal `b614a42` and original application `670662f`, reached healthy gateway, twin, API/reviewer, all four supervised executor pairs and outbox. A forged no-cookie request was refused with 401 and the public session-check endpoint with 404. It then stopped because a malformed callback returned 500 where the test expected 403. The request was refused; browser login and operational cases were not executed. Source custody and scoped cleanup passed. Pinned OAuth2 Proxy v7.12.0 checks undecodable state before CSRF and explicitly returns 500 at that boundary. The corrected test keeps that case separate, obtains a genuine synthetic authorization response without retaining its CSRF cookie, and requires 403, no authenticated session and no code redemption. Application authentication is unchanged.

Review also found that v7.12.0 defaults to skipping OIDC nonce verification. The canonical Compose definition now explicitly sets `--insecure-oidc-skip-nonce=false`; the strict synthetic provider is retained. This deployment change requires a new clean application release. Its next composed qualification must reject a correctly signed wrong-nonce ID token after a genuine CSRF/PKCE exchange, then complete a valid browser login. Source checks and the planned negative case do not establish those runtime results yet.

The [new `144739f` physical checkpoint](evidence/local-images-144739f-qualification.json) has passed six content checks, all 99 UID 10002 fixtures, 12 process-cleanup cases, three startup/cache cases and final scans with zero HIGH/CRITICAL findings. Report identities, OS sections and nonempty SBOMs were independently checked. Its [first composed attempt](evidence/local-stack-144739f-attempt1.json) reached all services healthy and actually passed both missing-CSRF rejection before redemption and correctly signed wrong-nonce rejection after valid CSRF/PKCE. Valid Chromium login then entered a callback/root redirect loop. Source custody and scoped cleanup passed; operational browser cases remain unreached. The following harness revision adds an immediate cookie-authenticated API read and bounded cookie attribute/blocked-reason metadata without retaining token or cookie values.

1. Commit the reviewed source, create a clean release checkout and build all six images serially. Retain an exact current-commit image lock; never waive dirty/missing/stale-source rejection.
2. Inspect final payloads, all 99 source bindings and UID 10002 readability. Execute all 99 fixtures and all four packaged process guardians, including success, cancellation and deadline cleanup.
3. Generate pinned-scanner vulnerability reports and SBOMs for each final immutable image. Preserve scanner coverage limits and any remaining findings; an SBOM alone does not establish vulnerability coverage.
4. With builds stopped and sufficient local disk, run the actual composed application, reviewer, all supervisors/executors, outbox, PostgreSQL, encrypted object store, Nginx and cookie/OIDC services. Exercise browser submission, retained results, current-permission export, exact-action package review and worker interruption/recovery.
5. Retain exact source/image/configuration identities, failures, cleanup checks and scope. Then continue durable acquisition, semantic workflow and telemetry work.

The repeatable harness is [rehearse-local-image-stack.ts](../scripts/rehearse-local-image-stack.ts). Version 2 records the clean rehearsal and clean image-source checkouts separately. They must share the same Git repository and backend dependency declarations. Every executable application helper is imported from the selected image-source tree through a fixed allowlist, with retained hashes. All tracked bytes and executable permissions are checked against committed Git blobs; flags that hide changes are refused. Both checkout identities and source cleanliness are rechecked at completion. Images remain bound to their original source commit. This permits correcting a test implementation without attributing old images to its later commit.

```bash
ORPHIC_LOCAL_IMAGE_STACK=true node \
  --import ./platform/industrial-data-platform/node_modules/tsx/dist/loader.mjs \
  scripts/rehearse-local-image-stack.ts \
  --source-root /absolute/path/to/clean-image-source-checkout \
  --output /tmp/orphic-local-image-stack-evidence.json
```

It needs Docker Compose, OpenSSL, NSS `certutil`, Chromium and Playwright. It creates one disposable labelled project with private generated secrets and a synthetic TLS/OIDC identity. Certificate verification, JWT validation, PKCE and secure cookie requirements remain enabled. It removes only that project's containers, volumes, network and private directory. Its synthetic identities and source documents establish local integration, not live provider rights, hosted IAM, physical accuracy or authority to operate vehicles/equipment. General throughput/soak qualification is separate.
