# Cloudflare R2 pilot storage

Cloudflare R2 can replace the unavailable local MinIO images because the application already uses the S3 API. The application encrypts every object with AES-256-GCM before upload. R2 encryption at rest remains an additional storage control.

R2 bucket locks are external policies. R2 does not use the S3 Object Lock headers emitted for MinIO, so the `r2` provider omits those headers and requires a named bucket-lock policy in configuration.

## Cloudflare resources

Create two private R2 buckets in the Cloudflare dashboard:

- `idp-pilot-evidence` for application results and backup reads.
- `idp-pilot-evidence-recovery` for isolated recovery exercises.

For each bucket, open its settings and create a Bucket Lock rule covering the `tenants/` prefix. Set the retention duration to at least `PILOT_RETENTION_DAYS`. Record the exact source and recovery rule names as `PILOT_OBJECT_RETENTION_POLICY_ID` and `PILOT_RESTORE_OBJECT_RETENTION_POLICY_ID`.

Create separate R2 API tokens:

- Runtime token: Object Read & Write, restricted to `idp-pilot-evidence`.
- Recovery token: Object Read & Write, restricted to `idp-pilot-evidence-recovery`.

Do not grant account administration, Workers, DNS, or access to unrelated buckets. The recovery token is deliberately separate so a compromised runtime cannot overwrite the recovery target.

## Local secret and environment configuration

Copy the environment template and replace `ACCOUNT_ID`, bucket names, and the source bucket-lock rule name:

```bash
cp deploy/pilot/r2.env.example deploy/pilot/r2.env
```

Install the two token pairs without printing or committing them:

```bash
export PILOT_R2_ACCESS_KEY_ID='source-bucket-access-key-id'
export PILOT_R2_SECRET_ACCESS_KEY='source-bucket-secret-access-key'
export PILOT_R2_RESTORE_ACCESS_KEY_ID='recovery-bucket-access-key-id'
export PILOT_R2_RESTORE_SECRET_ACCESS_KEY='recovery-bucket-secret-access-key'
npm run pilot:r2-secrets
unset PILOT_R2_ACCESS_KEY_ID PILOT_R2_SECRET_ACCESS_KEY
unset PILOT_R2_RESTORE_ACCESS_KEY_ID PILOT_R2_RESTORE_SECRET_ACCESS_KEY
```

Load the base deployment, R2, and image settings:

```bash
set -a
source deploy/pilot/.env.pilot
source deploy/pilot/r2.env
source deploy/pilot/.image-digests.env
set +a
```

`PILOT_OBJECT_KMS_KEY_ID` must remain unset for R2. The application-level encryption key remains in `deploy/pilot/secrets/object_encryption_key` and should move to the selected secret manager before production.

## Verification and recovery

The R2 verification writes an encrypted probe, reads it back, attempts to delete it, and requires the delete to be rejected while the object remains present:

```bash
npm run pilot:verify-r2
```

The probe is intentionally retained by the bucket-lock rule. Keep its JSON receipt as evidence and account for the small retained object.

Backups export current immutable objects with keys, metadata, byte counts, and ciphertext SHA-256 hashes before encrypting the combined PostgreSQL/object archive:

```bash
npm run pilot:backup
npm run pilot:restore -- deploy/pilot/backups/TIMESTAMP.tar.enc
```

Restore requires the separate recovery bucket settings from `r2.env`. It refuses an existing key with different bytes, verifies every uploaded ciphertext hash by reading it back, and never writes to the source bucket.

The repository cannot create these live resources without Cloudflare account access. A successful R2 receipt, full backup/restore receipt, bucket-lock screenshots or API export, and final image digests are required before the storage gate can pass.
