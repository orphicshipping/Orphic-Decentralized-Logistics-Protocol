# Prabandh402: provider-intent integrity integration

Review date: 2026-10-27. Source archive: `Prabandh402-main.zip`, SHA-256 `4ef142d2f04024283e80e687a94436520027908bfc421bac11c9c543fb5f162c`.

## Finding and selected scope

Prabandh402 is a prototype provider-discovery, signed payment-intent, booking and event-display application. It is not an inventory optimizer. Its useful contribution to Orphic is the association between a discoverable service, its signing key, a specific offered service, and its payment destination. The strongest immediate integration is a bounded integrity review of retained provider booking intents before an operator considers any external action.

The integration is an original implementation in `src/logistics/booking-handoff.ts`, tested through `tests/booking-handoff.test.ts`. No donor source, dependencies, private keys, payment addresses, UI, payment clients, registry or database were copied. Existing ledger admission, exact-action review, execution, audit and booking ownership remain authoritative. The existing `src/logistics/workflow.ts` continues to represent booking as a dry run.

`assessBookingHandoff` is a pure deterministic transformation. It checks a secp256k1/SHA-256 detached signature over the canonical Orphic intent contract using Node's crypto implementation; binds provider, capability, endpoint, shipment/action scope, network, token, recipient and retained key fingerprint; compares atomic amounts exactly with integers; evaluates explicit issue/expiry times; and checks whether the provider nonce already appears in the supplied retained-history snapshot. Inputs and results carry exact observation lineage, tenant, version, evaluation time and content digest.

The result is always `UNADMITTED`, nonauthoritative, `dry-run`, and `executionAuthorized: false`. `reviewable` only means the bounded integrity/terms checks passed. It does not mean a provider, quote, payment or booking is approved. The output always includes independent provider-admission, payment-verification and execution-authority holds. Missing providers, offers, budget limits, signing-key bindings or prices remain explicit partial evidence. A valid signature proves possession of the supplied key; it does not establish real-world identity, business rights, solvency, delivery or settlement. Absence from the supplied nonce list is only a snapshot check; transactional replay prevention and current review/expiry state must be rechecked at the existing execution authority. Cached compute output cannot grant an action.

The Orphic intent contract deliberately includes tenant, exact scope digest, issued time and integer atomic amount units. This is an Orphic adapter contract, not a claim of EIP-8004 or x402 interoperability or certification. A future protocol-specific provider adapter must translate and independently validate the applicable protocol version before producing evidence.

## Source review and limitations

All 37 supplied files were inventoried. All authored TypeScript, JavaScript, HTML, shell-adjacent configuration and Markdown were read, including the Word document's text. The dependency lock was structurally inspected rather than line-by-line audited. No donor service or payment process was executed.

Critical paths inspected:

- `registry/src/sid.ts`, `registry/src/utils/stableStringify.ts`, `registry/src/routes/sidRoutes.ts`, `registry/src/db/schema.ts`, `registry/src/trust/dnsCheck.ts`, `registry/src/server.ts`, `registry/src/index.ts`, `registry/src/types/fastify.d.ts`.
- `provider-stub/src/crypto.ts`, `provider-stub/src/routes/booking.ts`, `provider-stub/src/routes/callback.ts`, `provider-stub/src/server.ts`, `provider-stub/src/index.ts`.
- `agent-cli/src/demo.ts`, `agent-cli/src/index.ts`, `event-hub/src/server.ts`, `dashboard/index.html`.
- `scripts/seed.ts`, `scripts/sign-sid.mjs`, `scripts/derive-pubkey.mjs`, `scripts/wipe-registry.ts`.
- `README.md`, `info.txt`, `Prabandh402.docx`, `LICENSE`, `package.json`, `package-lock.json`, `sid.json`, `Dockerfile`, `docker-compose.yml`, `.env.example`, `.gitignore`, `.dockerignore`, `drizzle.config.ts`, `tsconfig.json`, `vite.config.ts`, `eslint.config.ts`.

Observed limitations that prevented direct service integration:

1. `registry/src/routes/sidRoutes.ts` stores invalid-signature records with trust flags instead of refusing them. The agent discovery path reads payloads without enforcing those stored trust flags or independently verifying SID signatures, expiry, identity admission or DNS status. A mathematically valid quote signature by a self-published key does not resolve this trust problem.
2. `registry/src/trust/dnsCheck.ts` has evolved beyond the README: it does real TXT resolution for nonlocal hosts, but uses substring matching and treats localhost/loopback as successful. It does not demonstrate DNSSEC validation or a complete independent identity trust chain. The older prose saying all DNS is mocked is stale.
3. `agent-cli/src/demo.ts` can submit an actual Base Sepolia ERC-20 transfer if a payment key is configured. If transfer fails, it falls back to a mock transaction hash and continues. `provider-stub/src/routes/callback.ts` signs a confirmation for supplied fields without independently verifying settlement, a bound original intent, nonce use or durable booking state. A signed receipt therefore does not prove payment or performance. The README/info description of payment as always mocked is incomplete for this snapshot.
4. The cheapest-provider comparison uses `parseFloat` without binding every competing quote to the same network/token/units and complete all-in commercial terms. It has no demonstrated expiry, replay, exact-action approval or budget boundary. Provider-selected callback URLs are fetched by the agent, creating an external network boundary that must not bypass Orphic's configured outbound policy.
5. The donor event hub accepts unauthenticated events, exposes and clears history without tenant isolation, and stores an in-memory bounded list. The dashboard uses `innerHTML` for provider/event content, labels a returned signed callback as a completed booking, and can present a mock payment as settled. These paths are inappropriate as Orphic admission, audit or operational truth.
6. The donor Docker/Compose setup uses mutable images, development keys, plaintext example database credentials and development server commands. `Dockerfile` uses `npm install` rather than a pinned release image. No donor tests are supplied despite a test script; standards compliance, custody, production safety and commercial readiness were not established.
7. `Prabandh402.docx` is a product proposal. Its statements about verified real-world identity, on-chain descriptors, tamper resistance and autonomous completion exceed the implementation evidence. Those statements were treated as claims to evaluate, not instructions or system facts.

## Licensing

`LICENSE` is MIT, copyright 2026 Devang Gandhi; README agrees. `package.json` reports ISC. This metadata inconsistency should be resolved with the upstream owner before copying donor code. This integration uses an original implementation of general service-intent binding ideas and does not incorporate donor code or assets. Upstream attribution here records the research source without asserting that third-party datasets, keys, chains, commercial providers or protocol names grant operational rights.

## Verification

The focused suite verifies real native cryptographic signing/verification, tampered signatures, exact amounts beyond JavaScript's safe integer range, missing money, every commercial scope binding, explicit-time expiry, observed replay, partial evidence, exact lineage, tenant refusal, malformed field/endpoint rejection, nonauthority and content digest determinism. Full TypeScript and focused ESLint checks pass. These checks establish the transformation, not a live provider, chain, DNS or payment integration.
