# SchnellXAI donor assessment and explanation integration

Reviewed 2026-10-27 against the supplied `SchnellXAI-master.zip` (SHA-256 `63163e284612acd25ef7dc8f5a698de6deedac7c961961f747f703992463f199`). The archive contains 167 entries, including bytecode caches, SQLite databases, a React interface, and a Python/LangGraph backend. Those packaged databases and generated files were not imported or executed.

## License and reuse boundary

The README's final license section states that the project is proprietary and all rights are reserved. The archive provides no separate license granting redistribution. Orphic therefore incorporates **no donor implementation, UI, configuration, assets, sample records, or documentation text**. The new TypeScript module is an original implementation of ordinary additive algebra. The donor's broad observe/reason/propose/review/outcome workflow informed the choice to make decision explanations inspectable, rather than adopting its agent executor or memory store.

## Inspected paths and findings

Paths below are relative to the donor archive root `SchnellXAI-master/`.

| Paths inspected | Relevant contribution | Engineering limitation |
| --- | --- | --- |
| `README.md`; `backend/agents/state.py`; `backend/agents/graph.py` | Explicit stages from observation to reasoning, decision, execution, and learning; an operator can follow an episode. | This is an agentic logistics demonstration, not a SHAP implementation or an independently validated explainability model. LangGraph graph structure alone provides no authority, durable execution, or source truth. |
| `backend/agents/observer.py` | Anomaly labels, severity thresholds, structured output, and deterministic fallback. | LLM results are parsed from JSON but do not receive a strict typed evidence/tenant/lineage contract. Fallback labels a high risk score as late pickup without proving a pickup event. |
| `backend/agents/reasoner.py` | Groups anomalies by facility, carrier, and type; presents evidence counts and pattern strength. | Repeated history can inflate evidence counts, and confidence is a heuristic increasing with counts rather than a calibrated probability. Correlation does not establish the described root cause. |
| `backend/agents/decider.py` | Proposals include affected shipments, route alternatives, rationale, and blast radius. | Hard-coded hub coordinates and bypasses plus a spherical-distance heuristic do not prove road/rail route feasibility. The approval threshold requires both high risk and four or more affected shipments, allowing some high-risk actions to remain autonomous. |
| `backend/agents/executor.py`; `backend/tools/reroute.py`; `backend/tools/notify.py` | Tool/action boundaries and event traces are conceptually useful. | Tools return success dictionaries or notifications after recording in-memory events; they do not demonstrate carrier execution or acknowledgement. An apparent success must never become an operational actual. |
| `backend/agents/learner.py`; `backend/memory/long_term.py` | Recorded episodes and reusable hypotheses motivate a feedback loop. | Fallback learning treats the presence of executed actions as success; stored confidence is initialized/averaged heuristically. `INSERT OR REPLACE` and mutable pattern aggregation are unsuitable as substitutes for Orphic's immutable evidence history. |
| `backend/pipeline/buffer.py`; `backend/pipeline/scheduler.py` | Batched anomaly processing and a single cycle view reduce event-by-event reaction. | The 200-entry deque silently drops older entries when full, persistence errors are suppressed, and draining before completion provides no durable retry/lease boundary. |
| `backend/routes/approvals.py`; `backend/main.py`; `backend/db/store.py` | Pending operator approval is a distinct UI/API workflow. | Approval routes update a mutable row by caller-supplied ID without authentication, tenant scope, exact-action digest, or revocation checks. There is no general production auth boundary in the inspected FastAPI entrypoint. |
| `backend/config.py`; `backend/requirements.txt` | Small local setup and selectable model endpoint. | Unbounded minimum dependency versions and `gemma3:latest` do not identify a reproducible qualified release. |

## Built for Orphic

`src/scientific/decision-explanation.ts` exports `explainDecision`, `decisionExplanationModelDigest`, and versioned request/receipt types. It accepts one explicitly declared additive linear model:

`prediction = intercept + sum(coefficient[i] * value[i])`.

For each feature it computes the signed contribution `coefficient[i] * (value[i] - baseline[i])`. It retains the explicit baseline, input/output units, model version and coefficient-content digest, and an exact union of observation references. The method is `additive-linear-decomposition-with-direct-check`: it independently evaluates `intercept + sum(coefficient[i] * value[i])` using compensated summation, then checks both the reported prediction and the baseline decomposition against that direct value. The receipt records `directPrediction`, `reportedPredictionResidual`, `decompositionResidual`, and the reported-versus-reconstructed `reconstructionResidual`. `CONSISTENT` requires both direct checks to meet the caller's recorded tolerance. Arithmetic remains IEEE-754 binary64; cancellation, products, and subtractions can lose precision. The consistency label proves neither exact real arithmetic, model accuracy, nor admission.

Missing inputs retain `null` contribution, absence reason, and `PARTIAL` coverage. Complete reconstruction, direct prediction, and all residuals stay `null` even if a missing feature happens to have coefficient zero. The `knownSubtotal` is explicitly incomplete and retains the baseline at missing features. No fabricated zero measurement or confidence score is produced.

Optional sensitivity domains evaluate the per-feature linear range of contribution relative to baseline, including negative coefficients, subject to the same floating-point limits. These are independent caller-declared scenario ranges, not learned uncertainty bounds or confidence intervals. The module rejects unsupported model kinds, unknown authority fields, malformed units/order, duplicate/missing lineage, stale model digests, non-finite arithmetic, excessive dimensions, object accessors, sparse arrays, and unknown fields.

The receipt remains `UNADMITTED`, `authoritative: false`, and content-addressed. Digest-bound flags `sourceLinkage: "DECLARED_REFERENCES"` and `measurementSupportEstablished: false` state that caller-supplied identities and references do not certify the supporting measurements. The governed API additionally requires a separate immutable request snapshot; this establishes custody of the submitted claim, while admission and measurement validation remain separate operations. This kernel is suitable for transparent linear score/cost components and explaining a local linear approximation with its separate validity limits; nonlinear volume breakpoints and interactions must use their own model-specific explanation contract. It is not SHAP, a causal explanation, a black-box model debugger, or an executor.

## Validation

Nine focused tests cover independently calculated positive/negative cost contributions, partial observations, zero coefficients, reconstruction disagreement and tolerance, coefficient-content binding, input digest sensitivity, source lineage, malformed inputs, numerical overflow, dimensional bounds, immutable inputs, output digest verification, getter refusal, and cancellation cases where a matching baseline decomposition can conceal an incorrect reported prediction. The current operations integration suite exercises all nineteen operational kernels through governed preparation, exact retained sources and request custody, queue deduplication, isolated Node execution, supervisor recomputation, retained-result digest/readback, typed artifact metadata, and outbox publication. Their storage is an explicitly synthetic retained-bytes map and reference queue, not a claim of live S3 or PostgreSQL qualification.
