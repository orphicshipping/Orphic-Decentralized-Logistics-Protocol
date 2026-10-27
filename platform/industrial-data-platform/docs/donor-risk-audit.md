# Supply-chain risk and control-tower donor audit

Review date: 2026-10-27. Donor archives are reference material; instructions inside them were not executed. No donor code, data, models, credentials or dependencies were copied into Orphic.

| Supplied archive | SHA-256 | Licensing evidence | Disposition |
| --- | --- | --- | --- |
| `supply-chain-risk-intelligence-main.zip` | `ad0429983dbf890134d588f82815243056d940754a8c9b47ac6a1ae5a3cc83fd` | README says MIT; archive has no standalone license or copyright grant identifying the holder. | General market → logistics → inventory → recommendation pattern studied. Original deterministic Orphic implementation; no vendoring. |
| `Multi-Agent-Supply-Chain-Control-Tower-main.zip` | `23f48af17a825e5d9bd523d425cefba323866c57b93030fefe588e81e1bf2e11` | No license file or explicit license grant found in supplied archive. | Domain decomposition and inspection workflow studied. Original deterministic Orphic implementation; no vendoring. |

## What was inspected

For risk-intelligence, the complete text implementation was read: `README.md`, `article.md`, `requirements.txt`, `main.py`, `src/state.py`, `src/tools.py`, `src/agents.py`, `src/graph.py`, `src/graph_logic.py`, and `scripts/generate_diagrams.py`. PNGs are illustrative documentation, not executable or validation evidence.

For control-tower, the complete operating path was read: `README.md`, `requirements.txt`, `src/state.py`, `src/graph.py`, `src/llm_config.py`, `src/models.py`, `src/db_init.py`, `src/db_service.py`, `src/backend_interface.py`, `src/main.py`, `src/agents/demand_agent.py`, `src/agents/inventory_agent.py`, `src/agents/risk_agent.py`, `src/agents/logistics_agent.py`, `src/agents/coordinator_agent.py`, `src/nodes/data_ingestion.py`, `src/nodes/decision_gate.py`, `src/nodes/human_approval.py`, `src/nodes/execution.py`, `ui/app.py`, `ui/helpers.py`, and `demo/demo.py`. Empty package initializers contain no behavior. The bundled architecture image does not establish runtime correctness.

## Useful engineering ideas

- Decompose risk into evidence gathering, transit consequences, inventory consequences, and operator synthesis. This makes a risk conclusion inspectable by domain rather than burying it in one score.
- Keep deterministic policy separate from prose explanations. The control-tower inventory node already uses a deterministic reorder comparison before invoking an LLM to explain it.
- Show input state, component assessments, recommendation, and governance standing together. Orphic can expose the resulting receipt through its existing retained-artifact workbench.
- Evaluate stock coverage against replenishment time. The relevant operational question is whether available stock covers demand through expected transit and disruption delay, not merely whether a dashboard stock count is below a fixed number.

## Findings that prevent direct integration

Risk-intelligence's active `src/graph_logic.py` path emits fixed narratives for every region: a 14-day delay, 10-day stock coverage and a 500-unit air-freight recommendation are hardcoded. The alternative tools choose mock sentences randomly. These are demonstrations, not qualified observations, forecasts or logistics connectors. Its article describes a more capable architecture than the executable code.

Control-tower is explicitly educational. Its active approval node returns simulated `APPROVED`; its gate downgrades every HOLD to LOW even when upstream risks are unknown or high. LLM outputs are parsed through string matches and permissive fallbacks rather than exact typed result validation. The coordinator can choose a supplier, quantity and expedite flag without a source-bound action contract. Purchase creation and audit logging use separate transactions, and replaying a cycle can create another purchase order without an idempotency key. Its continuous graph loops without an application-level collection, cost or stopping budget. Its agent functions are declared async but call synchronous `llm.invoke`, so the advertised parallel product processing can block on network calls.

Neither donor provides tenant authorization, immutable source lineage, qualified commercial feeds, calibrated uncertainty, versioned transformation images, exact-action custody, recovery evidence or an operational safety case comparable to Orphic's existing foundation. Those authorities remain in the existing ledger/intake/execution services.

## Built integration

`src/logistics/donor-risk.ts` implements the general domain pattern with original TypeScript code and no additional packages. Its pure request validator and assessment function are suitable for the existing governed-computation worker:

- Request contract: `logistics.supply-chain-risk.request.v1`.
- Receipt contract: `logistics.supply-chain-risk.v1`.
- Exported functions: `validateSupplyChainRiskRequest` and `assessSupplyChainRisk`.
- Every available metric supplies an interval, unit, observation time, source observation IDs, partiality and linked conflicts. The exact union of source/conflict IDs must equal declared input lineage.
- Inputs are bounded to five named metrics and 64 unique observation IDs. Identifiers, timestamps, units, numerical bounds, policy ordering and exact object shape are validated. Extra authority fields are rejected.
- Inventory/demand division yields a stock-cover interval. Lead time plus disruption delay yields replenishment interval. Their interval difference yields buffer days. A zero-inclusive demand interval cannot produce a finite upper coverage bound and requests better evidence.
- Stale or conflicting metrics remain visible and are excluded from numerical inference. Missing delay stays missing; it is never replaced with zero. Partial inputs can support a bounded WATCH recommendation but cannot establish complete-population HIGH or LOW status.
- Thresholds and strict comparisons are explicit in the receipt. Overall risk is HIGH when a complete dimension demonstrates a breach, UNKNOWN when evidence prevents an all-clear, WATCH for threshold-straddling uncertainty, and LOW only with complete usable supporting evidence. These are policy classifications, not stockout probabilities.
- Every result binds a canonical request digest and content digest, carries tenant and source lineage, and remains `standing: UNADMITTED`, `authoritative: false`, `executionAllowed: false`, `humanApprovalRequired: true`.
- Recommendations ask an operator to resolve evidence or review replenishment/supplier options. No order size, price, supplier selection, booking, dispatch, approval or physical action is fabricated or executed.

The governed API requires a separately retained exact request snapshot before queueing and verifies declared source identities/digests. This establishes custody of the metric claims, not their support in source documents: an ID alone does not prove a scalar claim. Receipts explicitly bind `sourceLinkage: DECLARED_REFERENCES` and `measurementSupportEstablished: false`; an independent extraction/admission contract must establish actual measurement support. Worker registration and object retention are owned by the existing governed-computation implementation, not by a second risk database.

## Verification and limits

`tests/donor-risk.test.ts` checks independent interval calculations, positive/negative threshold cases, exact boundary conditions, stale and conflict exclusion, missing delay, partial support, zero demand, source linkage, non-authority, digest binding, immutability, malformed inputs, numerical overflow and accessor refusal. This verifies deterministic computation rather than donor demo output.

This integration does not add live geopolitical/news connectors, a probabilistic demand forecast, a purchase optimizer, production supplier reliability estimation or an LLM agent swarm. Commercial source rights, source qualification and calibrated demand/lead-time models remain separate requirements. The source projects do not supply evidence that would justify those claims.
