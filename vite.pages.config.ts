import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Public, read-only hosting bundle. The industrial entry is intentionally a
 * fail-closed shell: its protected review payload is never copied into Pages,
 * and the runtime accepts that payload only from a loopback installation.
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist-pages',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        twin: resolve(process.cwd(), 'index.html'),
        geographic: resolve(process.cwd(), 'twin.html'),
        scene: resolve(process.cwd(), 'scene.html'),
        industrial: resolve(process.cwd(), 'industrial.html'),
        instruments: resolve(process.cwd(), 'instrument-workbench.html'),
      },
    },
  },
  plugins: [
    {
      name: 'pages-static-contract',
      closeBundle() {
        const manifest = JSON.parse(readFileSync('scene-models.json', 'utf8')) as {
          models: Array<{ file: string }>;
        };
        mkdirSync('dist-pages/models', { recursive: true });
        for (const file of [...manifest.models.map((model) => model.file), 'ATTRIBUTION.json']) {
          const source = resolve('.scene-assets', file);
          if (!existsSync(source)) throw new Error(`PAGES_SCENE_ASSET_MISSING:${file}`);
          copyFileSync(source, resolve('dist-pages/models', file));
        }
        copyFileSync('dist-pages/index.html', 'dist-pages/404.html');
        writeFileSync('dist-pages/.nojekyll', '');
      },
    },
  ],
});
