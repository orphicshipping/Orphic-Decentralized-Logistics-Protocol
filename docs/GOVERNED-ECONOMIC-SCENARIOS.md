# Governed economic scenarios and operational records

Five additive capabilities use the existing intake, identity, scheduler, immutable request/results, audit, outbox and control panel. They add original bounded CPU implementations of useful donor concepts. No donor application, second database, external model API, ROS node or GPU engine is installed.

| Capability | Bundle | Behavior |
| --- | --- | --- |
| `simulation.finite-game` | simulation-design | Generate small finite-game candidates or assess supplied candidates with a separate reference evaluator |
| `simulation.policy-replay` | simulation-design | Replay explicitly synthetic populations with fixed seeds, independent actor contexts, ordered information views and bounded event counts |
| `logistics.economic-scenario` | logistics | Combine declared game candidates with existing resin/mold/machine readiness; an unsupported physical plan remains held |
| `logistics.shipment-state` | logistics | Assess immutable arrival/handoff/departure claims as of a known-time cutoff; all stops require support before reporting complete delivery |
| `logistics.financial-reconciliation` | logistics | Compare submitted quantity, rate and totals using exact integer arithmetic and explicit rounding; preserve every original claim |

All five are available through `capability.job.v1` and existing operational submissions. The shared catalog exposes their schemas and bounded semantic profiles, and the existing instrument workbench supplies editable synthetic examples. Use `catalog` and `method <capability-id>` in the control panel; stage the governed request for exact preview before confirmation. The result inspector reads retained outputs through current permissions. Replay creates another job; reading a result does not rerun it.

```mermaid
flowchart LR
  U[Existing control panel and command terminal] --> R[Retained tenant-scoped request and source references]
  R --> G[Schema, semantics, identity and budget gates]
  G --> W[Existing supervised CPU worker]
  W --> V[Candidate or claim validation]
  V --> A[Immutable result, attempt and outbox]
  A --> U
```

## Contracts and limits

Every request has its exact versioned contract, tenant, operation identity, canonical UTC `asOf`, source-reference union, explicit partial/conflicting support and declared data. Source observation time and receipt time remain distinct. Missing, future, expired and conflicted support produces a hold. Statements about source support remain retained declarations; the functions do not certify a measurement or source right.

The shared boundary rejects accessors, non-JSON prototypes, hidden/symbol fields, cycles, secret-bearing fields, unknown schema fields, nonfinite numbers, oversized trees and requests above 60 KiB. Existing job bindings preserve runtime/source identity, deadline, budget, idempotency, tenant isolation and retained custody. The worker has no network or GPU authorization.

Calculation source identities for these methods include their fixed validator, shared-contract and composition dependencies. A helper-only change therefore invalidates the method source identity. This complements, rather than replaces, the existing spec/runtime/image bindings.

### Finite games

Games declare 2–4 actors, 2–4 named actions per actor and at most 256 joint-action cells. Each actor supplies a flattened cost tensor in row-major order, with the last actor varying fastest. The objective is to minimize the declared cost. Inputs use abstract units or integer CAD/USD cents, bounded to absolute cost 1e6 declared units; expected model costs are not invoices or realized margin. Missing costs stay missing.

The original candidate generator enumerates product-simplex vertices and the interior 2×2 indifference solution. It does not claim a complete set of mixed equilibria for larger games or uniqueness. A supplied candidate includes its declared solver identity and termination status. Failed/partial solver status cannot pass even if vectors look plausible.

The separate evaluator checks dimensions, finite bounded weights, normalization, minimum-weight feasibility and each actor's profitable unilateral deviation. For positive minimum weights it uses the restricted feasible strategy set. The declared absolute tolerance is bounded to `1e-12..1e-6`; the receipt separately reports a conservative floating-point arithmetic bound. No clipping, renormalization, default action or averaged-equilibrium shortcut is used. Sensitivities are explicitly `NOT_COMPUTED`; non-isolated solutions are not represented as zero sensitivity.

### Policy replay

Replay accepts 2–16 distinct synthetic actors, 1–32 rounds and 0–512 processed events. It uses distinct unordered pairs in declared actor order each round, fresh per-actor state and an invocation-owned XORSHIFT32 seed. Self-pair aliasing is impossible. Policies are fixed action 0/1, alternating, Tit-for-Tat and seeded random. Information views are pair-only or explicitly declared population views; the latter are not permissions to read actual cross-company data.

History lookup follows the last chronological processed event visible to the actor. Every event records its round, actors, actions and costs. Costs are normalized by processed interactions, with role exposure disclosed. Event-budget exhaustion remains partial, including an empty processed prefix; it never becomes a completed run. Repeating the same immutable input is deterministic and does not reuse mutable state from a prior run.

### Linked logistics scenario

The parent binds the existing molding-readiness and game inputs to the same tenant, evidence cutoff and exact child-source union. The declared decision actor maps each action to an existing physical plan. A candidate can become a review candidate only when every positive-weight mapped action is supported by the existing material/tooling/machine assessment. Invalid or incomplete game results, held physical plans and inconsistent mappings do not acquire authority through composition.

This is conditional comparison of supplied incentive and planning claims. It does not fit real counterparty behavior, infer grade compatibility, establish a causal forecast, select prices, book cargo or dispatch equipment.

### Operational records

Shipment assessment takes 2–32 ordered stops and at most 256 immutable event claims. It retains occurrence and receipt times, excludes events unknown at the requested cutoff, preserves conflicting time claims and checks stop chronology/order. A final-stop timestamp alone cannot report complete delivery. Complete delivery is still explicitly *reported*, not independently verified. Later backfills produce new retained requests/results without modifying earlier assessments.

Financial claims use thousandths of an explicit quantity unit and one declared currency's integer cents. The rate's quantity unit must match; unknown units remain missing and different units hold without conversion or multiplication. BigInt intermediate arithmetic prevents multiplication/sum overflow; quantities are bounded to 1e9 thousandths and money to 1e12 minor units. Rounding is explicitly half away from zero. Unknown quantities, rates or totals remain null. Differences become mismatch assessments; no quantity/rate rewrite occurs to make a total fit, and reconciliation is never authorized by the calculation.

## Source disposition

| Supplied material | Applied part | Boundary retained |
| --- | --- | --- |
| Awesome Economic World Models | Frozen scenario, typed action, feasibility, trajectory and feedback separation | Bibliography/diagrams are not an executable model or qualification evidence |
| game-theory-foundation-models | Separate candidate reasoning and opponent-policy evaluation | No model SDK, credential logging, unbounded query retry or invalid-answer action fallback |
| TensorGames.jl | Cost-tensor conventions, candidate checks and sensitivity limitations | No PATH installation, solver-success assumption or fabricated zero derivative; original bounded arithmetic is implemented here |
| Population-based Axelrod | Policy/context/history separation and controlled information views | Independent actor state, chronological history, deterministic seed, exposure normalization and explicit bounds |
| FLAMEGPU ABM | Phased synthetic interaction and reproducibility lessons | CPU reference only; no GPU execution or population-scale claim |
| ROS2 Game_Theory | Interaction fixtures and equilibrium-selection counterexamples | No utility-to-velocity mapping or physical publisher |
| Lean gametheory | Explicit mathematical preconditions and no-deviation specifications | No formal-verification claim; uploaded proof gaps are not treated as theorems |
| DataStructuresAlgorithms, duplicate archives | Bounded indexes, ordering and reference-fixture discipline | Existing routing remains; no C++ corpus import, toolchain or acceleration claim |
| Laravel TMS | Multi-stop completion and immutable financial mismatch requirements | Original implementation; no FCL application code, PHP stack, database or executable document templates merged |
| Freight native build tool | Trusted recipe, source identity and event separation | Existing source/build/worker gates remain authoritative; no arbitrary compiler/build-hook execution surface |

No donor source code or graphics were copied into these implementations. The actual uploaded license notices and compatibility limits remain separate from generic mathematical/workflow ideas. No missing ML weights, invented solver, external dependency or synthetic placeholder is represented as operational capability.

## Verification and acceptance

**Qualified local checkpoint:** clean source `fb9e8a0aa362ae35e590e1f6a5a00f566cc89fd0` passed ten consecutive fresh host runs, with **58 browser checks per run and 160 distinct first-attempt jobs**. There were zero failed/retried jobs or skipped workers; publication and owned-fixture cleanup passed every time. Full preflight passed 403 frontend tests and 1,475 backend tests, with zero failures and two explicitly excluded complete-image gates. Both dependency audits reported zero vulnerabilities, including development dependencies. [Exact receipts, failed-attempt history and scope](evidence/economic-platform-ten-runs-v1/README.md) retain the tested source and compiled artifact identities. Subsequent evidence/documentation commits do not claim execution of a different runtime tree.

Behavior tests cover independent payoff references, failed-solver and invalid-probability rejection, restricted multi-player best responses, partial support, deterministic/context-isolated replay, chronological information views, budget exhaustion, physical-plan holds, all-stop completion, conflicting/later claims, preserved financial mismatches, exact rounding and overflow.

Five capability-custody regression cases bind the separate immutable request snapshot through admission, per-attempt validation and idempotent replay. Missing snapshot commitments, request/source substitution and modified retained bytes are rejected. Operational modern submissions use the same request-evidence policy as the existing governed path.

The unified acceptance harness now requires all five methods to execute through the real browser → signed API → retained evidence → PostgreSQL → supervised worker → encrypted result → inspector → publisher/journal path. Together with existing Rust/Python/Julia and corridor coverage, each fresh run requires **16 distinct first-attempt jobs**; the ten-run gate therefore requires 160 distinct jobs. Missing methods, role/tenant violations, tampering, retry, source/build drift, incomplete publication or failed cleanup break the gate.

Run with the installed pinned runtimes and the existing disposable local services:

```bash
# In platform/industrial-data-platform with the configured local fixture environment:
node --import tsx --test tests/economic-scenarios.test.ts tests/economic-capability-custody.test.ts
npm run pilot:acceptance -- --runs 10 --output /absolute/fresh/evidence-directory
```

The acceptance command performs full regressions, types, lint, inspection, builds and dependency audits before the consecutive series. Its new evidence must be read on its own; the older 110-job receipt does not qualify these additions. Host execution does not by itself establish complete-image isolation/recovery, scientific field validity or production release.
