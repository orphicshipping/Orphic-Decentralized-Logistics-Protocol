import assert from "node:assert/strict";

export type AcceptanceExpectation = {
  definitions: number; bindings: number; frontendEntrySha256: string; backendBuildId: string; sourceHashes: Record<string, string>; browserVersion: string; browserDriverVersion: string;
};
// Input is an independently retained JSON witness from the exercised browser.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Witness = any;
const runtimes = ["julia", "node", "python", "rust"];
const requiredSources = ["src/core/engine.ts", "scripts/rehearse-control-panel.ts", "scripts/local-stack-rehearsal/unified-compute.ts", "scripts/local-stack-rehearsal/alerts.ts", "scripts/local-stack-rehearsal/host-kernel.ts",
  "platform/industrial-data-platform/scripts/run-pilot-worker.ts", "platform/industrial-data-platform/scripts/run-outbox-publisher.ts"];

export const UNIFIED_JOB_COUNT = 27;

/** A single retry, missing worker, source/build drift or reused fixture breaks
 * this series. No caller can turn ten unrelated green summaries into a pass. */
export function validateAcceptanceRun(receipt: Witness, expected: AcceptanceExpectation, previous: readonly Witness[] = []) {
  assert.equal(receipt.contract, "orphic.control-panel-browser-rehearsal.v3");
  assert.equal(receipt.result, "passed"); assert.equal(receipt.failure, null); assert.deepEqual(receipt.pageErrors, []);
  assert.ok(Array.isArray(receipt.cases) && receipt.cases.length >= 40);
  assert.equal(receipt.checkCount, receipt.cases.length); assert.ok(receipt.cases.every((row: Witness) => row.result === "passed"));
  assert.equal(receipt.observedMethodCount, expected.bindings);
  assert.equal(receipt.browser.version, expected.browserVersion); assert.equal(receipt.browser.expectedBrowserVersion, expected.browserVersion); assert.equal(receipt.browser.driverVersion, expected.browserDriverVersion); assert.equal(receipt.browser.chromium, "bundled-headless-shell");
  assert.equal(receipt.inactiveWorkspaceRendering.paused, true); assert.equal(receipt.inactiveWorkspaceRendering.resumed, true); assert.equal(receipt.inactiveWorkspaceRendering.before, receipt.inactiveWorkspaceRendering.after);
  assert.equal(receipt.frontendEntrySha256, expected.frontendEntrySha256); assert.equal(receipt.backendBuildId, expected.backendBuildId);
  assert.ok(receipt.sourceHashes && typeof receipt.sourceHashes === "object");
  for (const file of requiredSources) assert.ok(Object.hasOwn(receipt.sourceHashes, file), `Missing source witness: ${file}`);
  for (const [file, digest] of Object.entries(receipt.sourceHashes)) assert.equal(digest, expected.sourceHashes[file], `Source drift: ${file}`);
  assert.equal(receipt.originalResponseCapture?.closed, true); assert.equal(receipt.originalResponseCapture.evidenceBytes, 0);
  const c = receipt.unifiedCase;
  assert.equal(c.contract, "orphic.unified-host-case.v2"); assert.equal(c.result, "passed"); assert.equal(c.backendNode, "v22.23.4");
  assert.match(c.nonce, /^[a-f0-9-]{36}$/); assert.deepEqual([...c.runtimeCoverage].sort(), runtimes);
  assert.deepEqual(c.catalog, { definitions: expected.definitions, bindings: expected.bindings, bundles: 7 });
  assert.equal(c.successfulJobs, UNIFIED_JOB_COUNT); assert.equal(c.preexistingBrowserJobCount, 1); assert.equal(c.retriedJobs, 0); assert.equal(c.failedJobs, 0); assert.equal(c.skippedWorkers, 0);
  assert.equal(c.jobs.length, UNIFIED_JOB_COUNT - 1); assert.equal(c.allJobIds.length, UNIFIED_JOB_COUNT); assert.equal(new Set(c.allJobIds).size, UNIFIED_JOB_COUNT);
  assert.equal(new Set(c.jobs.map((job: Witness) => job.jobId)).size, UNIFIED_JOB_COUNT - 1);
  const observed: Record<string, number> = {};
  const runtimeByMethod: Record<string, string> = { "adapter.stac.pydantic": "python", "spatial.rtree": "rust", "projection.corridor-delay.julia": "julia", "uncertainty.covariance-propagate": "node", "uncertainty.covariance-propagate.julia": "julia", "logistics.molding-readiness": "node", "routing.vehicle-routing": "node", "simulation.finite-game": "node", "simulation.policy-replay": "node", "logistics.economic-scenario": "node", "logistics.shipment-state": "node", "logistics.financial-reconciliation": "node", "logistics.shipment-exception": "node", "logistics.shipment-exception-evaluation": "node", "logistics.material-genealogy": "node", "logistics.supplier-dossier": "node", "logistics.equipment-review": "node", "logistics.action-reconciliation": "node", "measurement.calibrated-window": "node", "logistics.polymer-transfer": "node", "logistics.oversize-dossier": "node", "logistics.physical-economy": "node", "instrumentation.investigate": "node" };
  for (const job of c.jobs) {
    assert.ok(c.allJobIds.includes(job.jobId)); assert.equal(job.attempts, 1); assert.equal(job.admission, "UNADMITTED");
    assert.match(job.inputDigest, /^[a-f0-9]{64}$/); assert.match(job.outputDigest, /^[a-f0-9]{64}$/); assert.match(job.resultDigest, /^[a-f0-9]{64}$/);
    assert.ok(typeof job.attemptId === "string" && job.attemptId.length > 0); assert.ok(Array.isArray(job.sourceObservationIds) && job.sourceObservationIds.length > 0);
    assert.equal(job.runtime, runtimeByMethod[job.method]);
    observed[job.method] = (observed[job.method] ?? 0) + 1;
  }
  assert.deepEqual(observed, { "adapter.stac.pydantic": 1, "spatial.rtree": 2, "projection.corridor-delay.julia": 2, "uncertainty.covariance-propagate": 1,
    "uncertainty.covariance-propagate.julia": 1, "logistics.molding-readiness": 1, "routing.vehicle-routing": 2, "simulation.finite-game": 1, "simulation.policy-replay": 1, "logistics.economic-scenario": 1, "logistics.shipment-state": 1, "logistics.financial-reconciliation": 1, "logistics.shipment-exception": 1, "logistics.shipment-exception-evaluation": 1, "logistics.material-genealogy": 1, "logistics.supplier-dossier": 1, "logistics.equipment-review": 1, "logistics.action-reconciliation": 1, "measurement.calibrated-window": 1, "logistics.polymer-transfer": 1, "logistics.oversize-dossier": 1, "logistics.physical-economy": 1, "instrumentation.investigate": 1 });
  assert.deepEqual(c.documented.methods, ["logistics.action-reconciliation", "logistics.equipment-review", "logistics.material-genealogy", "logistics.oversize-dossier", "logistics.physical-economy", "logistics.polymer-transfer", "logistics.shipment-exception", "logistics.shipment-exception-evaluation", "logistics.supplier-dossier", "measurement.calibrated-window"]);
  assert.deepEqual(c.alerts, { ruleId: "acceptance-temperature", revisions: 2, retainedSamples: 2, duplicateIngestDeduplicated: true, independentAckVerified: true, acknowledgedDeliveries: 2, pendingDeliveries: 0, forgedAndForeignAcksRefused: true, partialHeld: true, cursor: 2, physicalActionAuthorized: false });
  assert.equal(c.documented.dispositionAndCorrectionRetained, true); assert.equal(c.documented.refusedInvestigationPrefixRetained, true);
  assert.equal(c.covariance.exactReceiptEquality, true); assert.notEqual(c.covariance.nodeJob, c.covariance.juliaJob);
  assert.ok(c.allJobIds.includes(c.covariance.nodeJob) && c.allJobIds.includes(c.covariance.juliaJob));
  assert.deepEqual(c.covariance.independentRationalMatrix, [[.5, -3 / 64], [-3 / 64, 137 / 64]]);
  assert.equal(c.corridor.state, "succeeded"); assert.equal(c.corridor.completedStages, 4); assert.equal(c.corridor.operatorPreviewedControls, 6); assert.equal(c.corridor.missingMappingHeldBeforeDispatch, true); assert.equal(c.corridor.previousSuccessPreserved, true);
  assert.equal(receipt.requests.filter((request: Witness) => request.path === "/api/pilot/workflows" && request.method === "POST" && request.status === 200).length, 6);
  assert.equal(c.publication.events, UNIFIED_JOB_COUNT); assert.equal(c.publication.uniqueJobs, UNIFIED_JOB_COUNT); assert.equal(c.publication.chainVerified, true);
  assert.match(c.publication.journalDigest, /^[a-f0-9]{64}$/);
  assert.equal(c.cleanup.ownedProcessesQuiesced, true); assert.equal(c.cleanup.privateDirectoryRemoved, true);
  assert.deepEqual(c.fixtureCleanup, { databaseRemoved: true, bucketRemoved: true });
  assert.match(c.resources.database, /^product_api_[a-f0-9]{32}$/); assert.match(c.resources.bucket, /^product-api-[a-f0-9]{32}$/);
  assert.equal(c.processes.length, 9);
  for (const role of ["host-kernel", "supervisor"]) assert.deepEqual(c.processes.filter((p: Witness) => p.role === role).map((p: Witness) => p.runtime).sort(), runtimes);
  assert.equal(c.processes.filter((p: Witness) => p.role === "publisher").length, 1);
  for (const p of c.processes.filter((p: Witness) => p.role === "host-kernel")) {
    assert.equal(p.ready.runtime, p.runtime); assert.equal(p.ready.node, "v22.23.4"); assert.equal(p.ready.serviceCredentialsPresent, false);
    assert.ok(Array.isArray(p.ready.environmentKeys) && p.ready.environmentKeys.every((key: string) => !/CLOSURE_|DATABASE|OBJECT_|TOKEN|PASSWORD|SECRET|CREDENTIAL|OIDC|METRICS/.test(key)));
  }
  assert.equal(c.physicalActionAuthorized, false); assert.equal(c.independentDomainValidation, "NOT_ESTABLISHED");
  assert.equal(c.imageIdentity, "PROTOCOL_TEST_STAND_INS_ONLY"); assert.equal(c.networkNamespaceIsolationEstablished, false);
  for (const earlier of previous) {
    const prior = earlier.unifiedCase;
    assert.notEqual(c.nonce, prior.nonce); assert.notEqual(c.resources.database, prior.resources.database); assert.notEqual(c.resources.bucket, prior.resources.bucket);
    assert.ok(c.allJobIds.every((id: string) => !prior.allJobIds.includes(id)), "A repeated cached job cannot count as a new end-to-end run.");
  }
}

export function validateCompleteAcceptanceSeries(receipts: readonly Witness[], expected: AcceptanceExpectation, target = 10) {
  assert.ok(Number.isSafeInteger(target) && target >= 1 && target <= 10); assert.equal(receipts.length, target);
  for (let i = 0; i < receipts.length; i++) validateAcceptanceRun(receipts[i], expected, receipts.slice(0, i));
  return { runs: target, successfulJobs: UNIFIED_JOB_COUNT * target, failedJobs: 0, retriedJobs: 0, skippedWorkers: 0, qualifiedTenConsecutive: target === 10 };
}
