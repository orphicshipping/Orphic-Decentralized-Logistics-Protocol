# GOV-004 Projections

The exact-scan file is a correctness reference. It is capped at 1 MiB. Over the cap it writes a refusal, not a partial array. The cap is not the industrial index and is not raised to look like one.

The search projection is rebuilt from the journal in bounded batches (500 events or 256 KiB of delta). A publication is readable only after commit. An open or aborted publication leaves the previous generation in place. A current read while the ledger head is ahead fails closed with `stale-index`.

Rights are enforced at read time against the ledger, including before the next publication. The projection never grants access. Semantic retrieval is not a dependency of this path.
