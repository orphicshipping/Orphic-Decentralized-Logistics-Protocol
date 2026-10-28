# Julia guardian reuse: source and pure checks

The canonical builder prepares a fresh two-file context from the exact immutable Node worker image selected after its successful same-source build. The producer checks its source epoch, native source/compiler script, binary and original manifest; Julia rechecks the context before copying it. A revision label alone is insufficient. This removes only Julia’s redundant Rust guardian stage. The Julia vendor mount, projects, manifests, preparation commands and final runtime stage stay unchanged.

[source-freeze.json](source-freeze.json) freezes the ten changed source/test files and key unchanged inputs. [source-diff.json](source-diff.json) retains the complete source diff; [proof.json](proof.json) attributes the checks and their limits. [index.json](index.json) lists exact artifact hashes. The 100 catalog specifications, including source identities and resources, match the baseline.

The test receipts cover 26 Node checks, two bounded archive checks, full TypeScript checking, focused lint and shell syntax. They use pure/injected fixtures only. This work ran no Docker, native application or guardian, Julia, GPU, service, database or external network. Physical extraction, successful image builds, compatibility and measured disk savings remain for the parent’s qualification. No image or scanner result is relabelled or claimed here.
