import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { assessDeclaredLoad } from '../src/interaction/loadFit.ts';
import { renderThreadDecision } from '../src/core/renderThread.ts';
import { assertConfigurable, capabilityEnabled, sharedConfigurationSummary } from '../src/core/sharedIntegration.ts';
import { worldViewRequested } from '../src/app/presentation.ts';

test('a declared load fits in order and never becomes stowage authority', () => {
  assert.equal(assessDeclaredLoad(null, []).status, 'no-envelope');
  const fit = assessDeclaredLoad({ lengthM: 10, widthM: 2, heightM: 2 }, [
    { lengthM: 4, widthM: 2, heightM: 2 },
    { lengthM: 4, widthM: 2, heightM: 2 },
  ]);
  assert.equal(fit.authority, 'none');
  assert.equal(fit.status, 'fits');
  assert.equal(fit.placed, 2);
  assert.ok(Math.abs(fit.utilization - 0.8) < 1e-9);
  const held = assessDeclaredLoad({ lengthM: 6, widthM: 2, heightM: 2 }, [
    { lengthM: 4, widthM: 2, heightM: 2 },
    { lengthM: 4, widthM: 1, heightM: 1 },
  ]);
  assert.equal(held.status, 'does-not-fit');
  assert.equal(held.placed, 1);
  assert.throws(() => assessDeclaredLoad({ lengthM: 1, widthM: 0, heightM: 1 }, []), /positive/);
});

test('the twin renderer stays on the main thread and the sandbox section is mounted', async () => {
  assert.deepEqual(renderThreadDecision(), { adopted: false, mode: 'main-thread', reason: 'offscreen-transfer-not-qualified' });
  const panel = await readFile(new URL('../src/ui/layerPanel.ts', import.meta.url), 'utf8');
  assert.match(panel, /TRANSPORT SANDBOX/);
  assert.match(panel, /body\.append\(context, workspaces, sandbox, layersTitle\)/);
});

test('shared projects configure adopted boundaries and refuse held ones', () => {
  assert.equal(capabilityEnabled('twilight-tint'), true);
  assert.equal(capabilityEnabled('declared-load-fit'), true);
  assert.equal(capabilityEnabled('transport-sandbox'), true);
  assert.equal(capabilityEnabled('worker-render'), false);
  assert.equal(capabilityEnabled('donor-packer'), false);
  assert.equal(capabilityEnabled('osm-facility-query'), false);
  assert.equal(capabilityEnabled('remote-earth-textures'), false);
  assert.throws(() => assertConfigurable('worker-render'), /held/);
  assert.throws(() => renderThreadDecision('worker'), /held/);
  assert.deepEqual(sharedConfigurationSummary(), { adopted: 5, held: 4 });
  assert.equal(worldViewRequested('?world=1'), true);
  assert.equal(worldViewRequested('?world=1&world=1'), false);
  assert.equal(worldViewRequested(''), false);
});
