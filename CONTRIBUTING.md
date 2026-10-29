# Contributing

Use Node 24 for the root twin/control-panel package and Node 22 for `platform/industrial-data-platform`. Each directory declares its runtime and contains a matching `.nvmrc`. Install each package with `npm ci`; retain its lockfile with dependency changes. The two runtime requirements are intentional.

For the root application, run `npm run build` and `npm audit --audit-level=high`. For the backend, follow its [engineering instructions](platform/industrial-data-platform/AGENTS.md), run `npm run lint`, `npx tsc --noEmit --incremental false`, focused affected tests and `npm audit --audit-level=high`. Native, PostgreSQL/S3, image and composed recovery tests have separate opt-ins and evidence requirements; a skipped gate is not a pass.

Use a branch and a pull request for review. Reviewers must check source custody, units/time/coordinate semantics, tenant and permission denials, resource bounds, retries and correction lineage where affected. Hosted branch rules and Actions startup are currently separate open controls; this document does not enforce review by itself. Assign actual maintainers with repository write access before enabling CODEOWNERS review requirements; do not invent a team or owner handle.

Do not commit secrets, customer documents, live journals, local `.env` files, generated image overlays or mutable release locks. The generated Compose overlay is an output of the canonical image-build/release tooling, not a missing source file to fill with guessed images. See [pilot packaging](platform/industrial-data-platform/deploy/pilot/README.md).

Keep new large source datasets and build outputs in the governed artifact store with their digest, licence, provenance and retrieval metadata. Existing retained qualification artifacts are historical evidence: an artifact-by-artifact review is required before removing or migrating them. Do not rewrite repository history or delete old branches solely because they look stale.

Preserve third-party licence notices and distinguish source-code licensing from data/model rights and commercial admission. GPL licensing permits commercial activity subject to its applicable obligations; linking, redistribution and third-party terms need review for the actual delivery plan. No contribution silently changes the project's licence or grants source-data rights.
