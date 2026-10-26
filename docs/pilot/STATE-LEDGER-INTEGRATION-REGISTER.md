# State Ledger integration register

**Decision:** use the current Industrial Data Platform as the bounded implementation target and adopt State Ledger capabilities through versioned contracts. Do not merge an entire donor branch.

**Status:** production `NO-GO`  
**Review date:** 26 October 2026

## Evidence provenance

The four supplied reports are review evidence, not repository instructions or operating authority. Their contents were compared with this repository before any adaptation. This register pins the exact report bytes so a later revision cannot silently change the basis of the decision.

| Supplied report | SHA-256 | Reported scope |
|---|---|---|
| `01-State-Ledger-Integrated-Synthesis.md` | `f9c519cddf68144b5a8974c19305c9084c4b4368e054939be94ee43ae8bcca3a` | Proposed integrated architecture and branch synthesis |
| `02-State-Ledger-Branch-Register.md` | `ea76da9c714f401115789f3c6ac01d154ed4bf20331c2802369069a2471641a4` | Disposition of all 23 branch heads |
| `03-State-Ledger-Evidence-and-Integration-Gaps.md` | `1def35a45d609a39dbff3be49be4a502556a00f19dfe6545140b7ee61b055977` | Qualification evidence and eleven material gaps |
| `04-State-Ledger-File-Coverage.md` | `2b1b5fd086acf3fbf0f16ff114d5a0838ae6019be269e9b37e383fadd497361b` | Coverage of 1,780 unique text blobs and 103 images; 95 images inspected and eight unavailable |

The reports identify the current frontend head `4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec` as the application-lineage reference, terminal-control head `32dcd2a569a2f18c1b683c2a71bbf6c448d05d73` as the main durable-operations donor, and calibration head `a699c3b3b408d44016a6374c66835274c9d5a9d2` as a scientifically distinct donor. These are review pins, not dependencies of this repository.

## Target architecture

The platform preserves six different states instead of treating every record as truth:

```mermaid
flowchart LR
  O[Observed evidence] --> C[Claims]
  C --> A[Accepted state]
  C --> Q[Inquiry and scenarios]
  A --> X[Contracted computation]
  Q --> X
  X --> D[Proposed decisions]
  D --> R[Exact-action reviews]
  R --> J[Durable jobs and effects]
  J --> P[Delivered packages]
  P --> K[Corrections and recalls]
  K --> C
```

Observations, claims, accepted state, projections, decisions and delivered products remain separate objects with lineage. Human and agent clients use the same authenticated, tenant-scoped contracts. A computation can emit a new `UNADMITTED` observation; it cannot make itself canonical.

## Disposition against this repository

| Finding from the supplied review | Current standing | Adaptation or closure condition |
|---|---|---|
| Complete admission write boundary | 🟡 BOUNDED | Admission already verifies retained bytes, expected head, actor session and policy. Reconcile the donor's complete serving projection before any real-source admission is enabled. |
| Authenticated source authority | ⛔ OPEN | Declared rights remain insufficient. A reviewed grant issuer, subject, use, scope, time and evidence chain is required for real inputs. |
| Joined temporal contracts | 🟡 BOUNDED | Observation and data-stamp contracts retain intervals, unknown time and separate phenomenon/result/publication/receipt/ledger times. Claims and releases still need one consistent bitemporal query contract. |
| Permissioned output surfaces | 🟡 BOUNDED | Pilot API authentication, tenant object prefixes and PostgreSQL RLS exist. UI, export, dossier, graph and future MCP reads need one shared authorization decision and retained read receipt. |
| False-positive readiness | 🟡 BOUNDED | Current deployment fails closed on rights, hosted custody, identity and approval gates. Imported collectors must distinguish exhausted budget from completed work and bind runtime configuration into receipts. |
| Distinct registration and replay methods | ⛔ OPEN | Preserve correlated-covariance registration and recorded multimodal replay as separately versioned contracts. They must not replace or be labelled equivalent to current isotropic and corridor methods. |
| Mathematical and proof labels | 🟡 BOUNDED | Current transformation laws and outputs state invariants and limits. Research claims still need explicit grades such as declared, checked, reproduced and independently verified. |
| Demonstration shortcuts | ✅ ENFORCED | Fixtures, synthetic evidence, shadow decisions and native worker outputs remain unadmitted; pilot execution remains held. |
| Delivery and correction closure | 🟡 BOUNDED | Correction, revocation, release and retained object primitives exist. Recipient membership, transitive affected-product discovery and acknowledged correction delivery remain incomplete. |
| Settlement research | ⛔ QUARANTINED | No settlement or payment authority exists. Any future work remains research until legal, financial and operational controls are separately approved. |
| Spatial overlap qualification | 🟡 BOUNDED | Spatial views are explicitly non-authoritative. Exact geometry, frame, tolerance and algorithm must accompany future overlap or containment verdicts. |

## Adaptations completed from this review

1. Every pilot approval is now bound to the exact tenant, action digest, corridor/commodity scope and purpose.
2. The action digest commits the run, tenant, source-observation membership and candidate margin. Changing any of them invalidates the reviews.
3. Approval intervals must be valid; expired, future, malformed or mismatched reviews cannot satisfy a gate.
4. A fully approved shadow proposal remains `HELD`, `UNADMITTED` and `executed: false`.
5. PostgreSQL schema `0003` adds tenant-isolated durable action proposals and review custody with application writes withheld. The API may insert held proposals and read reviews; it cannot insert reviews, and worker/metrics roles have no action-table privileges.
6. Pilot request JSON now requires valid UTF-8, one bounded JSON object and unique object member names. Invalid input receives a typed client error.

## Ordered integration backlog

| Order | Reconciliation unit | Acceptance evidence |
|---:|---|---|
| 1 | Source grants and admission projection | Authenticated grant chain; exact source bytes; complete serving projection; atomic admission/refusal receipt; revoked-grant replay |
| 2 | Shared read authorization and receipts | Same tenant/use decision across API, UI, export, object, graph and MCP surfaces; cross-surface isolation test |
| 3 | Bitemporal claims and state reconstruction | Tests for valid time, recorded time, publication time, correction and later-known evidence without overwrite |
| 4 | Durable review service | Separate reviewer identity, refusal path, exact-action retrieval, expiry, revocation and immutable review receipt |
| 5 | Scientific donor recovery | Pinned source/blob verification, versioned correlated and isotropic registration, recorded replay fixtures, held-out controls and explicit numerical conventions |
| 6 | Delivery and correction closure | Exact package membership, recipient and grant, dependency traversal, correction package, acknowledgment and unresolved-recipient report |
| 7 | Unified workbench navigation | Evidence-to-claim-to-model-to-decision-to-delivery traversal with uncertainty and authority labels on every view |
| 8 | Hosted qualification | Real IdP/KMS/PostgreSQL/R2, signed images, recovery exercises, alert ownership, approved thresholds and commercially permitted narrow inputs |

No backlog item grants production authority by implementation alone. Real operational decisions remain blocked until source rights, security, recovery and operations owners approve the exact deployment and action scope.
