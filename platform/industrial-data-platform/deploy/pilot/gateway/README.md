# Internal session gateway

This image builds OAuth2 Proxy v7.15.5 from the retained upstream commit
`bea3f04bf87b93f5354f392fe2216a88e6031350`, using Go 1.26.10, the retained
`golang.org/x/net` v0.59.0 → v0.60.0 update, and `go-jose/v4` v4.1.5 → v4.1.6.
The login.gov JWK parser and matching tests use patched v4 instead of unpatched
v3. This fixes CVE-2026-116587 / GHSA-mgcc-cww5-fp2q in both runtime JOSE
paths. Source selection,
upstream archive identity, per-file hashes, and dependency checksums are recorded
in `vendor/oauth2-proxy/orphic-source.json`.

The upstream file-backed Redis ticket secret fix is retained. An additional
regression exercises issuance and the following authenticated request with only
`Cookie.SecretFile`, rejects an empty signing key, preserves secure host-only
cookie attributes, rejects a rotated key, and refuses an unreadable key file.
No CLI or environment variable contains the secret.

Build from `platform/industrial-data-platform`:

```bash
python3 deploy/pilot/gateway/ensure-gateway-build.py > /tmp/orphic-gateway-context.json
gateway_context="$(python3 -c 'import json; print(json.load(open("/tmp/orphic-gateway-context.json"))["contextPath"])')"
docker build --build-context "gateway_build=${gateway_context}" \
  -f deploy/pilot/gateway/Dockerfile -t orphic-session-gateway:local .
node deploy/pilot/gateway/verify-image.mjs \
  --image orphic-session-gateway:local \
  --source-dir "$PWD/vendor/oauth2-proxy" \
  --output /tmp/orphic-gateway-content.json
```

The canonical default `runtime` target consumes the helper's exact, verified
`gateway_build` context. The helper verifies all 15,045 files of the official SDK,
authenticates modules against their Go checksums, compiles with CGO disabled,
and executes static test binaries only in the pinned, networkless Alpine test
container with CPU, memory and process limits. The host never executes application
or test initialization. It checks the deterministic executable hash and every
retained source/build/license record against `build.json` and `build-files.json`.
The build receipt explicitly records verified SDK host compilation and isolated
qualification; it makes no claim that a Go container compiled this artifact.

The `source-runtime` target retains the original inline source-build fallback.
Both `GO_IMAGE` and `RUNTIME_IMAGE` have immutable verified defaults. The final
image contains the static AMD64 gateway binary and source/build/license records
on the existing distroless Debian 13 CC base. It runs as UID/GID 65532; no shell,
Node runtime, compiler, package installation, or source download is added to the
runtime. The base Debian inventory remains present and is bound by file hashes
and exact package identities in the build record.

The build retains the original MIT license without altering its bytes, Go's
LICENSE/PATENTS notices, and license/notice files from every linked third-party
module. No license text is invented. The manifest records the originating
module/version, source path, destination path and actual retained SHA256.

Run the small host/tooling tests with Node and the pinned Go toolchain:

```bash
node --test deploy/pilot/gateway/gateway-source-build.test.mjs
python3 -m unittest discover -s deploy/pilot/gateway -p 'test_gateway_build.py'
# The canonical helper compiles and isolates Go helper/provider/OIDC/persistence tests.
```

Image content checks execute the actual binary with `--version` and `--help`
under a read-only filesystem, no network, no capabilities, and UID/GID 65532.
The host independently parses the copied ELF's Go build information, matches
the actual modules/toolchain to the build record, verifies all license/source
hashes and the unchanged base package inventory, then removes its containers
and temporary files. Image scanning and the real TLS/identity/browser workflow
remain separate release gates; a successful build does not establish those.

The runtime links 57 third-party modules and retains 79 license/notice files.
The removed v3 runtime contributed two notices; no linked dependency's notices
were dropped. Existing upstream verifier tests and their mockoidc dependency
still require `go-jose/v3` v3.0.5 in the source test graph. This known affected
test-only module is recorded in `build.json`; both image verifiers reject it if
it appears in the runtime ELF. No scanner ignore or advisory suppression is used.

The bounded RSA JWK regression constructs only a 4097-bit public modulus. It
fails against v4.1.5 because parsing accepts the key, and passes against v4.1.6
because parsing rejects it with the upstream size-bound error. It never invokes
the expensive crafted private-key workload from the advisory.
