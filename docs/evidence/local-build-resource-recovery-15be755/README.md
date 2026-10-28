# Closed, incomplete build epoch

Source `15be755` built the application and Node, Python and Rust worker images. Repeated Julia attempts were cancelled by the unchanged 2 GB disk reserve before either model environment could be prepared. No complete image lock or runtime qualification was published. The four partial images were subsequently retired, not relabelled. Original failed logs and exact actual outcomes are retained.

An independently reviewed exception retired four proven obsolete prototype cache entries, preserving the other 91 original entries and every image, container and data volume. Actual reclaimed capacity was 374,411,264 bytes. The original 95-entry protection baseline remains historical; it is not claimed to remain the current protection set.

The separate volume ownership audit found no safe retirement candidates; all 73 were preserved. Twenty-six inactive source/reference directories were moved to the separate local scratch filesystem, with verified bytes, modes and symlink targets, preserved original paths, repaired Git worktree metadata and clean active application/main checkouts. The per-directory manifests stay in private local scratch and are identified by digest; they are not release-qualification inputs or a retained customer-data corpus.

These are build-capacity and byte-custody records only. The next source change reuses the canonical same-source Node guardian artifact to avoid a redundant Rust toolchain in Julia packaging. Fresh images and all physical qualification gates remain required.
