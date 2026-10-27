# Shared control-panel gateway

The shared panel uses existing authenticated API services. Nginx admits a fixed route set, injects only the token returned by the internal verified session subrequest, strips browser-supplied identity token headers and cookies before proxying, and forwards tenant/purpose headers for the application's own JWT authorization and read custody. It does not create another command executor, ledger or source authority.

## Exact service routes

| Route | Allowed methods | Upstream |
| --- | --- | --- |
| `/api/pilot/twin` | Existing read projection handler | `app:4317` |
| `/api/pilot/instruments` | GET | `app:4317` |
| `/api/pilot/compute` | GET, POST | `app:4317` |
| `/api/pilot/observations` | POST | `app:4317` |
| `/api/pilot/replay` | POST | `app:4317` |
| `/api/pilot/acquire` | POST | `app:4317` |
| `/api/pilot/state` | GET, POST | `app:4317` |
| `/api/pilot/packages` | GET, POST | `app:4317` |
| `/api/pilot/shadow` | POST | `app:4317` |
| `/api/pilot/review` | GET, POST | **`reviewer:4318`** |

The upstream choice is a fixed map of the exact admitted URI. Headers and query parameters cannot select a host or service. The reviewer retains its separate database/service capability. Unknown API paths, nested alternatives and service-only metrics remain 404 rather than receiving a frontend fallback. Role and payload validation still belong to each existing backend handler.

All admitted control/instrument POSTs require a matching same-origin `Origin` header and JSON content type before proxying. Request bodies are bounded to 256 KiB at the gateway; tighter handler-specific bounds still apply. Unsupported mutation methods are denied. The existing local TLS terminator scheme handling recognizes only the exact `https` signal; unrecognized values cannot manufacture an accepted origin.

Nginx's `limit_except GET` also admits HEAD as defined by Nginx. The client command layer should expose its explicit GET/POST operations and classify effects by application behavior. In particular, the package delivery GET releases bytes and creates custody; it is not a harmless metadata lookup merely because it uses GET.

## Same-origin application embedding

Only these exact existing application documents receive `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`:

- `/twin.html`
- `/scene.html`
- `/industrial.html`
- `/instrument-workbench.html`

They still require an authenticated session and retain all other server CSP, no-referrer and nosniff headers. Query strings do not widen the document allowlist. The root control panel, `index.html`, identity endpoints, API responses, unknown URLs and fallback documents retain `frame-ancestors 'none'` and `X-Frame-Options: DENY`.

The panel's own iframe sandbox and narrow message bridge are separate client controls. These framing headers permit authenticated same-origin embedding; they do not grant data or execution authority to the parent or embedded content.

## Repeatable frontend image inputs

`deploy/twin/Dockerfile` now includes the canonical panel, preserved twin, scene, industrial and instrument entry documents plus `scene-models.json`. The build runs the existing `scene:assets` installer before `npm run build`; that installer validates each pinned GLB's byte size, Git blob digest, GLB structure and absence of external resource URIs, and writes attribution.

The asset step uses Node's environment-proxy support and the same optional BuildKit `proxy_ca` secret mount pattern as dependency installation, retaining TLS verification. The root Docker context allowlist admits only the new documents, manifest and installer in addition to its existing allowed source. Scene assets and runtime output remain generated rather than uploaded from arbitrary local caches. Image defaults remain digest-pinned.

The source Docker build subsequently passed against the current five-entry HTML/Vite integration. It ran the unchanged frontend checks inside the build: **352 tests passed, zero failed or skipped**, plus TypeScript and Vite build. The resulting local-only image is `orphic-control-panel:local-20261027-00880b223a11`, image ID `sha256:d56d06ad5426cfe8ed930609f0b2b3611fe5e89c4b17482dd73f4691b2cdba89`.

Independent inspection of that final non-root image verified all five compiled documents and their referenced assets, all five pinned GLBs and exact attribution manifest, byte-identical current gateway configuration, absence of source/dependency/protected industrial data in the document root, and successful actual Nginx configuration validation. The complete 110-file frontend input set and hashes were unchanged after the build. The [image receipt](evidence/local-control-image-2026-10-27.json) binds the source digest, base images and build-log hash.

The current receipt supersedes the earlier frontend image after the Vite development-server asset fix. Only `vite.config.ts` changed among the image inputs; independent inspection confirms the compiled entrypoints and pinned models remain byte-identical.

This qualifies one local frontend image from explicitly dirty source. It does not establish a complete six-image release, clean-source publication, registry push, signature, vulnerability scan, live OIDC or backend/worker deployment.

## Local gateway evidence

Run from the repository root:

```bash
python3 scripts/verify-instrument-gateway.py --output /tmp/orphic-control-gateway.json
```

The script starts the actual digest-pinned Nginx configuration on a dedicated Docker bridge with separate synthetic session, app and reviewer peers. Only a loopback listener is published, fixture resources are uniquely named, and cleanup removes only those resources.

The 2026-10-27 run passed **87 checks**, including verified-session header replacement, cookie stripping, exact reviewer routing, tenant/purpose/query preservation, all admitted POST route CSRF/method/body boundaries, unknown API denial and the four framing exceptions with root/fallback denial. The [receipt](evidence/local-control-gateway-2026-10-27.json) includes actual image and configuration/script hashes.

The initial framing-fixture run failed because the host umask made its synthetic HTML directory inaccessible to the container's non-root user. The fixture now explicitly sets directory traversal permissions; the final run passed. This was a test-fixture permission failure, not a reason to weaken image or gateway permissions.

The peers intentionally use synthetic tokens and return echoed metadata. This evidence does not qualify real OIDC verification, application payload validation, PostgreSQL roles, object storage, the rendered panel, physical worker images or production deployment. Those remain separate tests through their existing boundaries.
