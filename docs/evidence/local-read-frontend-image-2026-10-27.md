# Local frontend image checkpoint — 2026-10-27

The frozen current frontend built successfully as
`orphic-read-control-panel:local-20261027-98d7fa032eb7` with immutable local image ID
`sha256:727a011d70d028fd93022cbce7dae2fd93d6d606ff3a6a0b5331eee514a6ab7a`.
This is a new checkpoint; earlier image evidence remains unchanged.

[The input manifest](local-read-frontend-inputs-2026-10-27.json) records all 115
admitted input files, their sizes and SHA-256 hashes, build arguments and Git base
`cce21ece6f62cc1d361e21f133ab2ae97b1d804c`. Its source tree hash is
`98d7fa032eb72acb95b76f16409ba11ed6695fdbeb6dfed2e4b5eb184d06aec5`.
No input file was added, removed or changed during the build and qualification.
The manifest identifies the uncommitted build inputs independently of that base.

[The machine checkpoint](local-read-frontend-image-2026-10-27.json) records:

- A successful full Docker build with **362 tests passed, zero failures and zero
  skips**, plus source checks, TypeScript checking and the Vite production build.
- Final image user `101`, successful `nginx -t` under read-only/no-capability
  execution, and packaged gateway configuration matching the input hashes.
- All five HTML entries with existing local bundle references.
- Five model sizes, SHA-256 and pinned Git blob hashes, valid self-contained GLB
  structure, and attribution identical to the pinned source manifest.
- **35 actual HTTP checks** against the image's packaged files, with no fixture
  HTML override: five authenticated pages, their 17 distinct bundled assets,
  five model files and attribution, plus session refusals for pages/assets/models.
- **140 actual Nginx gateway checks** using this built image and separate
  synthetic session, application and reviewer peers, retained in
  [the image gateway receipt](local-read-image-gateway-2026-10-27.json).

The build used the inherited managed Docker proxy and mounted CA trust with TLS
verification enabled. The full local build log remains under ignored
`.private/gateway/read-frontend-image-2026-10-27.log`; its SHA-256 is recorded.
The session fixture uses synthetic credentials. No tokens are included in these
machine receipts.

The first artifact-copy attempt encountered the image's deliberately read-only
directory permissions. Reading Docker's archive stream allowed independent byte
inspection without changing those permissions; subsequent actual HTTP checks
also proved the non-root server can serve the packaged bytes.

This checkpoint qualifies a locally built frontend image and its gateway/static
boundaries. It does not qualify browser rendering, real OIDC, database or backend
authorization, commercial readiness or production deployment. No backend build,
database changes, commit, push or live deployment were performed for this image.
