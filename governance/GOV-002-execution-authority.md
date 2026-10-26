# GOV-002 Execution authority

NCP executes a named profile against a permitted document hash. It retains the attempt and the result. Reopening a result reads that retained output. Running the method again is a new attempt.

Admission is a different right, held by a reviewer, not by the runtime principal. The pinned profile `profile.pinned-spec-extract` is the only enabled execution path.

Three profiles stay blocked: `profile.unpinned-scientific-runtime`, `profile.publisher-execution`, and `profile.semantic-retrieval`. Their four owner files changed after the approval pins. Review records the divergence. Execution must not refresh those pins.
