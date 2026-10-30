# NotationsOS

> Historical foundation and scaling snapshot. Counts, schema and image inventories below describe their original checkpoints. Use [current platform state](../../docs/CURRENT-STATE.md) and the [documentation implementation register](../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) for current scope. Fixture governance remains scoped to the original desk.

The current architecture, completion key, capability inventory, and release gates are documented in [`SYSTEM-GRAPH.md`](SYSTEM-GRAPH.md). The durable compute queue, transformation registry, worker lifecycle, and deployment requirements are documented in [`SCALING.md`](SCALING.md).

The bounded commercial-pilot deployment package is documented in [`deploy/pilot/README.md`](deploy/pilot/README.md). It includes OIDC and tenant boundaries, PostgreSQL service roles, encrypted object storage, runtime workers, an outbox publisher, Prometheus rules, cost limits, encrypted backup tooling, and a held synthetic shadow workflow. It does not grant source rights or production authority.

Internal terminal for one platform and three product lines: Caravan, Tradewind, and Landshark. The workbench walks Acquire through Observe and stops at the absent admission authority. Production release is **NO-GO**.

The materials desk and the source portfolio are instances. They do not define the architecture.

The ledger keeps the original bytes, the assertions parsed from them, and the decision that makes an assertion current. NCP may execute a pinned method. It cannot admit its own output. Search and the map are replaceable views. Production release is **NO-GO**.

The frozen source bundle from the prior review was not in this workspace. This tree is the qualification slice built to that architecture: same authority split, same unfinished adapters, same holds. It does not claim to have re-hashed those 1,174 files or reproduced a private base image.

## Run

```bash
npm ci
npm test
ORPHIC_FIXTURE_API=true npm run dev
```

The native evidence bridge adds a scientific-ingestion path, a bounded hot path, and a nonlinear numerical projection:

```bash
python3 -m pip install -r python/requirements.txt
cargo test --manifest-path rust/spatial-index/Cargo.toml
julia --project=julia -e 'using Pkg; Pkg.instantiate()'
npm test
```

`python/stac_observation.py` validates a STAC Feature with Pydantic and emits a `decision.observation.v2` record plus an optional spatial-index item. Missing geometry, assets, or time remain explicit coverage gaps. `rust/spatial-index` uses `rstar` to return `spatial.rtree.v1` bounded views; every result retains source Observation IDs and remains non-authoritative.

`julia/corridor_delay.jl` uses Interpolations.jl and a seeded Monte Carlo ensemble to project nonlinear congestion delay from sparse corridor utilization observations. Missing source values are retained, targets outside observed support stay missing, and the result includes a lineage-carrying `decision.observation.v2` estimate. The Julia projection is explicitly unadmitted and non-authoritative.

The workbench listens on [http://127.0.0.1:4317](http://127.0.0.1:4317). The materials instance is `/desk`. The source instance is `/portfolio`. Commerce knowledge is `/commerce`: five responsibilities and eight assets on the same ledger. The journal remains the writer. A local PostgreSQL rehearsal, when `psql` is available, is not a cutover and not a second authority. There is no customer book. `npm test` is the reproducible engineering check. It does not rebuild a private image or cache; those are not in the delivery.

The desk clock is fixed at 24 Oct 2026, 6:00 PM ET, so expiry does not depend on the machine clock. Sessions are local-development fixtures (Ada Okonkwo, Ben Cho, Cleo March). They are not production identity. Fixture APIs and the `/desk`, `/retrieve` and `/path` pages require `ORPHIC_FIXTURE_API=true` in development/test. They return 404 by default and are always disabled in production or pilot deployment, even when the opt-in is set. Governed pilot routes retain their OIDC authentication independently.

## Source portfolio

Claim stops on [Flows](http://127.0.0.1:4317/flows) follow the method names in `muend/geoai-skills` at `19937ce14c7d60d764732cc2688c6a3dd92f6d0e`. The skills are not installed, and that repository's published behavior gate remains open.

[Flows](http://127.0.0.1:4317/flows) carries an illustrated procurement signal through an inferred material flow, a lane-time offer, and a forwarding opportunity. A later report revises the current route and leaves the earlier decision in place. The flow is not a confirmed shipment.

[Operations](http://127.0.0.1:4317/operations) is the freight enquiry. Quoted, expected, accrued, and realized margins stay separate. Unknown cost is not zero. Booking is a dry run while execution is not authorized. `POST /api/operations` with a read session returns that worked enquiry.

[Decision](http://127.0.0.1:4317/decision) is the operating desk. A buy/sell spread stays a candidate until capacity, timing, terms, and named costs are present. Quote, booking, monitoring, exception, and reconciliation keep the original observation beside any estimate. `POST /api/decision` with a read session returns the worked copper candidate. Production release stays NO-GO.

[Offering](http://127.0.0.1:4317/offering) runs the product engines: exposure from the four retained sources, a dossier and lineage export, and a movement desk that drafts land, air, and sea legs. [Track](http://127.0.0.1:4317/offering/track) records a status only with its own time stamp. `POST /api/products` with a read session returns the same report. No price, customer, or booking is invented.

The materials desk is one application. The tracked inventory is the platform denominator: the 21-source program, the separate Company Census variant, and Samsara. Blocked rows are not fetched. Eligible rows are bounded internal qualifications and stay unadmitted.

```bash
npm run portfolio
```

The matrix is written to `evidence/ingestion-matrix.json`. Raw responses stay in the local ledger, outside git. [Source portfolio](http://127.0.0.1:4317/portfolio) shows the same denominator. [Construction](http://127.0.0.1:4317/construction) shows the shared contract and the coverage map. [Industrial](http://127.0.0.1:4317/industrial) shows orders 01–04 of CL-20261025-INDUSTRIAL-07: the tree revision, unresolved acceptance criteria, the 15 pinned spatial artifacts, and the storage and authority designs. Industrial grade stays refused.

```bash
python3 tools/fetch_spatial_dependencies.py --verify-only --dest artifacts/spatial-dependencies
python3 tools/build_spatial_dependencies.py
```

The build verifies the pins, then compiles PROJ 9.9.0 and SOFA 20231011 into `artifacts/spatial-build`. That directory stays outside git. The SOFA tool calls `iauDtdb` and reports the result as unqualified. PROJ does not execute a national datum shift. The Vallado archive is not built.

```bash
npm run ci
```

For the local pilot rehearsal, create ignored secrets and build locked runtime images:

```bash
cp deploy/pilot/.env.pilot.example deploy/pilot/.env.pilot
scripts/create-pilot-secrets.sh
set -a; source deploy/pilot/.env.pilot; set +a
npm run pilot:images
```

The pilot storage path supports private Cloudflare R2 buckets with client-side AES-GCM, external bucket-lock verification, provider-neutral encrypted backups, and a separately credentialed recovery bucket. See `docs/pilot/CLOUDFLARE-R2.md`. Live Cloudflare resources and credentials remain outside the repository.

`npm run ci` typechecks, runs the tests, inspects the handoff, and builds. `.github/workflows/ci.yml` runs that same command from a clean `npm ci` and, on a hosted runner, points the migration rehearsal at an ephemeral PostgreSQL 16 database. A workflow file is not itself a hosted pass. Direct dependency versions are exact. The rehearsal password in that workflow is disposable and is not a production credential.

WGS 84 is an interchange reference, not the only datum. Native coordinates stay on the ledger. Analytical conversions and map display are separate records. A missing realization, epoch, or grid stays unavailable.

The mathematical structure outranks specifications. A source or fixture specification may select a declared arrow. It cannot admit, authorize, zero-fill, or invent a coordinate system the arrow does not have. Transformations in `src/mathematics` declare a domain, a result type, provenance, preserved properties, and failure conditions. Composition is refused when those boundaries disagree. Relationship cycles stay off the evidence DAG. Missing coordinates stay missing. A map projection does not become a ground distance.

Shared boundaries live in `src/platform/contracts.ts`. The acquisition runtime in `src/platform/runtime.ts` replays retained or fixture bytes for the four authorized families, refuses admission, and publishes a rebuildable index. Blocked families record their blocker and are not fetched. `catalogued`, `implemented`, `replay-demonstrated`, `live-demonstrated` and `qualified` are different. Nothing in this tree is qualified, and production release stays NO-GO. Kernel's remote is unresolved. The Ecosystem and God's Eye View pins were inspected outside this tree and are not integrated. GAT is identified and was not checked out. The Cesium engine is not installed. NAD83(CSRS) v8 is not pinned.

## The materials path

Permitted source bytes → parsed assertions → ledger admission → indexed query → evidence drilldown → correction that keeps history → revocation → retained engineering release → restore.

Synthetic fixtures live in `fixtures/protected` (12 files). `fixtures/unprotected/draft-note.txt` is the historical thirteenth file and is not a protected input. The report and the closing manifest share one enumerator, so the old 13-versus-12 discrepancy cannot reopen by counting different lists.

Restore asks `governance/policy-owner.json`, which is outside the ledger snapshot, for the current policy owner. A restored ledger without that facade stays sealed. Expired rights and rights from an older policy generation do not come back.

## What stays refused

- Bare publisher records, bare non-Point geometry, and relationships that are only marked reviewed. A declared synthetic line, relationship, or publisher can be retained and stays release-ineligible. Cesium is not integrated.
- Three execution profiles, whose four owner files changed after their approval pins. The pins are not refreshed.
- Semantic retrieval, which is not on this path
- Exact-scan payloads over 1 MiB. The scan remains a correctness reference. Listing pages stop at 10,000 records and continue from `resumeAfter` instead of pretending the page was the whole ledger.
- Production release

## Layout

- `src/foundation` — journal, admission, NCP, projection, restore
- `governance` — the documents the handoff has to be able to open
- `seams` — the twelve provider targets the inspector resolves
- `owners` — matching pins for the one enabled method, and the four unmoved pins
- `evidence` — report, closing manifest, seam hashes, owner review, baseline
