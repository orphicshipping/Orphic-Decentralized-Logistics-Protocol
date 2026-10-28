# Internal session gateway

This image builds OAuth2 Proxy v7.15.5 from the retained upstream commit
`bea3f04bf87b93f5354f392fe2216a88e6031350`, using Go 1.26.10 and the single
declared dependency update `golang.org/x/net` v0.59.0 → v0.60.0. Source selection,
upstream archive identity, per-file hashes, and dependency checksums are recorded
in `vendor/oauth2-proxy/orphic-source.json`.

The upstream file-backed Redis ticket secret fix is retained. An additional
regression exercises issuance and the following authenticated request with only
`Cookie.SecretFile`, rejects an empty signing key, preserves secure host-only
cookie attributes, rejects a rotated key, and refuses an unreadable key file.
No CLI or environment variable contains the secret.

Build from `platform/industrial-data-platform`:

```bash
docker build -f deploy/pilot/gateway/Dockerfile -t orphic-session-gateway:local .
node deploy/pilot/gateway/verify-image.mjs \
  --image orphic-session-gateway:local \
  --source-dir "$PWD/vendor/oauth2-proxy" \
  --output /tmp/orphic-gateway-content.json
```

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
go test deploy/pilot/gateway/build-helper.go deploy/pilot/gateway/build-helper_test.go
```

Image content checks execute the actual binary with `--version` and `--help`
under a read-only filesystem, no network, no capabilities, and UID/GID 65532.
The host independently parses the copied ELF's Go build information, matches
the actual modules/toolchain to the build record, verifies all license/source
hashes and the unchanged base package inventory, then removes its containers
and temporary files. Image scanning and the real TLS/identity/browser workflow
remain separate release gates; a successful build does not establish those.
