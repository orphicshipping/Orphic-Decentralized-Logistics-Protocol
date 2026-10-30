# Documentation audit scope and findings

Baseline `7a24724c5913a767562f273d509e27e701cbe526`, 29 October 2026. All 157 baseline project documents were read in full across assigned reviews. The 237-file mechanical inventory also accounts for retained evidence, notices and archive payloads, without claiming equal-depth semantic review of those 80 files.

- [Coverage and exact read hashes](documentation-full-review-index.json)
- [Compact all-document inventory](mechanical-inventory.json)
- [Domain findings](domain.md), [platform findings](platform.md), [operations findings](operations.md)
- [Final operations documents](ops-final-findings.md), [donor-study documents](donor-docs.md), [specialist documents](final-specialist-docs.md)

These reports describe findings at review time. Several were then repaired in source. The [current implementation overlay](../../DOCUMENTATION-IMPLEMENTATION-2026-10-29.md) and [task register](../../DOCUMENTATION-GAPS-2026-10-29.json) distinguish those changes from still-open work. Selected source checks and focused tests are not whole-repository security qualification. Full mechanical candidate prose remains in the local audit directory, bound by the compact inventory's SHA-256.

Original review hashes can differ from later corrected document bytes. Runtime tests and the frozen-source acceptance series have separate receipts; a documentation review does not replace them.

The [required native checkpoint](native-spatial-qualification.json) and [build receipt](native-spatial-build-receipt.json) record actual pinned SOFA/PROJ reference execution. Optional-absence and required-absence TAP files preserve the four explicit skip/failure outcomes. These checks repair earlier silent absence paths; they do not qualify national datums or field measurements.
