# Encrypted restore qualification

The complete encrypted restore now applies the same database qualification as the standalone PostgreSQL restore verifier. Previously, it discarded database ACLs and checked only schema version and table count. That could label a recovery successful without demonstrating the current catalog, runtime capabilities or tenant isolation. The disposable restore had no published database port; this finding concerns recovery qualification, not a public service exposure.

`platform/industrial-data-platform/scripts/pilot-restore-rehearsal.sh` decrypts and verifies the existing four-component backup contract, then starts a fresh PostgreSQL container on an internal network. It creates only the fixed installer and runtime identities, without source passwords or memberships. The installer login `pilot_admin` has no superuser, database-creation, role-creation, replication, RLS-bypass or inherited-role privileges. `pg_restore` authenticates as that login and preserves ACLs with `--no-owner`; every restored application object must belong to the fixed installer identity.

Before object import, the restore executes the SQL emitted by `scripts/verify-pilot-postgres-restore.sh --emit-validation-sql`. This binds the current exact catalog IDs and versions and checks API, reviewer and metrics capabilities, schema/table/column/sequence access, RLS and ownership. The complete restore keeps no separate catalog count or capability allowlist. PostgreSQL readiness uses TCP so it cannot mistake the image's temporary bootstrap server for its final server.

The final `pilot.restore-rehearsal.v5` receipt includes the existing archive/object/journal custody receipt and the database qualification receipt. It is printed only after successful cleanup of the generated database container, internal network and plaintext scratch directories. A failed database gate cannot produce a passing full-restore receipt.

## Local verification

From `platform/industrial-data-platform`, with the local Docker daemon and the pinned test images available:

```bash
PILOT_ENCRYPTED_RESTORE_DOCKER=true \
PILOT_ENCRYPTED_RESTORE_EVIDENCE=../../docs/evidence/local-encrypted-restore-gate-2026-10-27.json \
node --import tsx --test \
  tests/encrypted-restore-gate.test.ts \
  tests/encrypted-restore-docker.test.ts
```

The fixture creates an independent PostgreSQL source and local S3-compatible object service on its own internal Docker network. It does not publish ports, rotate credentials or mount existing service volumes. It generates a current catalog, one encrypted partial object, one journal event and authenticated encrypted backup archives. The actual complete restore CLI must accept the intact archive and refuse each archive with a missing native contract version, missing projection capability, leaked receipt-table access or disabled temporal RLS. Failed cases must return no passing receipt. Fixture evidence is published only after all required witnesses exist, all generated resources are removed and every bound implementation hash still matches its value at execution start.

The fixture settles its fresh synthetic catalog before the backup window: an initial discarded dump permits PostgreSQL to finish read-triggered catalog-page pruning, and a checkpoint flushes that maintenance. A separate retained dump is then bounded by three actual equal checkpoints. Autovacuum is disabled only in this generated source cluster. The production backup consistency gate remains unchanged; changed checkpoints still refuse qualification.

Execution evidence: [local-encrypted-restore-gate-2026-10-27.json](evidence/local-encrypted-restore-gate-2026-10-27.json).

The recorded run passed 7/7 tests with no skips. Its intact schema `0009` archive contained all 99 current catalog identities and validated 19 API, six reviewer and two metrics capabilities. The four fault archives were refused at their expected database checks before object import. All 18 implementation hashes still matched after successful cleanup.

The object importer runs the real snapshot code in a pinned Node base image with a fixture Compose configuration. This verifies the encrypted restore path and database boundary locally. It does not qualify a production worker image, live R2/IAM, customer data, a completed worker result, cross-region recovery, PITR or operational RPO/RTO.
