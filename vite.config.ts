import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { existsSync, mkdirSync, copyFileSync, readFileSync } from 'node:fs';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { control: resolve(process.cwd(), 'index.html'), twin: resolve(process.cwd(), 'twin.html'), scene: resolve(process.cwd(), 'scene.html'), industrial: resolve(process.cwd(), 'industrial.html'), instruments: resolve(process.cwd(), 'instrument-workbench.html') },
    },
  },
  plugins: [{ name: 'retained-scene-display-assets', configureServer(server) {
    const manifest = JSON.parse(readFileSync('scene-models.json', 'utf8')) as { models: Array<{ file: string }> };
    const allowed = new Set([...manifest.models.map(item => item.file), 'ATTRIBUTION.json']);
    server.middlewares.use((request, response, next) => {
      const path = (request.url ?? '').split('?')[0]; if (!path.startsWith('/models/')) return next();
      const name = path.slice('/models/'.length);
      if (!/^[A-Za-z0-9_.-]+$/.test(name) || !allowed.has(name) || !existsSync(resolve('.scene-assets', name))) { response.statusCode = 404; response.end('Pinned scene asset is not installed. Run npm run scene:assets.'); return; }
      response.setHeader('Content-Type', name.endsWith('.glb') ? 'model/gltf-binary' : 'application/json'); response.end(readFileSync(resolve('.scene-assets', name)));
    });
  }, closeBundle() {
    const manifest = JSON.parse(readFileSync('scene-models.json', 'utf8')) as { models: Array<{ file: string }> };
    mkdirSync('dist/models', { recursive: true });
    for (const file of [...manifest.models.map(item => item.file), 'ATTRIBUTION.json']) {
      if (!/^[A-Za-z0-9_.-]+$/.test(file)) throw new Error('Invalid pinned scene asset path.');
      if (existsSync(resolve('.scene-assets', file))) copyFileSync(resolve('.scene-assets', file), resolve('dist/models', file));
    }
  } }],
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api/pilot/review': { target: 'http://127.0.0.1:4318', changeOrigin: false },
      '/api/pilot/': { target: 'http://127.0.0.1:4317', changeOrigin: false },
      '/health': { target: 'http://127.0.0.1:4317', rewrite: () => '/api/pilot/health' },
    },
  },
});
