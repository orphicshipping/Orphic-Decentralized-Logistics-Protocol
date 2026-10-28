# Bounded post-success build-cache recovery

An independently reviewed private controller template reclaims eligible owned stage cache after each completed image, targeting 12 GB on a best-effort basis. The 2 GB cancellation reserve, 4.5 GB pre-build minimum, failure-path cleanup, source/image/seed custody and unused/nonshared leaf eligibility remain unchanged. The 91 explicitly retained original cache entries stay protected. No image, container or volume pruning is introduced.

Nine author and four additional independent pure cases passed, with no real Docker, prune, fork, signal, native or GPU operation. The template has an unselected source/epoch; three native build-target keys anticipate the kernel-service mapping and must be reconciled with the final frozen build plan before use. Fresh configuration, empty initial completion state and input bindings still require verification. Non-build Docker delegation retains the fixed local CLI behavior; this is not a generic destructive-command firewall.

No measured future capacity, completed image set or runtime qualification follows from this source-only change.
