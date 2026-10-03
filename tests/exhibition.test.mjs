import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readPresentation } from '../src/app/presentation.ts';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('exhibition is a strict opt-in; unknown and duplicate values keep inspection', () => {
  assert.equal(readPresentation('?presentation=exhibit'), 'exhibit');
  for (const search of ['', '?presentation=inspection', '?presentation=live', '?presentation=EXHIBIT', '?presentation=exhibit&presentation=inspection']) {
    assert.equal(readPresentation(search), 'inspection');
  }
});
test('exhibition never restyles or removes the original synthetic warning chip', async () => {
  const css = await read('../src/ui/exhibition.css');
  assert.doesNotMatch(css, /\.pe-sb-chip|#hud|scale[XY]?\s*\(|opacity\s*:/);
  assert.match(await read('../src/ui/statusBar.ts'), /chip\.textContent = 'SYNTHETIC \/ DEMO DATA'/);
  assert.ok(css.includes('html[data-presentation="exhibit"]'));
});
test('exhibition controls have no provider, network, storage or parent bridge', async () => {
  const source = await read('../src/ui/exhibition.ts');
  assert.doesNotMatch(source, /fetch\s*\(|XMLHttpRequest|WebSocket|postMessage|localStorage|sessionStorage|parent\.|store\.|provider/i);
  assert.match(source, /capture: true/);
  assert.match(source, /event\.key === '\/'/);
  assert.match(source, /event\.key === 'Escape'/);
});
