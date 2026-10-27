# Local read gateway qualification — 2026-10-27

The real pinned Nginx gateway passed 140 checks using separate synthetic session,
application and reviewer containers. The machine receipt is
[local-read-gateway-2026-10-27.json](local-read-gateway-2026-10-27.json); it records
the executed configuration hashes and image ID. No real credentials or synthetic
token values are retained in the receipt.

The three exact POST routes `/api/pilot/read`, `/api/pilot/review/read` and
`/api/pilot/mcp` use the existing verified-session, same-origin JSON and body-limit
controls. Only `/api/pilot/review` and `/api/pilot/review/read` select reviewer port
4318. Header and query inputs cannot select another service. Other admitted
routes select app port 4317. Unadmitted API paths return 404.

The checks exercise missing sessions, replaced browser bearer credentials,
stripped token/user/email/group/proxy identity headers, exact same-origin JSON,
unsupported methods, an accepted 262,144-byte body and refusal at 262,145 bytes.
Read purpose, source purpose, source/read receipts, result and canonical response
digests, attachment disposition and no-store headers survive the proxy. Identity
token response headers do not appear. The four previous same-origin document
framing exceptions and denial elsewhere remain covered.

Docker Compose normalization confirms app and reviewer host bindings are loopback
only, both carry `PILOT_DEPLOYMENT=true`, and the reviewer receives only its
reviewer database secret with no object credentials. Seven separate Node tests
guard the exact route/configuration boundaries and the catch-all fixture fence.
The route tests first demonstrated the missing implementation with four failures,
then passed after the routes and reviewer mapping were added.

Commands executed successfully:

```bash
node --test tests/deploy-read-boundaries.test.mjs
python3 -m py_compile scripts/verify-instrument-gateway.py
python3 scripts/verify-instrument-gateway.py \
  --output docs/evidence/local-read-gateway-2026-10-27.json
```

A separate scratch Docker build verified the three deployment COPY instructions,
including the literal `[...path]` directory and narrow `.dockerignore` entries.
That input-only build produced image
`sha256:ad0e64c88da91e9327ae4bb62fcc22062cc44b523689777e7b2905f1847b04cf`.
It does not qualify the complete frontend image.

The session and application peers are deliberately synthetic. This evidence does
not qualify real OIDC verification, resource or tenant authorization, database
privileges, application JSON/MCP semantics, rendered frontend operation, a deployed
reviewer's fixture rejection or production deployment. Those require their own
backend, browser and deployment evidence. No live deployment, database mutation,
commit or push occurred during this qualification.
