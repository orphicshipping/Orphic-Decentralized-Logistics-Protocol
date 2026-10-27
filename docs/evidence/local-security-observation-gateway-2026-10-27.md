# Public identity and observation gateway qualification — 2026-10-27

The current Nginx configuration passed **191 checks** in the reusable real-Docker
gateway harness. The harness uses separate synthetic identity, application and
reviewer peers with the pinned Nginx image. Existing services and volumes were not
changed. The machine result is
[local-security-observation-gateway-2026-10-27.json](local-security-observation-gateway-2026-10-27.json).

Qualified behavior:

- Fifteen public/internal session-check path variants, including encoded letters,
  repeated slashes, dot segments, queries and slash suffixes, return 404 both with
  and without a session cookie.
- A direct loopback probe confirms the synthetic callback actually emits all six
  tested credential headers and its session cookie. Public callback responses
  expose none of those credential headers while retaining `Set-Cookie`.
- Semicolon, encoded-semicolon, near-match and double-encoded suffixes deliberately
  accepted by the synthetic identity peer also expose no credential headers.
  These receive 202 from that peer; they are not reported as denied routes or as
  proof of real oauth2-proxy suffix matching.
- Public sign-in works; start and sign-out retain their redirects and cookies.
  Unauthenticated document navigation returns only the sign-in fixture with frame
  denial. Protected API requests still require the internal verified session and
  continue receiving its server-side identity.
- The exact observation route accepts authenticated GET/HEAD with the original
  query and read purpose, retains POST protections, refuses unsupported methods
  and suffixes, and does not let a query select the reviewer service.
- Existing request-body, same-origin JSON, reviewer isolation, custody-header and
  framing checks continue to pass.

Ten Node deployment guards, Python syntax compilation and whitespace checks also
passed. Commands:

```bash
node --test tests/deploy-read-boundaries.test.mjs
python3 -m py_compile scripts/verify-instrument-gateway.py
python3 scripts/verify-instrument-gateway.py \
  --output docs/evidence/local-security-observation-gateway-2026-10-27.json
```

The qualified Nginx configuration SHA-256 is
`61e606898e15e872d5e81e9b097c4ab9052106632aa155b64c4f2aa76cffdb16`;
the harness SHA-256 is
`256b806ae240c243d6c89c63f9f1651f02752401d260f893290eaed3f9bd77fb`.
All source digests in the JSON receipt still matched at handoff. The receipt's
SHA-256 is
`d23a4549f537370202e9554c3b07ed0853d0c42aba573ac7aa0a35a41ef848d8`.
No credential values are retained in the machine receipt.

The added emission preflight initially encountered BusyBox applying the inherited
HTTP proxy to its own loopback. Disabling proxy use only for that local synthetic
probe resolved the verification issue. Environment proxy settings and external
TLS verification were preserved.

These are gateway and configuration results with synthetic peers. They do not
qualify real OIDC/token verification, backend observation authorization or payload
semantics, database privileges, browser rendering, a rebuilt product image or
production deployment. No production source changes, commits, pushes or deployment
were performed by this verification slice.
