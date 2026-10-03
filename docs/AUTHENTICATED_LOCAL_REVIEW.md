# Authenticated local source review

The industrial-review transport now sends `credentials: same-origin` for its
fixed loopback index and digest-named artifact requests. This allows an explicitly
provisioned ESM HttpOnly session to protect the existing industrial viewer.
Previously those requests explicitly omitted credentials and could not use a
session even after login.

This is not an acquisition adapter or a release-status change. The loopback
installation check, fixed relative paths, digest verification, redirect refusal,
size bounds, INTERNAL/UNADMITTED schema and no-synthetic-fallback behavior remain.
No external URL, query-token input or credential storage is added. The original
homepage and synthetic scene are unchanged; static local review still works
without a cookie when its server permits it.

`tests/industrial-auth-transport.test.mjs` executes the real loader with a bounded
mock HTTP transport, asserting same-origin credentials, 401 refusal, remote-host
refusal before any request, and external-resource rejection. Actual login,
rendering and revocation are separately exercised against ESM's real loopback
server by the private industrial-operations qualification workflow.
