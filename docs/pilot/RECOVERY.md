# Backup and recovery

The backup command creates a PostgreSQL custom-format dump and a version-aware object mirror, archives both, and encrypts the archive with AES-256-GCM. The authentication tag and plaintext/ciphertext SHA-256 digests are written beside the ciphertext. The encryption key is a Docker secret and is never stored in Git.

```bash
npm run pilot:backup
npm run pilot:restore -- deploy/pilot/backups/TIMESTAMP.tar.enc
```

The restore command decrypts and verifies the archive, creates an internal-only Docker network, restores PostgreSQL into an isolated container, mirrors the object snapshot into an isolated MinIO container, compares object counts, and removes the network and containers. It publishes no ports and never overwrites the live database or object bucket.

To verify PostgreSQL recovery independently of the object provider, run:

```bash
npm run pilot:verify-postgres-restore
```

This creates a fresh dump, restores it with ownership and ACL recreation disabled, verifies control-plane tables, transformations, tenant state, and audit records, and destroys the isolated database. The full restore remains required because this narrower check does not exercise object recovery.

For a hosted pilot, replace local volumes with encrypted managed volumes, continuous PostgreSQL backups, point-in-time recovery, and a separate-region object replica. Exercise restore at least once before the pilot and monthly thereafter. Retain the command output, backup manifest digest, image lock, operator, start/end times, achieved RPO/RTO, and discrepancies.
