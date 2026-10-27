# Omnimodal autonomy research application

**Review date:** 2026-10-27

**System:** Orphic Real-Time System and Industrial Data Platform

**Decision boundary:** research and engineering guidance; no paper reviewed here establishes a safety case for physical actuation.

## Corpus and method

Seven supplied PDFs were checked by file digest and read as six unique works. The two copies of `2412.11683v1` are byte-identical. The review distinguishes a paper's demonstrated scope from the way an idea may be adapted to Orphic.

| Work | Supplied-file SHA-256 |
| --- | --- |
| `2610.01282v1` | `026d9702858e7ff7b1e2f4b55ed8512935519d650bd30676a3abad00b3ef2497` |
| `2607.11433v3` | `20f4b89c187a061204e0378f8a43a284225ab69bd8c17bedc5afae97e7a2a561` |
| `2608.21884v2` | `e20b24eeba87acbf10066b3cd130816d419703c0270589b3217d735b9b0cf32c` |
| `2608.27010v2` | `e3e5c74468654f2fdcd914dac652074a2e81830405c136afef1c728943b4783c` |
| `2602.07064v1` | `a930997e94eed1d69329e0188521a8e0391dedbaf29c278e8b1ad18f24cb16df` |
| `2412.11683v1` (two identical copies) | `d5a9d857b729bbb8c239c231f64007aed9fc9a36d5f28ceba08da34ea5c7088a` |

| Ref | Work | Useful contribution | Evidence limit |
| --- | --- | --- | --- |
| P1 | *Trustworthy Data- and ML-Ops for Intelligent Transportation Systems and Logistics* (`arXiv:2610.01282v1`) | Eight-stage DataOps and MLOps lifecycles; versioning, monitoring, feedback, governance, reproducibility, drift, and trustworthiness controls. See PDF pp. 7–8, 13–17, 28–31. | A broad secondary review. It is an architecture and control reference, not validation of this system or an autonomy stack. |
| P2 | *Omni-Decision: Evidence-Ledger Planning for Omni-Modal Agents* (`arXiv:2607.11433v3`) | Task-scoped typed evidence, a critic, deterministic reduction, explicit unfilled/partial/filled/unfillable need states, separately retained conflicts, and recorded state/action/verdict trajectories. See PDF pp. 2–5 and 23–25. | Evaluated for open-world and long-video question answering. It does not validate real-time control. Its answer critic permits approximate answers in conditions that are unacceptable for actuation. |
| P3 | *Loop Engineering: Building Blocks, Adoption, and Impact* (`arXiv:2608.21884v2`) | Triggered runs, persistent state, machine-checkable stopping, verifier agents, budgets, and human escalation. See PDF pp. 1, 3–7. | Exploratory gray-literature and repository research. The paper states that controlled causal study remains future work. |
| P4 | *A Multi-Modal AI Framework for Real-Time Queue Prediction, Management and Optimisation in Intelligent Border Control Systems* (`arXiv:2608.27010v2`) | A useful narrow pattern: heterogeneous observations, an LSTM forecast, model-predictive control, resource scheduling, and operator-facing recommendations. See PDF pp. 1–6. | Results use synthetic traffic data; the proposed optimization is not a validated terminal, port, or border-control product. |
| P5 | *Exploring Physical Intelligence Emergence via Omni-Modal Architecture and Physical Data Engine* (`arXiv:2602.07064v1`) | A physical-property catalog, hierarchical retrieval, physics-constrained verification, audiovisual consistency filtering, and evaluation across rigid, soft, and fluid properties. See PDF pp. 1–3, 8–10, and 16–17. | The work evaluates multimodal physical understanding and generation. It does not demonstrate state estimation, robotics, flight control, collision avoidance, or field safety. Many properties are inferred priors and must not be treated as measurements. |
| P6 | *Multimodal LLM for Intelligent Transportation Systems* (`arXiv:2412.11683v1`) | Modality adapters for time series, audio, and imagery, plus a proposed asynchronous-processing and common-orchestration design. See PDF pp. 1–4. | The implementation describes separate BERT, Wav2Vec2, BLIP/CLIP, and T5 paths rather than demonstrating the integrated orchestration surface or a control model. Dataset identities in the methods, sample counts, splits, class definitions, and metric definitions are insufficient for reproduction. The abstract's 91.33% average disagrees with the roughly 92.00% mean of Table II, and its 92.7% maximum disagrees with Table II's 94.48%. The abstract also says “AMD RTX 3060,” while the methods identify NVIDIA's GeForce RTX 3060. Integration, cross-validation, and overfitting checks remain future work on p. 5. |

## Recommended system boundary

Orphic should use three authority layers:

1. **Hard real-time safety layer.** Deterministic flight/vehicle controllers, watchdogs, geofences, collision constraints, emergency states, signed firmware, and independent health monitoring. Learned or language-model output cannot bypass this layer.
2. **Bounded mission-autonomy layer.** State estimation, route or task planning, robust model-predictive control, fleet allocation, and degraded-mode behavior. Every command must carry a validity interval, uncertainty, policy version, safety-envelope result, and execution identity.
3. **Evidence and operations layer.** The existing observation graph, retained artifacts, governed computations, digital twin, settlement, reviews, replay, and human workbench. Agents may investigate, simulate, and propose exact actions here; admission and execution remain explicit transitions.

This boundary supports the defensible part of “dynamical spatiotemporal intelligence”: sensing, time-varying state, uncertainty, simulation, bounded proposals, and operational learning. It does not yet support claims of autonomous cargo swarms, communication-denied coordination, self-driving freight convoys, rail actuation, or production drive-by-wire integration.

## Target data path

```mermaid
flowchart LR
  S[Calibrated sensors] --> R[Immutable raw artifacts]
  R --> A[Time, frame and calibration alignment]
  A --> O[Partial observations with covariance]
  O --> Q[Deterministic quality checks and state estimator]
  Q --> T[Versioned digital-twin candidate state]
  O --> C[Mission evidence critic]
  C --> D[Deterministic mission reducer]
  D --> N[Evidence needs and bounded proposals]
  T --> P[Bounded forecast, simulation and planning]
  N --> P
  P --> G[Policy and exact-action review]
  G --> X[Independent safety controller]
  X --> E[Physical execution]
  E --> F[Outcome, settlement and anomaly evidence]
  F --> R
  F --> M[Replay, evaluation and model registry]
  M --> P
```

Every arrow should produce a retained receipt or typed event. Raw sensor material remains distinct from derived observations; observations remain distinct from model state; proposals remain distinct from approved commands; commands remain distinct from execution and settlement.

The mission critic may request evidence or challenge a proposal, but it cannot admit authoritative twin state. Its verdict is model output. Deterministic schema, calibration, clock, frame, quality, and estimator checks govern the sensor-state path.

## Application to the current platform

### What is already aligned

- The partial-observation and lineage model is a stronger durable basis than the task-local ledger in P2. Add P2's explicit evidence-need state as a mission-scoped view rather than replacing canonical evidence.
- Versioned transformation contracts, source and image digests, typed observation/artifact outputs, covariance propagation, affine reconciliation, graph kernels, and `UNADMITTED` results implement much of P1's reproducibility and governance direction.
- Durable jobs, leases, retries, outbox events, read receipts, exact-action reviews, budgets, and stop conditions embody the useful operational ideas from P3.
- The retained digital-twin projection and governed evidence overlay are the right human interface boundary. Nonauthoritative and unadmitted standing must remain visible in the UI.
- Settlement and operational outcome capture create the feedback path needed for model monitoring and replay.

### Highest-value additions

1. **Mission evidence ledger.** Add `mission`, `evidence_need`, `evidence_event`, `evidence_conflict`, `critic_verdict`, and `mission_stop` contracts. Need status should be `UNFILLED`, `PARTIAL`, `FILLED`, or `UNFILLABLE`. Store contradictions separately as conflict records linked to all source observations; a critic may issue `CONFLICTING`, but that verdict must not overwrite need status or evidence. Only a deterministic reducer may update the mission view; the source observations remain immutable. Restrict P2-style supervised or reinforcement-learning trajectory reuse to evidence acquisition and background mission planning, never actuation-policy training without a separate safety case.
2. **Sensor and calibration registry.** Retain sensor identity, firmware, clock source, calibration interval, extrinsics, intrinsics, units, frame, environmental validity, dropout map, and commercial rights. Treat inferred material properties from P5 as priors with provenance and uncertainty, never as direct measurements.
3. **Alignment and state estimation.** Introduce versioned factor-graph or equivalent contracts for GNSS, inertial, LiDAR, radar, vision, acoustic, thermal, and multispectral observations. Preserve correlated covariance, frame transformations, clock uncertainty, outliers, and communication gaps.
4. **Queue and handoff twin.** Adapt P4 first to one bounded terminal workflow: arrival rate, service rate, resource state, queue distribution, forecast interval, robust MPC recommendation, constraint check, and operator disposition. Compare against a simple rules baseline before any control trial.
5. **Model and agent registry.** Bind training corpus, rights, code, parameters, container, hardware profile, evaluation set, drift thresholds, rollback, and allowed action scope. Recorded mission trajectories can become training candidates only after privacy, rights, quality, and leakage review.
6. **Safety-envelope service.** Evaluate every proposed route or fleet action against hard constraints and return a signed allow/refuse receipt. Keep this deterministic and independent from the proposing model.
7. **Replay ladder.** Require deterministic log replay, software-in-the-loop, processor-in-the-loop, hardware-in-the-loop, supervised field trials, and only then narrowly authorized operation. Each stage gets quantitative entry and exit thresholds.

## UAV and fleet rollout

The shortest defensible field path is a supervised, geofenced sensing mission rather than cargo autonomy.

| Stage | Scope | Required evidence to advance |
| --- | --- | --- |
| 0 — recorded replay | Retained LiDAR/radar/imagery/inertial logs only | Timestamp/frame audit, dropout and covariance calibration, deterministic replay, known-scenario accuracy |
| 1 — shadow twin | Live sensing; no commands leave Orphic | State latency, completeness, false-alert rate, forecast calibration, operator usefulness |
| 2 — supervised single UAV | Geofenced inspection or mapping; safety pilot retains control | SIL/HIL pass, lost-link and GNSS-degraded procedures, regulator and operator approval, incident capture |
| 3 — bounded recommendation | Route/task proposals approved by a named operator | Exact-action receipts, safety-envelope pass rate, abort/recovery drills, stable operating cost |
| 4 — narrow autonomy | Predefined mission class within a certified envelope | Independent safety case, redundant state estimation, fault injection, maintenance and support ownership |
| 5 — cooperative fleet research | Multiple vehicles in a controlled test range | Verified separation assurance, consensus under packet loss, identity/key rotation, Byzantine or compromised-node containment |

Communication-denied operation needs local fail-safe behavior and a formally bounded reconnection policy. It should not be inferred from “swarm logic.” Cooperative localization needs an explicit estimator, uncertainty growth model, clock discipline, peer trust model, and separation assurance.

## Acceptance measures

- Sensor time alignment error and frame-registration error by modality.
- State-estimate position, velocity, attitude, and covariance calibration under normal and degraded conditions.
- Observation completeness, conflict rate, critic precision/recall, and evidence-need closure without fabricated completion.
- Forecast error by horizon and calibration of prediction intervals.
- Queue wait, throughput, constraint violations, intervention count, and benefit versus rules baseline.
- Planner safety-envelope rejection rate, human override rate, stale-command refusal, and end-to-end decision latency.
- Replay determinism, scenario coverage, recovery time, data/model drift, and rollback success.
- Mission completion, abort, lost-link recovery, near-miss, and hardware fault metrics for any field trial.
- p95/p99 edge latency and jitter, sensor backlog, dropped-frame and packet rate, power draw, thermal throttling, and degraded-mode throughput.
- Data-quality drift, privacy incidents, model and configuration changes, and sustainability measures alongside predictive performance.
- Cost per retained sensor-hour, compute-hour, replay, mission, and accepted operational decision.

## Claims discipline

The current system can be described as a governed evidence, computation, and digital-twin foundation for supervised logistics intelligence. The following need named hardware, integrated control software, field results, and independent safety evidence before being presented as operational capabilities:

- communication-denied swarm coordination;
- autonomous cargo-drone or convoy control;
- drive-by-wire and rail-retrofit execution;
- collision avoidance and separation assurance;
- GNSS-denied navigation;
- manufacturing readiness of solid-state sensor packages;
- commercial deployment of reinforcement-learning policies.

Maintain a claim-to-evidence register with one row per public claim: owner, implementation, data rights, validation environment, quantitative result, failure envelope, approval, and current standing. A missing row makes the claim a research objective rather than an available product capability.
