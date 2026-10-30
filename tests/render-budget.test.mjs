import assert from 'node:assert/strict';
import test from 'node:test';

import { AdaptiveRenderBudget, detailHorizon } from '../src/core/renderBudget.ts';

test('render quality changes only after sustained pressure and recovers slowly', () => {
  const budget = new AdaptiveRenderBudget('quality');
  assert.equal(budget.pixelRatioCap(), 2);
  for (let i = 0; i < 5; i++) assert.equal(budget.observe(35, 0.5), null);
  assert.equal(budget.observe(35, 0.5), 'balanced');
  assert.equal(budget.pixelRatioCap(), 1.5);
  for (let i = 0; i < 15; i++) assert.equal(budget.observe(60, 0.5), null);
  assert.equal(budget.observe(60, 0.5), 'quality');
});

test('render budget refuses invalid samples and keeps presentation bounds', () => {
  const budget = new AdaptiveRenderBudget('performance');
  assert.equal(budget.observe(Number.NaN, 1), null);
  assert.equal(budget.observe(20, -1), null);
  assert.equal(budget.pixelRatioCap(), 1);
  for (let i = 0; i < 40; i++) budget.observe(20, 0.5);
  assert.equal(budget.tier, 'performance');
});

test('detail horizon and bloom cost follow altitude and tier without inventing terrain', () => {
  assert.equal(detailHorizon(14_000), 'global');
  assert.equal(detailHorizon(1_200), 'regional');
  assert.equal(detailHorizon(12), 'local');
  assert.throws(() => detailHorizon(Number.NaN), /Altitude/);
  assert.equal(new AdaptiveRenderBudget('quality').bloomStrength(), 0.55);
  assert.equal(new AdaptiveRenderBudget('balanced').bloomStrength(), 0.32);
  assert.equal(new AdaptiveRenderBudget('performance').bloomStrength(), 0.12);
});
