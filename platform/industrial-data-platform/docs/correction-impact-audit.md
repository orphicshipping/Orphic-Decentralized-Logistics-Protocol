# Bounded correction-impact audit

The original local operation `evidence.correction-impact` projects conditional dependency impact into the existing governed compute service. It neither creates a correction ledger nor changes the foundation's accepted history. Version, request and receipt are respectively `evidence.correction-impact.v1`, `.request.v1` and `.receipt.v1`; the entrypoint is `src/scientific/correction-impact.ts`.

## Source and licensing

Reviewed reference: [Control Protocol `861e29fa8f78e3f953991ca7f5f62790a3088df7`](https://github.com/orphicsystems/Notations-Control-Protocol/tree/861e29fa8f78e3f953991ca7f5f62790a3088df7), specifically `src/ciw/dependency_graph.py`, `src/ciw/correction_journal.py`, `src/ciw/operations/schemas.py`, `docs/CORRECTION_LOOP_VALIDATION.md` and `LICENSE`. The GitHub source is a fallback; the oversized uploaded ZIP was not retrieved and is not asserted equivalent. Full selected-source evidence is in [CONTROL-PROTOCOL-SOURCE-DELTA.md](CONTROL-PROTOCOL-SOURCE-DELTA.md).

The donor root license is AGPL-3.0. No donor implementation, fixture or package was copied or executed. The local code independently implements a bounded graph traversal and reuses Orphic's existing `SystemGraph` validator/digest. Donor review acceptance uses a caller-declared reviewer and does not establish authenticated authority; the local operation makes an even narrower conditional claim and never accepts a review.

## Input and method

- The supplied graph uses the existing `governed-system-graph.v1` contract and exact content digest. The local request limits it to 64 nodes, 128 graph edges, 128 selected reliance edges, eight correction scenarios and 32 unresolved references. The request also fits 58 KiB, 4,096 JSON nodes and depth 32 before graph code reads its fields.
- Every graph node has one explicit artifact role. Observation nodes are exactly SOURCE roles. Other roles distinguish derived calculations, projections, deliveries, decisions and other records without extending or replacing the existing node taxonomy.
- A reliance declaration binds an existing edge ID, its exact supporting sources and both endpoints. `input-to` means from→to; `output-of` and `derives-from` mean to→from. Only selected edges of these three kinds are traversed. Omitted eligible graph edges make coverage partial. Historical correction, conflict, certification and physical-flow edges are not traversed automatically.
- Each correction binds a distinct claim observation, an existing source node and its exact **declared** content digest. A replacement, if supplied, needs different content; an unavailable replacement remains unavailable. A declared accepted/rejected disposition needs a separate review observation reference, but `acceptedHistoryEstablished` remains false. Proposed scenarios are explicitly hypothetical; declared rejection runs no active scenario.
- Observation nodes sharing the exact declared source-content digest are explicit content-alias roots. Equality of numerical values is not tested or treated as evidence identity. These hashes are supplied references, not newly authenticated source bytes.
- Deterministic breadth-first traversal operates under per-correction node/edge/depth limits. A budget stop reports the unvisited frontier. An iterative cycle check returns a real closed cycle witness and holds the projection. Unresolved external references, partial graph records and missing replacement content remain visible.
- A reached derived/projection/delivery/decision record receives `REQUIRES_REEVALUATION` and a suggested review action. An unvisited node is only `NOT_REACHED_IN_SELECTED_RELIANCE`, never certified current or unaffected. A replacement depending on corrected evidence is explicitly marked reached rather than silently treated as independent.

The method does not infer a complete scientific graph, physical causality, canonical source withdrawal, correction acceptance, notification audience or release effects. It does not perform a recomputation, revoke a delivery, publish a correction or notify a recipient.

## Custody and authority

Inputs require a tenant, assessment identity and exact union of all graph, edge, unresolved-reference and correction source observations. A reliance cannot introduce a different edge source set. Graph/claim/review identities remain separate; stale graph or source-content bindings fail.

The complete request and graph digests are retained alongside sorted source IDs. Every receipt body has a content digest and keeps `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false`, and `executionAuthorized: false`. Nested foreign-tenant or promoted standing/authority fields are rejected, even when hidden inside graph attributes. Getters, symbols, cycles, sparse/extended arrays and oversized text fail before caller hooks execute.

## Verification

Ten focused tests exercise an independently specified source→method→projection→delivery graph, content aliases, direction reversal refusal, exclusion of history edges, node/edge/depth truncation, a known three-node cycle, unresolved/partial evidence, proposed/declared-reviewed dispositions, cross-scenario correction/claim/review identity collision refusal, an old-content replacement refusal, dependent replacement impact, digest/lineage/tenant/authority substitutions and hostile JSON. The actual retained-request envelope accepts the deterministic synthetic fixture. These tests establish the local computational profile, not accepted history or physical correctness.

Independent production staging on Node 22.23.4 installed the worker lockfile's 55 packages into a fresh isolated directory, then passed all 65 registered Node rehearsals and 71 focused acquisition/correction/capture tests with zero skips. The 268-file payload copied by the Node Dockerfile retained SHA-256 `2f6f3304cb8eeb0784eef4cad3842960413a715aac0d301ee3dae5671e3f63ba` before and after those checks. This verifies the staged production dependency closure and local CLI path; it is not evidence of a built image, deployed service, donor execution or accepted operational correction.
