/** Actual DOM qualification of the six catalog-input profiles. Source capture
 * uses the control panel; request custody/submission/result inspection use the
 * instrument workbench; fresh downloads use the control panel export surface.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { RuntimeKind } from '../../platform/industrial-data-platform/src/scaling/contracts';
import { importApplicationInput, type RehearsalSourceCustody } from './source-custody';

type Options = {
  sourceCustody: RehearsalSourceCustody;
  page: any;
  originalResponseJson: (response: any) => Promise<any>;
  images: Record<string, string>;
  registered: { id: string; version: string; runtime: string; imageDigest: string }[];
  stage: (target: string, body: unknown, status?: number) => Promise<any>;
  command: (text: string, route?: string, status?: number) => Promise<any>;
  waitFor: (label: string, predicate: () => Promise<boolean>, timeout?: number) => Promise<void>;
  check: (label: string) => void;
};

export async function rehearseAdvancedMethods(options: Options): Promise<Record<string, unknown>[]> {
  const { page, images, registered, stage, command, waitFor, check } = options;
  const [{ ids, setup }, { createRetainedObservationEnvelope }, { verifyPilotRehearsalOutput }] = await Promise.all([
    importApplicationInput(options.sourceCustody, 'fixtures'), importApplicationInput(options.sourceCustody, 'custody'), importApplicationInput(options.sourceCustody, 'rehearsal'),
  ]);
  const tenant = 'pilot-huron-south';
  const outcomes: Record<string, unknown>[] = [];
  const writes: { path: string; body: any }[] = [];
  // Copy network evidence as soon as its response event arrives. A later
  // frame action/navigation can evict Chromium's body before click() returns.
  const responseJson = (predicate: (response: any) => boolean, status: number) => {
    const pending = page.waitForResponse(predicate).then(async (response: any) => {
      assert.equal(response.status(), status);
      const value = await options.originalResponseJson(response);
      return { value, headers: response.headers(), requestBody: response.request().postDataJSON() };
    });
    // Observe early failures while click() is pending, then await the original
    // promise below so failures still reach the outer cleanup and failed receipt.
    void pending.catch(() => {});
    return pending;
  };
  const observe = (request: any) => { if (request.method() === 'POST' && ['/api/pilot/observations', '/api/pilot/compute'].includes(new URL(request.url()).pathname)) writes.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() }); };
  page.on('request', observe);
  const opaqueCostId = 'Cost π / yard margin <img src=x onerror="window.__profileXss=true">';
  try {
    for (const id of ids) {
      const fixture = setup(id); const input = structuredClone(fixture.input);
      if (id === 'cost.volume-breakpoint') input.id = opaqueCostId;
      const payload = { ...structuredClone(fixture.payload), tenantId: tenant, input };
      const sources = [...fixture.objects.values()].filter(envelope => envelope.observationId !== fixture.request.observationId);
      const receipts: any[] = [];
      for (const source of sources) {
        const observation: Record<string, unknown> = { ...structuredClone(source.observation), tenantId: tenant };
        const receipt = await stage('observation', { observation });
        assert.equal(receipt.observationId, observation.id); assert.equal(receipt.standing, 'UNADMITTED'); assert.equal(receipt.authoritative, false);
        assert.equal(receipt.observationDigest, createRetainedObservationEnvelope(tenant, observation).observationDigest);
        receipts.push(receipt);
      }
      // A method command mounts a fresh workbench. No browser evaluate() call
      // submits, imports or inspects a result in this advanced UI qualification.
      await command(`method ${id}`);
      const frame = page.frameLocator('iframe[title="Instruments"]');
      const catalogRead = responseJson((response: any) => new URL(response.url()).pathname === '/api/pilot/instruments', 200);
      await frame.getByRole('button', { name: 'Inspect catalog', exact: true }).click();
      const catalog = (await catalogRead).value;
      await frame.getByRole('heading', { name: id, exact: true }).waitFor();
      const method = catalog.transformations.find((candidate: any) => candidate.id === id); assert.ok(method);
      assert.equal(method.requestProfile.kind, 'CATALOG_INPUT'); assert.equal(method.requestProfile.payloadContract, 'pilot.catalog-input.v1'); assert.equal(method.requestProfile.requiresRequestEvidence, true);
      assert.equal(registered.find(candidate => candidate.id === id && candidate.version === method.version)?.imageDigest, images[method.runtime]);
      assert.ok((await frame.locator('.iw-right').innerText()).includes('CATALOG_INPUT'));
      assert.equal(await frame.getByLabel('Tenant ID', { exact: true }).getAttribute('readonly'), '');
      for (const receipt of receipts) {
        await frame.getByLabel('Import retained JSON', { exact: true }).setInputFiles({ name: `${receipt.observationId}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(receipt)) });
        const row = frame.locator('.iw-source').filter({ hasText: receipt.observationId });
        await row.waitFor(); assert.equal(await row.getByRole('checkbox').isChecked(), true);
        assert.ok((await row.innerText()).includes(receipt.observationDigest));
      }
      const advanced = frame.getByText('Advanced · retain and submit an operator request', { exact: true }).locator('..');
      if (!await advanced.evaluate((element: HTMLDetailsElement) => element.open)) await advanced.locator('summary').click();
      const slug = id.replace(/[^a-z0-9]/g, '-'); const requestId = `local-stack-profile-${slug}-request`, key = `local-stack-profile-${slug}`;
      await frame.getByLabel('Exact operation request JSON', { exact: true }).fill(JSON.stringify(payload));
      await frame.getByLabel('Submission idempotency key', { exact: true }).fill(key);
      await frame.getByLabel('Request observation ID', { exact: true }).fill(requestId);
      const first = frame.locator('.iw-source').filter({ hasText: receipts[0].observationId }).getByRole('checkbox');
      await first.uncheck(); const beforeInvalid = writes.length;
      await frame.getByRole('button', { name: 'Review retention + compute…', exact: true }).click();
      await frame.getByRole('status').filter({ hasText: receipts.length === 1 ? 'Select unique retained evidence receipts.' : 'Selected receipts must exactly match request source identities.' }).waitFor();
      assert.equal(await frame.getByRole('dialog').count(), 0); assert.equal(writes.length, beforeInvalid);
      await first.check();
      await frame.getByRole('button', { name: 'Review retention + compute…', exact: true }).click();
      const dialog = frame.getByRole('dialog'); await dialog.waitFor(); const draft = JSON.parse(await dialog.locator('pre').innerText());
      assert.equal(draft.contractId, id); assert.equal(draft.contractVersion, method.version); assert.deepEqual(draft.payload, payload); assert.equal(draft.requiresRequestEvidence, true); assert.equal(draft.requestObservationId, requestId);
      assert.deepEqual(draft.sourceEvidence, receipts.map(receipt => ({ observationId: receipt.observationId, observationDigest: receipt.observationDigest })));
      assert.equal(writes.length, beforeInvalid, 'Reviewing the exact advanced request must not write');
      const retainedResponse = responseJson((response: any) => new URL(response.url()).pathname === '/api/pilot/observations' && response.request().method() === 'POST', 201);
      const submittedResponse = responseJson((response: any) => new URL(response.url()).pathname === '/api/pilot/compute' && response.request().method() === 'POST', 202);
      await dialog.getByRole('button', { name: 'Confirm this exact action', exact: true }).click();
      const captured = await retainedResponse, submitted = await submittedResponse;
      const requestReceipt = captured.value, submission = submitted.value;
      assert.deepEqual(captured.requestBody, { observation: { id: requestId, contract: 'pilot.operational-request.v1', tenantId: tenant, request: payload } });
      assert.equal(requestReceipt.observationDigest, createRetainedObservationEnvelope(tenant, captured.requestBody.observation).observationDigest);
      assert.deepEqual(submitted.requestBody.requestEvidence, { observationId: requestId, observationDigest: requestReceipt.observationDigest });
      assert.deepEqual(submitted.requestBody.sourceEvidence, draft.sourceEvidence); await dialog.waitFor({ state: 'detached' });
      const jobId = submission.job.id; assert.equal(submission.job.transformation.id, id);
      assert.deepEqual([...submission.job.inputObservationIds].sort(), receipts.map(receipt => receipt.observationId).sort());
      assert.equal(await frame.getByLabel('Compute job ID', { exact: true }).inputValue(), jobId);
      await waitFor(`advanced workbench ${id} result`, async () => {
        const response = responseJson((reply: any) => { const url = new URL(reply.url()); return url.pathname === '/api/pilot/compute' && url.searchParams.get('jobId') === jobId && url.searchParams.get('include') === 'status'; }, 200);
        await frame.getByRole('button', { name: 'Inspect run status', exact: true }).click(); const status = (await response).value;
        if (status.job.state === 'dead-letter') throw new Error(`Advanced ${id} dead-lettered: ${status.job.errorCode}`);
        return status.job.state === 'succeeded';
      }, 180_000);
      const resultResponse = responseJson((reply: any) => { const url = new URL(reply.url()); return url.pathname === '/api/pilot/compute' && url.searchParams.get('jobId') === jobId && url.searchParams.get('include') === 'result'; }, 200);
      await frame.getByRole('button', { name: 'Load retained result', exact: true }).click(); const reply = await resultResponse; const result = reply.value;
      await frame.getByRole('status').filter({ hasText: 'Retained execution and result inspected.' }).waitFor();
      assert.equal(result.result.imageDigest, images[method.runtime]); assert.equal(result.result.admission, 'UNADMITTED'); assert.match(reply.headers['x-read-receipt-hash'], /^[a-f0-9]{64}$/); assert.equal(reply.headers['x-result-digest'], result.job.outputDigest);
      verifyPilotRehearsalOutput(method.runtime as RuntimeKind, result.result.value, id);
      const rawSummary = frame.getByText('Exact inspected JSON', { exact: true }); await rawSummary.click(); assert.deepEqual(JSON.parse(await rawSummary.locator('..').locator('pre').innerText()), result.result.value);
      if (id === 'cost.volume-breakpoint') { assert.deepEqual(result.job.outputArtifactIds, [opaqueCostId]); assert.equal(result.result.value.id, opaqueCostId); await frame.getByText('Input, result and read custody', { exact: true }).click(); assert.ok((await frame.locator('.iw-results').innerText()).includes(opaqueCostId)); assert.equal(await frame.locator('.iw-results img').count(), 0); assert.equal(await frame.locator('body').evaluate(() => Boolean((window as any).__profileXss)), false); }
      check(`Advanced workbench ${id}: real receipt selection, profile review/confirmation and supervised ${method.runtime} result`);
      // Fresh export belongs to the control-panel surface; the workbench has
      // already inspected the actual result through its own live UI above.
      await command(`result ${jobId}`, '/api/pilot/compute');
      await page.getByRole('button', { name: 'Review fresh export…', exact: true }).click(); await page.getByRole('dialog').waitFor();
      const exportResponse = responseJson((response: any) => new URL(response.url()).pathname === '/api/pilot/read', 200);
      const downloaded = page.waitForEvent('download'); void downloaded.catch(() => {});
      await page.getByRole('button', { name: 'Confirm this exact request', exact: true }).click(); const exported = await exportResponse, download = await downloaded;
      assert.equal(await download.failure(), null); assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), exported.value); assert.deepEqual(exported.value, result); assert.deepEqual(exported.requestBody.source, { kind: 'compute', jobId, include: 'result' });
      assert.equal(exported.headers['x-read-surface'], 'export'); assert.notEqual(exported.headers['x-read-receipt-hash'], exported.headers['x-source-read-receipt-hash']); assert.notEqual(exported.headers['x-source-read-receipt-hash'], reply.headers['x-read-receipt-hash']);
      check(`Control-panel fresh export ${id}: exact supervised result bytes and new linked read custody`);
      outcomes.push({ id, runtime: method.runtime, version: method.version, jobId, requestReceipt: { observationId: requestId, observationDigest: requestReceipt.observationDigest }, sourceEvidence: draft.sourceEvidence, imageDigest: result.result.imageDigest, outputDigest: result.job.outputDigest, outputObservationIds: result.job.outputObservationIds, outputArtifactIds: result.job.outputArtifactIds, workbenchReadReceipt: reply.headers['x-read-receipt-hash'], exportReadReceipt: exported.headers['x-read-receipt-hash'], exportSourceReceipt: exported.headers['x-source-read-receipt-hash'], advancedUi: 'DOM-import-select-draft-review-confirm-inspect', sourceCapture: 'control-panel-staged-observation-retention', exportUi: 'control-panel-fresh-export', admission: result.result.admission });
    }
  } finally { page.off('request', observe); }
  assert.equal(outcomes.length, 6); return outcomes;
}
