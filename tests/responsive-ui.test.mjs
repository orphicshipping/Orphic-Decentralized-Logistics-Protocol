import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('responsive HUD is mounted after the existing theme and inspector styles', async () => {
  const main = await read('../src/main.ts');
  assert.ok(main.indexOf("import './ui/theme.css'") < main.indexOf("import './ui/inspect.css'"));
  assert.ok(main.indexOf("import './ui/inspect.css'") < main.indexOf("import './ui/responsive.css'"));
});

test('responsive layout wraps rather than hides the original synthetic chip or controls', async () => {
  const css = await read('../src/ui/responsive.css');
  const status = await read('../src/ui/statusBar.ts');
  assert.match(status, /chip\.textContent = 'SYNTHETIC \/ DEMO DATA'/);
  assert.match(css, /\.pe-statusbar\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.pe-sb-chip\s*\{\s*order:\s*-1;\s*flex:\s*0 0 auto;\s*\}/);
  assert.doesNotMatch(css, /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0|\bscale\s*\(|@import|\burl\s*\(/i);
});
