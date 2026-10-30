import { domainExtensionsRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/domain-extensions-rehearsal";
import { rehearseBrowserAlerts } from "./alerts";
/** One host-qualified control plane, actual supervisors, IPC kernels and durable
 * corridor parent. Protocol image pins here are deliberately NOT release images. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { capabilityCatalog, capabilityDefinition, capabilityImplementation } from "../../platform/industrial-data-platform/src/capabilities/catalog";
import { configuredCapabilityRuntimeCatalog } from "../../platform/industrial-data-platform/src/capabilities/runtime-catalog";
import type { CapabilitySemantics } from "../../platform/industrial-data-platform/src/capabilities/profiles";
import { canonical, hashCanonical } from "../../platform/industrial-data-platform/src/foundation/canonical";
import { Journal } from "../../platform/industrial-data-platform/src/foundation/journal";
import { registerTransformation, type RegisteredTransformation, type RuntimeKind } from "../../platform/industrial-data-platform/src/scaling/contracts";
import { retainedObservationReferences, createOperationsRequestObservation } from "../../platform/industrial-data-platform/src/pilot/governed-compute";
import { moldingReadinessFixture } from "../../platform/industrial-data-platform/src/pilot/molding-readiness-rehearsal";
import { economicScenariosRehearsalCases, economicScenarioSemantics } from "../../platform/industrial-data-platform/src/pilot/economic-scenarios-rehearsal";
import { corridorBinding, corridorDigest, CORRIDOR_STEPS } from "../../platform/industrial-data-platform/src/pilot/corridor-workflow";
import { WorkflowController } from "../../platform/industrial-data-platform/src/pilot/workflow-controller";
import { POST as workflowPost, GET as workflowGet } from "../../platform/industrial-data-platform/src/app/api/pilot/workflows/route";
import { POST as submitPost, GET as computeGet } from "../../platform/industrial-data-platform/src/app/api/pilot/compute/route";
import type { ProductFixture } from "../../platform/industrial-data-platform/tests/product-test-fixture";
import { nativeCapabilityExample } from "../../platform/industrial-data-platform/tests/fixtures/native-capability";
import { corridorFixture } from "../../platform/industrial-data-platform/tests/fixtures/corridor-workflow";
import { covarianceInterchangeFixture } from "../../platform/industrial-data-platform/tests/covariance-interchange-fixture";
import { OwnedCommandRunner, OwnedCommandError } from "./owned-command";
import { UNIFIED_JOB_COUNT } from "./acceptance-series";
import { documentedCapabilitySemantics } from "../../platform/industrial-data-platform/src/capabilities/documented-profiles";
import { shipmentExceptionRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/shipment-exception-rehearsal";
import { industrialEvidenceRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/industrial-evidence-rehearsal";
import { actionReconciliationRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/action-reconciliation-rehearsal";
import { calibratedWindowRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/calibrated-window-rehearsal";
import { instrumentationInvestigationRehearsalCases } from "../../platform/industrial-data-platform/src/pilot/instrumentation-investigation-rehearsal";
import { POST as observationPost } from "../../platform/industrial-data-platform/src/app/api/pilot/observations/route";

// These heterogeneous protected API values are asserted at each boundary below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wire = any;
export const HOST_PROTOCOL_IMAGES = { node: `sha256:${"1".repeat(64)}`, python: `sha256:${"2".repeat(64)}`, rust: `sha256:${"3".repeat(64)}`, julia: `sha256:${"4".repeat(64)}` } as const;
export const hostProtocolEnvironment = () => Object.fromEntries(Object.entries(HOST_PROTOCOL_IMAGES).map(([runtime, value]) => [`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST`, value]));
type BrowserPorts = {
  fixture: ProductFixture; backend: string; check: (text: string) => void;
  stage: (target: string, body: unknown, confirm?: boolean, status?: number) => Promise<Wire>;
  run: (text: string, route?: string, status?: number) => Promise<Wire>;
  read: () => Promise<Wire>;
};
const runtimes: RuntimeKind[] = ["node", "python", "rust", "julia"];
const ref = (value: Wire) => ({ observationId: value.observationId as string, observationDigest: value.observationDigest as string });
const fullRef = (value: Wire) => retainedObservationReferences([ref(value)])[0]!;

export async function rehearseUnifiedCompute(p: BrowserPorts) {
  assert.equal(process.version, "v22.23.4");
  assert.equal(process.env.ORPHIC_UNIFIED_ACCEPTANCE, "true");
  const nonce = randomUUID(), tenantId = "tenant-a", { fixture: f, check } = p;
  const candidates = configuredCapabilityRuntimeCatalog(p.backend), specs = candidates.map(registerTransformation), catalog = capabilityCatalog(candidates);
  assert.deepEqual(runtimes.map(runtime => specs.find(s => s.runtime === runtime)?.imageDigest), runtimes.map(runtime => HOST_PROTOCOL_IMAGES[runtime]));
  for (const spec of candidates) await f.owner.registerTransformation(spec);
  await f.owner.replaceWorkerContractBindings(specs);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "orphic-host-"));
  const runner = new OwnedCommandRunner(), stop = new AbortController();
  const pending: Promise<void>[] = [], unexpected: Error[] = [], processes: { role: string; runtime?: RuntimeKind; ready?: Wire }[] = [];
  const jobs: Wire[] = [];
  let stopping = false;
  const baseEnv = Object.fromEntries(["PATH", "LANG", "LC_ALL", "TZ", "JULIA_DEPOT_PATH"].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  function launch(role: string, script: string, args: string[], env: NodeJS.ProcessEnv, runtime?: RuntimeKind) {
    processes.push({ role, ...(runtime ? { runtime } : {}) });
    const task = runner.run(process.execPath, ["--import", "tsx", script, ...args], { cwd: p.backend, env, signal: stop.signal, timeoutMs: 300_000, maxBufferBytes: 1024 * 1024, terminationGraceMs: 1500 })
      .then(() => { if (!stopping) unexpected.push(new Error(`${role} exited before acceptance completed.`)); })
      .catch(error => {
        if (!stopping || !(error instanceof OwnedCommandError) || !error.ownedProcessesQuiesced) unexpected.push(error instanceof Error ? error : new Error(String(error)));
      });
    pending.push(task);
  }
  async function until(label: string, predicate: () => Promise<boolean>, milliseconds = 90_000) {
    const end = Date.now() + milliseconds;
    while (Date.now() < end) { if (unexpected.length) throw unexpected[0]; if (await predicate()) return; await delay(100); }
    throw new Error(`Unified acceptance timed out: ${label}`);
  }
  const workerEnvironment = (): NodeJS.ProcessEnv => {
    const allowed = ["PILOT_OIDC_ISSUER", "PILOT_OIDC_AUDIENCE", "PILOT_OIDC_JWKS_URL", "PILOT_METRICS_TOKEN", "PILOT_LOCAL_REHEARSAL", ...Object.keys(hostProtocolEnvironment())];
    return { ...baseEnv, ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.includes(key) || key.startsWith("PILOT_OBJECT_") && !key.endsWith("_FILE"))), HOME: directory, TSX_DISABLE_CACHE: "1", PILOT_WORKER_POLL_MS: "100" };
  };
  const operator = await f.sign("unified-operator", ["pilot:compute", "pilot:compute-read", "pilot:observation-retain", "pilot:workflow-manage", "pilot:workflow-start", "pilot:workflow-read"]);
  const foreign = await f.sign("unified-foreign", ["pilot:compute-read"], "tenant-b"), noRole = await f.sign("unified-no-role", []);
  const request = (route: string, body?: unknown, token = operator, tenant = tenantId, purpose = "compute-result-inspection") => new Request(`http://local.test/api/pilot/${route}`, { method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "x-read-purpose": purpose, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const retainedInputs = new Map<string, Wire>();
  const retain = async (observation: Wire) => { const digest = hashCanonical(observation), prior = retainedInputs.get(digest); if (prior) return prior; const saved = await p.stage("observation", { observation }); assert.ok(saved.observationDigest); retainedInputs.set(digest, saved); return saved; };
  async function completed(jobId: string, spec: RegisteredTransformation) {
    await until(jobId, async () => { const job = await f.owner.tenantJob(tenantId, jobId); assert.equal(job.attempt <= 1, true, "A retried attempt cannot count as a clean consecutive pass."); assert.ok(!["dead-letter", "cancelled"].includes(job.state), `${spec.id}: ${job.errorCode}`); return job.state === "succeeded"; });
    await p.run(`result ${jobId}`, "/api/pilot/compute"); const view = await p.read();
    assert.equal(view.job.state, "succeeded"); assert.equal(view.result.admission, "UNADMITTED"); assert.equal(view.result.contractId, spec.id);
    const history = await f.owner.tenantAttemptHistory(tenantId, jobId);
    assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.events.length, 2);
    assert.equal(history.events[1].outcome, "succeeded"); assert.equal(history.events[0].attemptId, history.events[1].attemptId);
    const witness = { jobId, method: spec.id, runtime: spec.runtime, inputDigest: view.job.inputDigest, outputDigest: view.job.outputDigest, attemptId: history.events[0].attemptId,
      attempts: 1, admission: view.result.admission, sourceObservationIds: view.job.inputObservationIds, resultDigest: hashCanonical(view.result.value) };
    jobs.push(witness); return view;
  }
  async function capability(spec: RegisteredTransformation, payload: Wire, semantics: CapabilitySemantics, sourceObservations: Wire[], sharedRequest?: Wire) {
    const sources = [];
    for (const observation of sourceObservations) sources.push(await retain(observation));
    const saved = sharedRequest ?? await retain({ id: `request-${spec.id}`, contract: "pilot.capability-request.v1", tenantId, request: payload });
    const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec), metadata = { purpose: "host-engineering-acceptance-only" };
    const body = { contract: "capability.job.v1", tenantId, capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
      implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: spec.runtime, specDigest: spec.specDigest },
      requestEvidence: fullRef(saved), sourceEvidence: sources.map(fullRef), semantics,
      budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 }, deadline: new Date(Date.now() + 180_000).toISOString(),
      idempotencyKey: `acceptance-${spec.id}`, metadata, metadataDigest: hashCanonical(metadata) };
    const enqueued = await p.stage("compute", body, true, 202); assert.ok(enqueued.job.capability);
    const duplicate = await p.stage("compute", body, true, 200); assert.equal(duplicate.job.id, enqueued.job.id);
    const tampered = structuredClone(body); tampered.implementation.bindingDigest = "f".repeat(64);
    assert.equal((await f.invoke(submitPost, request("compute", tampered))).status, 409);
    assert.equal((await f.invoke(submitPost, request("compute", body, noRole))).status, 403);
    const view = await completed(enqueued.job.id, spec);
    const denied = await f.invoke(computeGet, request(`compute?jobId=${enqueued.job.id}&include=result`, undefined, foreign, "tenant-b"));
    assert.ok([403, 404].includes(denied.status));
    check(`Governed ${definition.id} executes via actual ${spec.runtime} supervisor/IPC, retained exact request and browser result; duplicates/tampering/role/tenant boundaries hold`);
    return { view, request: ref(saved), body };
  }
  let receipt: Wire;
  try {
    for (const runtime of runtimes) {
      const socket = path.join(directory, `${runtime}.sock`), ready = path.join(directory, `${runtime}.json`);
      const kernelEnv: NodeJS.ProcessEnv = { ...baseEnv, ...hostProtocolEnvironment(), HOME: directory, TSX_DISABLE_CACHE: "1", ORPHIC_HOST_ACCEPTANCE: "true", PILOT_LOCAL_REHEARSAL: "true",
        ...(process.env.PILOT_RUST_BIN ? { PILOT_RUST_BIN: process.env.PILOT_RUST_BIN } : {}), ...(process.env.PILOT_JULIA_BIN ? { PILOT_JULIA_BIN: process.env.PILOT_JULIA_BIN } : {}), ...(process.env.PILOT_PYTHON_BIN ? { PILOT_PYTHON_BIN: process.env.PILOT_PYTHON_BIN } : {}) };
      launch("host-kernel", path.resolve(p.backend, "../../scripts/local-stack-rehearsal/host-kernel.ts"), [runtime, socket, ready], kernelEnv, runtime);
      await until(`${runtime} kernel ready`, async () => { try { const readyValue = JSON.parse(await fs.readFile(ready, "utf8")); assert.equal(readyValue.runtime, runtime); processes[processes.length - 1].ready = readyValue; return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; } });
      const url = new URL(process.env.PILOT_DATABASE_URL!); url.username = `pilot_worker_${runtime}`;
      launch("supervisor", "scripts/run-pilot-worker.ts", [], { ...workerEnvironment(), PILOT_DATABASE_URL: url.href, PILOT_SERVICE_ID: `pilot-worker-${runtime}`, PILOT_WORKER_RUNTIME: runtime, PILOT_KERNEL_SOCKET: socket }, runtime);
    }
    const publisherUrl = new URL(process.env.PILOT_DATABASE_URL!); publisherUrl.username = "pilot_publisher";
    launch("publisher", "scripts/run-outbox-publisher.ts", [], { ...baseEnv, HOME: directory, TSX_DISABLE_CACHE: "1", PILOT_PUBLISHER_DATABASE_URL: publisherUrl.href, PILOT_SERVICE_ID: "pilot-outbox", LEDGER_ROOT: path.join(directory, "ledger") });

    for (const id of ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia"] as const) {
      const example = nativeCapabilityExample(id), spec = specs.find(s => s.id === id)!;
      const payload = { contract: "pilot.catalog-input.v1", tenantId, inputObservationIds: example.sources, input: example.input };
      const sources = example.sources.map(sourceId => id === "adapter.stac.pydantic" ? { id: sourceId, contract: "pilot.stac-document-claim.v1", tenantId, sourceDigest: example.input.sourceDigest, sourceUrl: example.input.sourceUrl, feature: example.input.feature, partial: true }
        : { id: sourceId, tenantId, partial: true, value: null });
      const { view } = await capability(spec, payload, example.semantics, sources);
      if (id === "adapter.stac.pydantic") { assert.equal(view.result.value.observation.presence, "partial"); assert.equal(view.result.value.observation.observationTime, null); }
      if (id === "spatial.rtree") assert.deepEqual(view.result.value.items.map((item: Wire) => item.id), ["box-a"]);
      if (id === "projection.corridor-delay.julia") assert.ok(view.result.value.missingSourceIds.includes("source-gap"));
    }
    const payload = { ...covarianceInterchangeFixture().payload, tenantId };
    const saved = await retain({ id: "unified-shared-covariance", contract: "pilot.capability-request.v1", tenantId, request: payload });
    const semantics: CapabilitySemantics = { scope: "ABSTRACT_LINEAR_ALGEBRA", inputUnits: [...payload.input.units], outputUnits: [...payload.output.units], inputFrame: payload.input.frame, inputBasis: payload.input.basis, outputFrame: payload.output.frame, outputBasis: payload.output.basis, time: "NOT_APPLICABLE_STATIC_JACOBIAN" };
    const sources = ["source-a", "source-b"].map(id => ({ id, tenantId, presence: "partial", value: null, conflictsWith: [id === "source-a" ? "source-b" : "source-a"] }));
    const node = await capability(specs.find(s => s.id === "uncertainty.covariance-propagate")!, payload, semantics, sources, saved);
    const julia = await capability(specs.find(s => s.id === "uncertainty.covariance-propagate.julia")!, payload, semantics, sources, saved);
    assert.deepEqual(node.request, julia.request); assert.deepEqual(node.view.result.value, julia.view.result.value);
    assert.deepEqual(node.view.result.value.output.matrix, [[.5, -3 / 64], [-3 / 64, 137 / 64]], "Independent rational fixture J*C*Jt");
    assert.ok(julia.view.result.implementationEvidence); assert.notEqual(node.view.job.inputDigest, julia.view.job.inputDigest);
    check("One immutable covariance request selects Node or Julia with the same capability/semantics and identical rational scientific receipt; Julia implementation evidence is retained");

    for (const example of economicScenariosRehearsalCases()) {
      const payload = structuredClone(example.payload) as Wire; payload.tenantId = tenantId;
      if (example.transformationId === "logistics.economic-scenario") { payload.data.game.tenantId = tenantId; payload.data.molding.tenantId = tenantId; }
      const replay = example.transformationId === "simulation.policy-replay";
      const semantics = economicScenarioSemantics(example.transformationId, payload);
      const sources = payload.inputObservationIds.map((id: string) => ({ id, tenantId, synthetic: true, evidenceKind: "unified-source-fixture", partial: true, value: null }));
      const { view, body } = await capability(specs.find(s => s.id === example.transformationId)!, payload, semantics, sources);
      const wrongSemantics = structuredClone(body) as Wire;
      if ("costUnit" in wrongSemantics.semantics) wrongSemantics.semantics.costUnit = "USD-cent";
      else wrongSemantics.semantics.unit = "USD-cent";
      assert.equal((await f.invoke(submitPost, request("compute", wrongSemantics))).status, 409, "A retained request cannot be relabeled with different cost/time semantics, including on idempotent replay.");
      assert.equal(view.result.value.executionAuthorized, false); assert.equal(view.result.value.empiricalBehaviorEstablished, false);
      if (replay) { assert.equal(view.result.value.result.termination, "COMPLETE"); assert.equal(view.result.value.result.events.length, 12); }
      else if (example.transformationId === "simulation.finite-game") assert.deepEqual(view.result.value.result.candidates[0].probabilities, [[.5, .5], [.5, .5]]);
      else if (example.transformationId === "logistics.economic-scenario") { assert.equal(view.result.value.result.status, "REVIEW_CANDIDATES"); assert.equal(view.result.value.result.molding.executionAuthorized, false); }
      else if (example.transformationId === "logistics.shipment-state") assert.equal(view.result.value.result.status, "DELIVERY_REPORTED_COMPLETE");
      else { assert.equal(view.result.value.result.status, "MATCH"); assert.equal(view.result.value.result.reconciliationAuthorized, false); }
    }

    const alerts = await rehearseBrowserAlerts(f, p.stage);
    check("Browser alert revisions retain source samples and require a distinct exact-message acknowledgement; partial readings stay HELD");
    const documentedMethods: string[] = [];
    for (const example of [...shipmentExceptionRehearsalCases(tenantId), ...industrialEvidenceRehearsalCases(tenantId), ...actionReconciliationRehearsalCases(tenantId), ...calibratedWindowRehearsalCases(tenantId), ...domainExtensionsRehearsalCases(tenantId)]) {
      const payload = structuredClone(example.payload) as Wire;
      const semantics = documentedCapabilitySemantics(example.transformationId, payload)!;
      const sources = payload.inputObservationIds.map((id: string) => ({ id, tenantId, synthetic: true, evidenceKind: "documented-contract-fixture", value: null }));
      const { view } = await capability(specs.find(s => s.id === example.transformationId)!, payload, semantics, sources);
      assert.equal(view.result.value.executionAuthorized, false);
      documentedMethods.push(example.transformationId);
      if (example.transformationId === "logistics.polymer-transfer") { assert.equal(view.result.value.result.status, "REVIEWABLE_DECLARATION"); assert.equal(view.result.value.result.inventoryAuthority, false); }
      if (example.transformationId === "logistics.oversize-dossier") { assert.equal(view.result.value.result.status, "REVIEWABLE_DECLARED_DOSSIER"); assert.equal(view.result.value.result.movementAuthorized, false); }
      if (example.transformationId === "logistics.physical-economy") { assert.equal(view.result.value.result.status, "REVIEWABLE_DECLARED_ACCOUNTING"); assert.equal(view.result.value.result.financialPostingAuthorized, false); }
      if (example.transformationId === "measurement.calibrated-window") assert.equal(view.result.value.result.featureCovariance[0][0], 9.5);
      if (example.transformationId === "logistics.action-reconciliation") assert.equal(view.result.value.result.effectState, "UNKNOWN");
      if (example.transformationId === "logistics.shipment-exception") {
        assert.equal(view.result.value.result.category, "OBSERVED_EXCEPTION");
        const disposition = { contract: "pilot.shipment-exception-disposition.request.v1", jobId: view.job.id, resultDigest: view.job.outputDigest,
          decision: "REQUEST_MORE_EVIDENCE", reason: "Synthetic operator review; no external action", priorDisposition: null };
        const first = await p.stage("disposition", disposition, true, 201);
        const duplicate = await p.stage("disposition", disposition, true, 200); assert.equal(duplicate.observationDigest, first.observationDigest);
        await p.run(`observation ${first.observationId} ${first.observationDigest}`, "/api/pilot/observations");
        const original = await p.read(); assert.equal(original.observation.decision, "REQUEST_MORE_EVIDENCE"); assert.equal(original.observation.executionAuthorized, false);
        assert.equal((await f.invoke(observationPost, request("observations", { observation: original.observation }))).status, 403);
        assert.equal((await f.invoke(observationPost, request("observations", { ...disposition, resultDigest: "f".repeat(64) }))).status, 409);
        const correction = await p.stage("disposition", { ...disposition, decision: "REJECT_ASSESSMENT", reason: "Synthetic append-only correction", priorDisposition: ref(first) }, true, 201);
        assert.notEqual(correction.observationDigest, first.observationDigest);
        await p.run(`observation ${first.observationId} ${first.observationDigest}`, "/api/pilot/observations"); assert.deepEqual(await p.read(), original);
        await p.run(`observation ${correction.observationId} ${correction.observationDigest}`, "/api/pilot/observations"); assert.deepEqual((await p.read()).observation.priorDisposition, ref(first));
        check("Authenticated shipment dispositions and corrections bind the exact retained assessment; replay deduplicates, forged opinions refuse and original history survives");
      }
    }
    const refusal = structuredClone(instrumentationInvestigationRehearsalCases()[0].payload) as Wire;
    refusal.tenantId = tenantId;
    for (const step of refusal.steps) step.payload.tenantId = tenantId;
    refusal.steps[1].payload.targetCrs = "unsupported";
    const refusalSources = [];
    for (const id of refusal.inputObservationIds) refusalSources.push(ref(await retain({ id, tenantId, synthetic: true, evidenceKind: "bounded-refusal-fixture" })));
    const refusalRequest = ref(await retain(createOperationsRequestObservation("unified-refusal-request", tenantId, refusal)));
    const refusalSpec = specs.find(s => s.id === "instrumentation.investigate")!;
    const refusedJob = await p.stage("compute", { contractId: refusalSpec.id, contractVersion: refusalSpec.version, idempotencyKey: "unified-refusal", payload: refusal, sourceEvidence: refusalSources, requestEvidence: refusalRequest }, true, 202);
    const refusedResult = await completed(refusedJob.job.id, refusalSpec);
    assert.equal(refusedResult.result.value.incomplete.status, "REFUSED"); assert.equal(refusedResult.result.value.steps.length, 1);
    check("A deterministic child refusal retains its completed investigation prefix through the real worker and read path without becoming a successful numerical conclusion");

    const molding = moldingReadinessFixture(tenantId), spec = specs.find(s => s.id === "logistics.molding-readiness")!, sourceEvidence = [];
    for (const id of molding.inputObservationIds) sourceEvidence.push(ref(await retain({ id, tenantId, synthetic: true, evidenceKind: "unified-source-fixture", partial: true, value: null })));
    const requestEvidence = ref(await retain(createOperationsRequestObservation("unified-molding-request", tenantId, molding)));
    const linked = await p.stage("compute", { contractId: spec.id, contractVersion: spec.version, idempotencyKey: "unified-molding", payload: molding, sourceEvidence, requestEvidence }, true, 202);
    const linkedResult = await completed(linked.job.id, spec);
    assert.deepEqual(linkedResult.result.value.result.scenarios.find((s: Wire) => s.id === "air-only").modeledEndpointAdvanceSeconds, { earliest: 0, latest: 0 });
    assert.equal(linkedResult.result.value.executionAuthorized, false);
    check("Linked resin/tooling/machine assessment executes on the same queue and remains advisory when tooling binds");

    const fixture = corridorFixture(p.backend), definition = structuredClone(fixture.definition);
    const scenario = { ...fixture.scenario, tenantId, routing: { ...fixture.scenario.routing, tenantId } }, mapping = { ...fixture.mapping, tenantId, scenarioDigest: corridorDigest(scenario) };
    const rawReferences = [];
    for (const value of fixture.raw) rawReferences.push(ref(await retain({ ...value, tenantId })));
    definition.scenario = ref(await retain(scenario)); definition.mapping = ref(await retain(mapping));
    definition.sourceEvidence = [...rawReferences, definition.scenario, definition.mapping].sort((a, b) => a.observationId.localeCompare(b.observationId));
    definition.implementations = CORRIDOR_STEPS.map(step => corridorBinding(specs.find(s => s.id === step.id)!));
    definition.planId = "unified-corridor"; definition.controllerServiceId = "unified-controller";
    let operatorPreviewedControls = 0;
    const control = async (body: Wire, token = operator) => {
      if (token === operator) { const value = await p.stage("workflow", body, true, 200); operatorPreviewedControls++; return value; }
      const response = await f.invoke(workflowPost, request("workflows", body, token)); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
    };
    definition.enabled = false; await control({ operation: "configure", expectedRevision: 0, definition });
    definition.enabled = true; await control({ operation: "configure", expectedRevision: 1, definition });
    const start = await control({ operation: "start", planId: definition.planId, expectedRevision: 2, expectedDefinitionDigest: corridorDigest(definition), idempotencyKey: "unified-corridor-start" });
    const runId = start.runId as string;
    const controller = await f.sign("unified-controller", ["pilot:workflow-run", "pilot:workflow-read", "pilot:compute", "pilot:observation-retain"], tenantId, { client_id: definition.controllerServiceId, workflow_plan: definition.planId });
    const drive = () => new WorkflowController({ api: "http://127.0.0.1/api/pilot/workflows", tokenFile: path.join(directory, "not-used-by-injected-http-port"), tenantId, planId: definition.planId, pollMs: 250 }, { call: body => control(body, controller) }).runOnce(AbortSignal.timeout(90_000));
    assert.deepEqual(await drive(), { state: "succeeded", runId });
    const parentRead = await f.invoke(workflowGet, request(`workflows?planId=${definition.planId}&runId=${runId}`, undefined, operator, tenantId, "workflow-inspection"));
    assert.equal(parentRead.status, 200); const parent = await parentRead.json(); assert.equal(parent.run.state, "succeeded");
    const steps = parent.steps.filter((step: Wire) => step.stage === "COMPLETED"); assert.equal(steps.length, 4);
    for (const step of steps) await completed(step.body.jobId, specs.find(s => s.id === CORRIDOR_STEPS[step.index].id)!);
    const ui = await p.stage("read", { surface: "ui", source: { kind: "workflow", mode: "run", planId: definition.planId, runId } }, true, 200);
    assert.ok(JSON.stringify(ui).includes(runId)); assert.ok(JSON.stringify(ui).includes("succeeded"));
    check("One durable parent runs Rust spatial selection → Julia field projection → Node route search/check, retaining four attempt/source handoffs visible in the shared control panel");
    const beforeHeld = (await f.owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job")).rows[0].n;
    const heldDefinition = { ...definition, mapping: null, sourceEvidence: definition.sourceEvidence.filter(r => r.observationId !== definition.mapping!.observationId), enabled: false };
    await control({ operation: "configure", expectedRevision: 2, definition: heldDefinition }); heldDefinition.enabled = true;
    await control({ operation: "configure", expectedRevision: 3, definition: heldDefinition });
    await control({ operation: "start", planId: definition.planId, expectedRevision: 4, expectedDefinitionDigest: corridorDigest(heldDefinition), idempotencyKey: "unified-corridor-held" });
    assert.equal((await drive()).state, "held");
    assert.equal((await f.owner.pool.query("SELECT count(*)::int n FROM scale_runtime.compute_job")).rows[0].n, beforeHeld);
    assert.equal((await f.owner.workflowControl<Wire>(tenantId, "qualification", null, "status", { planId: definition.planId, mode: "run", id: runId })).value.run.state, "succeeded");
    check("Missing corridor mapping holds before dispatch; a new definition preserves the prior successful parent's history");
    assert.equal(operatorPreviewedControls, 6);
    check("All six operator workflow configuration/start controls pass through exact preview and confirmation in the shared control panel");

    await until("all completions published", async () => {
      const counts = (await f.owner.pool.query("SELECT count(*)::int n, count(*) FILTER (WHERE published_at IS NOT NULL)::int published FROM scale_runtime.compute_outbox")).rows[0];
      return counts.n === UNIFIED_JOB_COUNT && counts.published === UNIFIED_JOB_COUNT;
    });
    const journal = new Journal(path.join(directory, "ledger")).read();
    assert.equal(journal.length, UNIFIED_JOB_COUNT); assert.equal(new Set(journal.map(row => row.body.jobId)).size, UNIFIED_JOB_COUNT);
    const states = (await f.owner.pool.query("SELECT state,attempt,count(*)::int n FROM scale_runtime.compute_job GROUP BY state,attempt")).rows;
    assert.deepEqual(states, [{ state: "succeeded", attempt: 1, n: UNIFIED_JOB_COUNT }]);
    assert.equal(jobs.length, UNIFIED_JOB_COUNT - 1); assert.equal(new Set(jobs.map(job => job.jobId)).size, UNIFIED_JOB_COUNT - 1);
    check(`Actual publisher closes all ${UNIFIED_JOB_COUNT} completion outbox records into a verified append-only journal; every job succeeded on its first attempt`);
    receipt = { contract: "orphic.unified-host-case.v2", nonce, result: "passed", backendNode: process.version, catalog: { definitions: catalog.definitions.length, bindings: catalog.implementations.length, bundles: catalog.bundles.length },
      resources: { database: (await f.owner.pool.query("SELECT current_database() AS name")).rows[0].name, bucket: f.bucket }, allJobIds: journal.map(row => row.body.jobId).sort(),
      runtimeCoverage: runtimes, jobs, preexistingBrowserJobCount: 1, successfulJobs: UNIFIED_JOB_COUNT, retriedJobs: 0, failedJobs: 0, skippedWorkers: 0,
      alerts,
      documented: { methods: documentedMethods.sort(), dispositionAndCorrectionRetained: true, refusedInvestigationPrefixRetained: true },
      covariance: { sameRequest: node.request, nodeJob: node.view.job.id, juliaJob: julia.view.job.id, scientificReceiptDigest: hashCanonical(node.view.result.value), exactReceiptEquality: true, independentRationalMatrix: [[.5, -3 / 64], [-3 / 64, 137 / 64]] },
      corridor: { runId, state: "succeeded", completedStages: 4, operatorPreviewedControls, missingMappingHeldBeforeDispatch: true, previousSuccessPreserved: true },
      publication: { events: journal.length, uniqueJobs: UNIFIED_JOB_COUNT, chainVerified: true, journalDigest: createHash("sha256").update(canonical(journal)).digest("hex") }, processes,
      physicalActionAuthorized: false, independentDomainValidation: "NOT_ESTABLISHED", imageIdentity: "PROTOCOL_TEST_STAND_INS_ONLY", networkNamespaceIsolationEstablished: false };
  } finally {
    stopping = true; stop.abort(); await Promise.all(pending); await runner.drain();
    if (!unexpected.length) await fs.rm(directory, { recursive: true, force: false });
  }
  if (unexpected.length) throw unexpected[0];
  return { ...receipt, cleanup: { ownedProcessesQuiesced: true, privateDirectoryRemoved: true } };
}
