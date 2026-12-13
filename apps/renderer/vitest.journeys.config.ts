import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defaultServerConditions, mergeConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import base from './vite.config.ts';

// IDX-1635 step 2: the renderer journeys run the REAL host in-process (`startHost`), so the server-side `ws` must be its node build even though
// the components run in jsdom (its package.json says "browser" first). `pnpm check:journeys` uses this file; the plain renderer run skips the journeys.
const wsNode = join(dirname(createRequire(new URL('../../packages/protocol/package.json', import.meta.url)).resolve('ws/package.json')), 'wrapper.mjs');

// The plain renderer config excludes `journeys/` (arrays would merge, so drop its exclude first).
const { exclude: _plainExclude, ...baseTest } = (base as { test: { exclude?: string[] } }).test;
// `experimental.fsModuleCache` keeps transformed modules between runs (cold 18 s, warm 5 s); the top-level / test.* names do not cache in vitest 5.0.3.
export default mergeConfig({ ...base, test: baseTest } as typeof base, defineConfig({
  resolve: { conditions: ['@idx/source', ...defaultServerConditions], alias: [{ find: /^ws$/, replacement: wsNode }] },
  ssr: { resolve: { conditions: ['@idx/source', ...defaultServerConditions] } },
  test: { experimental: { fsModuleCache: true }, include: ['journeys/**/*.journey.test.tsx'], testTimeout: 20_000, hookTimeout: 20_000 },
}));
