import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  // Node/SSR resolution must also prefer source, or tests read a stale protocol dist before `pnpm build` runs.
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname], setupFiles: [new URL('../../scripts/test/scrub-agent-env.ts', import.meta.url).pathname], include: ['test/**/*.test.ts'], environment: 'node' },
});
