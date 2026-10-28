These are exact retained copies of the independent review and its cited evidence.
`index.json` records the original path, retained path, byte count and SHA256.
The independent review itself remains byte-for-byte unchanged. Its source freeze
covers the reviewed implementation before addition of this evidence directory.

The current maintenance image is `sha256:1a4fee58f6485bb6fa6ece09aca0da24a4abb8e55d459971c2b6deb8691684ea`.
`author/current-scans/` contains its Trivy 0.76.1 reports and strict validation.
The before/after bounded JWK logs and `author/runtime-module-delta.json` establish
the vulnerable baseline and fixed runtime behavior separately from historical
release scanner receipts. Prior Trivy 0.67.0 zero-advisory release receipts remain
historical evidence for their original scanner/database and were not rewritten.

The default prepared-context target was freshly built, inspected and scanned.
The retained `source-runtime` fallback was inspected but not freshly rebuilt.
Fresh default preparation depends on the reviewed shared
`deploy/pilot/services/ensure-go-sdk.py` helper supplied by the root integration;
the standalone gateway worktree used that helper from the auxiliary worktree.
The source graph still includes affected JOSE v3 solely for existing upstream
tests. The qualified runtime and its SBOM contain patched v4.1.6 and exclude v3.

This evidence does not authorize deployment or establish a merged full-release
TLS/OIDC/Redis/browser rehearsal or production readiness.
