import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions } from 'vite';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { RENDERER_DEV_PORT } from '../../packages/protocol/src/config.ts';

// The desktop's dev default (IDX_RENDERER_URL overrides it there) is RENDERER_DEV_PORT.
const port = Number(process.env.IDX_RENDERER_PORT ?? RENDERER_DEV_PORT);

/** About ▸ build id (IDX-33): the commit this renderer was built from; '' outside a git checkout. */
const commit = (() => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim(); } catch { return ''; }
})();

export default defineConfig({
  define: { 'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(commit) },
  base: './',
  plugins: [react(), tailwindcss()],
  // Workspace packages resolve to their TS sources via the `@idx/source` condition.
  resolve: { conditions: ['@idx/source', ...defaultClientConditions] },
  server: { port, strictPort: true, ...(process.env.IDX_CAPTURE === '1' ? { hmr: false as const } : {}) },
  build: { outDir: 'dist', target: 'chrome140', sourcemap: true }, // IDX-774: CDP coverage maps the built renderer back to source
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    restoreMocks: true,
  },
});
