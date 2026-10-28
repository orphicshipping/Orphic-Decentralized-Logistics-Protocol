# Local release byte custody

`seal-local-release.ts` produces an Ed25519 signature over the exact UTF-8
`canonical.v1` serialization of a manifest. Verification requires both a public
key file and its expected SPKI DER SHA-256 fingerprint supplied by the caller.
The envelope cannot supply its own trusted public key. Record the expected
fingerprint independently of the evidence bundle before verification.

This is local engineering evidence. A signature authenticates retained bytes to
a selected local key; it does not prove honest experiments, independent review,
external registry ownership, Cosign identity, commercial rights, vendor approval,
model accuracy, or runtime approval. Every manifest keeps
`productionAuthorized: false`, `admission: "UNADMITTED"`, and
`physicalActionAuthorized: false`. No release-readiness or execution gate changes.

The complete profile reports `LOCAL_ENGINEERING_CLOSURE` only after validating:

- A complete v3 image lock, all artifact roles and service bindings, and the
  canonical Compose and critical configuration file hashes against frozen source.
- Image-content v1, multi-runtime image-rehearsal v1 with nested runtime v2,
  image-security-scan v3 and each physical image's retained Trivy JSON/CycloneDX
  reports, composed image-stack v3, and restore v6 contracts.
- Expected method IDs, versions, source files and digests for every declared
  implementation, including all four worker runtimes. Definition count and
  implementation count are separate caller requirements; no catalog size is
  hard-coded. Composed `catalogCount` binds the implementation rows and
  `capabilityDefinitionCount` independently binds the expected definitions.
  The requirement document is retained and signed, not inferred from
  which checks happened to pass.
- Reached composed browser/identity/export/worker/retry checks, the six known
  advanced workbench/export workflows, running service identities and cleanup.
- Both actual composed worker jobs' tenant IDs, job IDs and exact output digests
  in the restored compute-result inventory. A seed job or unrelated successful
  restore does not close this requirement. The v6 database validation must retain
  its exact catalog and API/reviewer/metrics ACL checks and cleanup results.

A caller can deliberately select `synthetic-seed` recovery for documentary
retention. Its manifest reports `LIMITED_ENGINEERING_EVIDENCE`; this does not close
actual worker recovery. Existing seed recovery receipts lacking clean source
completion fail closed. Unsupported receipt contracts and missing/unreached
checks are rejected. Future contract versions require an explicit adapter.

Inputs are strict JSON (duplicate object members and invalid UTF-8 rejected),
bounded ordinary files, with no symlink redirection or shared hard links. Each
file is limited to 64 MiB, all retained files total at most 256 MiB and 4096
references. References cannot escape their selected roots or repeat a document.
All retained bytes are checked again during publication and verification.
Receipts and manifests must be at most 24 hours old at verification, with five
minutes of future clock tolerance; the pinned scanner database must be current
and at most 48 hours old. Reports are revalidated for image/platform/OS/SBOM
identity and zero known HIGH/CRITICAL findings. This does not assert complete
advisory support for every language or absence of every security defect.

Application, producer and attester source may use distinct clean commits from
the same repository. The application checkout must match the image lock's
original source commit. Source captures compare tracked bytes with Git blobs,
refuse hidden index flags and recheck after processing. The composed producer
must match its separately selected clean checkout; retained producer source
hashes must match those committed bytes. The manifest records each commit
separately and does not relabel old images as a later application version.

Run from `platform/industrial-data-platform` after freezing source commits:

```sh
node --import tsx scripts/seal-local-release.ts keygen /absolute/repository /absolute/repository/platform/industrial-data-platform/deploy/pilot/secrets/fresh-attestation-key
node --import tsx scripts/seal-local-release.ts seal EVIDENCE_ROOT APPLICATION_ROOT ATTESTER_ROOT PRODUCER_ROOT inputs.json PRIVATE_KEY_PEM EXPECTED_PUBLIC_KEY_FINGERPRINT FRESH_OUTPUT_JSON
node --import tsx scripts/seal-local-release.ts verify EVIDENCE_ROOT APPLICATION_ROOT ATTESTER_ROOT PRODUCER_ROOT SIGNED_OUTPUT_JSON TRUSTED_PUBLIC_KEY_PEM EXPECTED_PUBLIC_KEY_FINGERPRINT -
```

Key generation requires a fresh directory beneath an already existing ordinary
parent in a Git-ignored repository area. It creates a 0700 directory and 0600
private/public PEM files and never replaces an existing target. Keep private
keys out of Git. Evidence publication also refuses replacement and requires
ignored output paths when writing inside the repository.

`inputs.json` has exactly `lock`, `profile`, `receipts`, and `scanReports`.
`lock`/`profile` and receipt values are paths relative to `EVIDENCE_ROOT`.
`receipts` has exactly `content`, `runtime`, `security`, `composed`, `recovery`.
`scanReports` maps each distinct immutable physical image ID to exactly
`{ "vulnerability": "relative-report.json", "sbom": "relative-bom.json" }`.
All referenced files must remain available for verification. Restore archive and
scanner database digests remain claims inside their retained receipts; archive
payloads and advisory database bytes are not inputs to this document closure. The
attester does not rerun those experiments or replay the restore.

The profile has exactly:

```json
{
  "contract": "pilot.local-engineering-requirements.v1",
  "catalogDefinitions": 1,
  "catalog": [
    {
      "id": "EXACT_METHOD_ID",
      "version": "EXACT_VERSION",
      "sourceFile": "platform/industrial-data-platform/PATH_FROM_REPOSITORY_ROOT",
      "sourceDigest": "EXACT_64_CHARACTER_SHA256",
      "runtime": "node"
    }
  ],
  "recoveryScope": "actual-locked-workers"
}
```

This shape illustration is intentionally incomplete and will fail verification:
real requirements must include the complete expected implementation inventory
and all four worker runtimes. Derive it from the selected frozen application,
review it as engineering policy, and retain it with the receipts. The unit test
fixtures model contract shapes and real cryptography only; they are not retained
runtime, scanner, browser, or recovery evidence.

## Schema compatibility

The verifier targets the current source owner's `SCALE_SCHEMA_VERSION` and checks the composed install and restore against it. Application, producer and attester commits may differ while they declare that same schema. Historical receipts for another schema remain historical; they are not promoted or rewritten by changing the verifier.
