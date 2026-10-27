import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { twin: resolve(process.cwd(), 'index.html'), instruments: resolve(process.cwd(), 'instrument-workbench.html') },
    },
  },
  server: {
    host: true,
  },
});
