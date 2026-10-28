# Pilot auxiliary runtime payloads

These Dockerfiles retain the selected Linux AMD64 payloads, with an explicit
source security repair for the object service. `provenance.json` binds the binary hashes,
Go build information, original assets, runtime users, OS inventories and notice
censuses consumed by `verify-image.mjs`.

- PostgreSQL retains the pinned PostgreSQL 16.15 / Alpine 3.24.3 image, including
  all 45 APK inventory records, entrypoint and database executable. Only gosu is
  rebuilt: exact retained gosu 1.19 source at commit
  `6456aaa0f3c854d199d0f037f068eb97515b7513`, with Go 1.26.10, CGO disabled.
- Object storage builds `4.50-orphic.1` from exact upstream commit
  `ec8f9793502c59ce3381cc4151bfc0806afd92e8`, updating only JOSE 4.1.5 to 4.1.6
  and the displayed version identity. Every other linked module path, version
  and h1 sum is retained. The original `filer.toml` and FIPS default are
  preserved on the approved 14-package distroless CC Debian base, as 1000:1000.
  This is an internal patched executable. The unchanged vendor prototype and
  its HIGH advisory are recorded as blocked in `seaweed/blocked-vendor.json`.
- Metrics copies both original Prometheus 3.15.1 executables, configuration,
  LICENSE and NOTICE onto the same distroless base, as 65534:65534. The vendor
  executables declare `vcs.modified=true`; no clean-source rebuild is claimed.

The C health helper accepts only `seaweedfs` and `prometheus`. It probes fixed
loopback paths without credentials, DNS or proxies, with a two-second deadline
and bounded HTTP parsing. Its static musl build uses the exact signed Alpine
APK closure in `health-compiler.json` and `health-compiler.sha256`. Compiler
packages are removed before the builder layer is committed and never copied
into the runtime. Original musl and GCC runtime notices are retained separately.

From `platform/industrial-data-platform`, prepare named build contexts:

```sh
python3 deploy/pilot/services/ensure-go-sdk.py
python3 deploy/pilot/services/ensure-health-compiler.py
python3 deploy/pilot/services/ensure-seaweed-build.py
```

Use the returned absolute `contextPath` values with BuildKit:

```sh
docker buildx build --load --build-context go_sdk=/absolute/sdk \
  -f deploy/pilot/services/Dockerfile.postgres -t local-postgres .
docker buildx build --load --network=none \
  --build-context health_compiler=/absolute/apks \
  --build-context seaweed_build=/absolute/qualified-seaweed-build \
  -f deploy/pilot/services/Dockerfile.object -t local-object .
docker buildx build --load --network=none \
  --build-context health_compiler=/absolute/apks \
  -f deploy/pilot/services/Dockerfile.metrics -t local-metrics .
```

The object build helper verifies the official Go 1.26.10 archive and all 15,045
SDK files before using any Go tool. `ensure-seaweed-source.py` bootstraps the exact
upstream archive, authenticates all 4,385 source files, and applies only three
retained replacements described by `seaweed/jose-4.1.6.patch`. Compilation uses
that verified host SDK with CGO disabled, local toolchain selection, fixed Linux
AMD64/v1, trimpath, buildvcs disabled and two Go workers. It does not execute
application source on the host. Test binaries are compiled with those same
verified tools and executed only in a pinned Alpine container with no network,
no capabilities and two CPUs. The bounded JOSE regression fails on 4.1.5 and
passes on 4.1.6; selected upstream JOSE, OIDC, security and S3 authentication tests
also pass. This is a verified SDK build on the host, not an inline Docker compile.

Module/cache/output files live outside Git under `/tmp`. For a separate compiler
work filesystem, set `PILOT_SEAWEED_BUILD_WORK_ROOT` to an owned directory with
sufficient free space. Resource guards stop owned compilers before reserve
exhaustion. A fresh build is accepted only if its executable and every retained
custody/notice file match the qualified artifact census. The named build context
contains only the final executable and custody/notices, not source/module caches.

The PostgreSQL builder downloads checksum-verified Go modules. Supply the
session CA through the optional `proxy_ca` BuildKit secret when required by the
environment. The two C builds install their retained signed APKs offline.

Verify an immutable local image ID with a fresh receipt path:

```sh
node deploy/pilot/services/verify-image.mjs --role object \
  --image sha256:IMAGE_ID --source-dir /absolute/services \
  --output /fresh/private-receipt.json
```

The verifier fixes the Docker endpoint to the local Unix socket. PostgreSQL
checks version and gosu's real named-user UID/GID transition without initializing
a database. Object and metrics profiles create only owned temporary containers,
an internal bridge and bounded tmpfs storage, with no published ports. HTTP smoke
requests use a test-only static Go probe with zero third-party dependencies. Its
source and complete Go SDK identities are verified; it is bound read-only into
the same qualified image and joins only the owned service network namespace.
Only fixed loopback roles/paths are accepted; proxies, redirects, credential
arguments and arbitrary URL input are unavailable. The object test reads only a
fixed-path synthetic credential file, signs requests with standard-library AWS
Signature V4, and requires wrong-key, wrong-secret and anonymous requests to return
403. Its generated identity grants Admin only on one owned random bucket, as
required for Seaweed bucket creation. Identity/credential files are 0444 inside a
private host directory (0700), mounted read-only and removed after the test. The
transient server disables log storage so credentials are not retained in logs. No probe utility is added to a runtime
image layer. The service and probe share a two-CPU budget, with explicit memory
and PID limits.
Object storage exercises authenticated temporary S3 bucket/object CRUD with an
explicit owned identity configuration; real pilot credentials are never used. Its first PUT has a 30-second bound
because a fresh master deliberately delays volume-ID allocation for about 15
seconds; `/status` alone does not establish first-write readiness. Metrics checks
the original configuration with promtool
and evaluates `vector(1)`. These checks do not access existing database or S3
instances, establish production R2 IAM policy, or qualify the whole application.
Read-only copied notices retain their image permissions during inspection;
host-only owned directory permissions are changed solely for cleanup. Docker
copy streams, tar entry types/paths/counts, expanded bytes and the private
workspace are bounded before extraction, and subsequent file reads are bounded.
Image-declared data volumes are replaced with bounded private tmpfs in ephemeral
copy/CLI containers; owned cleanup also requests anonymous-volume removal and
verifies recorded owned volume IDs are absent. Fresh qualification retains an
exact before/after volume census. No historical/shared volume is removed.

Run focused host checks with:

```sh
python3 -m unittest discover -s deploy/pilot/services -p 'test_*.py' -v
node --test deploy/pilot/services/verify-image.test.mjs
```

`collect-go-licenses.py` authenticates complete Go module ZIPs against each
linked binary's h1 checksums and retains exact notice bytes. A missing notice
fails unless an exact reviewed parent-repository notice is declared in
`license-parents.json`. This is engineering source custody, not a legal opinion.
Vulnerability reports, SBOMs, current advisory-database identity and integrated
release qualification are separate required evidence; content verification does
not imply vulnerability closure or production authorization.
