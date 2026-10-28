# Local attestation component review evidence

`independent-review.json` retains the independent review report exactly as
produced. Its SHA-256 is
`b4da28108304e69535ac9e070c709a0237842ff2037771cb0f06bf40cb0a0937`.
The report covers its recorded source hashes before the subsequent label change.
It is not a runtime release attestation.

`retained-artifacts.json` maps every original report artifact path to an exact
retained copy and its SHA-256. `reviewed-source/` retains the four reviewed files
and their seven dependency source files from the independent temporary snapshot.
Source/probe files have a `.txt` suffix so evidence copies do not enter the
application's compiler or test discovery. Original evidence formatting, including
its trailing blank lines, is preserved so the recorded hashes remain exact. The original report retains its
original absolute paths; the mapping supplies portable retained locations.

`post-review-verification.json` records the exact later delta: two current
count-free composed stage labels were added to the validator's required checks
and to the positive unit fixture. It verifies that removing only those two label
additions reproduces both independently reviewed source files byte for byte.
The CLI and user documentation remain unchanged from the independent review.
Its source/dependency hashes, actual command exit statuses and log hashes bind
the subsequent author checks. `post-review-*.log` are those command outputs.

All tests use explicitly synthetic document fixtures. Ed25519 cryptography and
filesystem/CLI checks are real. None of these artifacts proves actual container,
browser, scanner, database or restore execution, raw archive/advisory database
custody, scientific validity, production admission or physical authority.
