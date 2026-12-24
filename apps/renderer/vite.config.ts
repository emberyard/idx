import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions } from 'vite';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RENDERER_DEV_PORT } from '../../packages/protocol/src/config.ts';
import { MAX_WORKERS } from '../../scripts/test/max-workers.mjs';

/** This worktree's protocol, even when node_modules/@idx/protocol is a symlink into another checkout. */
function protocolAliases(): { find: RegExp; replacement: string }[] {
  const root = new URL('../../packages/protocol/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as { exports: Record<string, { '@idx/source'?: string }> };
  return Object.entries(pkg.exports).flatMap(([key, exp]) => {
    const target = exp['@idx/source'];
    if (!target) return [];
    const replacement = fileURLToPath(new URL(target, root));
    const find = key === '.' ? /^@idx\/protocol$/ : new RegExp(`^@idx/protocol/${key.slice(2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    return [{ find, replacement }];
  });
}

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
  // ticket 1908: quick.html is the Quick entry panel's own page.
  build: { outDir: 'dist', target: 'chrome140', sourcemap: true, rolldownOptions: { input: { index: resolve(import.meta.dirname, 'index.html'), quick: resolve(import.meta.dirname, 'quick.html') } } }, // IDX-774: CDP coverage maps the built renderer back to source
  test: {
    maxWorkers: MAX_WORKERS,
    globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname],
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    restoreMocks: true,
    // IDX-1635: the renderer journeys start the real host and need their own config (vitest.journeys.config.ts); `pnpm check:journeys` runs them.
    exclude: [...configDefaults.exclude, 'journeys/**'],
  },
});
