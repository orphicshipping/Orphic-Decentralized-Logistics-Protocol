# Retained authenticated S3 profile evidence

[index.json](index.json) maps each original artifact path to its exact retained bytes, SHA-256 and size. The independent auth review passed commit `9de92ee`; every artifact hash cited by that review is retained here. Author and reviewer execution are attributed separately. The captured runner scripts are evidence, not additional production code or a new test invocation.

The original [719-file baseline freeze](services-source-final-freeze.json) and its independent review remain unchanged historical anchors. The [five-file auth freeze](auth-source-freeze.json) describes only the authenticated profile follow-up. These inventories do not include this later evidence directory. Git byte-custody correction `600d7cb` preserves the original reviewed notice/source bytes.

Actual profile receipts record valid SigV4 CRUD and wrong-key, wrong-secret and unsigned-request 403 denials, with 73 volumes before and after. Application image IDs and payloads are unchanged, so the previously qualified scan results are reused explicitly. This retention step ran no Docker, tests or scans. Physical valid-key cross-bucket denial was not exercised; production R2 IAM, real credentials and whole-application qualification remain outside this evidence.
