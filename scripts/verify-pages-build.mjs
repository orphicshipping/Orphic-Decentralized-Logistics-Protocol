import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const output = resolve('dist-pages');
for (const file of ['index.html', 'twin.html', 'scene.html', 'industrial.html', 'instrument-workbench.html', '404.html', '.nojekyll']) {
  if (!existsSync(resolve(output, file))) throw new Error(`PAGES_BUILD_MISSING_${file}`);
}

for (const file of ['b789.glb', 'atr72.glb', 'citation2.glb', 'bell206.glb', 'mq9.glb', 'ATTRIBUTION.json']) {
  if (!existsSync(resolve(output, 'models', file))) throw new Error(`PAGES_MODEL_MISSING_${file}`);
}

for (const file of ['index.html', 'twin.html', 'scene.html', 'industrial.html', 'instrument-workbench.html']) {
  const html = readFileSync(resolve(output, file), 'utf8');
  if (/\b(?:src|href)=["']\/(?!\/)/.test(html)) throw new Error(`PAGES_ROOT_RELATIVE_URL_${file}`);
}

if (existsSync(resolve(output, 'industrial-data'))) throw new Error('PAGES_MUST_NOT_CONTAIN_INTERNAL_REVIEW_DATA');
if (!readdirSync(resolve(output, 'assets')).some((file) => file.endsWith('.js'))) {
  throw new Error('PAGES_BUILD_MISSING_JAVASCRIPT');
}

console.log('pages build verified — shared control panel and four retained views, relative URLs, no internal review payload');
